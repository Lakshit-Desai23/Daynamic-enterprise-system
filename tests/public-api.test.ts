import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { Store } from '../src/store.ts';
import { preset } from '../src/presets.ts';
import { ApiKeys, Webhooks, openApi, setupPublicApi } from '../src/public-api.ts';

function workspace() {
  const store = new Store(),
    d = preset();
  d.roles.find((r) => r.id === 'viewer')!.permissions.find((p) => p.model === 'employees')!.fields =
    { email: 'hidden' };
  store.addApp(d);
  setupPublicApi(store);
  return { store, d };
}

test('keys are stored as hashes, act with their role and can be revoked', () => {
  const { store, d } = workspace(),
    keys = new ApiKeys(store, 3);
  const made = keys.create(d.id, 'Website form', 'member', 'owner');
  assert.match(made.key, /^fk_live_[A-Za-z0-9_-]{32}$/);
  const stored = JSON.stringify(store.control().prepare('SELECT * FROM api_keys').all());
  assert.ok(!stored.includes(made.key), 'the full key is never stored');
  const req = (key: string) => ({ headers: { authorization: 'Bearer ' + key } }) as any;
  const who = keys.authenticate(req(made.key));
  assert.equal(who.app, d.id);
  assert.deepEqual(who.principal, { role: 'member', userId: 'api-key:' + made.id });
  assert.throws(() => keys.authenticate(req('fk_live_' + 'x'.repeat(32))), /not valid/);
  assert.throws(() => keys.authenticate({ headers: {} } as any), /Send an API key/);
  keys.authenticate(req(made.key));
  keys.authenticate(req(made.key));
  assert.throws(() => keys.authenticate(req(made.key)), /Too many requests/);
  keys.revoke(d.id, made.id, 'owner');
  assert.throws(() => keys.authenticate(req(made.key)), /revoked/);
  assert.throws(() => keys.create(d.id, 'x', 'ghost', 'owner'), /role/);
});

test('the OpenAPI description follows the role: forms, writes and hidden fields', () => {
  const { store, d } = workspace();
  const member = openApi(store, d, 'member') as any,
    viewer = openApi(store, d, 'viewer') as any;
  assert.equal(member.openapi, '3.0.3');
  assert.ok(member.paths['/records/leads'].post, 'member may create leads');
  assert.equal(viewer.paths['/records/leads'].post, undefined, 'viewer may not');
  assert.ok('email' in member.components.schemas.employees.properties.values.properties);
  assert.ok(!('email' in viewer.components.schemas.employees.properties.values.properties));
  assert.deepEqual(member.components.schemas.leads.properties.values.properties.stage.enum, [
    ...d.models[0].fields.find((f) => f.id === 'stage')!.options!,
  ]);
});

test('webhooks queue with the change, sign the body and retry on failure', async () => {
  const { store, d } = workspace();
  let now = 1_000_000;
  const sent: { url: string; init: any }[] = [];
  let answer = 500;
  const hooks = new Webhooks(
    store,
    async (url, init) => {
      sent.push({ url, init });
      return new Response(null, { status: answer });
    },
    () => now,
  );
  assert.throws(
    () =>
      hooks.create(
        d.id,
        { name: 'x', url: 'ftp://example.com', events: ['record.created'], role: 'admin' },
        'o',
      ),
    /http or https/,
  );
  const hook = hooks.create(
    d.id,
    {
      name: 'Staff sync',
      url: 'https://example.test/hook',
      model: 'employees',
      events: ['record.created', 'record.deleted'],
      role: 'viewer',
    },
    'owner',
  ) as any;
  const row = store.create(
    d.id,
    'employees',
    { name: 'Asha', email: 'asha@example.test' },
    'admin',
  );
  store.create(d.id, 'leads', { name: 'Not sent', stage: 'New' }, 'admin');
  assert.equal(await hooks.tick(), 1);
  const first = sent[0];
  const signature = createHmac('sha256', hook.secret).update(first.init.body).digest('hex');
  assert.equal(first.init.headers['X-Forma-Signature'], 'sha256=' + signature);
  const payload = JSON.parse(first.init.body);
  assert.equal(payload.event, 'record.created');
  assert.equal(payload.record.values.name, 'Asha');
  assert.equal(
    payload.record.values.email,
    undefined,
    "the viewer role's hidden field is left out",
  );
  let [delivery] = hooks.deliveries(d.id) as any[];
  assert.equal(delivery.status, 'pending');
  assert.equal(delivery.error, 'Answered 500.');
  assert.equal(await hooks.tick(), 0, 'nothing is due before the retry time');
  now += 30_000;
  answer = 204;
  assert.equal(await hooks.tick(), 1);
  [delivery] = hooks.deliveries(d.id) as any[];
  assert.equal(delivery.status, 'delivered');
  assert.equal(delivery.attempts, 2);

  // Six failed attempts end as failed; "send again" queues it once more.
  answer = 400;
  store.delete(d.id, 'employees', row.id, row.revision, 'admin');
  for (let i = 0; i < 6; i++) {
    await hooks.tick();
    now += 7 * 3600_000;
  }
  const failed = (hooks.deliveries(d.id) as any[]).find((x) => x.event === 'record.deleted');
  assert.equal(failed.status, 'failed');
  assert.equal(failed.attempts, 6);
  hooks.retry(d.id, failed.id, 'owner');
  answer = 200;
  await hooks.tick();
  assert.equal(
    (hooks.deliveries(d.id) as any[]).find((x) => x.id === failed.id).status,
    'delivered',
  );
});

