import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/store.ts';
import { Auth } from '../src/auth.ts';
import { preset } from '../src/presets.ts';
import { validateDefinition } from '../src/definition.ts';
import { AutomationEngine } from '../src/automation-engine.ts';
import { compile } from '../src/compiler.ts';
import type { Automation } from '../src/types.ts';

const welcome: Automation = {
  id: 'welcome',
  name: 'Welcome a lead',
  model: 'leads',
  enabled: true,
  trigger: 'created',
  runAs: 'admin',
  actions: [
    {
      type: 'email',
      to: 'field:email',
      subject: 'Thank you, {{name}}',
      message: 'Hello {{name}},\nWe received your enquiry.',
    },
    {
      type: 'email',
      to: 'role:viewer',
      subject: 'New lead {{name}}',
      message: 'Budget: {{budget}}',
    },
  ],
};

function fixture() {
  const d = preset('blank', 'Leads');
  d.models = [
    {
      id: 'leads',
      name: 'Leads',
      description: 'Enquiries.',
      enabled: true,
      fields: [
        { id: 'name', name: 'Name', type: 'text', required: true },
        { id: 'email', name: 'Email', type: 'email', required: false },
        { id: 'budget', name: 'Budget', type: 'currency', required: false },
      ],
      screen: { layout: 'table', visible: ['name', 'email', 'budget'] },
    },
  ];
  d.roles = d.roles.map((r) => ({
    ...r,
    permissions: [
      {
        model: 'leads',
        read: true,
        create: r.id === 'admin',
        update: r.id === 'admin',
        delete: r.id === 'admin',
        ...(r.id === 'viewer' ? { fields: { budget: 'hidden' as const } } : {}),
      },
    ],
  }));
  d.automations = [structuredClone(welcome)];
  validateDefinition(d);
  const store = new Store();
  store.addApp(d);
  new Auth(store);
  const engine = new AutomationEngine(store);
  for (const [id, role] of [
    ['Vera', 'viewer'],
    ['Wes', 'viewer'],
    ['Mia', 'member'],
  ])
    (store
      .control()
      .prepare('INSERT INTO users VALUES (?,?,?,?,0,1)')
      .run(id, id, id + '@Example.test', 'not-a-login-hash'),
      store
        .control()
        .prepare('INSERT INTO memberships (app,user,role) VALUES (?,?,?)')
        .run(d.id, id, role));
  return { d, store, engine };
}

test('email steps are validated with the definition', () => {
  const { d } = fixture();
  const bad = (action: any, message: RegExp) => {
    const copy = structuredClone(d);
    copy.automations![0].actions = [action];
    assert.throws(() => validateDefinition(copy), message);
  };
  const base = { type: 'email', to: 'field:email', subject: 'Hi', message: 'Text' };
  bad({ ...base, to: 'field:name' }, /email field/);
  bad({ ...base, to: 'role:nobody' }, /email field/);
  bad({ ...base, subject: 'Hi\nBcc: x@y.z' }, /one line/);
  bad({ ...base, message: 'Total {{nope}}' }, /unknown field/);
});

test('emails go to the outbox, and show only what each recipient may see', async () => {
  const { d, store, engine } = fixture();
  const lead = store.create(
    d.id,
    'leads',
    { name: 'Asha', email: 'Asha@Example.test', budget: 4500000 },
    'admin',
  );
  const preview = engine.preview(d.id, 'welcome', lead.id);
  assert.deepEqual(preview.actions[0].addresses, ['asha@example.test']);
  assert.deepEqual(preview.actions[1].addresses, ['vera@example.test', 'wes@example.test']);

  await engine.tick();
  const mails = engine.outbox(d.id) as any[];
  assert.equal(mails.length, 3);
  const toLead = mails.find((m) => m.to_address === 'asha@example.test');
  assert.equal(toLead.subject, 'Thank you, Asha');
  assert.equal(toLead.body, 'Hello Asha,\nWe received your enquiry.');
  assert.equal(toLead.status, 'test');
  const toViewer = mails.find((m) => m.to_address === 'vera@example.test');
  assert.equal(toViewer.to_name, 'Vera');
  assert.equal(toViewer.body, 'Budget: ', 'a field hidden from the role is left blank');
  assert.ok(!mails.some((m) => m.to_address === 'mia@example.test'));

  // The step's results are checkpointed with the outbox rows, in one transaction.
  const job = (engine.jobs(d.id) as any[])[0];
  assert.equal(job.status, 'succeeded');
  assert.match(JSON.stringify(job.results), /"recipients":1,"mode":"test"/);

  // A lead without an address still runs; the step just has nobody to email.
  store.create(d.id, 'leads', { name: 'Ravi' }, 'admin');
  await engine.tick();
  assert.equal((engine.outbox(d.id) as any[]).length, 5);
});

test('an exported app keeps the email outbox', async () => {
  const { d } = fixture();
  const built = await compile(d, ['leads']);
  assert.match(built.files['public/automation-runtime.js'], /mountEmailOutbox/);
  assert.match(built.files['public/client.js'], /id:'email',name:'Email outbox'/);
});
