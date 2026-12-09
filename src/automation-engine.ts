import { createHash, randomUUID } from 'node:crypto';
import type { Store } from './store.ts';
import type { Automation, AutomationAction, Definition, RecordRow } from './types.ts';
import type { Principal } from './auth.ts';
import { assert } from './errors.ts';
import { applyComputed } from './formulas.ts';
import { validators } from './validators.ts';
type Delivery = (
  app: string,
  action: Extract<AutomationAction, { type: 'whatsapp' }>,
  values: Record<string, unknown>,
  correlation: string,
) => Promise<unknown>;
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const matches = (a: Automation, values: Record<string, unknown>) => {
  const c = a.condition;
  if (!c) return true;
  const value = values[c.field],
    target = c.value;
  if (c.operator === 'not_empty') return value !== undefined && value !== null && value !== '';
  if (c.operator === 'eq') return value !== undefined && value !== null && String(value) === target;
  if (c.operator === 'neq') return String(value ?? '') !== target;
  if (typeof value !== 'number') return false;
  const n = Number(target);
  return c.operator === 'gt'
    ? value > n
    : c.operator === 'gte'
      ? value >= n
      : c.operator === 'lt'
        ? value < n
        : value <= n;
};
const render = (text: string, values: Record<string, unknown>) =>
  text.replace(/\{\{([^{}]+)\}\}/g, (_, field) => String(values[field] ?? ''));
