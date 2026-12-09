import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/store.ts';
import { preset } from '../src/presets.ts';
import { validateDefinition } from '../src/definition.ts';
import { pageWithData, setupExperience } from '../src/experience-api.ts';
import type { AppPage } from '../src/types.ts';

const today = new Date(),
  pad = (n: number) => String(n).padStart(2, '0'),
  thisMonth = `${today.getFullYear()}-${pad(today.getMonth() + 1)}`;
function fixture(page: AppPage) {
  const store = new Store(),
    d = preset();
  d.workflows = [];
  d.models
    .find((m) => m.id === 'leads')!
    .fields.push({ id: 'closed', name: 'Closed on', type: 'date', required: false } as any);
  d.pages = [page];
  validateDefinition(d);
  store.addApp(d);
  setupExperience(store);
  for (const [name, value, stage, closed] of [
    ['A', 100, 'New', `${thisMonth}-01`],
    ['B', 250, 'Won', `${thisMonth}-02`],
    ['C', 400, 'Won', '2001-05-01'],
  ] as const)
    store.create(d.id, 'leads', { name, value, stage, closed }, 'admin');
  return { store, d };
}
const place = (x: number, y: number, w = 4, h = 3) => ({ x, y, w, h });

test('canvas pages check where each block sits and what it is bound to', () => {
  const check = (widgets: any[]) => {
    const d = preset();
    d.pages = [{ id: 'home', name: 'Home', roles: ['admin'], layout: 'canvas', widgets }];
    validateDefinition(d);
  };
  check([{ id: 'a', kind: 'text', title: 'Hi', text: 'Hello', ...place(0, 0, 12, 2) }]);
  assert.throws(
    () => check([{ id: 'a', kind: 'text', title: 'Hi', text: '', ...place(10, 0, 4) }]),
    /invalid place/,
  );
  assert.throws(
    () =>
      check([
        {
          id: 'b',
          kind: 'button',
          title: 'Go',
          action: { type: 'page', page: 'x' },
          ...place(0, 0),
        },
      ]),
    /choose a page/,
  );
  assert.throws(
    () =>
      check([
        {
          id: 'c',
          kind: 'chart',
          title: 'By stage',
          model: 'leads',
          group: 'stage',
          period: 'month',
          ...place(0, 0),
        },
      ]),
    /needs a date field/,
  );
  assert.throws(
    () =>
      check([
        { id: 't', kind: 'table', title: 'T', model: 'leads', columns: ['nope'], ...place(0, 0) },
      ]),
    /eight columns/,
  );
});

test('blocks get their figures, with date ranges, periods, goals and table rows', (t) => {
  const page: AppPage = {
    id: 'sales',
    name: 'Sales',
    roles: ['admin', 'viewer'],
    layout: 'canvas',
    widgets: [
      {
        id: 'won',
        kind: 'metric',
        title: 'Won value this month',
        model: 'leads',
        metric: 'sum',
        field: 'value',
        dateField: 'closed',
        range: 'this-month',
        target: 1000,
        filter: { field: 'stage', operator: 'eq', value: 'Won' },
        ...place(0, 0),
      } as any,
      {
        id: 'monthly',
        kind: 'chart',
        title: 'By month',
        model: 'leads',
        group: 'closed',
        period: 'month',
        chart: 'line',
        ...place(4, 0, 8, 6),
      } as any,
      {
        id: 'top',
        kind: 'table',
        title: 'Largest',
        model: 'leads',
        columns: ['name', 'value'],
        sort: { field: 'value', direction: 'desc' },
        limit: 2,
        ...place(0, 6, 12, 5),
      } as any,
      {
        id: 'add',
        kind: 'button',
        title: 'New lead',
        action: { type: 'create', model: 'leads' },
        ...place(0, 3, 4, 1),
      } as any,
    ],
  };
  const { store, d } = fixture(page);
  t.after(() => store.close());
  const data = pageWithData(store, d, 'admin', page) as any;
  const [won, monthly, top, add] = data.widgets;
  assert.equal(won.value, 250);
  assert.equal(won.target, 1000);
  assert.deepEqual(
    monthly.rows.map((r: any) => [r.label, r.value]),
    [
      ['2001-05', 1],
      [thisMonth, 2],
    ],
  );
  assert.deepEqual(top.columns, ['name', 'value']);
  assert.deepEqual(
    top.rows.map((r: any) => r.values.value),
    [400, 250],
  );
  assert.equal(add.action.model, 'leads');
  // The viewer may read leads but not create them; the button is still shown (the app hides it).
  const viewer = pageWithData(store, d, 'viewer', page) as any;
  assert.equal(viewer.widgets.length, 4);
});

test('blocks on fields a role cannot see are left out for that role', (t) => {
  const page: AppPage = {
    id: 'p',
    name: 'P',
    roles: ['admin', 'viewer'],
    layout: 'canvas',
    widgets: [
      {
        id: 'v',
        kind: 'metric',
        title: 'Value',
        model: 'leads',
        metric: 'sum',
        field: 'value',
        ...place(0, 0),
      } as any,
      { id: 'n', kind: 'metric', title: 'Count', model: 'leads', ...place(4, 0) } as any,
    ],
  };
  const { store, d } = fixture(page);
  t.after(() => store.close());
  const viewer = d.roles.find((r) => r.id === 'viewer')!;
  viewer.permissions.find((p) => p.model === 'leads')!.fields = { value: 'hidden' };
  validateDefinition(d);
  const shown = pageWithData(store, d, { role: 'viewer', userId: 'u1' }, page) as any;
  assert.deepEqual(
    shown.widgets.map((w: any) => w.id),
    ['n'],
  );
});
