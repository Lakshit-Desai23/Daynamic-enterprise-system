import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';
import { Store } from '../src/store.ts';
import { Auth } from '../src/auth.ts';
import type { Principal } from '../src/auth.ts';
import { businessPack } from '../src/business-packs.ts';
import { preset } from '../src/presets.ts';
import { validateDefinition } from '../src/definition.ts';
import { exportCsv, queryRecords, report } from '../src/data-tools.ts';
import { globalSearch, pageData, setupExperience } from '../src/experience-api.ts';
import { transition } from '../src/workflow.ts';
import type { Definition } from '../src/types.ts';

async function realty() {
  const s = new Store(),
    auth = new Auth(s);
  setupExperience(s);
  const d = businessPack('real_estate', 'Skyline Realty');
  d.pages = [
    {
      id: 'desk',
      name: 'Sales desk',
      layout: 'grid',
      roles: ['admin', 'sales_executive', 'sales_manager'],
      widgets: [
        { id: 'my_leads', kind: 'metric', title: 'Leads', model: 'leads', metric: 'count' },
      ],
    },
  ];
  validateDefinition(d);
  s.addApp(d);
  const person = async (name: string, role: string) => {
    const id = await auth.createUser(
      { name, email: name.toLowerCase() + '@example.test', password: 'Row access password 123!' },
      false,
    );
    auth.assign(d.id, id, role);
    return { role, userId: id } as Principal;
  };
  const asha = await person('Asha', 'sales_executive'),
    ravi = await person('Ravi', 'sales_executive'),
    manager = await person('Meera', 'sales_manager');
  const lead = (actor: Principal, name: string, extra = {}) =>
    s.create(
      d.id,
      'leads',
      { name, phone: '+919800000001', source: 'Walk-in', configuration: '2 BHK', ...extra },
      actor,
    );
  return { s, d, auth, asha, ravi, manager, lead };
}

test('sales executives see, search, report and export only their own leads', async (t) => {
  const { s, d, asha, ravi, manager, lead } = await realty();
  t.after(() => s.close());
  const mine = lead(asha, 'Asha lead'),
    theirs = lead(ravi, 'Ravi lead');
  assert.equal(mine.values.owner, asha.userId, 'new leads are assigned to their creator');
  assert.deepEqual(
    s.list(d.id, 'leads', asha).map((r) => r.values.name),
    ['Asha lead'],
  );
  assert.equal(s.list(d.id, 'leads', manager).length, 2);
  assert.throws(() => s.read(d.id, 'leads', theirs.id, asha), /Record not found/);
  assert.equal(s.read(d.id, 'leads', theirs.id, manager).id, theirs.id);
  const page = queryRecords(
    s,
    d.id,
    'leads',
    asha,
    new URLSearchParams({ search: 'Ravi', size: '5' }),
  );
  assert.equal(page.total, 0);
  assert.equal(queryRecords(s, d.id, 'leads', asha, new URLSearchParams({ page: '1' })).total, 1);
  assert.equal(globalSearch(s, d, asha, 'lead').results.length, 1);
  assert.equal(report(s, d.id, 'leads', asha, new URLSearchParams())[0].records, 1);
  assert.equal((pageData(s, d, asha, 'desk').widgets[0] as { value: number }).value, 1);
  assert.equal((pageData(s, d, manager, 'desk').widgets[0] as { value: number }).value, 2);
  const csv = exportCsv(s, d.id, 'leads', asha);
  assert(csv.includes('Asha lead') && !csv.includes('Ravi lead'));
});