test('the /api/v1 endpoints work over HTTP with a key and never with a session cookie', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'forma api '));
  const received: { headers: any; body: string }[] = [];
  const target = createServer((req, res) => {
    let data = '';
    req.on('data', (c) => (data += c));
    req.on('end', () => {
      received.push({ headers: req.headers, body: data });
      res.writeHead(200).end('ok');
    });
  });
  target.listen(0, '127.0.0.1');
  await once(target, 'listening');
  let errors = '';
  const child = spawn(process.execPath, ['src/server.ts'], {
    env: { ...process.env, PORT: '0', FORMA_DATA_DIR: dir, FORMA_AUTO_BACKUP: 'off' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stderr.on('data', (b) => (errors += b.toString()));
  t.after(async () => {
    target.close();
    if (!child.killed) {
      child.kill();
      await once(child, 'exit');
    }
    await rm(dir, { recursive: true, force: true });
  });
  const base = await new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(errors || 'Server timeout')), 10000);
    child.stdout.on('data', (b) => {
      const match = b.toString().match(/http:\/\/127\.0\.0\.1:(\d+)/);
      if (match) {
        clearTimeout(timer);
        resolve('http://127.0.0.1:' + match[1]);
      }
    });
  });
  let cookie = '',
    csrf = '';
  const call = async (path: string, method = 'GET', data?: unknown, headers: any = {}) => {
    const r = await fetch(base + path, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(cookie ? { Cookie: cookie } : {}),
        ...(csrf ? { 'X-CSRF-Token': csrf } : {}),
        ...headers,
      },
      body: data === undefined ? undefined : JSON.stringify(data),
    });
    const set = r.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    return r;
  };
  await call('/api/auth/setup', 'POST', {
    name: 'Owner',
    email: 'owner@example.com',
    password: 'A strong test password 123',
  });
  csrf = (await (await call('/api/auth/state')).json()).csrf;
  const app = (await (await call('/api/apps')).json())[0].id;
  const made = await (
    await call(`/api/apps/${app}/api-keys`, 'POST', { name: 'Integration', role: 'member' })
  ).json();
  const viewerKey = (
    await (
      await call(`/api/apps/${app}/api-keys`, 'POST', { name: 'Reports', role: 'viewer' })
    ).json()
  ).key;
  const port = (target.address() as any).port;
  const hook = await (
    await call(`/api/apps/${app}/webhooks`, 'POST', {
      name: 'Local receiver',
      url: `http://127.0.0.1:${port}/hook`,
      events: ['record.created'],
      role: 'admin',
    })
  ).json();

  // The session cookie alone is not accepted on the public API.
  assert.equal((await call('/api/v1/models')).status, 401);
  cookie = '';
  csrf = '';
  const api = (path: string, method = 'GET', data?: unknown, key = made.key) =>
    call('/api/v1' + path, method, data, { Authorization: 'Bearer ' + key });
  const models = await (await api('/models')).json();
  assert.ok(models.some((m: any) => m.id === 'leads'));
  const created = await api('/records/leads', 'POST', {
    values: { name: 'From API', stage: 'New' },
  });
  assert.equal(created.status, 201);
  const lead = await created.json();
  const page = await (await api('/records/leads?search=From%20API')).json();
  assert.equal(page.total, 1);
  const changed = await api(`/records/leads/${lead.id}`, 'PATCH', {
    values: { name: 'From API, edited' },
    revision: lead.revision,
  });
  assert.equal(changed.status, 200);
  assert.equal(
    (
      await api(`/records/leads/${lead.id}`, 'PATCH', {
        values: { name: 'x' },
        revision: lead.revision,
      })
    ).status,
    409,
  );
  assert.equal(
    (await api('/records/leads', 'POST', { values: { name: 'No' } }, viewerKey)).status,
    403,
  );
  assert.equal((await api('/records/ghost')).status, 404);
  const spec = await (await api('/openapi.json')).json();
  assert.ok(spec.paths['/records/leads'].post);
  assert.equal((await api('/models', 'GET', undefined, 'fk_live_' + 'a'.repeat(32))).status, 401);

  // The webhook arrives signed with the webhook's secret.
  for (let i = 0; i < 40 && !received.length; i++) await new Promise((r) => setTimeout(r, 250));
  assert.equal(received.length, 1);
  const signature = createHmac('sha256', hook.secret).update(received[0].body).digest('hex');
  assert.equal(received[0].headers['x-forma-signature'], 'sha256=' + signature);
  assert.equal(JSON.parse(received[0].body).record.values.name, 'From API');
});
