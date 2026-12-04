import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { Store } from '../src/store.ts';
import { PackLibrary } from '../src/pack-library.ts';
import { requirementsPlan } from '../src/requirements.ts';
import { validateDefinition } from '../src/definition.ts';
import { compile } from '../src/compiler.ts';
test('an exported customized app enforces search/page/action/file access and persists private onboarding progress', async (t) => {
  const sourceStore = new Store(),
    library = new PackLibrary(sourceStore),
    d = requirementsPlan(library, {
      name: 'Custom local app',
      packs: [],
      customForms: [
        { name: 'Projects', approval: true },
        { name: 'Tasks', approval: false },
      ],
      dashboard: true,
      attachments: true,
    }).definition;
  sourceStore.close();
  d.models
    .find((m) => m.id === 'tasks')!
    .fields.push({
      id: 'project',
      name: 'Project',
      type: 'relation',
      required: true,
      relation: 'projects',
    });
  d.recordActions = [
    {
      id: 'followup',
      name: 'Create follow-up',
      model: 'projects',
      roles: ['admin'],
      steps: [
        { type: 'update', values: [{ field: 'notes', value: 'Follow-up created' }] },
        {
          type: 'create',
          model: 'tasks',
          relation: 'project',
          values: [{ field: 'name', source: 'name' }],
        },
      ],
    },
  ];
  d.roles.find((r) => r.id === 'viewer')!.permissions = [
    { model: 'projects', read: true, create: false, update: false, delete: false },
  ];
  d.pages![0].roles = ['admin', 'viewer'];
  validateDefinition(d);
  const output = await compile(d, ['projects']),
    dir = await mkdtemp(join(tmpdir(), 'forma experience export '));
  for (const [path, content] of Object.entries(output.files)) {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await writeFile(join(dir, path), content);
  }
  let child: any,
    errors = '';
  t.after(async () => {
    if (child && !child.killed) {
      child.kill();
      await once(child, 'exit').catch(() => {});
    }
    await rm(dir, { recursive: true, force: true });
  });
  const start = async () => {
    errors = '';
    child = spawn(process.execPath, ['server.ts'], {
      cwd: dir,
      env: { ...process.env, PORT: '0' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    child.stderr.on('data', (b: Buffer) => (errors += b.toString()));
    return new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(errors || 'Server timeout')), 12000);
      child.once('exit', () => {
        clearTimeout(timer);
        reject(new Error(errors));
      });
      child.stdout.on('data', (b: Buffer) => {
        const match = b.toString().match(/http:\/\/127\.0\.0\.1:(\d+)/);
        if (match) {
          clearTimeout(timer);
          resolve('http://127.0.0.1:' + match[1]);
        }
      });
    });
  };
  let base = await start(),
    cookie = '',
    csrf = '';
  const call = async (path: string, method = 'GET', data?: any) => {
    const response = await fetch(base + path, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(cookie ? { Cookie: cookie } : {}),
        ...(csrf ? { 'X-CSRF-Token': csrf } : {}),
      },
      body: data === undefined ? undefined : JSON.stringify(data),
    });
    if (response.headers.get('set-cookie'))
      cookie = response.headers.get('set-cookie')!.split(';')[0];
    return { status: response.status, data: await response.json() };
  };
  assert.equal((await call('/api/search?q=Project')).status, 401);
  assert.equal(
    (
      await call('/api/auth/setup', 'POST', {
        name: 'Owner',
        email: 'owner@example.test',
        password: 'Local test password 123!',
      })
    ).status,
    201,
  );
  csrf = (await call('/api/auth/state')).data.csrf;
  const ownerCookie = cookie,
    ownerCsrf = csrf;
  const project = (
    await call('/api/records/projects', 'POST', { values: { name: 'Shared project' } })
  ).data;
  assert(project.id);
  assert.equal((await call('/api/records/projects/' + project.id)).status, 200);
  const run = { action: 'followup', revision: 1, key: 'experience_run_01' },
    action = await call('/api/record-actions/projects/' + project.id, 'POST', run);
  assert.equal(action.status, 200, JSON.stringify(action.data));
  assert.equal(action.data.created.length, 1);
  assert.equal(
    (await call('/api/record-actions/projects/' + project.id, 'POST', run)).data.created[0].id,
    action.data.created[0].id,
  );
  assert.equal((await call('/api/search?q=Shared')).data.total, 2);
  assert.equal(
    (await call('/api/pages/overview')).data.widgets.filter((w: any) => w.kind === 'metric').length,
    2,
  );
  const file = await call('/api/files/projects/' + project.id, 'POST', {
    name: 'sample.html',
    content: Buffer.from('<h1>Private attachment</h1>').toString('base64'),
  });
  assert.equal(file.status, 201);
  assert.equal((await call('/api/files/projects/' + project.id)).data.length, 1);
  const duplicate = await call('/api/files/projects/' + project.id, 'POST', {
    name: 'sample.html',
    content: Buffer.from('<h1>Private attachment</h1>').toString('base64'),
  });
  assert.equal(duplicate.data.id, file.data.id);
  const download = await fetch(
    `${base}/api/files/projects/${project.id}?download=${file.data.id}`,
    { headers: { Cookie: cookie } },
  );
  assert.equal(download.status, 200);
  assert.equal(download.headers.get('content-type'), 'application/octet-stream');
  assert.match(download.headers.get('content-disposition')!, /^attachment/);
  assert.equal(await download.text(), '<h1>Private attachment</h1>');
  assert.equal(
    (await call('/api/files/projects/' + project.id, 'POST', { name: 'invalid', content: '@@@' }))
      .status,
    400,
  );
  assert.equal(
    (
      await call('/api/onboarding', 'POST', {
        profile: { company: 'Example company', currency: 'INR', timezone: 'Asia/Kolkata' },
      })
    ).status,
    200,
  );
  assert.equal(
    (await call('/api/onboarding', 'POST', { step: 'setup_projects', done: true })).status,
    200,
  );
  assert.equal(
    (
      await call('/api/members', 'POST', {
        name: 'Reader',
        email: 'reader@example.test',
        password: 'Reader test password 123!',
        role: 'viewer',
      })
    ).status,
    201,
  );
  await call('/api/auth/login', 'POST', {
    email: 'reader@example.test',
    password: 'Reader test password 123!',
  });
  csrf = (await call('/api/auth/state')).data.csrf;
  assert.equal((await call('/api/search?q=Shared')).data.total, 1);
  assert((await call('/api/pages/overview')).data.widgets.every((w: any) => w.model !== 'tasks'));
  assert.equal((await call('/api/record-actions/projects/' + project.id, 'POST', run)).status, 403);
  assert.equal(
    (await call('/api/files/projects/' + project.id, 'POST', { name: 'bad.txt', content: 'eA==' }))
      .status,
    403,
  );
  assert.equal(
    (await call('/api/onboarding', 'POST', { profile: { company: 'Denied' } })).status,
    403,
  );
  assert.deepEqual((await call('/api/onboarding')).data.completed, []);
  assert.equal(
    (await call('/api/onboarding', 'POST', { step: 'setup_tasks', done: true })).status,
    400,
  );
  cookie = ownerCookie;
  csrf = ownerCsrf;
  child.kill();
  await once(child, 'exit');
  base = await start();
  assert.equal((await call('/api/onboarding')).data.profile.company, 'Example company');
  assert.deepEqual((await call('/api/onboarding')).data.completed, ['setup_projects']);
  assert.equal((await call('/api/files/projects/' + project.id)).data.length, 1);
  assert.equal(
    (await call('/api/files/projects/' + project.id, 'DELETE', { file: file.data.id })).status,
    200,
  );
  assert.equal((await call('/api/files/projects/' + project.id)).data.length, 0);
});
