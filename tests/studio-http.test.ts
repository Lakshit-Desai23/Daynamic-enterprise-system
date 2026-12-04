import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
test('studio HTTP API enforces accounts, client membership, CSRF, user audit and immutable releases', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'forma http '));
  let errors = '';
  const child = spawn(process.execPath, ['src/server.ts'], {
    env: { ...process.env, PORT: '0', FORMA_DATA_DIR: dir },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stderr.on('data', (b) => (errors += b.toString()));
  t.after(async () => {
    if (!child.killed) {
      child.kill();
      await once(child, 'exit');
    }
    await rm(dir, { recursive: true, force: true });
  });
  const base = await new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(errors || 'Server timeout')), 10000);
    child.once('exit', () => {
      clearTimeout(timer);
      reject(new Error(errors));
    });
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
  const call = async (path: string, method = 'GET', data?: unknown, extra: any = {}) => {
    const r = await fetch(base + path, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(cookie ? { Cookie: cookie } : {}),
        ...(csrf ? { 'X-CSRF-Token': csrf } : {}),
        ...extra,
      },
      body: data === undefined ? undefined : JSON.stringify(data),
    });
    const set = r.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    return r;
  };
  assert.equal((await call('/api/apps')).status, 401);
  assert.equal(
    (
      await call('/api/auth/setup', 'POST', {
        name: 'QA Owner',
        email: 'owner@example.com',
        password: 'A strong test password 123',
      })
    ).status,
    201,
  );
  const state = await (await call('/api/auth/state')).json();
  csrf = state.csrf;
  const owner = state.user.id,
    ownerCookie = cookie,
    ownerCsrf = csrf;
  const apps = await (await call('/api/apps')).json(),
    app = apps[0].id;
  const second = await (
    await call('/api/apps', 'POST', { name: 'Second Client', template: 'crm' })
  ).json();
  assert.equal(
    (
      await call(`/api/apps/${app}/members`, 'POST', {
        name: 'Client Reader',
        email: 'reader@example.com',
        password: 'A reader password 123',
        role: 'viewer',
      })
    ).status,
    201,
  );
  await call('/api/auth/login', 'POST', {
    email: 'reader@example.com',
    password: 'A reader password 123',
  });
  csrf = (await (await call('/api/auth/state')).json()).csrf;
  const readerApps = await (await call('/api/apps')).json();
  assert.equal(readerApps.length, 1);
  assert.equal((await call(`/api/apps/${second.id}/definition`)).status, 404);
  assert.equal(
    (
      await call(
        `/api/apps/${app}/records/leads`,
        'POST',
        { values: { name: 'Denied' } },
        { 'X-Demo-Role': 'admin', 'X-Preview-Role': 'admin' },
      )
    ).status,
    403,
  );
  assert.equal((await call(`/api/apps/${app}/definition`, 'PUT', {})).status, 403);
  assert.equal((await call('/api/packs')).status, 403);
  assert.equal((await call('/api/apps?scope=pack-editors')).status, 403);
  assert.equal(
    (await call(`/api/apps/${app}/pack-preview`, 'POST', { pack: 'erp', revision: 1 })).status,
    403,
  );
  assert.equal((await call(`/api/apps/${app}/records/leads?page=1&size=2`)).status, 200);
  cookie = ownerCookie;
  csrf = ownerCsrf;
  const catalog = await (await call('/api/packs')).json();
  assert.equal(catalog.length, 3);
  const packed = await (
    await call('/api/apps', 'POST', {
      name: 'Billing client',
      template: 'erp',
      modules: ['billing'],
    })
  ).json();
  assert(packed.models.some((m: any) => m.id === 'invoices'));
  assert(!packed.models.some((m: any) => m.id === 'stock_movements'));
  assert.equal(
    (
      await call(`/api/apps/${packed.id}/pack-preview`, 'POST', {
        pack: 'srm',
        modules: ['suppliers'],
        revision: 99,
      })
    ).status,
    409,
  );
  const preview = await (
    await call(`/api/apps/${packed.id}/pack-preview`, 'POST', {
      pack: 'srm',
      modules: ['suppliers'],
      revision: 1,
    })
  ).json();
  assert.equal(preview.conflicts.length, 0);
  assert(preview.definition.models.some((m: any) => m.id === 'supplier_contacts'));
  const applied = await call(`/api/apps/${packed.id}/definition`, 'PUT', {
    definition: preview.definition,
    revision: 1,
  });
  assert.equal(applied.status, 200);
  assert.equal((await applied.json()).revision, 2);
  const beforeCreate = await (await call('/api/apps')).json();
  const blankResponse = await call('/api/packs/create', 'POST', {
    name: 'Construction pack',
    description: 'Custom business',
  });
  assert.equal(blankResponse.status, 201);
  const blankPack = await blankResponse.json();
  assert.equal(blankPack.workspaceKind, 'pack-editor');
  assert.equal(blankPack.models.length, 0);
  assert.equal((await (await call('/api/apps')).json()).length, beforeCreate.length);
  assert(
    (await (await call('/api/packs')).json()).some((p: any) => p.id === blankPack.packSource.id),
  );
  assert.equal(
    (await call('/api/packs/' + blankPack.packSource.id, 'DELETE', { revision: 1 })).status,
    200,
  );
  const copyResponse = await call('/api/packs/create', 'POST', {
    name: 'Copied ERP',
    description: 'Editable copy',
    from: 'erp',
  });
  assert.equal(copyResponse.status, 201);
  assert.equal((await copyResponse.json()).models.length, 17);
  const editor = await (await call('/api/packs/erp/edit', 'POST', {})).json();
  assert.equal(editor.packSource.id, 'erp');
  editor.models
    .find((m: any) => m.id === 'products')
    .fields.push({ id: 'brand', name: 'Brand', type: 'text', required: false });
  editor.workflows = editor.workflows.filter((w: any) => w.model !== 'payments');
  const edited = await (
    await call(`/api/apps/${editor.id}/definition`, 'PUT', { definition: editor, revision: 1 })
  ).json();
  assert.equal(edited.revision, 2);
  const resumed = await call('/api/packs/erp/edit', 'POST', {});
  assert.equal(resumed.status, 200);
  assert.equal((await resumed.json()).id, editor.id);
  const clientList = await (await call('/api/apps')).json();
  assert(!clientList.some((d: any) => d.id === editor.id));
  const drafts = await (await call('/api/apps?scope=pack-editors')).json();
  assert.equal(drafts.filter((d: any) => d.id === editor.id).length, 1);
  assert.equal(drafts.find((d: any) => d.id === editor.id).workspaceKind, 'pack-editor');
  const saved = await call('/api/packs/erp', 'PUT', {
    app: editor.id,
    appRevision: 2,
    name: 'Edited ERP',
    description: 'Custom ERP',
    revision: 1,
  });
  assert.equal(saved.status, 200);
  assert.equal((await saved.json()).definition.packSource.revision, 2);
  assert.equal(
    (
      await call('/api/packs/erp', 'PUT', {
        app: editor.id,
        appRevision: 2,
        name: 'Stale ERP',
        description: 'Old',
        revision: 1,
      })
    ).status,
    409,
  );
  const fresh = await (
    await call('/api/apps', 'POST', {
      template: 'erp',
      name: 'Edited client',
      modules: ['billing'],
    })
  ).json();
  assert(
    fresh.models.find((m: any) => m.id === 'products').fields.some((f: any) => f.id === 'brand'),
  );
  assert(!fresh.workflows.some((w: any) => w.model === 'payments'));
  const groups = await (await call(`/api/apps/${fresh.id}/modules`)).json(),
    billing = groups.find((g: any) => g.name === 'Invoices & payments');
  const removal = await (
    await call(`/api/apps/${fresh.id}/module-preview`, 'POST', {
      module: billing.id,
      revision: 1,
      removeModels: true,
    })
  ).json();
  assert(removal.records.some((r: any) => r.id === 'invoices'));
  assert.equal(
    (
      await call(`/api/apps/${fresh.id}/definition`, 'PUT', {
        definition: removal.definition,
        revision: 1,
      })
    ).status,
    200,
  );
  const custom = await (
    await call('/api/packs', 'POST', {
      app: second.id,
      appRevision: 1,
      name: 'Reusable CRM',
      description: 'Custom sales',
    })
  ).json();
  assert(custom.id);
  assert.equal(
    (await call('/api/packs/' + custom.id, 'DELETE', { revision: custom.revision })).status,
    200,
  );
  assert(!(await (await call('/api/packs')).json()).some((p: any) => p.id === custom.id));
  const created = await (
    await call(`/api/apps/${app}/records/leads`, 'POST', { values: { name: 'Audited write' } })
  ).json();
  assert(created.id);
  const activity = await (await call(`/api/apps/${app}/activity`)).json();
  assert.equal(activity[0].actor, owner);
  const definition = await (await call(`/api/apps/${app}/definition`)).json();
  const build = await call(`/api/apps/${app}/build`, 'POST', {
    models: ['leads'],
    revision: definition.revision,
  });
  assert.equal(build.status, 200);
  const original = Buffer.from(await build.arrayBuffer());
  const releases = await (await call(`/api/apps/${app}/releases`)).json();
  assert.equal(releases.length, 1);
  const archived = await call(`/api/apps/${app}/releases/${releases[0].id}`);
  assert.deepEqual(Buffer.from(await archived.arrayBuffer()), original);
  await call('/api/auth/logout', 'POST', {});
  assert.equal((await call('/api/apps')).status, 401);
});
