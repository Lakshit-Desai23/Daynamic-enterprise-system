import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { compile } from '../src/compiler.ts';
import { preset } from '../src/presets.ts';
import { Store } from '../src/store.ts';
import { Auth } from '../src/auth.ts';
import { databaseBackup } from '../src/lifecycle.ts';
import { acquireRuntimeLock } from '../src/runtime-lock.ts';
async function writeBundle(dir: string, files: Record<string, string>) {
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await writeFile(join(dir, path), content);
  }
}
function command(args: string[], cwd: string, env: any = {}) {
  return new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve) => {
    const child = spawn(process.execPath, args, {
      cwd,
      env: { ...process.env, ...env },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '',
      stderr = '';
    child.stdout.on('data', (b) => (stdout += b));
    child.stderr.on('data', (b) => (stderr += b));
    child.once('exit', (code) => resolve({ code, stdout, stderr }));
  });
}
async function running(dir: string) {
  const child = spawn(process.execPath, ['server.ts'], {
    cwd: dir,
    env: { ...process.env, PORT: '0' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let errors = '';
  child.stderr.on('data', (b) => (errors += b));
  const base = await new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(errors || 'Server timeout')), 10000);
    child.once('exit', () => {
      clearTimeout(timer);
      reject(new Error(errors));
    });
    child.stdout.on('data', (b) => {
      const m = b.toString().match(/http:\/\/127\.0\.0\.1:(\d+)/);
      if (m) {
        clearTimeout(timer);
        resolve('http://127.0.0.1:' + m[1]);
      }
    });
  });
  return { child, base };
}
test('generated procurement app computes totals, runs notifications and keeps client configuration private', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'forma automation export ')),
    d = preset('procurement'),
    output = await compile(d, ['purchase_requests']);
  await writeBundle(dir, output.files);
  const server = await running(dir);
  t.after(async () => {
    server.child.kill();
    await once(server.child, 'exit');
    await rm(dir, { recursive: true, force: true });
  });
  let cookie = '',
    csrf = '';
  const call = async (path: string, method = 'GET', data?: unknown) => {
    const r = await fetch(server.base + path, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(cookie ? { Cookie: cookie } : {}),
        ...(csrf ? { 'X-CSRF-Token': csrf } : {}),
      },
      body: data ? JSON.stringify(data) : undefined,
    });
    const set = r.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    return { status: r.status, data: await r.json() };
  };
  await call('/api/auth/setup', 'POST', {
    name: 'Owner',
    email: 'owner@example.test',
    password: 'Owner fixture password 123',
  });
  csrf = (await call('/api/auth/state')).data.csrf;
  await call('/api/members', 'POST', {
    name: 'Approver',
    email: 'approver@example.test',
    password: 'Approver fixture password 123',
    role: 'approver',
  });
  const vendor = await call('/api/records/vendors', 'POST', { values: { name: 'Supplier' } }),
    request = await call('/api/records/purchase_requests', 'POST', {
      values: { name: 'Laptops', vendor: vendor.data.id, quantity: 2, unit_price: 1200.25 },
    });
  assert.equal(request.status, 201);
  assert.equal(request.data.values.total, 2400.5);
  const submitted = await call(
    `/api/records/purchase_requests/${request.data.id}/transition`,
    'POST',
    { workflow: 'purchase_approval', transition: 'submit', revision: 1 },
  );
  assert.equal(submitted.status, 200);
  let job: any;
  const deadline = Date.now() + 8000;
  while (Date.now() < deadline) {
    job = (await call('/api/jobs')).data[0];
    if (job?.status === 'succeeded') break;
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.equal(job?.status, 'succeeded');
  assert.equal(job.results[0].recipients, 1);
  assert.equal((await call('/api/connectors')).status, 404);
  assert.equal((await fetch(server.base + '/automation-studio.js')).status, 404);
  await call('/api/auth/login', 'POST', {
    email: 'approver@example.test',
    password: 'Approver fixture password 123',
  });
  csrf = (await call('/api/auth/state')).data.csrf;
  const inbox = await call('/api/notifications');
  assert.equal(inbox.data.length, 1);
  assert(inbox.data[0].message.includes('2400.5'));
  assert.equal((await call('/api/jobs')).status, 403);
  assert.equal((await call('/api/notifications/' + inbox.data[0].id, 'POST', {})).status, 200);
});
test('exported migration preview and apply preserve populated data and refuse a running server', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'forma migration export ')),
    d = preset('crm');
  await writeBundle(dir, (await compile(d, ['leads'])).files);
  let server = await running(dir);
  t.after(async () => {
    if (server && !server.child.killed) {
      server.child.kill();
      await once(server.child, 'exit');
    }
    await rm(dir, { recursive: true, force: true });
  });
  let cookie = '',
    csrf = '';
  const call = async (path: string, method = 'GET', data?: unknown) => {
    const r = await fetch(server.base + path, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(cookie ? { Cookie: cookie } : {}),
        ...(csrf ? { 'X-CSRF-Token': csrf } : {}),
      },
      body: data ? JSON.stringify(data) : undefined,
    });
    const set = r.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    return { status: r.status, data: await r.json() };
  };
  await call('/api/auth/setup', 'POST', {
    name: 'Owner',
    email: 'owner@example.test',
    password: 'Owner fixture password 123',
  });
  csrf = (await call('/api/auth/state')).data.csrf;
  const created = await call('/api/records/leads', 'POST', {
    values: { name: 'Existing customer', value: 99 },
  });
  assert.equal(created.status, 201);
  const locked = await command(['migrate.ts'], dir);
  assert.notEqual(locked.code, 0);
  assert(locked.stderr.includes('Stop the server'));
  server.child.kill();
  await once(server.child, 'exit');
  const next = structuredClone(d);
  next.revision = 2;
  next.models[0].fields.push({ id: 'region', name: 'Region', type: 'text', required: true });
  next.models[0].screen.visible.push('region');
  await writeBundle(dir, (await compile(next, ['leads'])).files);
  await writeFile(join(dir, 'defaults.json'), JSON.stringify({ leads: { region: 'Gujarat' } }));
  const preview = await command(['migrate.ts', '--defaults', 'defaults.json'], dir);
  assert.equal(preview.code, 0, preview.stderr);
  assert.equal(JSON.parse(preview.stdout).updated, 1);
  const apply = await command(['migrate.ts', '--defaults', 'defaults.json', '--apply'], dir);
  assert.equal(apply.code, 0, apply.stderr);
  assert.equal(JSON.parse(apply.stdout).applied, true);
  assert((await readdir(join(dir, 'data', 'backups'))).some((name) => name.endsWith('.sqlite')));
  server = await running(dir);
  const records = await call('/api/records/leads');
  assert.equal(records.status, 200);
  assert.equal(records.data.length, 1);
  assert.equal(records.data[0].values.name, 'Existing customer');
  assert.equal(records.data[0].values.region, 'Gujarat');
});
test('offline restore keeps a safety copy, restores data, revokes sessions and respects the runtime lock', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'forma restore '));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const d = preset('crm'),
    store = new Store(join(dir, 'studio.sqlite'));
  store.addApp(d);
  const auth = new Auth(store),
    user = await auth.createUser(
      { name: 'Owner', email: 'owner@example.test', password: 'Owner fixture password 123' },
      true,
    );
  auth.assign(d.id, user, 'admin');
  store
    .control()
    .prepare('INSERT INTO sessions VALUES (?,?,?,?)')
    .run('saved-session', user, 'csrf', Date.now() + 100000);
  const row = store.create(d.id, 'leads', { name: 'Before backup' }, 'admin'),
    saved = await databaseBackup(store, join(dir, 'backups'));
  store.update(d.id, 'leads', row.id, { name: 'After backup' }, 1, 'admin');
  store.close();
  const unlock = await acquireRuntimeLock(join(dir, 'runtime.lock'));
  const locked = await command(['scripts/restore.ts', saved.target, '--apply'], resolve('.'), {
    FORMA_DATA_DIR: dir,
  });
  assert.notEqual(locked.code, 0);
  await unlock();
  const restored = await command(['scripts/restore.ts', saved.target, '--apply'], resolve('.'), {
    FORMA_DATA_DIR: dir,
  });
  assert.equal(restored.code, 0, restored.stderr);
  const receipt = JSON.parse(restored.stdout);
  assert(receipt.previousDatabase);
  const database = new Store(join(dir, 'studio.sqlite'));
  try {
    assert.equal(database.get(d.id, 'leads', row.id).values.name, 'Before backup');
    assert.equal(database.control().prepare('SELECT COUNT(*) AS n FROM sessions').get()!.n, 0);
  } finally {
    database.close();
  }
});
