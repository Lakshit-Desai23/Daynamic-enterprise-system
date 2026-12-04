import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/store.ts';
import { preset } from '../src/presets.ts';
import { validators } from '../src/validators.ts';
import { validateDefinition } from '../src/definition.ts';
import { matches } from '../src/predicates.ts';
import { exportCsv, importCsv, queryRecords } from '../src/data-tools.ts';
import { transition } from '../src/workflow.ts';
import { compile } from '../src/compiler.ts';
import type { Definition, Field } from '../src/types.ts';

const tags: Field = {
  id: 'tags',
  name: 'Amenities',
  type: 'multiselect',
  required: true,
  options: ['Parking', 'Gym', 'Pool', 'Garden'],
};
function app(): { d: Definition; s: Store } {
  const d = preset('blank', 'Field types');
  d.models = [
    {
      id: 'listings',
      name: 'Listings',
      description: 'Listings with every new field type.',
      enabled: true,
      fields: [
        { id: 'name', name: 'Name', type: 'text', required: true },
        tags,
        { id: 'opens', name: 'Opens at', type: 'datetime', required: false },
        { id: 'closes', name: 'Closes at', type: 'datetime', required: false },
        { id: 'daily', name: 'Daily visit time', type: 'time', required: false },
        { id: 'website', name: 'Website', type: 'url', required: false },
        {
          id: 'status',
          name: 'Status',
          type: 'select',
          required: true,
          options: ['Draft', 'Published'],
        },
      ],
      screen: { layout: 'table', visible: ['name', 'tags', 'opens', 'website', 'status'] },
      rules: [
        {
          id: 'window',
          left: 'closes',
          operator: 'gte',
          rightField: 'opens',
          message: 'Closing time must be after opening time.',
        },
      ],
    },
  ];
  d.workflows = [
    {
      id: 'publish',
      name: 'Publishing',
      model: 'listings',
      field: 'status',
      initial: 'Draft',
      enabled: true,
      transitions: [
        {
          id: 'publish',
          name: 'Publish',
          from: 'Draft',
          to: 'Published',
          roles: ['admin'],
          condition: { field: 'tags', operator: 'eq', value: 'Parking' },
        },
      ],
    },
  ];
  d.roles = d.roles.map((r) => ({
    ...r,
    permissions: [{ model: 'listings', read: true, create: true, update: true, delete: true }],
  }));
  validateDefinition(d);
  const s = new Store();
  s.addApp(d);
  return { d, s };
}

test('new field type validators accept valid values and reject everything else', () => {
  assert(validators.multiselect(['Gym', 'Pool'], tags));
  assert(validators.multiselect([], tags));
  assert(!validators.multiselect(['Gym', 'Gym'], tags));
  assert(!validators.multiselect(['Sauna'], tags));
  assert(!validators.multiselect('Gym', tags));
  assert(validators.datetime('2026-12-04T18:30'));
  for (const bad of [
    '2026-02-30T10:00',
    '2026-12-04 18:30',
    '2026-12-04T24:00',
    '2026-12-04T18:30:00Z',
  ])
    assert(!validators.datetime(bad), bad);
  assert(validators.time('09:05'));
  assert(!validators.time('9:05') && !validators.time('23:60'));
  assert(validators.url('https://example.com/a?b=1'));
  for (const bad of ['javascript:alert(1)', 'ftp://example.com', 'example.com', 'https://'])
    assert(!validators.url(bad), bad);
});

test('definitions require options for multi-select and refuse unique lists or list rules', () => {
  const { d } = app();
  const noOptions = structuredClone(d);
  delete noOptions.models[0].fields[1].options;
  assert.throws(() => validateDefinition(noOptions), /unique, nonempty options/);
  const uniqueList = structuredClone(d);
  uniqueList.models[0].fields[1].unique = true;
  assert.throws(() => validateDefinition(uniqueList), /cannot be unique/);
  const listRule = structuredClone(d);
  listRule.models[0].rules = [
    { id: 'r', left: 'tags', operator: 'eq', value: ['Gym'] as any, message: 'No.' },
  ];
  assert.throws(() => validateDefinition(listRule), /multi-select/);
});