test('executives cannot change, move or hand away leads outside their access', async (t) => {
  const { s, d, asha, ravi, lead } = await realty();
  t.after(() => s.close());
  const mine = lead(asha, 'Asha lead'),
    theirs = lead(ravi, 'Ravi lead');
  assert.throws(
    () => s.update(d.id, 'leads', theirs.id, { notes: 'peek' }, theirs.revision, asha),
    /Record not found/,
  );
  assert.throws(
    () => transition(s, d.id, 'leads', theirs.id, 'leads_flow', 'contact', theirs.revision, asha),
    /Record not found/,
  );
  assert.throws(
    () => s.update(d.id, 'leads', mine.id, { owner: ravi.userId }, mine.revision, asha),
    /outside your access/,
  );
  assert.throws(() => lead(asha, 'For Ravi', { owner: ravi.userId }), /stay within your access/);
  transition(s, d.id, 'leads', mine.id, 'leads_flow', 'contact', mine.revision, asha);
  assert.equal(s.get(d.id, 'leads', mine.id).values.status, 'Contacted');
  assert.equal(s.get(d.id, 'leads', theirs.id).values.status, 'New');
  assert.throws(
    () =>
      s.create(
        d.id,
        'leads',
        {
          name: 'X',
          phone: '+919800000009',
          source: 'Walk-in',
          configuration: '2 BHK',
          owner: 'not-a-member',
        },
        'admin',
      ),
    /must be a member of this application/,
  );
});

function branchApp() {
  const d: Definition = preset('blank', 'Service desk');
  d.models = [
    {
      id: 'tickets',
      name: 'Tickets',
      description: 'Branch tickets.',
      enabled: true,
      fields: [
        { id: 'name', name: 'Subject', type: 'text', required: true },
        {
          id: 'branch',
          name: 'Branch',
          type: 'select',
          required: true,
          options: ['Surat', 'Vapi'],
        },
      ],
      screen: { layout: 'table', visible: ['name', 'branch'] },
    },
  ];
  d.roles = [
    {
      id: 'admin',
      name: 'Administrator',
      permissions: [{ model: 'tickets', read: true, create: true, update: true, delete: true }],
    },
    {
      id: 'agent',
      name: 'Branch agent',
      permissions: [
        {
          model: 'tickets',
          read: true,
          create: true,
          update: true,
          delete: false,
          scope: { field: 'branch', match: 'branch' },
        },
      ],
    },
  ];
  return validateDefinition(d);
}

test('branch access limits people to records of their membership branch', (t) => {
  const s = new Store();
  t.after(() => s.close());
  const d = branchApp();
  s.addApp(d);
  s.create(d.id, 'tickets', { name: 'Surat leak', branch: 'Surat' }, 'admin');
  s.create(d.id, 'tickets', { name: 'Vapi outage', branch: 'Vapi' }, 'admin');
  const surat: Principal = { role: 'agent', userId: 'u1', branch: 'Surat' },
    nowhere: Principal = { role: 'agent', userId: 'u2' };
  assert.deepEqual(
    s.list(d.id, 'tickets', surat).map((r) => r.values.name),
    ['Surat leak'],
  );
  assert.deepEqual(s.list(d.id, 'tickets', nowhere), []);
  assert.equal(queryRecords(s, d.id, 'tickets', nowhere, new URLSearchParams()).total, 0);
  const created = s.create(d.id, 'tickets', { name: 'New Surat ticket' }, surat);
  assert.equal(created.values.branch, 'Surat');
  assert.throws(
    () => s.create(d.id, 'tickets', { name: 'Vapi', branch: 'Vapi' }, surat),
    /stay within your access/,
  );
});

test('record access rules are validated', () => {
  const d = branchApp();
  const adminScope = structuredClone(d);
  adminScope.roles[0].permissions[0].scope = { field: 'branch', match: 'branch' };
  assert.throws(() => validateDefinition(adminScope), /Administrators always see every record/);
  const wrongField = structuredClone(d);
  wrongField.roles[1].permissions[0].scope = { field: 'branch', match: 'user' };
  assert.throws(() => validateDefinition(wrongField), /team-member field/);
});

