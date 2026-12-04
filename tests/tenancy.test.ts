import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseRouter, tenantFileName } from '../src/tenancy.ts';

const controlSchema = 'CREATE TABLE IF NOT EXISTS tenants (id TEXT PRIMARY KEY);';
const tenantSchema = 'CREATE TABLE IF NOT EXISTS items (id TEXT PRIMARY KEY, label TEXT NOT NULL);';
const memory = (maxOpen?: number) =>
  new DatabaseRouter({
    control: ':memory:',
    tenantDirectory: null,
    controlSchema,
    tenantSchema,
    maxOpen,
  });
const add = (r: DatabaseRouter, app: string, id: string) =>
  r
    .tenant(app, true)
    .prepare('INSERT INTO items VALUES (?, ?)')
    .run(id, app + ':' + id);
const ids = (r: DatabaseRouter, app: string) =>
  r
    .tenant(app, true)
    .prepare('SELECT id FROM items ORDER BY id')
    .all()
    .map((row) => row.id);
const registry = (r: DatabaseRouter) =>
  r
    .controlDb()
    .prepare('SELECT id FROM tenants ORDER BY id')
    .all()
    .map((row) => row.id);

test('tenant file names are safe and distinct for IDs that differ only in case', () => {
  assert.match(tenantFileName('acme_crm'), /^acme_crm-[0-9a-f]{12}\.sqlite$/);
  assert.notEqual(tenantFileName('Acme'), tenantFileName('acme'));
  for (const bad of ['../x', 'a/b', 'a\\b', 'a.b', '', 'x'.repeat(101)])
    assert.throws(() => tenantFileName(bad), /Invalid application ID/);
});

test('each tenant has its own database file and cannot see another tenant', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'forma-tenancy-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const r = new DatabaseRouter({
    control: join(dir, 'control.sqlite'),
    tenantDirectory: join(dir, 'tenants'),
    controlSchema,
    tenantSchema,
  });
  add(r, 'alpha', '1');
  add(r, 'beta', '1');
  add(r, 'beta', '2');
  assert.deepEqual(ids(r, 'alpha'), ['1']);
  assert.deepEqual(ids(r, 'beta'), ['1', '2']);
  r.close();
  const files = (await readdir(join(dir, 'tenants'))).filter((f) => f.endsWith('.sqlite'));
  assert.deepEqual(files.sort(), [tenantFileName('alpha'), tenantFileName('beta')].sort());
  const reopened = new DatabaseRouter({
    control: join(dir, 'control.sqlite'),
    tenantDirectory: join(dir, 'tenants'),
    controlSchema,
    tenantSchema,
  });
  assert.deepEqual(ids(reopened, 'beta'), ['1', '2']);
  reopened.close();
});

test('a transaction commits the tenant and control databases together', () => {
  const r = memory();
  r.transaction(() => {
    r.controlDb().prepare('INSERT INTO tenants VALUES (?)').run('alpha');
    add(r, 'alpha', '1');
  });
  assert.deepEqual(registry(r), ['alpha']);
  assert.deepEqual(ids(r, 'alpha'), ['1']);
  assert.equal(r.depth, 0);
});

test('an error rolls back every database that joined the transaction', () => {
  const r = memory();
  add(r, 'alpha', 'kept');
  assert.throws(
    () =>
      r.transaction(() => {
        r.controlDb().prepare('INSERT INTO tenants VALUES (?)').run('alpha');
        add(r, 'alpha', 'new');
        add(r, 'beta', 'new');
        throw new Error('stop');
      }),
    /stop/,
  );
  assert.deepEqual(registry(r), []);
  assert.deepEqual(ids(r, 'alpha'), ['kept']);
  assert.deepEqual(ids(r, 'beta'), []);
});

