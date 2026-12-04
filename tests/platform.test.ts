import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../src/store.ts';
import { Auth, passwordHash, verifyPassword } from '../src/auth.ts';
import { preset } from '../src/presets.ts';
import { previewMigration, applyMigration, saveRelease, releases } from '../src/lifecycle.ts';
import { queryRecords, report, parseCsv, importCsv, exportCsv } from '../src/data-tools.ts';
const fixture = () => {
  const store = new Store(),
    d = preset();
  store.addApp(d);
  return { store, d };
};
test('passwords use salted scrypt and verify without retaining plaintext', async () => {
  const a = await passwordHash('A long sample password 123'),
    b = await passwordHash('A long sample password 123');
  assert.notEqual(a, b);
  assert(!a.includes('sample'));
  assert(await verifyPassword('A long sample password 123', a));
  assert(!(await verifyPassword('wrong', a)));
  await assert.rejects(() => passwordHash('short'));
});
test('membership checks ignore demo and preview role spoofing by ordinary users', async (t) => {
  const { store, d } = fixture();
  t.after(() => store.close());
  const auth = new Auth(store),
    id = await auth.createUser({
      name: 'Reader',
      email: 'reader@example.com',
      password: 'Reader sample 12345',
    });
  auth.assign(d.id, id, 'viewer');
  const identity: any = { id, studioAdmin: false, memberships: { [d.id]: 'viewer' } };
  const actor = auth.principal(identity, d.id, {
    headers: { 'x-demo-role': 'admin', 'x-preview-role': 'admin' },
  } as any);
  assert.equal(actor.role, 'viewer');
  assert.throws(
    () => auth.principal(identity, 'another-client'),
    (e: any) => e.status === 404,
  );
  assert.throws(
    () => store.create(d.id, 'leads', { name: 'Denied' }, actor),
    (e: any) => e.status === 403,
  );
});
test('queries paginate, search, filter and sort on server; reports aggregate safely', (t) => {
  const { store, d } = fixture();
  t.after(() => store.close());
  for (const [name, value] of [
    ['Beta', 20],
    ['Alpha', 10],
    ['Gamma', 30],
  ] as const)
    store.create(d.id, 'leads', { name, value }, 'admin');
  const q = queryRecords(
    store,
    d.id,
    'leads',
    'viewer',
    new URLSearchParams({ page: '2', size: '1', sort: 'name' }),
  );
  assert.equal(q.total, 3);
  assert.equal(q.rows[0].values.name, 'Beta');
  const search = queryRecords(
    store,
    d.id,
    'leads',
    'viewer',
    new URLSearchParams({ search: 'amm', filterField: 'stage', filterValue: 'New' }),
  );
  assert.equal(search.total, 1);
  const sums = report(
    store,
    d.id,
    'leads',
    'viewer',
    new URLSearchParams({ metric: 'sum', field: 'value', group: 'stage' }),
  );
  assert.equal(sums[0].value, 60);
  assert.throws(() =>
    queryRecords(
      store,
      d.id,
      'leads',
      'viewer',
      new URLSearchParams({ sort: 'name); DROP TABLE records;--' }),
    ),
  );
});
test('CSV parsing handles quoted commas, quotes and newlines; imports roll back completely', (t) => {
  const { store, d } = fixture();
  t.after(() => store.close());
  assert.deepEqual(parseCsv('a,b\r\n"one,two","line1\nline2"\r\n"a""b",c'), [
    ['a', 'b'],
    ['one,two', 'line1\nline2'],
    ['a"b', 'c'],
  ]);
  assert.throws(() => parseCsv('a\n"unclosed'));
  assert.throws(() =>
    importCsv(
      store,
      d.id,
      'employees',
      'admin',
      'name,email\nFirst,first@example.com\nInvalid,not-email',
    ),
  );
  assert.equal(store.list(d.id, 'employees', 'admin').length, 0);
  assert.equal(
    importCsv(store, d.id, 'leads', 'admin', 'name,value\n"A, Inc",12.50\n=HYPERLINK,20').created,
    2,
  );
  assert(exportCsv(store, d.id, 'leads', 'viewer').includes("'=HYPERLINK"));
});
test('migration previews do not mutate data; apply backs up, fills defaults and preserves history', async (t) => {
  const { store, d } = fixture();
  const dir = await mkdtemp(join(tmpdir(), 'forma migration '));
  t.after(async () => {
    store.close();
    await rm(dir, { recursive: true, force: true });
  });
  const row = store.create(d.id, 'employees', { name: 'A', email: 'a@example.com' }, 'admin');
  const next = structuredClone(d);
  next.models[1].fields.push({ id: 'location', name: 'Location', type: 'text', required: true });
  next.models[1].screen.visible.push('location');
  const input = {
    definition: next,
    revision: d.revision,
    defaults: { employees: { location: 'Ahmedabad' } },
    allowRemoval: false,
  };
  const preview = previewMigration(store, d.id, input);
  assert.equal(preview.updated, 1);
  assert.equal(store.get(d.id, 'employees', row.id).values.location, undefined);
  assert.equal(store.definition(d.id).revision, 1);
  const applied = await applyMigration(
    store,
    d.id,
    { ...input, token: preview.token },
    'owner-user',
    dir,
  );
  assert.equal(applied.definition.revision, 2);
  assert.equal(store.get(d.id, 'employees', row.id).values.location, 'Ahmedabad');
  assert.equal(store.snapshot(d.id, 1).revision, 1);
  assert.equal(store.history(d.id).length, 2);
  assert(
    (await readFile(join(dir, applied.backup)))
      .subarray(0, 16)
      .toString()
      .startsWith('SQLite format 3'),
  );
  assert.equal(store.activity(d.id)[0].actor, 'owner-user');
});
test('stale migration tokens and duplicate unique defaults are rejected without data loss', async (t) => {
  const { store, d } = fixture();
  t.after(() => store.close());
  const r = store.create(d.id, 'employees', { name: 'A', email: 'a@example.com' }, 'admin');
  const next = structuredClone(d);
  next.name = 'Changed';
  const input = { definition: next, revision: 1, defaults: {}, allowRemoval: false },
    p = previewMigration(store, d.id, input);
  store.update(d.id, 'employees', r.id, { name: 'B' }, 1, 'admin');
  const fresh = previewMigration(store, d.id, input);
  assert.notEqual(p.token, fresh.token);
  const unique = structuredClone(d);
  unique.models[1].fields.push({
    id: 'code',
    name: 'Code',
    type: 'text',
    required: true,
    unique: true,
  });
  store.create(d.id, 'employees', { name: 'C', email: 'c@example.com' }, 'admin');
  assert.throws(() =>
    previewMigration(store, d.id, {
      definition: unique,
      revision: 1,
      defaults: { employees: { code: 'SAME' } },
      allowRemoval: false,
    }),
  );
  assert.equal(store.definition(d.id).revision, 1);
  assert.equal(store.get(d.id, 'employees', r.id).values.code, undefined);
});
test('saved release archives remain immutable when the definition changes', (t) => {
  const { store, d } = fixture();
  t.after(() => store.close());
  const first = saveRelease(store, d.id, 1, ['leads'], Buffer.from('original source'), 'owner');
  const next = structuredClone(d);
  next.name = 'Revision two';
  store.saveDefinition(next, 1, 'owner');
  const list = releases(store, d.id);
  assert.equal(list[0].revision, 1);
  assert.equal(list[0].hash, first.hash);
  assert.equal(
    Buffer.from(
      store.tenant(d.id).prepare('SELECT archive FROM releases WHERE id=?').get(first.id)!
        .archive as Uint8Array,
    ).toString(),
    'original source',
  );
});
