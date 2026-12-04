import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { acquireRuntimeLock } from '../src/runtime-lock.ts';
import { Store } from '../src/store.ts';
import { Auth } from '../src/auth.ts';
import { preset } from '../src/presets.ts';
import { recordedLayout, tenantFileName } from '../src/tenancy.ts';
import { mergeToSharedFile, splitSharedFile } from '../src/tenant-files.ts';

async function populatedSharedStudio(directory: string) {
  const path = join(directory, 'studio.sqlite'),
    store = new Store(path, 'shared'),
    auth = new Auth(store);
  const owner = await auth.createUser(
    { name: 'Owner', email: 'owner@example.test', password: 'Split test owner password 1!' },
    true,
  );
  const member = await auth.createUser(
    { name: 'Member', email: 'member@example.test', password: 'Split test member password 1!' },
    false,
  );
  const crm = preset('crm', 'Client CRM'),
    ops = preset('operations', 'Client Ops');
  store.addApp(crm);
  store.addApp(ops);
  auth.assign(crm.id, member, 'viewer');
  const model = (d: typeof crm) => d.models[0].id;
  store.create(crm.id, model(crm), { name: 'Lead one' }, 'admin');
  store.create(crm.id, model(crm), { name: 'Lead two' }, 'admin');
  store.audit('system', owner, 'pack.saved', null, 'custom', {});
  const snapshot = summary(store);
  store.close();
  return { path, crm, ops, snapshot };
}
function summary(store: Store) {
  return store.apps().map((d) => ({
    id: d.id,
    name: d.name,
    records: d.models.map((m) => store.rawList(d.id, m.id).map((r) => r.values)),
    events: store.activity(d.id).map((a) => a.event),
    versions: store.history(d.id).length,
  }));
}

test('a shared studio splits into a control file and one verified file per application', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'forma-split-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const { path, crm, ops, snapshot } = await populatedSharedStudio(dir);
  const out = join(dir, 'split');
  const report = await splitSharedFile(path, out);
  assert.deepEqual(
    report.tenants.map((x) => x.id),
    [crm.id, ops.id],
  );
  assert.equal(report.tenants[0].rows.records, 2);
  assert.equal(report.control.users, 2);
  assert.equal(report.control.memberships, 1);
  assert.equal(report.control.audit, 1);
  assert.deepEqual(
    (await readdir(join(out, 'tenants'))).filter((f) => f.endsWith('.sqlite')).sort(),
    [tenantFileName(crm.id), tenantFileName(ops.id)].sort(),
  );
  assert.equal(recordedLayout(join(out, 'studio.sqlite')), 'separate');
  assert.equal(recordedLayout(path), 'shared');
  const split = new Store(join(out, 'studio.sqlite'));
  assert.equal(split.layout, 'separate');
  assert.deepEqual(summary(split), snapshot);
  assert.deepEqual(
    split.activity('system').map((a) => a.event),
    ['pack.saved'],
  );
  const auth = new Auth(split);
  assert.equal(auth.members(crm.id).length, 1);
  split.create(ops.id, ops.models[0].id, { name: 'Added after split' }, 'admin');
  split.close();
  assert.throws(() => new Store(join(out, 'studio.sqlite'), 'shared'), /separate layout/);
  await assert.rejects(
    splitSharedFile(join(out, 'studio.sqlite'), join(dir, 'again')),
    /already split/,
  );
});

test('a split studio merges back into one portable file with the same data', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'forma-merge-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const { path, snapshot } = await populatedSharedStudio(dir);
  const out = join(dir, 'split');
  await splitSharedFile(path, out);
  const split = new Store(join(out, 'studio.sqlite'));
  const target = join(dir, 'portable.sqlite');
  await mergeToSharedFile(
    split.control(),
    split.apps().map((d) => ({ id: d.id, db: split.tenant(d.id) })),
    target,
  );
  split.close();
  assert.equal(recordedLayout(target), 'shared');
  const merged = new Store(target);
  assert.equal(merged.layout, 'shared');
  assert.deepEqual(summary(merged), snapshot);
  assert.deepEqual(
    merged.activity('system').map((a) => a.event),
    ['pack.saved'],
  );
  assert.equal(new Auth(merged).members(snapshot[0].id).length, 1);
  merged.close();
  await assert.rejects(mergeToSharedFile(new Store().control(), [], target), /already exists/);
});

function run(args: string[], dataDir: string) {
  return new Promise<{ code: number | null; stdout: string; stderr: string }>((done) => {
    const child = spawn(process.execPath, args, {
      cwd: resolve('.'),
      env: { ...process.env, FORMA_DATA_DIR: dataDir },
    });
    let stdout = '',
      stderr = '';
    child.stdout.on('data', (chunk) => (stdout += chunk));
    child.stderr.on('data', (chunk) => (stderr += chunk));
    child.on('exit', (code) => done({ code, stdout, stderr }));
  });
}

test('the split command previews without changes, then applies and keeps the original', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'forma split command '));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const { path, crm, snapshot } = await populatedSharedStudio(dir);
  const preview = await run(['scripts/split-tenants.ts'], dir);
  assert.equal(preview.code, 0, preview.stderr);
  const planned = JSON.parse(preview.stdout);
  assert.equal(planned.changed, false);
  assert.equal(planned.tenants.length, 2);
  assert.equal(recordedLayout(path), 'shared');
  assert(!existsSync(join(dir, 'tenants')));
  const unlock = await acquireRuntimeLock(join(dir, 'runtime.lock'));
  const locked = await run(['scripts/split-tenants.ts', '--apply'], dir);
  await unlock();
  assert.notEqual(locked.code, 0);
  assert.equal(recordedLayout(path), 'shared');
  const applied = await run(['scripts/split-tenants.ts', '--apply'], dir);
  assert.equal(applied.code, 0, applied.stderr);
  const receipt = JSON.parse(applied.stdout);
  assert.equal(receipt.applications, 2);
  assert.equal(recordedLayout(receipt.previousDatabase), 'shared');
  assert.equal(recordedLayout(path), 'separate');
  assert(existsSync(join(dir, 'tenants', tenantFileName(crm.id))));
  const split = new Store(path);
  assert.deepEqual(summary(split), snapshot);
  split.close();
  const again = await run(['scripts/split-tenants.ts', '--apply'], dir);
  assert.notEqual(again.code, 0);
  assert.match(again.stderr, /already split/);
});
