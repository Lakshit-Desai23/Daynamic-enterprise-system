import type { IncomingMessage, ServerResponse } from 'node:http';
import { randomUUID } from 'node:crypto';
import type { Store } from './store.ts';
import type { Auth, Principal } from './auth.ts';
import { report } from './data-tools.ts';
import { body, json } from './http.ts';
import { assert } from './errors.ts';

/** Report settings as the report builder's form holds them. */
export type ReportSettings = Record<string, string>;
export type Schedule = {
  every: 'day' | 'week' | 'month';
  hour: number;
  weekday?: number;
  day?: number;
  to: string;
};
const settingKeys = [
  'measure',
  'group',
  'period',
  'filterField',
  'filterValue',
  'dateField',
  'range',
  'from',
  'to',
  'order',
];
const ranges = [
  '',
  'this-month',
  'last-month',
  'last-3-months',
  'this-year',
  'last-year',
  'custom',
];
const charts = ['hbar', 'bar', 'line', 'donut', 'table'];
const pad = (n: number) => String(n).padStart(2, '0');
const day = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** [from, to) of a named date range, as YYYY-MM-DD, in the server's local time. */
export function rangeDates(range: string, now: Date) {
  const y = now.getFullYear(),
    m = now.getMonth();
  if (range === 'this-month') return [day(new Date(y, m, 1)), day(new Date(y, m + 1, 1))];
  if (range === 'last-month') return [day(new Date(y, m - 1, 1)), day(new Date(y, m, 1))];
  if (range === 'last-3-months') return [day(new Date(y, m - 2, 1)), day(new Date(y, m + 1, 1))];
  if (range === 'this-year') return [day(new Date(y, 0, 1)), day(new Date(y + 1, 0, 1))];
  if (range === 'last-year') return [day(new Date(y - 1, 0, 1)), day(new Date(y, 0, 1))];
  return null;
}
/** The query a saved report runs today: named ranges move with the calendar. */
export function reportParams(settings: ReportSettings, now: Date) {
  const p = new URLSearchParams(),
    [metric, field] = (settings.measure || 'count').split(':');
  p.set('metric', metric);
  if (field) p.set('field', field);
  if (settings.group) p.set('group', settings.group);
  if (settings.group && settings.period) p.set('period', settings.period);
  if (settings.filterField) {
    p.set('filterField', settings.filterField);
    p.set('filterValue', settings.filterValue ?? '');
  }
  if (settings.dateField) {
    let span: string[] | null = rangeDates(settings.range || '', now);
    if (settings.range === 'custom' && settings.from && settings.to) {
      const to = new Date(settings.to + 'T00:00');
      to.setDate(to.getDate() + 1);
      span = [settings.from, day(to)];
    }
    if (span) {
      p.set('rangeField', settings.dateField);
      p.set('rangeFrom', span[0]);
      p.set('rangeTo', span[1]);
    }
  }
  if (settings.order) p.set('order', settings.order);
  return p;
}
/** The next time a schedule is due after a moment, in the server's local time. */
export function nextRun(schedule: Schedule, after: number) {
  const next = new Date(after);
  next.setMinutes(0, 0, 0);
  next.setHours(schedule.hour);
  if (schedule.every === 'month') next.setDate(schedule.day!);
  // Step a day (or a month) at a time until the time is in the future on a matching day.
  for (let i = 0; i < 400; i++) {
    const matches =
      schedule.every === 'day' ||
      (schedule.every === 'week' && next.getDay() === schedule.weekday) ||
      (schedule.every === 'month' && next.getDate() === schedule.day);
    if (matches && next.getTime() > after) return next.getTime();
    if (schedule.every === 'month') {
      next.setDate(1);
      next.setMonth(next.getMonth() + 1);
      next.setDate(schedule.day!);
    } else next.setDate(next.getDate() + 1);
  }
  throw new Error('No next run for this schedule.');
}
/** A group label as people read it, for e-mails and Excel copies. */
function readableLabel(label: string, period: string, names: Map<string, string>) {
  if (label === '(empty)') return 'Not set';
  const months = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');
  let match;
  if (period === 'month' && (match = /^(\d{4})-(\d{2})$/.exec(label)))
    return `${months[Number(match[2]) - 1]} ${match[1]}`;
  if (period === 'quarter' && (match = /^(\d{4})-(Q\d)$/.exec(label)))
    return `${match[2]} ${match[1]}`;
  if (period === 'week' && (match = /^(\d{4})-W(\d+)$/.exec(label)))
    return `Week ${match[2]}, ${match[1]}`;
  if ((match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(label)))
    return `${Number(match[3])} ${months[Number(match[2]) - 1]} ${match[1]}`;
  return names.get(label) ?? label;
}

