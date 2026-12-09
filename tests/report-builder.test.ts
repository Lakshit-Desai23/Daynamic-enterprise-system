import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/store.ts';
import { preset } from '../src/presets.ts';
import { report, reportRecords } from '../src/data-tools.ts';

const fixture = () => {
  const store = new Store(),
    d = preset();
  d.workflows = [];
  d.models
    .find((m) => m.id === 'leads')!
    .fields.push({ id: 'closed', name: 'Closed on', type: 'date', required: false } as any);
  store.addApp(d);
  for (const [name, value, stage, closed] of [
    ['A', 100, 'New', '2026-01-05'],
    ['B', 200, 'New', '2026-01-20'],
    ['C', 300, 'Won', '2026-02-02'],
    ['D', 400, 'Won', '2026-04-15'],
    ['E', 50, 'New', ''],
  ] as const)
    store.create(d.id, 'leads', { name, value, stage, ...(closed ? { closed } : {}) }, 'admin');
  return { store, d };
};
const run = (store: Store, app: string, params: Record<string, string>) =>
  report(store, app, 'leads', 'viewer', new URLSearchParams(params)) as any;
const drill = (store: Store, app: string, params: Record<string, string>) =>
  reportRecords(store, app, 'leads', 'viewer', new URLSearchParams(params));

test('reports group dates by month, quarter and year, in date order', (t) => {
  const { store, d } = fixture();
  t.after(() => store.close());
  const months = run(store, d.id, {
    metric: 'sum',
    field: 'value',
    group: 'closed',
    period: 'month',
  });
  assert.deepEqual(
    months.map((r: any) => [r.label, r.value, r.records]),
    [
      ['(empty)', 50, 1],
      ['2026-01', 300, 2],
      ['2026-02', 300, 1],
      ['2026-04', 400, 1],
    ],
  );
  const quarters = run(store, d.id, { group: 'closed', period: 'quarter' });
  assert.deepEqual(
    quarters.map((r: any) => [r.label, r.value]),
    [
      ['(empty)', 1],
      ['2026-Q1', 3],
      ['2026-Q2', 1],
    ],
  );
  assert.equal(run(store, d.id, { group: 'closed', period: 'year' })[1].label, '2026');
  assert.throws(() => run(store, d.id, { group: 'stage', period: 'month' }), /needs a date field/);
});

test('reports use the list filters and can sort by value', (t) => {
  const { store, d } = fixture();
  t.after(() => store.close());
  const ranged = run(store, d.id, {
    metric: 'sum',
    field: 'value',
    group: 'stage',
    rangeField: 'closed',
    rangeFrom: '2026-01-01',
    rangeTo: '2026-03-01',
    order: 'value',
  });
  assert.deepEqual(
    ranged.map((r: any) => [r.label, r.value]),
    [
      ['New', 300],
      ['Won', 300],
    ],
  );
  const won = run(store, d.id, { group: 'stage', filterField: 'stage', filterValue: 'Won' });
  assert.deepEqual(
    won.map((r: any) => r.label),
    ['Won'],
  );
  assert.throws(() => run(store, d.id, { order: 'random' }), /Unknown report order/);
});

test('a drill-down returns the records of one group', (t) => {
  const { store, d } = fixture();
  t.after(() => store.close());
  const jan = drill(store, d.id, { group: 'closed', period: 'month', drill: '2026-01' });
  assert.deepEqual(jan.rows.map((r: any) => r.values.name).sort(), ['A', 'B']);
  assert.equal(jan.more, false);
  assert.ok(!('g' in jan.rows[0]));
  const empty = drill(store, d.id, { group: 'closed', drill: '(empty)' });
  assert.deepEqual(
    empty.rows.map((r: any) => r.values.name),
    ['E'],
  );
  const all = drill(store, d.id, { drill: 'All records' });
  assert.equal(all.rows.length, 5);
  assert.throws(() => drill(store, d.id, {}), /Choose a report group/);
});
