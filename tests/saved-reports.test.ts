import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/store.ts';
import { Auth } from '../src/auth.ts';
import type { Principal } from '../src/auth.ts';
import { businessPack } from '../src/business-packs.ts';
import { validateDefinition } from '../src/definition.ts';
import { setupExperience } from '../src/experience-api.ts';
import { SavedReports, nextRun, reportParams } from '../src/saved-reports.ts';

async function realty(now = () => new Date(2026, 11, 9, 10, 0).getTime()) {
  const s = new Store(),
    auth = new Auth(s);
  setupExperience(s);
  const d = businessPack('real_estate', 'Skyline Realty');
  validateDefinition(d);
  s.addApp(d);
  const person = async (name: string, role: string) => {
    const id = await auth.createUser(
      { name, email: name.toLowerCase() + '@example.test', password: 'Saved report password 1!' },
      false,
    );
    auth.assign(d.id, id, role);
    return { role, userId: id } as Principal;
  };
  const admin = await person('Admin', 'admin'),
    asha = await person('Asha', 'sales_executive'),
    ravi = await person('Ravi', 'sales_executive');
  const lead = (actor: Principal, name: string) =>
    s.create(
      d.id,
      'leads',
      { name, phone: '+919800000001', source: 'Walk-in', configuration: '2 BHK' },
      actor,
    );
  return { s, d, auth, admin, asha, ravi, lead, reports: new SavedReports(s, auth, now) };
}
const bySource = { measure: 'count', group: 'source' };

test('schedules move to the next day, weekday or month day at the chosen hour', () => {
  const at = new Date(2026, 11, 9, 10, 30).getTime(); // Wednesday 9 Dec 2026, 10:30
  assert.equal(new Date(nextRun({ every: 'day', hour: 9, to: 'me' }, at)).getDate(), 10);
  assert.equal(new Date(nextRun({ every: 'day', hour: 18, to: 'me' }, at)).getHours(), 18);
  const monday = new Date(nextRun({ every: 'week', hour: 9, weekday: 1, to: 'me' }, at));
  assert.deepEqual([monday.getDate(), monday.getDay(), monday.getHours()], [14, 1, 9]);
  const first = new Date(nextRun({ every: 'month', hour: 8, day: 1, to: 'me' }, at));
  assert.deepEqual([first.getFullYear(), first.getMonth(), first.getDate()], [2027, 0, 1]);
});

test('named date ranges move with the calendar', () => {
  const p = reportParams(
    { measure: 'sum:budget', group: 'source', dateField: 'next_follow_up', range: 'last-month' },
    new Date(2026, 0, 15),
  );
  assert.equal(p.get('metric'), 'sum');
  assert.equal(p.get('field'), 'budget');
  assert.equal(p.get('rangeFrom'), '2025-12-01');
  assert.equal(p.get('rangeTo'), '2026-01-01');
  const custom = reportParams(
    { dateField: 'next_follow_up', range: 'custom', from: '2026-01-01', to: '2026-01-31' },
    new Date(),
  );
  assert.equal(custom.get('rangeTo'), '2026-02-01');
});

test('saved reports are private unless shared, and only owners or admins change them', async (t) => {
  const { s, d, admin, asha, ravi, reports } = await realty();
  t.after(() => s.close());
  const mine = reports.save(d.id, asha, { name: 'My sources', model: 'leads', settings: bySource });
  assert.deepEqual(
    reports.list(d.id, ravi).map((r) => r.name),
    [],
  );
  reports.save(d.id, asha, { ...mine, shared: true }, mine.id);
  assert.deepEqual(
    reports.list(d.id, ravi).map((r) => r.name),
    ['My sources'],
  );
  assert.throws(
    () => reports.save(d.id, ravi, { ...mine, name: 'Taken' }, mine.id),
    (e: any) => e.status === 403,
  );
  assert.throws(
    () => reports.remove(d.id, ravi, mine.id),
    (e: any) => e.status === 403,
  );
  reports.remove(d.id, admin, mine.id);
  assert.equal(reports.list(d.id, asha).length, 0);
  assert.throws(
    () => reports.save(d.id, asha, { name: 'Bad', model: 'leads', settings: { group: 'nope' } }),
    /Unknown grouping field/,
  );
  assert.throws(
    () =>
      reports.save(d.id, asha, {
        name: 'Team',
        model: 'leads',
        settings: bySource,
        schedule: { every: 'week', hour: 9, weekday: 1, to: 'role:sales_executive' },
      }),
    /Only administrators/,
  );
});

test('a scheduled report goes to each recipient with their own figures', async (t) => {
  let now = new Date(2026, 11, 9, 10, 0).getTime();
  const { s, d, admin, asha, ravi, lead, reports } = await realty(() => now);
  t.after(() => s.close());
  lead(asha, 'Asha lead 1');
  lead(asha, 'Asha lead 2');
  lead(ravi, 'Ravi lead');
  const r = reports.save(d.id, admin, {
    name: 'Weekly sources',
    model: 'leads',
    settings: bySource,
    chart: 'donut',
    schedule: { every: 'day', hour: 9, to: 'role:sales_executive' },
  });
  assert.equal(new Date(r.next!).getDate(), 10);
  await reports.runDue();
  assert.equal(reports.runs(d.id, asha, r.id).length, 0, 'not due yet');
  now = new Date(2026, 11, 10, 9, 1).getTime();
  await reports.runDue();
  const ashaRuns = reports.runs(d.id, asha, r.id) as any[],
    raviRuns = reports.runs(d.id, ravi, r.id) as any[];
  assert.equal(ashaRuns.length, 1);
  assert.equal(raviRuns.length, 1);
  const tenant = s.tenant(d.id);
  const rowsOf = (id: string) =>
    JSON.parse(
      String((tenant.prepare('SELECT rows FROM report_runs WHERE id=?').get(id) as any).rows),
    );
  assert.equal(rowsOf(ashaRuns[0].id)[0].value, 2, 'Asha sees her two leads');
  assert.equal(rowsOf(raviRuns[0].id)[0].value, 1, 'Ravi sees his one lead');
  const mails = tenant
    .prepare(
      "SELECT to_address,subject,body FROM email_outbox WHERE job LIKE 'report:%' ORDER BY to_address",
    )
    .all() as any[];
  assert.deepEqual(
    mails.map((m) => m.to_address),
    ['asha@example.test', 'ravi@example.test'],
  );
  assert.match(mails[0].body, /Walk-in: 2/);
  assert.match(mails[0].subject, /Weekly sources/);
  // The Excel copy is a ZIP workbook, and only its recipient can download it.
  const xlsx = (
    tenant.prepare('SELECT xlsx FROM report_runs WHERE id=?').get(ashaRuns[0].id) as any
  ).xlsx as Uint8Array;
  assert.deepEqual([...xlsx.slice(0, 2)], [0x50, 0x4b]);
  const res: any = { writeHead() {}, end() {} };
  await assert.rejects(
    reports.handle(
      d.id,
      ravi,
      'report-runs',
      ashaRuns[0].id,
      undefined,
      { method: 'GET' } as any,
      res,
    ),
    (e: any) => e.status === 404,
  );
  assert.equal(new Date(reports.list(d.id, admin)[0].next!).getDate(), 11);
});