/**
 * Saved reports: kept per person and optionally shared with everyone who can read the form.
 * A scheduled report runs every day, week or month for each recipient with that person's own
 * access, keeps an Excel copy, and puts an e-mail in the outbox.
 */
export class SavedReports {
  store: Store;
  auth: Auth;
  now: () => number;
  timer?: ReturnType<typeof setInterval>;
  constructor(store: Store, auth: Auth, now = () => Date.now()) {
    this.store = store;
    this.auth = auth;
    this.now = now;
    store.addTenantSchema(`CREATE TABLE IF NOT EXISTS saved_reports (id TEXT PRIMARY KEY,app TEXT NOT NULL,name TEXT NOT NULL,model TEXT NOT NULL,settings TEXT NOT NULL,chart TEXT NOT NULL,owner TEXT NOT NULL,shared INTEGER NOT NULL DEFAULT 0,schedule TEXT,next INTEGER,created TEXT NOT NULL,updated TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS saved_reports_due ON saved_reports(next);
      CREATE TABLE IF NOT EXISTS report_runs (id TEXT PRIMARY KEY,app TEXT NOT NULL,report TEXT NOT NULL,recipient TEXT NOT NULL,at TEXT NOT NULL,name TEXT NOT NULL,rows TEXT NOT NULL,xlsx BLOB NOT NULL);
      CREATE INDEX IF NOT EXISTS report_runs_recent ON report_runs(app,report,recipient,at);
      CREATE TABLE IF NOT EXISTS email_outbox (id TEXT PRIMARY KEY,app TEXT NOT NULL,model TEXT NOT NULL,record TEXT,to_address TEXT NOT NULL,to_name TEXT,subject TEXT NOT NULL,body TEXT NOT NULL,status TEXT NOT NULL,job TEXT NOT NULL,step INTEGER NOT NULL,at TEXT NOT NULL,UNIQUE(job,step,to_address));
      CREATE INDEX IF NOT EXISTS email_outbox_recent ON email_outbox(app,at);`);
  }
  /** Checks for due reports every five minutes while the server runs. */
  start() {
    const tick = () => this.runDue().catch((e) => console.error('Scheduled reports:', e));
    this.timer = setInterval(tick, 5 * 60 * 1000);
    this.timer.unref?.();
    setTimeout(tick, 2000).unref?.();
  }
  stop() {
    clearInterval(this.timer);
  }
  /** A person's access to an app, as the server checks it; null when they no longer have any. */
  principalOf(app: string, userId: string): Principal | null {
    const row = this.store
      .control()
      .prepare(
        'SELECT u.studio_admin AS admin,m.role AS role FROM users u LEFT JOIN memberships m ON m.user=u.id AND m.app=? WHERE u.id=? AND u.enabled=1',
      )
      .get(app, userId) as { admin: number; role: string | null } | undefined;
    const role = row?.role || (row?.admin ? 'admin' : null);
    if (!role || !this.store.definition(app).roles.some((r) => r.id === role)) return null;
    const branch = this.auth.branchOf(app, userId);
    return { role, userId, ...(branch ? { branch } : {}) };
  }
  row(app: string, id: string) {
    const r = this.store
      .tenant(app)
      .prepare('SELECT * FROM saved_reports WHERE app=? AND id=?')
      .get(app, id) as any;
    assert(r, 'Saved report not found.', 404);
    return r;
  }
  view(r: any) {
    return {
      id: r.id,
      name: r.name,
      model: r.model,
      settings: JSON.parse(r.settings),
      chart: r.chart,
      owner: r.owner,
      shared: !!r.shared,
      schedule: r.schedule ? JSON.parse(r.schedule) : null,
      next: r.next ? new Date(r.next).toISOString() : null,
      updated: r.updated,
    };
  }
  canRead(app: string, principal: Principal, model: string) {
    return !!this.store
      .definition(app)
      .roles.find((r) => r.id === principal.role)
      ?.permissions.some((p) => p.model === model && p.read);
  }
  /** The person's own reports and the shared ones on forms they can read. */
  list(app: string, principal: Principal) {
    return (
      this.store
        .tenant(app)
        .prepare(
          'SELECT * FROM saved_reports WHERE app=? AND (owner=? OR shared=1) ORDER BY lower(name)',
        )
        .all(app, principal.userId) as any[]
    )
      .filter((r) => this.canRead(app, principal, r.model))
      .map((r) => this.view(r));
  }
  validate(app: string, principal: Principal, data: any) {
    const d = this.store.definition(app);
    assert(
      typeof data.name === 'string' &&
        data.name.trim().length >= 1 &&
        data.name.trim().length <= 80,
      'Give the report a name of up to 80 characters.',
    );
    assert(
      typeof data.model === 'string' && d.models.some((m) => m.id === data.model),
      'Choose a form for the report.',
    );
    assert(this.canRead(app, principal, data.model), 'You cannot read this form.', 403);
    const raw = data.settings && typeof data.settings === 'object' ? data.settings : {},
      settings: ReportSettings = {};
    for (const key of settingKeys) {
      const value = raw[key];
      if (value === undefined || value === null || value === '') continue;
      assert(typeof value === 'string' && value.length <= 200, 'Invalid report settings.');
      settings[key] = value;
    }
    assert(ranges.includes(settings.range || ''), 'Unknown date range.');
    for (const key of ['from', 'to'])
      assert(!settings[key] || /^\d{4}-\d{2}-\d{2}$/.test(settings[key]), 'Invalid date.');
    assert(charts.includes(data.chart || 'hbar'), 'Unknown chart type.');
    // Running it once checks the fields, the measure and the person's access.
    report(this.store, app, data.model, principal, reportParams(settings, new Date(this.now())));
    let schedule: Schedule | null = null;
    if (data.schedule) {
      const s = data.schedule;
      assert(['day', 'week', 'month'].includes(s.every), 'Choose how often to send the report.');
      assert(Number.isInteger(s.hour) && s.hour >= 0 && s.hour <= 23, 'Choose an hour of the day.');
      assert(
        s.every !== 'week' || (Number.isInteger(s.weekday) && s.weekday >= 0 && s.weekday <= 6),
        'Choose a day of the week.',
      );
      assert(
        s.every !== 'month' || (Number.isInteger(s.day) && s.day >= 1 && s.day <= 28),
        'Choose a day of the month from 1 to 28.',
      );
      const to = typeof s.to === 'string' ? s.to : 'me';
      if (to !== 'me') {
        // Sending to a whole role is for administrators.
        assert(principal.role === 'admin', 'Only administrators can send reports to a role.', 403);
        const role = d.roles.find((r) => 'role:' + r.id === to);
        assert(role, 'Choose who receives the report.');
        assert(
          role.permissions.some((p) => p.model === data.model && p.read),
          'That role cannot read this form.',
        );
      }
      schedule = {
        every: s.every,
        hour: s.hour,
        ...(s.every === 'week' ? { weekday: s.weekday } : {}),
        ...(s.every === 'month' ? { day: s.day } : {}),
        to,
      };
    }
    return {
      name: data.name.trim(),
      model: data.model as string,
      settings,
      chart: (data.chart || 'hbar') as string,
      shared: !!data.shared,
      schedule,
    };
  }
  save(app: string, principal: Principal, data: any, id?: string) {
    const v = this.validate(app, principal, data),
      at = new Date(this.now()).toISOString(),
      next = v.schedule ? nextRun(v.schedule, this.now()) : null;
    if (id) {
      const r = this.row(app, id);
      assert(
        r.owner === principal.userId || principal.role === 'admin',
        'Only its owner or an administrator can change this report.',
        403,
      );
      this.store
        .tenant(app)
        .prepare(
          'UPDATE saved_reports SET name=?,model=?,settings=?,chart=?,shared=?,schedule=?,next=?,updated=? WHERE app=? AND id=?',
        )
        .run(
          v.name,
          v.model,
          JSON.stringify(v.settings),
          v.chart,
          v.shared ? 1 : 0,
          v.schedule ? JSON.stringify(v.schedule) : null,
          next,
          at,
          app,
          id,
        );
      return this.view(this.row(app, id));
    }
    const count = Number(
      (
        this.store
          .tenant(app)
          .prepare('SELECT COUNT(*) AS n FROM saved_reports WHERE app=? AND owner=?')
          .get(app, principal.userId) as any
      ).n,
    );
    assert(count < 100, 'You can keep up to 100 saved reports.');
    const newId = randomUUID();
    this.store
      .tenant(app)
      .prepare('INSERT INTO saved_reports VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
      .run(
        newId,
        app,
        v.name,
        v.model,
        JSON.stringify(v.settings),
        v.chart,
        principal.userId,
        v.shared ? 1 : 0,
        v.schedule ? JSON.stringify(v.schedule) : null,
        next,
        at,
        at,
      );
    return this.view(this.row(app, newId));
  }
  remove(app: string, principal: Principal, id: string) {
    const r = this.row(app, id);
    assert(
      r.owner === principal.userId || principal.role === 'admin',
      'Only its owner or an administrator can delete this report.',
      403,
    );
    this.store.transaction(() => {
      this.store
        .tenant(app)
        .prepare('DELETE FROM report_runs WHERE app=? AND report=?')
        .run(app, id);
      this.store.tenant(app).prepare('DELETE FROM saved_reports WHERE app=? AND id=?').run(app, id);
    });
  }
  /** The people a report goes to: its owner, or everyone with the chosen role. */
  recipients(app: string, r: any): { id: string; email: string; name: string }[] {
    const schedule: Schedule = JSON.parse(r.schedule);
    const rows =
      schedule.to === 'me'
        ? this.store
            .control()
            .prepare('SELECT id,email,name FROM users WHERE id=? AND enabled=1')
            .all(r.owner)
        : this.store
            .control()
            .prepare(
              "SELECT DISTINCT u.id,u.email,u.name FROM users u LEFT JOIN memberships m ON m.user=u.id AND m.app=? WHERE u.enabled=1 AND (m.role=? OR (u.studio_admin=1 AND m.role IS NULL AND ?='admin')) ORDER BY lower(u.email)",
            )
            .all(app, schedule.to.slice(5), schedule.to.slice(5));
    return rows.map((u: any) => ({
      id: String(u.id),
      email: String(u.email),
      name: String(u.name),
    }));
  }
  /** Names for people and related records, so labels read as names rather than ids. */
  names(app: string, model: string, group: string) {
    const names = new Map<string, string>(),
      d = this.store.definition(app),
      f = d.models.find((m) => m.id === model)?.fields.find((x) => x.id === group);
    if (f?.type === 'user')
      for (const u of this.store.control().prepare('SELECT id,name FROM users').all() as any[])
        names.set(String(u.id), String(u.name));
    if (f?.type === 'relation') {
      const target = d.models.find((m) => m.id === f.relation);
      if (target)
        for (const r of this.store
          .tenant(app)
          .prepare('SELECT id,payload FROM records WHERE app=? AND model=?')
          .all(app, target.id) as any[])
          names.set(String(r.id), String(JSON.parse(r.payload)[target.fields[0].id] ?? r.id));
    }
    if (f?.type === 'boolean') {
      names.set('1', 'Yes');
      names.set('0', 'No');
    }
    return names;
  }
  /** Runs a report for each recipient now: an Excel copy and an e-mail in the outbox each. */
  async send(app: string, id: string) {
    const r = this.row(app, id),
      d = this.store.definition(app),
      settings: ReportSettings = JSON.parse(r.settings),
      m = d.models.find((x) => x.id === r.model),
      now = new Date(this.now()),
      at = now.toISOString(),
      { xlsx } = await import(new URL('../public/xlsx.js', import.meta.url).href),
      names = this.names(app, r.model, settings.group || ''),
      [metric, field] = (settings.measure || 'count').split(':'),
      measure =
        metric === 'count'
          ? 'Number of records'
          : `${{ sum: 'Total', avg: 'Average', min: 'Lowest', max: 'Highest' }[metric]} ${m?.fields.find((f) => f.id === field)?.name.toLowerCase() || field}`,
      groupName = m?.fields.find((f) => f.id === settings.group)?.name || 'Group';
    let sent = 0;
    for (const person of this.recipients(app, r)) {
      const principal = this.principalOf(app, person.id);
      if (!principal || !this.canRead(app, principal, r.model)) continue;
      // Each person gets the figures their own access allows; a field they cannot see skips them.
      let figures: any[];
      try {
        figures = report(this.store, app, r.model, principal, reportParams(settings, now)) as any[];
      } catch {
        continue;
      }
      const rows = figures.map((x) => ({
        label: readableLabel(String(x.label), settings.period || '', names),
        value: Math.round(Number(x.value || 0) * 100) / 100,
        records: Number(x.records || 0),
      }));
      const blob = xlsx([
          {
            name: 'Report',
            rows: [
              [groupName, measure, ...(metric === 'count' ? [] : ['Records'])],
              ...rows.map((x) => [x.label, x.value, ...(metric === 'count' ? [] : [x.records])]),
            ],
          },
        ]),
        file = new Uint8Array(await blob.arrayBuffer()),
        run = randomUUID(),
        date = now.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }),
        lines = rows
          .slice(0, 25)
          .map((x) => `  ${x.label}: ${x.value.toLocaleString('en-IN')}`)
          .join('\n'),
        message = `${r.name} — ${d.name}\n${measure}${settings.group ? ' by ' + groupName.toLowerCase() : ''}, ${date}\n\n${lines || '  No records match this report.'}${rows.length > 25 ? `\n  …and ${rows.length - 25} more groups` : ''}\n\nThe Excel copy is in ${d.name}: Reports → ${r.name} → Sent copies.`;
      this.store.transaction(() => {
        this.store
          .tenant(app)
          .prepare('INSERT INTO report_runs VALUES (?,?,?,?,?,?,?,?)')
          .run(run, app, r.id, person.id, at, r.name, JSON.stringify(rows), file);
        this.store
          .tenant(app)
          .prepare('INSERT OR IGNORE INTO email_outbox VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
          .run(
            randomUUID(),
            app,
            r.model,
            null,
            person.email.toLowerCase(),
            person.name,
            `${r.name} (${date})`,
            message,
            'test',
            'report:' + run,
            0,
            at,
          );
        // Only the latest 30 copies per person are kept.
        this.store
          .tenant(app)
          .prepare(
            'DELETE FROM report_runs WHERE app=? AND report=? AND recipient=? AND id NOT IN (SELECT id FROM report_runs WHERE app=? AND report=? AND recipient=? ORDER BY at DESC LIMIT 30)',
          )
          .run(app, r.id, person.id, app, r.id, person.id);
      });
      sent++;
    }
    return sent;
  }
  /** Sends every scheduled report that is due, then moves it to its next time. */
  async runDue() {
    const now = this.now();
    for (const app of this.store.apps().map((a) => a.id)) {
      const due = this.store
        .tenant(app)
        .prepare('SELECT * FROM saved_reports WHERE app=? AND next IS NOT NULL AND next<=?')
        .all(app, now) as any[];
      for (const r of due) {
        // Moved first, so a failing report is tried again at its next time, not every tick.
        this.store
          .tenant(app)
          .prepare('UPDATE saved_reports SET next=? WHERE app=? AND id=?')
          .run(nextRun(JSON.parse(r.schedule), now), app, r.id);
        try {
          await this.send(app, r.id);
        } catch (e) {
          console.error(`Scheduled report ${r.name} failed:`, e);
        }
      }
    }
  }
  runs(app: string, principal: Principal, id: string) {
    this.row(app, id);
    return this.store
      .tenant(app)
      .prepare(
        'SELECT id,at,name FROM report_runs WHERE app=? AND report=? AND recipient=? ORDER BY at DESC LIMIT 30',
      )
      .all(app, id, principal.userId);
  }
  /** Routes: saved-reports[/:id][/runs|/send] and report-runs/:id (an Excel copy). */
  async handle(
    app: string,
    principal: Principal,
    resource: string,
    id: string | undefined,
    action: string | undefined,
    req: IncomingMessage,
    res: ServerResponse,
  ) {
    if (resource === 'report-runs') {
      assert(id && req.method === 'GET', 'Endpoint not found.', 404);
      const run = this.store
        .tenant(app)
        .prepare('SELECT name,at,xlsx FROM report_runs WHERE app=? AND id=? AND recipient=?')
        .get(app, id, principal.userId) as any;
      assert(run, 'Report copy not found.', 404);
      const file = `${
        String(run.name)
          .replace(/[^\p{L}\p{N} _-]+/gu, '')
          .trim() || 'report'
      } ${String(run.at).slice(0, 10)}.xlsx`;
      res.writeHead(200, {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="report.xlsx"; filename*=UTF-8''${encodeURIComponent(file)}`,
      });
      res.end(Buffer.from(run.xlsx));
      return true;
    }
    if (resource !== 'saved-reports') return false;
    if (!id) {
      if (req.method === 'GET') return (json(res, this.list(app, principal)), true);
      assert(req.method === 'POST', 'Method not allowed.', 405);
      return (json(res, this.save(app, principal, await body(req)), 201), true);
    }
    if (action === 'runs' && req.method === 'GET')
      return (json(res, this.runs(app, principal, id)), true);
    if (action === 'send' && req.method === 'POST') {
      const r = this.row(app, id);
      assert(
        r.owner === principal.userId || principal.role === 'admin',
        'Only its owner or an administrator can send this report.',
        403,
      );
      assert(r.schedule, 'Choose who receives the report first.');
      return (json(res, { sent: await this.send(app, id) }), true);
    }
    assert(!action, 'Endpoint not found.', 404);
    if (req.method === 'PATCH')
      return (json(res, this.save(app, principal, await body(req), id)), true);
    if (req.method === 'DELETE') {
      this.remove(app, principal, id);
      return (json(res, { ok: true }), true);
    }
    assert(false, 'Method not allowed.', 405);
  }
}
