import { matches } from './predicates.ts';
import type { DatabaseSync } from 'node:sqlite';
import { DatabaseRouter, metaSchema, recordedLayout } from './tenancy.ts';
import type { Layout } from './tenancy.ts';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { assert } from './errors.ts';
import { roleOf, actorId } from './auth.ts';
import type { Principal } from './auth.ts';
import { validators } from './validators.ts';
import { rejectComputedInput } from './formulas.ts';
import { calculateRecord, refreshRollups, rollupOrder } from './rollups.ts';
import { checkRecordRules, checkRecordLock, checkReferenceLocks } from './record-policies.ts';
import type { Definition, Model, RecordRow } from './types.ts';

/** Audit scope for studio-level events (packs, backups); stored in the control database. */
export const studioScope = 'system';

const auditTable =
  'CREATE TABLE IF NOT EXISTS audit (id INTEGER PRIMARY KEY AUTOINCREMENT, app TEXT NOT NULL, actor TEXT NOT NULL, event TEXT NOT NULL, model TEXT, record TEXT, detail TEXT NOT NULL, at TEXT NOT NULL);';

/** Fills a new record's empty fields from their default values ($today, $me or a fixed value). */
export function applyDefaults(
  m: Model,
  data: Record<string, unknown>,
  actor: string | Principal,
  now = new Date(),
) {
  const pad = (n: number) => String(n).padStart(2, '0'),
    today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  for (const f of m.fields) {
    if (f.defaultValue === undefined || ![undefined, null, ''].includes(data[f.id] as any))
      continue;
    if (f.defaultValue === '$today') {
      if (['date', 'datetime'].includes(f.type))
        data[f.id] =
          f.type === 'datetime'
            ? `${today}T${pad(now.getHours())}:${pad(now.getMinutes())}`
            : today;
    } else if (f.defaultValue === '$me') {
      // Only a signed-in person can be "me"; imports by automations leave the field empty.
      if (f.type === 'user' && typeof actor !== 'string' && !actor.automation)
        data[f.id] = actor.userId;
    } else data[f.id] = f.defaultValue;
  }
}
export class Store {
  readonly router: DatabaseRouter;
  /** Set by plans: refuses a change over the workspace's limits. */
  checkLimit?: (
    app: string,
    kind: 'users' | 'records' | 'storage' | 'apiKeys',
    adding?: number,
  ) => void;
  /** Set by plans: refuses use of a paused workspace. */
  checkActive?: (app: string) => void;
  onEvent?: (
    app: string,
    model: string,
    row: RecordRow,
    event: string,
    actor: string | Principal,
  ) => void;
  /**
   * `tenancy` 'shared' keeps every application in one file (the default). 'separate' gives each
   * application its own database: in memory for ':memory:', else under `tenants/` beside the
   * control file. An existing file always opens in the layout recorded in it; asking for the other
   * layout is refused. FORMA_TENANCY=separate selects the layout of new databases (used by tests).
   */
  constructor(path = ':memory:', tenancy?: Layout) {
    const recorded = recordedLayout(path);
    assert(
      !tenancy || !recorded || tenancy === recorded,
      `This database uses the ${recorded} layout and cannot be opened as ${tenancy}.`,
    );
    const layout: Layout =
        recorded ?? tenancy ?? (process.env.FORMA_TENANCY === 'separate' ? 'separate' : 'shared'),
      separate = layout === 'separate';
    this.router = new DatabaseRouter({
      control: path,
      tenantDirectory: separate && path !== ':memory:' ? join(dirname(path), 'tenants') : null,
      shared: !separate,
      controlSchema:
        metaSchema +
        'CREATE TABLE IF NOT EXISTS tenants (id TEXT PRIMARY KEY, created TEXT NOT NULL);',
      tenantSchema: '',
    });
    this.addTenantSchema(`
      CREATE TABLE IF NOT EXISTS apps (id TEXT PRIMARY KEY, definition TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS records (app TEXT NOT NULL REFERENCES apps(id), model TEXT NOT NULL, id TEXT NOT NULL, payload TEXT NOT NULL, revision INTEGER NOT NULL, created TEXT NOT NULL, updated TEXT NOT NULL, PRIMARY KEY(app, model, id));
      CREATE INDEX IF NOT EXISTS records_scope ON records(app, model);
      CREATE TABLE IF NOT EXISTS record_origins (app TEXT NOT NULL,model TEXT NOT NULL,record TEXT NOT NULL,origin TEXT NOT NULL,revision INTEGER NOT NULL,PRIMARY KEY(app,model,record),FOREIGN KEY(app,model,record) REFERENCES records(app,model,id) ON DELETE CASCADE);
      CREATE TABLE IF NOT EXISTS workflow_votes (app TEXT NOT NULL,model TEXT NOT NULL,record TEXT NOT NULL,workflow TEXT NOT NULL,transition TEXT NOT NULL,schema INTEGER NOT NULL,revision INTEGER NOT NULL,user TEXT NOT NULL,at TEXT NOT NULL,PRIMARY KEY(app,record,workflow,transition,schema,revision,user),FOREIGN KEY(app,model,record) REFERENCES records(app,model,id) ON DELETE CASCADE);
      ${auditTable}
      CREATE TABLE IF NOT EXISTS definition_versions (app TEXT NOT NULL, revision INTEGER NOT NULL, definition TEXT NOT NULL, actor TEXT NOT NULL, at TEXT NOT NULL, PRIMARY KEY(app,revision));
      CREATE TABLE IF NOT EXISTS releases (id TEXT PRIMARY KEY, app TEXT NOT NULL, revision INTEGER NOT NULL, models TEXT NOT NULL, hash TEXT NOT NULL, archive BLOB NOT NULL, actor TEXT NOT NULL, at TEXT NOT NULL);`);
    this.router.control
      .prepare("INSERT OR IGNORE INTO meta (key, value) VALUES ('tenancy', ?)")
      .run(layout);
    if (!this.router.shared) this.addControlSchema(auditTable);
    if (this.router.shared)
      this.db.exec(
        `INSERT OR IGNORE INTO definition_versions SELECT id,json_extract(definition,'$.revision'),definition,'legacy',strftime('%Y-%m-%dT%H:%M:%fZ','now') FROM apps;
        INSERT OR IGNORE INTO tenants SELECT id,strftime('%Y-%m-%dT%H:%M:%fZ','now') FROM apps ORDER BY rowid;`,
      );
  }
  /**
   * The single database while every tenant shares one file. Being replaced module by module by
   * tenant(app) and control(); see docs/TENANCY.md.
   */
  get db(): DatabaseSync {
    return this.router.control;
  }
  /** Database holding one application's data, joined to the current transaction. */
  tenant(app: string): DatabaseSync {
    return this.router.tenant(app);
  }
  /** Control-plane database (accounts, memberships, registry), joined to the current transaction. */
  control(): DatabaseSync {
    return this.router.controlDb();
  }
  /**
   * Table that control-plane rows reference for an application: the shared `apps` table, or the
   * `tenants` registry when each application has its own database.
   */
  get layout(): Layout {
    return this.router.shared ? 'shared' : 'separate';
  }
  get registryTable() {
    return this.router.shared ? 'apps' : 'tenants';
  }
  addTenantSchema(sql: string) {
    this.router.addTenantSchema(sql);
  }
  addControlSchema(sql: string) {
    this.router.addControlSchema(sql);
  }
  close() {
    this.router.close();
  }
  transaction<T>(fn: () => T): T {
    return this.router.transaction(fn);
  }
  apps(): Definition[] {
    return this.control()
      .prepare('SELECT id FROM tenants ORDER BY rowid')
      .all()
      .map((r) => this.definition(r.id as string));
  }
  definition(id: string): Definition {
    const row = this.tenant(id).prepare('SELECT definition FROM apps WHERE id = ?').get(id);
    assert(row, 'Application not found.', 404);
    return JSON.parse(row.definition as string);
  }
  addApp(d: Definition) {
    assert(d.id !== studioScope, 'This application ID is reserved.');
    this.transaction(() => {
      this.router
        .tenant(d.id, true)
        .prepare('INSERT INTO apps (id, definition) VALUES (?, ?)')
        .run(d.id, JSON.stringify(d));
      this.version(d, 'admin');
      this.audit(d.id, 'admin', 'app.created', null, null, { name: d.name });
      this.control()
        .prepare('INSERT INTO tenants (id, created) VALUES (?, ?)')
        .run(d.id, new Date().toISOString());
    });
  }
  version(d: Definition, actor: string | Principal) {
    this.tenant(d.id)
      .prepare('INSERT INTO definition_versions VALUES (?,?,?,?,?)')
      .run(d.id, d.revision, JSON.stringify(d), actorId(actor), new Date().toISOString());
  }
  history(app: string) {
    return this.tenant(app)
      .prepare(
        'SELECT revision,actor,at FROM definition_versions WHERE app=? ORDER BY revision DESC LIMIT 100',
      )
      .all(app);
  }
  snapshot(app: string, revision: number): Definition {
    const row = this.tenant(app)
      .prepare('SELECT definition FROM definition_versions WHERE app=? AND revision=?')
      .get(app, revision);
    assert(row, 'Version not found.', 404);
    return JSON.parse(row.definition as string);
  }
  audit(
    app: string,
    actor: string | Principal,
    event: string,
    model: string | null,
    record: string | null,
    detail: unknown,
  ) {
    (app === studioScope ? this.control() : this.tenant(app))
      .prepare(
        'INSERT INTO audit (app, actor, event, model, record, detail, at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      )
      .run(
        app,
        actorId(actor),
        event,
        model,
        record,
        JSON.stringify(detail),
        new Date().toISOString(),
      );
  }
  activity(app: string) {
    return (app === studioScope ? this.control() : this.tenant(app))
      .prepare('SELECT * FROM audit WHERE app = ? ORDER BY id DESC LIMIT 100')
      .all(app)
      .map((r) => ({ ...(r as AuditRow), detail: JSON.parse(r.detail as string) as unknown }));
  }
  saveDefinition(
    next: Definition,
    expected: number,
    identity: string | Principal = 'admin',
  ): Definition {
    return this.transaction(() => {
      const old = this.definition(next.id);
      assert(
        old.revision === expected && next.revision === expected,
        'The app changed in another window. Reload before saving.',
        409,
      );
      const order = rollupOrder(next);
      for (const model of old.models.toSorted(
        (a, b) => order.indexOf(a.id) - order.indexOf(b.id),
      )) {
        const records = this.rawList(old.id, model.id);
        if (!records.length) continue;
        const replacement = next.models.find((m) => m.id === model.id);
        assert(replacement, `Delete ${model.name} records before removing the model.`, 409);
        for (const field of model.fields) {
          const newField = replacement.fields.find((f) => f.id === field.id);
          assert(
            newField && field.type === newField.type && field.relation === newField.relation,
            `Data exists in ${model.name}. Removing fields or changing their type/relationship requires a migration.`,
            409,
          );
        }
        for (const row of records) {
          const values = calculateRecord(this, next, replacement, row.values, row.id);
          this.validate(next, replacement, values, row.id);
          if (JSON.stringify(values) !== JSON.stringify(row.values))
            this.tenant(next.id)
              .prepare(
                'UPDATE records SET payload=?,revision=revision+1,updated=? WHERE app=? AND model=? AND id=?',
              )
              .run(JSON.stringify(values), new Date().toISOString(), old.id, model.id, row.id);
        }
      }
      next.revision = expected + 1;
      this.tenant(next.id)
        .prepare('UPDATE apps SET definition = ? WHERE id = ?')
        .run(JSON.stringify(next), next.id);
      this.version(next, identity);
      this.audit(next.id, identity, 'definition.saved', null, null, { revision: next.revision });
      return next;
    });
  }
  model(d: Definition, id: string): Model {
    const m = d.models.find((m) => m.id === id);
    assert(m, 'Model not found.', 404);
    return m;
  }
  authorize(
    d: Definition,
    model: string,
    actor: string | Principal,
    action: 'read' | 'create' | 'update' | 'delete',
  ) {
    const role = d.roles.find((r) => r.id === roleOf(actor));
    assert(
      role?.permissions.some((p) => p.model === model && p[action]),
      'Your role does not have permission for this action.',
      403,
    );
  }
  /**
   * The record filter of a person whose role sees only some records of a model, or null for every
   * record. Internal callers (a role name, automations) are not limited.
   */
  rowScope(d: Definition, model: string, actor: string | Principal) {
    if (typeof actor === 'string' || actor.automation) return null;
    const scope = d.roles
      .find((r) => r.id === actor.role)
      ?.permissions.find((p) => p.model === model)?.scope;
    if (!scope) return null;
    return {
      field: scope.field,
      value: (scope.match === 'user' ? actor.userId : actor.branch) || null,
    };
  }
  canSee(d: Definition, model: string, actor: string | Principal, values: Record<string, unknown>) {
    const scope = this.rowScope(d, model, actor);
    return !scope || (scope.value !== null && values[scope.field] === scope.value);
  }
  /**
   * Fields a person's role may not see (hidden) or change (hidden and read-only). Internal callers
   * (a role name, automations) see and change every field.
   */
  fieldRules(d: Definition, model: string, actor: string | Principal) {
    const none = { hidden: new Set<string>(), locked: new Set<string>() };
    if (typeof actor === 'string' || actor.automation) return none;
    const rules = d.roles
      .find((r) => r.id === actor.role)
      ?.permissions.find((p) => p.model === model)?.fields;
    for (const [id, rule] of Object.entries(rules ?? {})) {
      none.locked.add(id);
      if (rule === 'hidden') none.hidden.add(id);
    }
    return none;
  }
  /** The record as a person may see it: hidden fields are left out. */
  redact(d: Definition, model: string, actor: string | Principal, row: RecordRow): RecordRow {
    const { hidden } = this.fieldRules(d, model, actor);
    if (!hidden.size) return row;
    return {
      ...row,
      values: Object.fromEntries(Object.entries(row.values).filter(([id]) => !hidden.has(id))),
    };
  }
  /** Refuses input that changes a field the person's role may not change. */
  checkFieldWrites(
    d: Definition,
    m: Model,
    actor: string | Principal,
    values: Record<string, unknown>,
    current: Record<string, unknown> = {},
  ) {
    const { locked } = this.fieldRules(d, m.id, actor);
    const plain = (v: unknown) =>
      JSON.stringify(v === '' || (Array.isArray(v) && !v.length) ? null : (v ?? null));
    for (const id of locked)
      assert(
        !Object.hasOwn(values, id) || plain(values[id]) === plain(current[id]),
        `Your role cannot change ${m.fields.find((f) => f.id === id)?.name ?? id}.`,
        403,
      );
  }
  /** SQL condition for queries over `records`; a person without a branch sees nothing. */
  scopeSql(d: Definition, model: string, actor: string | Principal) {
    const scope = this.rowScope(d, model, actor);
    if (!scope) return { sql: '', args: [] as string[] };
    if (scope.value === null) return { sql: ' AND 0', args: [] as string[] };
    return { sql: ' AND json_extract(payload,?)=?', args: ['$.' + scope.field, scope.value] };
  }
  /** One record for a person: hidden records answer 404 exactly like missing ones. */
  read(
    app: string,
    model: string,
    id: string,
    actor: string | Principal,
    d: Definition = this.definition(app),
  ): RecordRow {
    this.authorize(d, model, actor, 'read');
    const row = this.get(app, model, id);
    assert(this.canSee(d, model, actor, row.values), 'Record not found.', 404);
    return this.redact(d, model, actor, row);
  }
  rawList(app: string, model: string): RecordRow[] {
    return this.tenant(app)
      .prepare('SELECT * FROM records WHERE app = ? AND model = ? ORDER BY created DESC, id')
      .all(app, model)
      .map((row) => this.decode(row));
  }
  decode(row: any): RecordRow {
    return {
      id: row.id,
      model: row.model,
      values: JSON.parse(row.payload),
      revision: row.revision,
      createdAt: row.created,
      updatedAt: row.updated,
    };
  }
  get(app: string, model: string, id: string): RecordRow {
    const row = this.tenant(app)
      .prepare('SELECT * FROM records WHERE app = ? AND model = ? AND id = ?')
      .get(app, model, id);
    assert(row, 'Record not found.', 404);
    return this.decode(row);
  }
  list(app: string, model: string, actor: string | Principal): RecordRow[] {
    const d = this.definition(app);
    this.model(d, model);
    this.authorize(d, model, actor, 'read');
    return this.rawList(app, model)
      .filter((row) => this.canSee(d, model, actor, row.values))
      .map((row) => this.redact(d, model, actor, row));
  }
  validate(d: Definition, m: Model, values: Record<string, unknown>, id?: string) {
    assert(
      values && typeof values === 'object' && !Array.isArray(values),
      'Field values must be an object.',
    );
    assert(
      Object.keys(values).every((key) => m.fields.some((f) => f.id === key)),
      'Record contains an unknown field.',
    );
    checkRecordRules(m, values);
    for (const keys of m.uniqueTogether || []) {
      if (keys.some((k) => values[k] === undefined || values[k] === null || values[k] === ''))
        continue;
      const match = this.tenant(d.id)
        .prepare(
          'SELECT id FROM records WHERE app=? AND model=? AND id!=? AND ' +
            keys.map(() => 'json_extract(payload,?)=?').join(' AND ') +
            ' LIMIT 1',
        )
        .get(
          d.id,
          m.id,
          id ?? '',
          ...keys.flatMap((k) => [
            '$.' + k,
            typeof values[k] === 'boolean' ? Number(values[k]) : (values[k] as string | number),
          ]),
        );
      assert(
        !match,
        `${m.name}: ${keys.map((k) => m.fields.find((f) => f.id === k)!.name).join(' + ')} must be unique.`,
        409,
      );
    }
    for (const f of m.fields) {
      const v = values[f.id];
      const empty =
        v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);
      assert(
        !f.required || (f.showWhen && !matches(f.showWhen, values[f.showWhen.field])) || !empty,
        `${f.name} is required.`,
      );
      if (empty) continue;
      assert(validators[f.type](v, f), `${f.name} must be a valid ${f.type}.`);
      if (f.type === 'user') {
        let member: Record<string, unknown> | undefined;
        try {
          member = this.control()
            .prepare(
              'SELECT 1 AS ok FROM memberships WHERE app=? AND user=? UNION SELECT 1 FROM users WHERE id=? AND studio_admin=1 AND enabled=1',
            )
            .get(d.id, v as string, v as string);
        } catch {
          member = undefined;
        }
        assert(member, `${f.name} must be a member of this application.`);
      }
      if (f.type === 'file' || f.type === 'image' || f.type === 'signature') {
        let file: Record<string, unknown> | undefined;
        try {
          file = this.tenant(d.id)
            .prepare('SELECT mime FROM attachments WHERE app=? AND model=? AND record=? AND id=?')
            .get(d.id, m.id, id ?? '', v as string);
        } catch {
          file = undefined;
        }
        assert(file, `${f.name}: attach the file to this saved record first.`);
        assert(
          f.type === 'file' || String(file.mime).startsWith('image/'),
          `${f.name} must be a PNG, JPEG, GIF or WebP image.`,
        );
        assert(f.type !== 'signature' || file.mime === 'image/png', `${f.name} must be a PNG.`);
      }
      if (typeof v === 'number') {
        assert(
          f.minimum === undefined || v >= f.minimum,
          `${f.name} must be at least ${f.minimum}.`,
        );
        assert(
          f.maximum === undefined || v <= f.maximum,
          `${f.name} must be at most ${f.maximum}.`,
        );
      }
      if (f.type === 'relation')
        assert(
          this.tenant(d.id)
            .prepare('SELECT 1 FROM records WHERE app = ? AND model = ? AND id = ?')
            .get(d.id, f.relation!, v as string),
          `${f.name}: related record does not exist.`,
        );
      if (f.unique) {
        const match = this.tenant(d.id)
          .prepare(
            'SELECT id FROM records WHERE app = ? AND model = ? AND json_extract(payload, ?) = ? AND id != ? LIMIT 1',
          )
          .get(
            d.id,
            m.id,
            `$.${f.id}`,
            typeof v === 'boolean' ? Number(v) : (v as string | number),
            id ?? '',
          );
        assert(!match, `${f.name} must be unique.`, 409);
      }
    }
  }
  create(
    app: string,
    model: string,
    values: Record<string, unknown>,
    actor: string | Principal,
    seed = false,
  ): RecordRow {
    return this.transaction(() => {
      assert(
        values && typeof values === 'object' && !Array.isArray(values),
        'Field values must be an object.',
      );
      const d = this.definition(app);
      const m = this.model(d, model);
      this.authorize(d, model, actor, 'create');
      this.checkLimit?.(app, 'records');
      rejectComputedInput(m, values);
      this.checkFieldWrites(d, m, actor, values);
      let data = structuredClone(values);
      applyDefaults(m, data, actor);
      for (const w of d.workflows.filter((w) => w.enabled && w.model === model)) {
        assert(
          seed ||
            data[w.field] === undefined ||
            data[w.field] === '' ||
            data[w.field] === w.initial,
          `New ${m.name} records must start in ${w.initial}.`,
        );
        data[w.field] = seed && data[w.field] ? data[w.field] : w.initial;
      }
      const scope = this.rowScope(d, model, actor);
      if (scope?.value && [undefined, null, ''].includes(data[scope.field] as any))
        data[scope.field] = scope.value; // A limited person's new record is their own.
      checkReferenceLocks(this, d, m, data);
      data = calculateRecord(this, d, m, data);
      this.validate(d, m, data);
      assert(
        this.canSee(d, model, actor, data),
        'You can only create records that stay within your access.',
        403,
      );
      const id = randomUUID(),
        at = new Date().toISOString();
      this.tenant(app)
        .prepare('INSERT INTO records VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(app, model, id, JSON.stringify(data), 1, at, at);
      this.audit(app, actor, 'record.created', model, id, { fields: Object.keys(data) });
      const row = this.get(app, model, id);
      refreshRollups(this, d, model, null, row, actor);
      this.onEvent?.(app, model, row, 'created', actor);
      return this.redact(d, model, actor, this.get(app, model, id));
    });
  }
  update(
    app: string,
    model: string,
    id: string,
    values: Record<string, unknown>,
    expected: number,
    actor: string | Principal,
  ): RecordRow {
    assert(
      values && typeof values === 'object' && !Array.isArray(values),
      'Field values must be an object.',
    );
    return this.mutate(app, model, id, expected, actor, (row, d) => {
      rejectComputedInput(this.model(d, model), values);
      this.checkFieldWrites(d, this.model(d, model), actor, values, row.values);
      for (const w of d.workflows.filter((w) => w.enabled && w.model === model))
        assert(
          values[w.field] === undefined || values[w.field] === row.values[w.field],
          'Use a workflow transition to change the state.',
        );
      return {
        values: { ...row.values, ...values },
        event: 'record.updated',
        detail: { fields: Object.keys(values) },
      };
    });
  }
  mutate(
    app: string,
    model: string,
    id: string,
    expected: number,
    actor: string | Principal,
    mutation: (
      row: RecordRow,
      d: Definition,
    ) => { values: Record<string, unknown>; event: string; detail: unknown },
    allowStateTransition = false,
  ): RecordRow {
    return this.transaction(() => {
      const d = this.definition(app);
      const m = this.model(d, model);
      this.authorize(d, model, actor, 'update');
      const row = this.get(app, model, id);
      assert(this.canSee(d, model, actor, row.values), 'Record not found.', 404);
      assert(
        row.revision === expected,
        'This record was updated elsewhere. Refresh and try again.',
        409,
      );
      checkRecordLock(this, d, m, row.values, allowStateTransition);
      const result = mutation(row, d);
      checkReferenceLocks(this, d, m, result.values);
      result.values = calculateRecord(this, d, m, result.values, id);
      this.validate(d, m, result.values, id);
      assert(
        this.canSee(d, model, actor, result.values),
        'This change would move the record outside your access.',
        403,
      );
      this.tenant(app)
        .prepare(
          'UPDATE records SET payload = ?, revision = revision + 1, updated = ? WHERE app = ? AND model = ? AND id = ?',
        )
        .run(JSON.stringify(result.values), new Date().toISOString(), app, model, id);
      if (typeof actor !== 'string' && actor.automation && actor.origin)
        this.tenant(app)
          .prepare(
            'INSERT INTO record_origins VALUES (?,?,?,?,?) ON CONFLICT(app,model,record) DO UPDATE SET origin=excluded.origin,revision=excluded.revision',
          )
          .run(app, model, id, actor.origin, row.revision + 1);
      else
        this.tenant(app)
          .prepare('DELETE FROM record_origins WHERE app=? AND model=? AND record=?')
          .run(app, model, id);
      this.audit(app, actor, result.event, model, id, result.detail);
      const updated = this.get(app, model, id);
      refreshRollups(this, d, model, row, updated, actor);
      this.onEvent?.(
        app,
        model,
        updated,
        result.event === 'workflow.transition' ? 'transition' : 'updated',
        actor,
      );
      return this.redact(d, model, actor, this.get(app, model, id));
    });
  }
  delete(app: string, model: string, id: string, expected: number, actor: string | Principal) {
    this.transaction(() => {
      const d = this.definition(app);
      const target = this.model(d, model);
      this.authorize(d, model, actor, 'delete');
      const row = this.get(app, model, id);
      assert(this.canSee(d, model, actor, row.values), 'Record not found.', 404);
      assert(row.revision === expected, 'Record changed. Refresh first.', 409);
      checkRecordLock(this, d, target, row.values);
      for (const m of d.models)
        for (const f of m.fields.filter((f) => f.type === 'relation' && f.relation === model))
          assert(
            !this.tenant(app)
              .prepare(
                'SELECT 1 FROM records WHERE app = ? AND model = ? AND json_extract(payload, ?) = ? LIMIT 1',
              )
              .get(app, m.id, `$.${f.id}`, id),
            `This record is used by ${m.name}. Remove that reference first.`,
            409,
          );
      this.tenant(app)
        .prepare('DELETE FROM records WHERE app = ? AND model = ? AND id = ?')
        .run(app, model, id);
      this.audit(app, actor, 'record.deleted', model, id, { revision: row.revision });
      refreshRollups(this, d, model, row, null, actor);
      this.onEvent?.(app, model, row, 'deleted', actor);
    });
  }
}

export type AuditRow = {
  id: number;
  app: string;
  actor: string;
  event: string;
  model: string | null;
  record: string | null;
  detail: string;
  at: string;
};