test('records store lists, date-times, times and links with required and ordering checks', (t) => {
  const { d, s } = app();
  t.after(() => s.close());
  const row = s.create(
    d.id,
    'listings',
    {
      name: 'Skyline',
      tags: ['Parking', 'Gym'],
      opens: '2026-12-04T09:00',
      closes: '2026-12-04T18:00',
      daily: '10:30',
      website: 'https://skyline.example',
    },
    'admin',
  );
  assert.deepEqual(s.get(d.id, 'listings', row.id).values.tags, ['Parking', 'Gym']);
  assert.throws(
    () => s.create(d.id, 'listings', { name: 'Empty', tags: [] }, 'admin'),
    /Amenities is required/,
  );
  assert.throws(
    () => s.create(d.id, 'listings', { name: 'Bad', tags: ['Sauna'] }, 'admin'),
    /valid multiselect/,
  );
  assert.throws(
    () =>
      s.create(
        d.id,
        'listings',
        { name: 'Backwards', tags: ['Gym'], opens: '2026-12-04T18:00', closes: '2026-12-04T09:00' },
        'admin',
      ),
    /Closing time must be after opening time/,
  );
  assert.throws(
    () =>
      s.create(d.id, 'listings', { name: 'Link', tags: ['Gym'], website: 'javascript:x' }, 'admin'),
    /valid url/,
  );
});

test('conditions treat eq and neq on a list as contains and does not contain', (t) => {
  assert(matches({ field: 'tags', operator: 'eq', value: 'Gym' }, ['Gym', 'Pool']));
  assert(!matches({ field: 'tags', operator: 'eq', value: 'Spa' }, ['Gym']));
  assert(matches({ field: 'tags', operator: 'neq', value: 'Spa' }, ['Gym']));
  assert(!matches({ field: 'tags', operator: 'not_empty', value: '' }, []));
  const { d, s } = app();
  t.after(() => s.close());
  const without = s.create(d.id, 'listings', { name: 'No parking', tags: ['Gym'] }, 'admin'),
    withParking = s.create(
      d.id,
      'listings',
      { name: 'Parking', tags: ['Gym', 'Parking'] },
      'admin',
    );
  assert.throws(() =>
    transition(s, d.id, 'listings', without.id, 'publish', 'publish', 1, 'admin'),
  );
  transition(s, d.id, 'listings', withParking.id, 'publish', 'publish', 1, 'admin');
  assert.equal(s.get(d.id, 'listings', withParking.id).values.status, 'Published');
});

test('lists filter by contained value and round-trip through CSV', (t) => {
  const { d, s } = app();
  t.after(() => s.close());
  s.create(d.id, 'listings', { name: 'A', tags: ['Gym', 'Pool'] }, 'admin');
  s.create(d.id, 'listings', { name: 'B', tags: ['Garden'] }, 'admin');
  const pool = queryRecords(
    s,
    d.id,
    'listings',
    'admin',
    new URLSearchParams({ filterField: 'tags', filterValue: 'Pool' }),
  );
  assert.deepEqual(
    pool.rows.map((r) => r.values.name),
    ['A'],
  );
  const csv = exportCsv(s, d.id, 'listings', 'admin');
  assert.match(csv, /"Gym; Pool"/);
  importCsv(
    s,
    d.id,
    'listings',
    'admin',
    'name,tags,opens,daily,website\r\nC,Parking; Garden,2026-12-05T08:15,07:45,https://c.example',
  );
  const c = s.rawList(d.id, 'listings').find((r) => r.values.name === 'C')!;
  assert.deepEqual(c.values.tags, ['Parking', 'Garden']);
  assert.equal(c.values.opens, '2026-12-05T08:15');
  assert.throws(
    () => importCsv(s, d.id, 'listings', 'admin', 'name,tags\r\nD,Sauna'),
    /valid multiselect/,
  );
});

test('exported apps include only the validators their fields use, including new types', async () => {
  const { d } = app();
  const out = await compile(d, ['listings']);
  const source = out.files['src/validators.ts'];
  for (const type of ['multiselect:', 'datetime:', 'time:', 'url:'])
    assert(source.includes(type), type);
  assert(!source.includes('currency:'));
});