test('existing membership tables gain a branch column without losing members', (t) => {
  const s = new Store();
  t.after(() => s.close());
  s.control().exec(
    'CREATE TABLE users (id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE, password TEXT NOT NULL, studio_admin INTEGER NOT NULL DEFAULT 0, enabled INTEGER NOT NULL DEFAULT 1);' +
      'CREATE TABLE memberships (app TEXT NOT NULL, user TEXT NOT NULL REFERENCES users(id), role TEXT NOT NULL, PRIMARY KEY(app,user));' +
      "INSERT INTO users VALUES ('u','U','u@example.test','x',0,1); INSERT INTO memberships VALUES ('a','u','viewer');",
  );
  new Auth(s);
  const row = s.control().prepare('SELECT * FROM memberships').get()!;
  assert.equal(row.role, 'viewer');
  assert.equal(row.branch, null);
});

test('membership branches set over HTTP limit what a signed-in member sees', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'forma branch '));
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
    child.once('exit', () => reject(new Error(errors)));
    child.stdout.on('data', (b) => {
      const match = b.toString().match(/http:\/\/127\.0\.0\.1:(\d+)/);
      if (match) {
        clearTimeout(timer);
        resolve('http://127.0.0.1:' + match[1]);
      }
    });
  });
  const session = () => {
    let cookie = '',
      csrf = '';
    const call = async (path: string, method = 'GET', data?: unknown) => {
      const r = await fetch(base + path, {
        method,
        headers: {
          'Content-Type': 'application/json',
          ...(cookie ? { Cookie: cookie } : {}),
          ...(csrf ? { 'X-CSRF-Token': csrf } : {}),
        },
        body: data === undefined ? undefined : JSON.stringify(data),
      });
      const set = r.headers.get('set-cookie');
      if (set) cookie = set.split(';')[0];
      const body = await r.json();
      return { status: r.status, body };
    };
    return {
      call,
      async csrfToken() {
        csrf = (await call('/api/auth/state')).body.csrf;
      },
    };
  };
  const owner = session();
  assert.equal(
    (
      await owner.call('/api/auth/setup', 'POST', {
        name: 'Owner',
        email: 'owner@example.com',
        password: 'A strong test password 123',
      })
    ).status,
    201,
  );
  await owner.csrfToken();
  const app = (await owner.call('/api/apps', 'POST', { name: 'Desk', template: 'blank' })).body.id;
  const d = branchApp();
  d.id = app;
  d.revision = (await owner.call(`/api/apps/${app}/definition`)).body.revision;
  assert.equal(
    (
      await owner.call(`/api/apps/${app}/definition`, 'PUT', {
        definition: d,
        revision: d.revision,
      })
    ).status,
    200,
  );
  for (const [name, branch] of [
    ['One', 'Surat'],
    ['Two', 'Vapi'],
  ])
    await owner.call(`/api/apps/${app}/records/tickets`, 'POST', { values: { name, branch } });
  const added = await owner.call(`/api/apps/${app}/members`, 'POST', {
    name: 'Agent',
    email: 'agent@example.com',
    password: 'Agent password 12345',
    role: 'agent',
    branch: 'Vapi',
  });
  assert.equal(added.status, 201);
  const members = (await owner.call(`/api/apps/${app}/members`)).body;
  assert.equal(members.find((m: any) => m.email === 'agent@example.com').branch, 'Vapi');
  const agent = session();
  assert.equal(
    (
      await agent.call('/api/auth/login', 'POST', {
        email: 'agent@example.com',
        password: 'Agent password 12345',
      })
    ).status,
    200,
  );
  await agent.csrfToken();
  const seen = (await agent.call(`/api/apps/${app}/records/tickets`)).body;
  assert.deepEqual(
    seen.map((r: any) => r.values.name),
    ['Two'],
  );
  const people = (await agent.call(`/api/apps/${app}/people`)).body;
  assert(people.some((p: any) => p.name === 'Agent') && people.every((p: any) => !('email' in p)));
  assert.equal(
    (
      await owner.call(`/api/apps/${app}/members`, 'PATCH', {
        user: added.body.id,
        role: 'agent',
        branch: 'Surat',
      })
    ).status,
    200,
  );
  assert.equal(
    (await agent.call(`/api/apps/${app}/records/tickets`)).status,
    401,
    'branch change revokes sessions',
  );
});
