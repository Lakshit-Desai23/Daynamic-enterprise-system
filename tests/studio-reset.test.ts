import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { Store } from '../src/store.ts';
import { Auth } from '../src/auth.ts';
import { preset } from '../src/presets.ts';
import { PackLibrary } from '../src/pack-library.ts';
import { setupExperience } from '../src/experience-api.ts';
import { acquireRuntimeLock } from '../src/runtime-lock.ts';
import { resetStudioData } from '../src/studio-reset.ts';

test('a reset studio starts without demo data and the retained owner can create a fresh workspace', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'forma empty startup '));
  let child: ReturnType<typeof spawn> | undefined;
  t.after(async () => {
    if (child && child.exitCode === null) {
      child.kill();
      await once(child, 'exit');
    }
    await rm(directory, { recursive: true, force: true });
  });
  const store = new Store(join(directory, 'studio.sqlite'));
  const auth = new Auth(store);
  await auth.createUser(
    {
      name: 'Retained owner',
      email: 'retained@example.test',
      password: 'Retained account test password 123!',
    },
    true,
  );
  store.addApp(preset());
  store.close();
  await resetStudioData(directory);
  let errors = '';
  child = spawn(process.execPath, ['src/server.ts'], {
    env: { ...process.env, PORT: '0', FORMA_DATA_DIR: directory },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stderr!.on('data', (chunk) => (errors += chunk.toString()));
  const base = await new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(errors || 'Server startup timeout')), 10000);
    child!.once('exit', () => {
      clearTimeout(timer);
      reject(new Error(errors));
    });
    child!.stdout!.on('data', (chunk) => {
      const match = String(chunk).match(/http:\/\/127\.0\.0\.1:(\d+)/);
      if (match) {
        clearTimeout(timer);
        resolve('http://127.0.0.1:' + match[1]);
      }
    });
  });
  const initial = await (await fetch(base + '/api/auth/state')).json();
  assert.equal(initial.setupRequired, false);
  const login = await fetch(base + '/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: 'retained@example.test',
      password: 'Retained account test password 123!',
    }),
  });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie')!.split(';')[0];
  const state = await (
    await fetch(base + '/api/auth/state', { headers: { Cookie: cookie } })
  ).json();
  assert.deepEqual(
    await (await fetch(base + '/api/apps', { headers: { Cookie: cookie } })).json(),
    [],
  );
  const response = await fetch(base + '/api/apps', {
    method: 'POST',
    headers: { Cookie: cookie, 'Content-Type': 'application/json', 'X-CSRF-Token': state.csrf },
    body: JSON.stringify({ name: 'Fresh client', template: 'blank' }),
  });
  assert.equal(response.status, 201);
  assert.equal((await response.json()).name, 'Fresh client');
  assert.equal((await fetch(base + '/forms.css')).status, 200);
});

async function fixture(t: any) {
  const directory = await mkdtemp(join(tmpdir(), 'forma reset '));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const store = new Store(join(directory, 'studio.sqlite'));
  const auth = new Auth(store);
  const owner = await auth.createUser(
    { name: 'Owner', email: 'owner@example.test', password: 'Disposable test password 123!' },
    true,
  );
  return { directory, store, auth, owner };
}

test('offline reset retains the exact owner account and backs up data before clearing client state', async (t) => {
  const { directory, store, auth, owner } = await fixture(t);
  const d = preset();
  store.addApp(d);
  store.create(
    d.id,
    'employees',
    { name: 'Sample employee', email: 'employee@example.test', joined: '2026-01-01' },
    'admin',
  );
  const other = await auth.createUser(
    { name: 'Other', email: 'other@example.test', password: 'Other disposable password 123!' },
    false,
  );
  auth.assign(d.id, other, 'viewer');
  new PackLibrary(store);
  setupExperience(store);
  store
    .control()
    .prepare('INSERT INTO sessions VALUES (?,?,?,?)')
    .run('sample-session', owner, 'csrf', Date.now() + 60000);
  store
    .tenant(d.id)
    .prepare('INSERT INTO app_profiles VALUES (?,?)')
    .run(d.id, '{"company":"Demo company"}');
  const retained = store.control().prepare('SELECT * FROM users WHERE id=?').get(owner);
  const layout = store.layout;
  await writeFile(join(directory, 'connector-vault.key'), 'test-only-vault-key');
  store.close();
  const result = await resetStudioData(directory);
  assert.equal(result.before.users, 2);
  assert.equal(result.before.records, 1);
  const db = new DatabaseSync(join(directory, 'studio.sqlite'), { readOnly: true });
  try {
    assert.deepEqual(db.prepare('SELECT * FROM users').all(), [retained]);
    const present = new Set(
      db
        .prepare("SELECT name FROM sqlite_schema WHERE type='table'")
        .all()
        .map((row) => row.name),
    );
    // The layout marker stays; application tables of a split studio left with their files.
    for (const table of Object.keys(result.before).filter(
      (name) => name !== 'users' && name !== 'meta' && present.has(name),
    ))
      assert.equal(db.prepare(`SELECT COUNT(*) AS n FROM "${table}"`).get()!.n, 0, table);
    assert.equal(result.tenantFiles !== null, layout === 'separate');
    assert(!existsSync(join(directory, 'tenants')));
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  } finally {
    db.close();
  }
  const saved = new DatabaseSync(result.backup, { readOnly: true });
  try {
    assert.equal(saved.prepare('SELECT COUNT(*) AS n FROM users').get()!.n, 2);
    assert.equal(saved.prepare('SELECT COUNT(*) AS n FROM records').get()!.n, 1);
  } finally {
    saved.close();
  }
  assert.equal(
    await readFile(result.backup + '.connector-vault.key', 'utf8'),
    'test-only-vault-key',
  );
});

test('reset refuses a live runtime lock and preserves all accounts', async (t) => {
  const { directory, store } = await fixture(t);
  store.close();
  const unlock = await acquireRuntimeLock(join(directory, 'runtime.lock'));
  try {
    await assert.rejects(resetStudioData(directory), /in use/);
  } finally {
    await unlock();
  }
  const db = new DatabaseSync(join(directory, 'studio.sqlite'), { readOnly: true });
  try {
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM users').get()!.n, 1);
  } finally {
    db.close();
  }
});

test('reset refuses unknown tables without clearing known data', async (t) => {
  const { directory, store } = await fixture(t);
  store.addApp(preset());
  store.control().exec('CREATE TABLE extension_data(value TEXT)');
  store.close();
  await assert.rejects(resetStudioData(directory), /Unknown database tables/);
  const db = new DatabaseSync(join(directory, 'studio.sqlite'), { readOnly: true });
  try {
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM tenants').get()!.n, 1);
  } finally {
    db.close();
  }
});

test('reset requires an explicit retained user when multiple enabled owners exist', async (t) => {
  const { directory, store, auth, owner } = await fixture(t);
  await auth.createUser(
    {
      name: 'Second owner',
      email: 'second@example.test',
      password: 'Second owner test password 123!',
    },
    true,
  );
  store.close();
  await assert.rejects(resetStudioData(directory), /exactly one enabled studio owner/);
  await resetStudioData(directory, owner);
  const db = new DatabaseSync(join(directory, 'studio.sqlite'), { readOnly: true });
  try {
    assert.equal(db.prepare('SELECT id FROM users').get()!.id, owner);
  } finally {
    db.close();
  }
});