export class AutomationEngine {
  store: Store;
  delivery?: Delivery;
  now: () => number;
  timer?: ReturnType<typeof setInterval>;
  busy: Promise<void> | null = null;
  closing = false;
  constructor(store: Store, delivery?: Delivery, now = () => Date.now()) {
    this.store = store;
    this.delivery = delivery;
    this.now = now;
    store.addTenantSchema(`CREATE TABLE IF NOT EXISTS jobs (id TEXT PRIMARY KEY,app TEXT NOT NULL,rule TEXT NOT NULL,record TEXT,kind TEXT NOT NULL,status TEXT NOT NULL,attempts INTEGER NOT NULL DEFAULT 0,available INTEGER NOT NULL,lease INTEGER,owner TEXT,expected INTEGER,progress INTEGER NOT NULL DEFAULT 0,sending INTEGER NOT NULL DEFAULT 0,dedupe TEXT NOT NULL UNIQUE,payload TEXT NOT NULL,results TEXT NOT NULL DEFAULT '[]',error TEXT,created TEXT NOT NULL,updated TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS jobs_ready ON jobs(status,available);
      CREATE TABLE IF NOT EXISTS automation_schedules (app TEXT NOT NULL,rule TEXT NOT NULL,hash TEXT NOT NULL,next INTEGER NOT NULL,PRIMARY KEY(app,rule));
      CREATE TABLE IF NOT EXISTS notifications (id TEXT PRIMARY KEY,app TEXT NOT NULL,user TEXT NOT NULL,model TEXT NOT NULL,record TEXT,title TEXT NOT NULL,message TEXT NOT NULL,is_read INTEGER NOT NULL DEFAULT 0,job TEXT NOT NULL,step INTEGER NOT NULL,at TEXT NOT NULL,UNIQUE(job,step,user));
      CREATE TABLE IF NOT EXISTS email_outbox (id TEXT PRIMARY KEY,app TEXT NOT NULL,model TEXT NOT NULL,record TEXT,to_address TEXT NOT NULL,to_name TEXT,subject TEXT NOT NULL,body TEXT NOT NULL,status TEXT NOT NULL,job TEXT NOT NULL,step INTEGER NOT NULL,at TEXT NOT NULL,UNIQUE(job,step,to_address));
      CREATE INDEX IF NOT EXISTS email_outbox_recent ON email_outbox(app,at);
      CREATE INDEX IF NOT EXISTS audit_record_events ON audit(app,model,record,event);`);
    store.onEvent = (app, model, row, event, actor) => {
      if (typeof actor !== 'string' && actor.automation) return;
      const d = store.definition(app);
      for (const rule of d.automations || [])
        if (
          rule.enabled &&
          rule.model === model &&
          rule.trigger === event &&
          matches(rule, row.values)
        )
          this.enqueue(
            app,
            rule,
            row,
            `event:${app}:${rule.id}:${row.id}:${row.revision}`,
            `event:${app}:${model}:${row.id}:${row.revision}`,
          );
    };
  }
  enqueue(app: string, rule: Automation, row: RecordRow | null, dedupe: string, origin = dedupe) {
    const id = randomUUID(),
      at = new Date(this.now()).toISOString();
    this.store
      .tenant(app)
      .prepare(
        'INSERT OR IGNORE INTO jobs(id,app,rule,record,kind,status,available,expected,dedupe,payload,created,updated) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
      )
      .run(
        id,
        app,
        rule.id,
        row?.id ?? null,
        row ? 'record' : 'scan',
        'queued',
        this.now(),
        row?.revision ?? null,
        dedupe,
        JSON.stringify({ rule, origin }),
        at,
        at,
      );
    return id;
  }
  /** When a record entered its current workflow state: its last workflow step, else its creation. */
  enteredAt(app: string, model: string, record: string) {
    const row = this.store
      .tenant(app)
      .prepare(
        "SELECT COALESCE((SELECT MAX(at) FROM audit WHERE app=? AND model=? AND record=? AND event='workflow.transition'),(SELECT created FROM records WHERE app=? AND model=? AND id=?)) AS entered",
      )
      .get(app, model, record, app, model, record);
    return String(row?.entered ?? '');
  }
  lastAgeScan = 0;
  /** Queues a job for each record that has stayed in a state past a time limit, once per stay. */
  scanStateAges() {
    const now = this.now();
    if (now - this.lastAgeScan < 60000) return;
    this.lastAgeScan = now;
    for (const d of this.store.apps())
      for (const rule of d.automations || []) {
        if (!rule.enabled || rule.trigger !== 'state_age' || !rule.age) continue;
        const w = d.workflows.find((w) => w.id === rule.age!.workflow && w.enabled);
        if (!w) continue;
        const limit = now - rule.age.minutes * 60000,
          stale = this.store
            .tenant(d.id)
            .prepare(
              "SELECT r.id,COALESCE((SELECT MAX(a.at) FROM audit a WHERE a.app=r.app AND a.model=r.model AND a.record=r.id AND a.event='workflow.transition'),r.created) AS entered FROM records r WHERE r.app=? AND r.model=? AND json_extract(r.payload,?)=? LIMIT 2000",
            )
            .all(d.id, rule.model, '$.' + w.field, rule.age.state)
            .filter((r) => Date.parse(String(r.entered)) <= limit)
            .slice(0, 500);
        for (const r of stale) {
          const row = this.store.get(d.id, rule.model, String(r.id));
          if (!matches(rule, row.values)) continue;
          this.enqueue(
            d.id,
            rule,
            row,
            `age:${d.id}:${rule.id}:${hash(rule.age)}:${row.id}:${r.entered}`,
            `age:${d.id}:${row.id}:${r.entered}`,
          );
        }
      }
  }
  schedule() {
    this.scanStateAges();
    this.store.transaction(() => {
      const now = this.now();
      for (const d of this.store.apps())
        for (const rule of d.automations || []) {
          if (!rule.enabled || rule.trigger !== 'schedule') continue;
          const fingerprint = hash(rule),
            start = Date.parse(rule.schedule!.startsAt),
            interval = rule.schedule!.minutes * 60000;
          let state = this.store
            .tenant(d.id)
            .prepare('SELECT * FROM automation_schedules WHERE app=? AND rule=?')
            .get(d.id, rule.id);
          if (!state || state.hash !== fingerprint) {
            this.store
              .tenant(d.id)
              .prepare(
                'INSERT INTO automation_schedules VALUES (?,?,?,?) ON CONFLICT(app,rule) DO UPDATE SET hash=excluded.hash,next=excluded.next',
              )
              .run(d.id, rule.id, fingerprint, start);
            state = { next: start };
          }
          const due = Number(state.next);
          if (due > now) continue;
          this.enqueue(d.id, rule, null, `schedule:${d.id}:${rule.id}:${fingerprint}:${due}`);
          const next = due + (Math.floor((now - due) / interval) + 1) * interval;
          this.store
            .tenant(d.id)
            .prepare('UPDATE automation_schedules SET next=? WHERE app=? AND rule=?')
            .run(next, d.id, rule.id);
        }
    });
  }
  runOnce(app: string, id: string, record: string, expected?: number) {
    const d = this.store.definition(app),
      rule = d.automations?.find((a) => a.id === id && a.enabled);
    assert(rule, 'Enable a valid automation before running it.', 404);
    const row = this.store.get(app, rule.model, record);
    assert(
      expected === undefined || row.revision === expected,
      'Record changed after preview. Preview again.',
      409,
    );
    return { id: this.enqueue(app, rule, row, 'manual:' + randomUUID()) };
  }
  preview(app: string, id: string, record: string) {
    const d = this.store.definition(app),
      rule = d.automations?.find((a) => a.id === id);
    assert(rule, 'Automation not found.', 404);
    const row = this.store.get(app, rule.model, record);
    this.store.authorize(d, rule.model, rule.runAs, 'read');
    let values = structuredClone(row.values);
    const actions: any[] = [];
    for (const action of rule.actions) {
      if (action.type === 'update') {
        values = this.updatedValues(d, rule, action, values);
        this.store.validate(d, this.store.model(d, rule.model), values, row.id);
        actions.push({ type: 'update', field: action.field, value: values[action.field] });
      } else if (action.type === 'email') {
        const shown = this.visibleTo(d, rule, action.to, { ...row, values });
        actions.push({
          type: 'email',
          to: action.to,
          addresses: this.recipients(app, d, rule, action.to, values).map((r) => r.address),
          subject: render(action.subject, shown).slice(0, 200),
          message: render(action.message, shown).slice(0, 5000),
        });
      } else if (action.type === 'notify')
        actions.push({
          type: 'notify',
          role: action.role,
          title: render(action.title, values).slice(0, 120),
          message: render(action.message, values).slice(0, 2000),
        });
      else if (action.type === 'transition') {
        const t = d.workflows
          .find((w) => w.id === action.workflow)
          ?.transitions.find((t) => t.id === action.transition);
        actions.push({ type: 'transition', name: t?.name, from: t?.from, to: t?.to });
      } else
        actions.push({
          type: 'whatsapp',
          template: action.template,
          language: action.language,
          phone: values[action.phoneField],
          consent: values[action.consentField] === true,
          parameters: action.parameters.map((f) => values[f] ?? null),
        });
    }
    return {
      conditionMatched: matches(rule, row.values),
      record: row.id,
      revision: row.revision,
      actions,
      noChangesMade: true,
    };
  }
  updatedValues(
    d: Definition,
    rule: Automation,
    action: Extract<AutomationAction, { type: 'update' }>,
    values: Record<string, unknown>,
  ) {
    const m = this.store.model(d, rule.model),
      field = m.fields.find((f) => f.id === action.field)!;
    assert(
      field &&
        !field.formula &&
        !field.rollup &&
        !d.workflows.some((w) => w.enabled && w.model === m.id && w.field === field.id),
      'Automation target is no longer writable.',
    );
    let value: unknown = action.source ? values[action.source] : action.value;
    if (!action.source && ['number', 'currency'].includes(field.type)) value = Number(value);
    if (!action.source && field.type === 'boolean') value = action.value === 'true';
    assert(validators[field.type](value, field), 'Automation field value is invalid.');
    return applyComputed(m, { ...values, [field.id]: value });
  }
  recover() {
    const now = this.now();
    for (const d of this.store.apps())
      this.store
        .tenant(d.id)
        .prepare(
          "UPDATE jobs SET status=CASE WHEN sending=1 THEN 'uncertain' ELSE 'queued' END,error=CASE WHEN sending=1 THEN 'Worker stopped during external delivery. Review before retrying.' ELSE error END,owner=NULL,lease=NULL,updated=? WHERE app=? AND status='running' AND lease<=?",
        )
        .run(new Date(now).toISOString(), d.id, now);
  }
  /** Claims the earliest ready job across every application's database. */
  claim(): any {
    let row: Record<string, any> | undefined;
    for (const d of this.store.apps()) {
      const candidate = this.store
        .tenant(d.id)
        .prepare(
          "SELECT * FROM jobs WHERE app=? AND status='queued' AND available<=? ORDER BY available,created,rowid LIMIT 1",
        )
        .get(d.id, this.now());
      if (
        candidate &&
        (!row ||
          Number(candidate.available) < Number(row.available) ||
          (Number(candidate.available) === Number(row.available) &&
            String(candidate.created) < String(row.created)))
      )
        row = candidate;
    }
    if (!row) return null;
    const found = row;
    return this.store.transaction(() => {
      const owner = randomUUID();
      const claimed = this.store
        .tenant(found.app)
        .prepare(
          "UPDATE jobs SET status='running',attempts=attempts+1,lease=?,owner=?,updated=? WHERE id=? AND status='queued'",
        )
        .run(this.now() + 60000, owner, new Date(this.now()).toISOString(), found.id);
      // Another worker may have claimed it between the scan and this update.
      if (Number(claimed.changes) !== 1) return null;
      return { ...found, attempts: Number(found.attempts) + 1, owner };
    });
  }
  finish(job: any, status: string, error: string | null = null) {
    this.store
      .tenant(job.app)
      .prepare(
        'UPDATE jobs SET status=?,error=?,owner=NULL,lease=NULL,sending=0,updated=? WHERE id=? AND owner=?',
      )
      .run(status, error, new Date(this.now()).toISOString(), job.id, job.owner);
    this.store.audit(job.app, 'automation:' + job.rule, 'automation.' + status, null, job.record, {
      job: job.id,
      error,
    });
  }
  check(job: any, rule: Automation) {
    const d = this.store.definition(job.app),
      current = d.automations?.find((a) => a.id === rule.id && a.enabled);
    assert(
      current && hash(current) === hash(rule),
      'Automation configuration changed or was disabled.',
      409,
    );
    this.store.authorize(d, rule.model, rule.runAs, 'read');
    const lease = this.store
      .tenant(job.app)
      .prepare('SELECT status,owner FROM jobs WHERE id=?')
      .get(job.id);
    assert(
      lease?.status === 'running' && lease.owner === job.owner,
      'Job lease is no longer owned.',
      409,
    );
    return d;
  }
  checkpoint(job: any, index: number, result: unknown, expected: number | null) {
    const row = this.store
      .tenant(job.app)
      .prepare('SELECT results FROM jobs WHERE id=? AND owner=?')
      .get(job.id, job.owner);
    assert(row, 'Job lease was lost.', 409);
    const results = JSON.parse(row.results as string);
    results.push(result);
    this.store
      .tenant(job.app)
      .prepare(
        'UPDATE jobs SET progress=?,results=?,expected=?,sending=0,lease=?,updated=? WHERE id=? AND owner=?',
      )
      .run(
        index + 1,
        JSON.stringify(results),
        expected,
        this.now() + 60000,
        new Date(this.now()).toISOString(),
        job.id,
        job.owner,
      );
    job.expected = expected;
  }
  currentRecord(job: any, rule: Automation, origin: string) {
    const row = this.store.get(job.app, rule.model, job.record);
    if (row.revision !== job.expected) {
      const source = this.store
        .tenant(job.app)
        .prepare('SELECT origin,revision FROM record_origins WHERE app=? AND model=? AND record=?')
        .get(job.app, rule.model, job.record);
      assert(
        source?.origin === origin && source.revision === row.revision,
        'Record changed after this job was queued.',
        409,
      );
      this.store
        .tenant(job.app)
        .prepare('UPDATE jobs SET expected=? WHERE id=? AND owner=?')
        .run(row.revision, job.id, job.owner);
      job.expected = row.revision;
    }
    return row;
  }
  async execute(job: any) {
    const payload = JSON.parse(job.payload),
      rule = (payload.rule || payload) as Automation,
      origin = payload.origin || job.dedupe;
    try {
      const d = this.check(job, rule);
      if (job.kind === 'scan') {
        this.store.transaction(() => {
          let matched = 0;
          for (const row of this.store.rawList(job.app, rule.model)) {
            if (!matches(rule, row.values)) continue;
            this.enqueue(job.app, rule, row, `${job.dedupe}:record:${row.id}`);
            matched++;
          }
          this.checkpoint(job, 0, { type: 'schedule_scan', matched }, null);
          this.finish(job, 'succeeded');
        });
        return;
      }
      let row = this.currentRecord(job, rule, origin);
      if (!matches(rule, row.values)) {
        this.finish(job, 'cancelled', 'Automation condition is not met.');
        return;
      }
      if (rule.trigger === 'state_age' && Number(job.progress) === 0) {
        // The record must still be in the same stay in that state.
        const w = d.workflows.find((w) => w.id === rule.age!.workflow);
        if (
          !w ||
          row.values[w.field] !== rule.age!.state ||
          !String(job.dedupe).endsWith(':' + this.enteredAt(job.app, rule.model, row.id))
        ) {
          this.finish(job, 'cancelled', `The record is no longer in ${rule.age!.state}.`);
          return;
        }
      }
      const actor: Principal = {
        role: rule.runAs,
        userId: 'automation:' + rule.id,
        automation: true,
        origin,
      };
      for (let index = Number(job.progress); index < rule.actions.length; index++) {
        const definition = this.check(job, rule),
          action = rule.actions[index];
        row = this.currentRecord(job, rule, origin);
        if (action.type === 'update') {
          this.store.transaction(() => {
            this.store.authorize(definition, rule.model, actor, 'update');
            const values = this.updatedValues(definition, rule, action, row.values);
            const writable = Object.fromEntries(
              Object.entries(values).filter(
                ([id]) =>
                  !definition.models
                    .find((m) => m.id === rule.model)!
                    .fields.find((f) => f.id === id)?.formula &&
                  !definition.models
                    .find((m) => m.id === rule.model)!
                    .fields.find((f) => f.id === id)?.rollup,
              ),
            );
            const updated = this.store.update(
              job.app,
              rule.model,
              row.id,
              writable,
              row.revision,
              actor,
            );
            this.checkpoint(job, index, { type: 'update', field: action.field }, updated.revision);
          });
        } else if (action.type === 'transition') {
          const { transition } = await import('./workflow.ts');
          this.store.transaction(() => {
            const moved = transition(
              this.store,
              job.app,
              rule.model,
              row.id,
              action.workflow,
              action.transition,
              row.revision,
              actor,
            );
            this.checkpoint(
              job,
              index,
              { type: 'transition', transition: action.transition },
              moved.revision,
            );
          });
        } else if (action.type === 'notify') {
          this.store.transaction(() => {
            const role = definition.roles.find((r) => r.id === action.role);
            assert(
              role?.permissions.some((p) => p.model === rule.model && p.read),
              'Recipient role no longer has model read access.',
            );
            const users = this.store
              .control()
              .prepare(
                "SELECT DISTINCT u.id FROM users u LEFT JOIN memberships m ON m.user=u.id AND m.app=? WHERE u.enabled=1 AND (m.role=? OR (u.studio_admin=1 AND ?='admin'))",
              )
              .all(job.app, action.role, action.role);
            for (const user of users)
              this.store
                .tenant(job.app)
                .prepare('INSERT OR IGNORE INTO notifications VALUES (?,?,?,?,?,?,?,0,?,?,?)')
                .run(
                  randomUUID(),
                  job.app,
                  user.id,
                  rule.model,
                  row.id,
                  render(
                    action.title,
                    this.visibleTo(definition, rule, 'role:' + action.role, row),
                  ).slice(0, 120),
                  render(
                    action.message,
                    this.visibleTo(definition, rule, 'role:' + action.role, row),
                  ).slice(0, 2000),
                  job.id,
                  index,
                  new Date(this.now()).toISOString(),
                );
            this.checkpoint(job, index, { type: 'notify', recipients: users.length }, row.revision);
          });
        } else if (action.type === 'email') {
          // Recorded in the outbox in the same transaction as the step's checkpoint, so a retried
          // job never records the same email twice.
          this.store.transaction(() => {
            const people = this.recipients(job.app, definition, rule, action.to, row.values),
              shown = this.visibleTo(definition, rule, action.to, row),
              subject = render(action.subject, shown)
                .replace(/[\r\n]+/g, ' ')
                .slice(0, 200),
              message = render(action.message, shown).slice(0, 5000),
              at = new Date(this.now()).toISOString();
            for (const person of people)
              this.store
                .tenant(job.app)
                .prepare('INSERT OR IGNORE INTO email_outbox VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
                .run(
                  randomUUID(),
                  job.app,
                  rule.model,
                  row.id,
                  person.address,
                  person.name,
                  subject,
                  message,
                  'test',
                  job.id,
                  index,
                  at,
                );
            this.checkpoint(
              job,
              index,
              { type: 'email', recipients: people.length, mode: 'test' },
              row.revision,
            );
          });
        } else {
          assert(this.delivery, 'WhatsApp delivery is not configured.');
          this.store
            .tenant(job.app)
            .prepare('UPDATE jobs SET sending=1,lease=? WHERE id=? AND owner=?')
            .run(this.now() + 60000, job.id, job.owner);
          const result = await this.delivery(job.app, action, row.values, job.id + ':' + index);
          this.store.transaction(() =>
            this.checkpoint(job, index, { type: 'whatsapp', ...(result as any) }, row.revision),
          );
        }
      }
      this.finish(job, 'succeeded');
    } catch (error: any) {
      const message =
        error?.name === 'Error' || typeof error?.message === 'string'
          ? String(error.message).slice(0, 500)
          : 'Automation failed.';
      if (error?.constructor?.name === 'ExternalOutcomeError')
        this.finish(job, 'uncertain', message);
      else if (error?.constructor?.name === 'RetryableDeliveryError' && job.attempts < 5) {
        this.store
          .tenant(job.app)
          .prepare(
            "UPDATE jobs SET status='queued',available=?,owner=NULL,lease=NULL,sending=0,error=?,updated=? WHERE id=? AND owner=?",
          )
          .run(
            this.now() + Math.min(3600000, 30000 * 2 ** (job.attempts - 1)),
            message,
            new Date(this.now()).toISOString(),
            job.id,
            job.owner,
          );
      } else this.finish(job, error?.status === 409 ? 'cancelled' : 'failed', message);
    }
  }
  async tick(limit = 10) {
    if (this.busy || this.closing) return;
    const work = async () => {
      this.recover();
      this.schedule();
      for (let n = 0; n < limit && !this.closing; n++) {
        const job = this.claim();
        if (!job) break;
        await this.execute(job);
      }
    };
    this.busy = work();
    try {
      await this.busy;
    } finally {
      this.busy = null;
    }
  }
  start() {
    if (this.timer) return;
    this.timer = setInterval(() => {
      this.tick().catch(() => {});
    }, 2000);
    this.timer.unref();
  }
  async stop() {
    this.closing = true;
    if (this.timer) clearInterval(this.timer);
    await this.busy;
    this.store.onEvent = undefined;
  }
  jobs(app: string) {
    return this.store
      .tenant(app)
      .prepare(
        'SELECT id,rule,record,kind,status,attempts,progress,results,error,created,updated FROM jobs WHERE app=? ORDER BY created DESC LIMIT 100',
      )
      .all(app)
      .map((j) => ({ ...(j as JobRow), results: JSON.parse(j.results as string) as unknown[] }));
  }
  retry(app: string, id: string, confirmDuplicate = false) {
    const row = this.store
      .tenant(app)
      .prepare('SELECT * FROM jobs WHERE app=? AND id=?')
      .get(app, id);
    assert(
      row && ['failed', 'uncertain', 'cancelled'].includes(row.status as string),
      'Only terminal unsuccessful jobs can be retried.',
    );
    assert(
      row.status !== 'uncertain' || confirmDuplicate,
      'This outcome is unknown. Explicitly accept possible duplicate delivery before retrying.',
    );
    this.store
      .tenant(app)
      .prepare(
        "UPDATE jobs SET status='queued',available=?,owner=NULL,lease=NULL,sending=0,error=NULL,attempts=0,updated=? WHERE app=? AND id=?",
      )
      .run(this.now(), new Date(this.now()).toISOString(), app, id);
  }
  cancel(app: string, id: string) {
    const result = this.store
      .tenant(app)
      .prepare(
        "UPDATE jobs SET status='cancelled',error='Cancelled by operator.',updated=? WHERE app=? AND id=? AND status='queued'",
      )
      .run(new Date(this.now()).toISOString(), app, id);
    assert(Number(result.changes) > 0, 'Only queued jobs can be cancelled.');
  }
  /**
   * Email recipients: every enabled member with the role (studio owners count as admin), or the
   * address in the record's email field. Addresses are lower-cased and listed once.
   */
  recipients(
    app: string,
    d: Definition,
    rule: Automation,
    to: string,
    values: Record<string, unknown>,
  ): { address: string; name: string | null }[] {
    const [kind, target] = to.split(':');
    if (kind === 'field') {
      const address = values[target];
      return typeof address === 'string' && validators.email(address)
        ? [{ address: address.trim().toLowerCase(), name: null }]
        : [];
    }
    const role = d.roles.find((r) => r.id === target);
    assert(
      role?.permissions.some((p) => p.model === rule.model && p.read),
      'Recipient role no longer has model read access.',
    );
    return this.store
      .control()
      .prepare(
        "SELECT DISTINCT lower(u.email) AS address,u.name FROM users u LEFT JOIN memberships m ON m.user=u.id AND m.app=? WHERE u.enabled=1 AND (m.role=? OR (u.studio_admin=1 AND ?='admin')) ORDER BY address",
      )
      .all(app, target, target)
      .map((r) => ({ address: String(r.address), name: (r.name as string) ?? null }));
  }
  /** Record values a message may show: the recipient role's view, or the rule's own role. */
  visibleTo(d: Definition, rule: Automation, to: string, row: RecordRow) {
    const [kind, target] = to.split(':');
    return this.store.redact(
      d,
      rule.model,
      {
        role: kind === 'role' ? target : rule.runAs,
        userId: 'automation-recipient',
      },
      row,
    ).values;
  }
  outbox(app: string) {
    return this.store
      .tenant(app)
      .prepare(
        'SELECT id,model,record,to_address,to_name,subject,body,status,at FROM email_outbox WHERE app=? ORDER BY at DESC,rowid DESC LIMIT 100',
      )
      .all(app);
  }
  inbox(app: string, user: string, role: string) {
    const d = this.store.definition(app),
      models =
        d.roles
          .find((r) => r.id === role)
          ?.permissions.filter((p) => p.read)
          .map((p) => p.model) || [];
    return this.store
      .tenant(app)
      .prepare(
        'SELECT id,model,record,title,message,is_read,at FROM notifications WHERE app=? AND user=? ORDER BY at DESC LIMIT 100',
      )
      .all(app, user)
      .filter((n) => models.includes(n.model as string));
  }
  markRead(app: string, user: string, id: string) {
    this.store
      .tenant(app)
      .prepare('UPDATE notifications SET is_read=1 WHERE app=? AND user=? AND id=?')
      .run(app, user, id);
  }
}

export type JobRow = {
  id: string;
  rule: string;
  record: string | null;
  kind: string;
  status: string;
  attempts: number;
  progress: number;
  results: string;
  error: string | null;
  created: string;
  updated: string;
};