test('a failed nested level undoes only its own writes, including databases it opened', () => {
  const r = memory();
  r.transaction(() => {
    add(r, 'alpha', 'outer');
    assert.throws(() =>
      r.transaction(() => {
        add(r, 'alpha', 'inner');
        add(r, 'beta', 'inner');
        throw new Error('inner');
      }),
    );
    add(r, 'alpha', 'after');
  });
  assert.deepEqual(ids(r, 'alpha'), ['after', 'outer']);
  assert.deepEqual(ids(r, 'beta'), []);
});

test('a database opened in a successful nested level is undone when the outer level fails', () => {
  const r = memory();
  assert.throws(() =>
    r.transaction(() => {
      add(r, 'alpha', 'outer');
      r.transaction(() => {
        add(r, 'beta', 'inner');
        r.transaction(() => add(r, 'gamma', 'deep'));
      });
      throw new Error('outer');
    }),
  );
  assert.deepEqual(ids(r, 'alpha'), []);
  assert.deepEqual(ids(r, 'beta'), []);
  assert.deepEqual(ids(r, 'gamma'), []);
});

test('a constraint failure leaves no open transaction behind', () => {
  const r = memory();
  add(r, 'alpha', '1');
  assert.throws(() => r.transaction(() => add(r, 'alpha', '1')));
  assert.equal(r.depth, 0);
  r.transaction(() => add(r, 'alpha', '2'));
  assert.deepEqual(ids(r, 'alpha'), ['1', '2']);
});

test('idle tenants are closed beyond the limit, never one inside a transaction', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'forma-tenancy-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const r = new DatabaseRouter({
    control: ':memory:',
    tenantDirectory: dir,
    controlSchema,
    tenantSchema,
    maxOpen: 2,
  });
  r.transaction(() => {
    add(r, 'alpha', '1');
    add(r, 'beta', '1');
    add(r, 'gamma', '1');
    assert(r.openTenants().includes('alpha'));
  });
  add(r, 'delta', '1');
  assert(r.openTenants().length <= 3);
  for (const app of ['alpha', 'beta', 'gamma', 'delta']) assert.deepEqual(ids(r, app), ['1']);
  r.close();
});

test('shared mode keeps every tenant in the control file and begins transactions immediately', () => {
  const r = new DatabaseRouter({
    control: ':memory:',
    tenantDirectory: null,
    shared: true,
    controlSchema,
    tenantSchema,
  });
  assert.equal(r.tenant('alpha'), r.control);
  assert.equal(r.tenant('beta'), r.control);
  assert.throws(() => r.tenant('../escape'), /Invalid application ID/);
  r.transaction(() => assert.equal(r.control.isTransaction, true));
  assert.equal(r.control.isTransaction, false);
  add(r, 'alpha', '1');
  assert.deepEqual(ids(r, 'beta'), ['1']);
  r.close();
});

test('tenant tables registered later reach open tenants and tenants opened afterwards', () => {
  const r = memory();
  add(r, 'alpha', '1');
  r.addTenantSchema('CREATE TABLE IF NOT EXISTS notes (id TEXT PRIMARY KEY);');
  r.tenant('alpha').prepare('INSERT INTO notes VALUES (?)').run('a');
  r.tenant('beta', true).prepare('INSERT INTO notes VALUES (?)').run('b');
  assert.equal(r.tenant('beta').prepare('SELECT COUNT(*) AS n FROM items').get()!.n, 0);
  r.close();
});

test('an unknown tenant is refused instead of creating an empty database', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'forma-tenancy-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const options = { control: ':memory:', tenantDirectory: dir, controlSchema, tenantSchema };
  const r = new DatabaseRouter(options);
  assert.throws(() => r.tenant('missing'), /Application not found/);
  assert.deepEqual(await readdir(dir), []);
  add(r, 'present', '1');
  r.close();
  const reopened = new DatabaseRouter(options);
  assert.deepEqual(ids(reopened, 'present'), ['1']);
  assert.throws(() => memory().tenant('missing'), /Application not found/);
  reopened.close();
});
