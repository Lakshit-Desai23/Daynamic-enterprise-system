import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { Store } from '../src/store.ts';
import { Auth } from '../src/auth.ts';
import { preset } from '../src/presets.ts';
import { validateDefinition } from '../src/definition.ts';
import { AutomationEngine } from '../src/automation-engine.ts';
import {
  ConnectorVault,
  ExternalOutcomeError,
  RetryableDeliveryError,
  whatsAppPayload,
} from '../src/connectors.ts';
import { compile } from '../src/compiler.ts';
import { importCsv } from '../src/data-tools.ts';
import type { Automation, Definition } from '../src/types.ts';
const rule = (extra: Partial<Automation> = {}): Automation => ({
  id: 'notice',
  name: 'New lead notice',
  model: 'leads',
  enabled: true,
  trigger: 'created',
  runAs: 'admin',
  actions: [{ type: 'notify', role: 'viewer', title: 'New {{name}}', message: 'Value {{value}}' }],
  ...extra,
});
function fixture(a?: Automation) {
  const store = new Store(),
    d = preset();
  d.automations = a ? [a] : [];
  validateDefinition(d);
  store.addApp(d);
  new Auth(store);
  return { store, d };
}
function user(store: Store, app: string, id: string, role = 'viewer') {
  store
    .control()
    .prepare('INSERT INTO users VALUES (?,?,?,?,0,1)')
    .run(id, id, id + '@example.test', 'not-a-login-hash');
  store
    .control()
    .prepare('INSERT INTO memberships (app,user,role) VALUES (?,?,?)')
    .run(app, id, role);
}
test('computed fields are immutable, chained and recomputed on every record write', (t) => {
  const store = new Store(),
    d = preset('procurement');
  t.after(() => store.close());
  validateDefinition(d);
  store.addApp(d);
  const vendor = store.create(d.id, 'vendors', { name: 'Supplier' }, 'admin');
  const row = store.create(
    d.id,
    'purchase_requests',
    { name: 'Laptops', vendor: vendor.id, quantity: 3, unit_price: 25000.25 },
    'admin',
  );
  assert.equal(row.values.total, 75000.75);
  assert.throws(
    () =>
      store.create(
        d.id,
        'purchase_requests',
        { name: 'Fake', vendor: vendor.id, quantity: 1, unit_price: 10, total: 1 },
        'admin',
      ),
    /read-only/,
  );
  const next = store.update(d.id, 'purchase_requests', row.id, { quantity: 2 }, 1, 'admin');
  assert.equal(next.values.total, 50000.5);
  assert.throws(
    () => store.update(d.id, 'purchase_requests', row.id, { quantity: 0 }, 2, 'admin'),
    /at least/,
  );
  assert.equal(store.get(d.id, 'purchase_requests', row.id).revision, 2);
  const changed = structuredClone(d);
  changed.models[1].fields.push({
    id: 'tax',
    name: 'Tax',
    type: 'currency',
    required: true,
    formula: { operator: 'percentage', operands: [{ field: 'total' }, { value: 10 }] },
  });
  store.saveDefinition(validateDefinition(changed), 1);
  assert.equal(store.get(d.id, 'purchase_requests', row.id).values.tax, 5000.05);
});
test('calculation cycles, incompatible operands and nonfinite results are rejected', (t) => {
  const { store, d } = fixture();
  t.after(() => store.close());
  const next = structuredClone(d);
  next.models[0].fields.push({
    id: 'ratio',
    name: 'Ratio',
    type: 'number',
    required: false,
    formula: { operator: 'divide', operands: [{ field: 'value' }, { value: 0 }] },
  });
  store.saveDefinition(validateDefinition(next), 1);
  assert.throws(
    () => store.create(d.id, 'leads', { name: 'Zero', value: 1 }, 'admin'),
    /division by zero/,
  );
  assert.equal(store.rawList(d.id, 'leads').length, 0);
  const cycle = structuredClone(next);
  cycle.models[0].fields.find((f) => f.id === 'ratio')!.formula!.operands = [
    { field: 'ratio' },
    { value: 1 },
  ];
  assert.throws(() => validateDefinition(cycle), /cycle/);
  const wrong = structuredClone(d);
  wrong.models[0].fields.push({
    id: 'bad',
    name: 'Bad',
    type: 'number',
    required: false,
    formula: { operator: 'add', operands: [{ field: 'name' }, { value: 1 }] },
  });
  assert.throws(() => validateDefinition(wrong), /numeric/);
});
test('CSV imports recompute calculated columns instead of trusting supplied results', (t) => {
  const store = new Store(),
    d = preset('procurement');
  t.after(() => store.close());
  store.addApp(d);
  const vendor = store.create(d.id, 'vendors', { name: 'Supplier' }, 'admin');
  importCsv(
    store,
    d.id,
    'purchase_requests',
    'admin',
    `name,vendor,quantity,unit_price,total\nCSV order,${vendor.id},2,7,999`,
  );
  assert.equal(store.rawList(d.id, 'purchase_requests')[0].values.total, 14);
});
test('record and event jobs commit or roll back together; inbox is scoped to assigned users', async (t) => {
  const { store, d } = fixture(rule());
  t.after(() => store.close());
  user(store, d.id, 'reader');
  const other = preset();
  store.addApp(other);
  user(store, other.id, 'outsider');
  const engine = new AutomationEngine(store),
    sink = store.onEvent!;
  store.onEvent = (...args) => {
    sink(...args);
    throw new Error('rollback fixture');
  };
  assert.throws(() => store.create(d.id, 'leads', { name: 'Rolled back' }, 'admin'));
  assert.equal(engine.jobs(d.id).length, 0);
  assert.equal(store.rawList(d.id, 'leads').length, 0);
  store.onEvent = sink;
  store.create(d.id, 'leads', { name: 'Visible', value: 10 }, 'admin');
  assert.equal(engine.jobs(d.id).length, 1);
  await engine.tick();
  assert.equal(engine.jobs(d.id)[0].status, 'succeeded');
  const notes = engine.inbox(d.id, 'reader', 'viewer');
  assert.equal(notes.length, 1);
  assert.equal(notes[0].title, 'New Visible');
  assert.equal(engine.inbox(d.id, 'outsider', 'viewer').length, 0);
  engine.markRead(d.id, 'outsider', notes[0].id as string);
  assert.equal(engine.inbox(d.id, 'reader', 'viewer')[0].is_read, 0);
  engine.markRead(d.id, 'reader', notes[0].id as string);
  assert.equal(engine.inbox(d.id, 'reader', 'viewer')[0].is_read, 1);
});
test('ordered actions resume from checkpoints without duplicate updates or notifications', async (t) => {
  const a = rule({
    actions: [
      { type: 'update', field: 'contact', value: 'Assigned' },
      { type: 'notify', role: 'viewer', title: 'Assigned {{contact}}', message: '{{name}}' },
      {
        type: 'whatsapp',
        phoneField: 'contact',
        consentField: 'consent',
        template: 'lead_update',
        language: 'en_US',
        parameters: ['name'],
      },
    ],
  });
  const store = new Store(),
    d = preset();
  d.models[0].fields.push({ id: 'consent', name: 'Consent', type: 'boolean', required: false });
  d.automations = [a];
  validateDefinition(d);
  store.addApp(d);
  new Auth(store);
  user(store, d.id, 'reader');
  t.after(() => store.close());
  let now = Date.now(),
    calls = 0;
  const engine = new AutomationEngine(
    store,
    async () => {
      calls++;
      if (calls === 1) throw new RetryableDeliveryError('Rate limited');
      return { accepted: true };
    },
    () => now,
  );
  const row = store.create(d.id, 'leads', { name: 'Checkpoint', consent: true }, 'admin');
  await engine.tick();
  assert.equal(engine.jobs(d.id)[0].status, 'queued');
  assert.equal(engine.jobs(d.id)[0].progress, 2);
  assert.equal(store.get(d.id, 'leads', row.id).revision, 2);
  assert.equal(engine.inbox(d.id, 'reader', 'viewer').length, 1);
  now += 30001;
  await engine.tick();
  assert.equal(engine.jobs(d.id)[0].status, 'succeeded');
  assert.equal(store.get(d.id, 'leads', row.id).revision, 2);
  assert.equal(engine.inbox(d.id, 'reader', 'viewer').length, 1);
  assert.equal(engine.jobs(d.id).length, 1);
  assert.equal(calls, 2);
});
test('unknown external delivery outcomes are not automatically retried', async (t) => {
  const { store, d } = fixture(
    rule({
      actions: [{ type: 'notify', role: 'viewer', title: 'Before send', message: 'Message' }],
    }),
  );
  t.after(() => store.close());
  const next = structuredClone(d);
  next.models[0].fields.push({ id: 'consent', name: 'Consent', type: 'boolean', required: false });
  next.automations![0].actions = [
    {
      type: 'whatsapp',
      phoneField: 'contact',
      consentField: 'consent',
      template: 'notice',
      language: 'en_US',
      parameters: [],
    },
  ];
  store.saveDefinition(validateDefinition(next), 1);
  let calls = 0;
  const engine = new AutomationEngine(store, async () => {
    calls++;
    throw new ExternalOutcomeError('Unknown delivery');
  });
  store.create(
    d.id,
    'leads',
    { name: 'Unknown', contact: '+919876543210', consent: true },
    'admin',
  );
  await engine.tick();
  const job = engine.jobs(d.id)[0];
  assert.equal(job.status, 'uncertain');
  await engine.tick();
  assert.equal(calls, 1);
  assert.throws(() => engine.retry(d.id, job.id as string), /possible duplicate/);
  engine.retry(d.id, job.id as string, true);
  assert.equal(engine.jobs(d.id)[0].status, 'queued');
});
test('missed schedules coalesce, persist next due times, and fan out once', async (t) => {
  let now = Date.now();
  const a = rule({
      trigger: 'schedule',
      schedule: { minutes: 1, startsAt: new Date(now - 600000).toISOString() },
    }),
    { store, d } = fixture(a);
  t.after(() => store.close());
  const engine = new AutomationEngine(store, undefined, () => now);
  store.create(d.id, 'leads', { name: 'A' }, 'admin');
  store.create(d.id, 'leads', { name: 'B' }, 'admin');
  await engine.tick(1);
  assert.equal(engine.jobs(d.id).filter((j) => j.kind === 'scan').length, 1);
  assert.equal(engine.jobs(d.id).filter((j) => j.kind === 'record').length, 2);
  await engine.tick();
  assert(engine.jobs(d.id).every((j) => j.status === 'succeeded'));
  await engine.tick();
  assert.equal(engine.jobs(d.id).length, 3);
  now += 60000;
  await engine.tick();
  assert.equal(engine.jobs(d.id).filter((j) => j.kind === 'scan').length, 2);
});
test('worker recovery marks interrupted sends uncertain and requeues local work', (t) => {
  const { store, d } = fixture(rule());
  t.after(() => store.close());
  let now = Date.now();
  const engine = new AutomationEngine(store, undefined, () => now);
  store.create(d.id, 'leads', { name: 'Local' }, 'admin');
  store.create(d.id, 'leads', { name: 'Sending' }, 'admin');
  const one = engine.claim(),
    two = engine.claim();
  store.tenant(d.id).prepare('UPDATE jobs SET sending=1 WHERE id=?').run(two.id);
  now += 60001;
  engine.recover();
  assert.equal(engine.jobs(d.id).find((j) => j.id === one.id)!.status, 'queued');
  assert.equal(engine.jobs(d.id).find((j) => j.id === two.id)!.status, 'uncertain');
});
test('multiple rules from one event cooperate without cancelling each other after an automation update', async (t) => {
  const { store, d } = fixture(
    rule({ id: 'tag', actions: [{ type: 'update', field: 'contact', value: 'Assigned' }] }),
  );
  t.after(() => store.close());
  user(store, d.id, 'reader');
  const next = structuredClone(d);
  next.automations!.push(
    rule({
      id: 'after_tag',
      actions: [{ type: 'notify', role: 'viewer', title: '{{contact}}', message: '{{name}}' }],
    }),
  );
  store.saveDefinition(validateDefinition(next), 1);
  const engine = new AutomationEngine(store),
    row = store.create(d.id, 'leads', { name: 'Two rules' }, 'admin');
  await engine.tick();
  assert(engine.jobs(d.id).every((j) => j.status === 'succeeded'));
  assert.equal(store.get(d.id, 'leads', row.id).values.contact, 'Assigned');
  assert.equal(engine.inbox(d.id, 'reader', 'viewer')[0].title, 'Assigned');
});
test('changed records and disabled rules cancel queued jobs; manual preview protects revisions', async (t) => {
  const { store, d } = fixture(rule());
  t.after(() => store.close());
  const engine = new AutomationEngine(store),
    row = store.create(d.id, 'leads', { name: 'Changed' }, 'admin');
  store.update(d.id, 'leads', row.id, { value: 2 }, 1, 'admin');
  assert.throws(() => engine.runOnce(d.id, 'notice', row.id, 1), /changed after preview/);
  assert.equal(engine.preview(d.id, 'notice', row.id).noChangesMade, true);
  await engine.tick();
  assert.equal(engine.jobs(d.id)[0].status, 'cancelled');
  const fresh = store.create(d.id, 'leads', { name: 'Disabled' }, 'admin');
  const next = store.definition(d.id);
  next.automations![0].enabled = false;
  store.saveDefinition(validateDefinition(next), 1);
  await engine.tick();
  assert(engine.jobs(d.id).every((j) => j.status === 'cancelled'));
  assert.equal(store.get(d.id, 'leads', fresh.id).revision, 1);
});
test('WhatsApp tokens are encrypted, masked and excluded from test-mode network calls', async (t) => {
  const { store, d } = fixture();
  t.after(() => store.close());
  const vault = new ConnectorVault(store, randomBytes(32));
  const config = vault.save(
    d.id,
    {
      enabled: true,
      mode: 'test',
      phoneNumberId: '12345',
      apiVersion: 'v25.0',
      token: 'private-token-value',
    },
    'owner',
  );
  assert.equal(config.tokenConfigured, true);
  assert(!JSON.stringify(config).includes('private-token-value'));
  const encrypted = store.tenant(d.id).prepare('SELECT secret FROM connectors').get()!
    .secret as string;
  assert(!encrypted.includes('private-token-value'));
  assert.equal(vault.decrypt(encrypted), 'private-token-value');
  let calls = 0;
  const action: any = {
    type: 'whatsapp',
    phoneField: 'phone',
    consentField: 'consent',
    template: 'notice',
    language: 'en_US',
    parameters: ['name'],
  };
  const result = await vault.send(
    d.id,
    action,
    { phone: '+919876543210', consent: true, name: 'A' },
    'job',
    async () => {
      calls++;
      return new Response('{}');
    },
  );
  assert.equal(result.simulated, true);
  assert.equal(calls, 0);
  assert.throws(
    () => whatsAppPayload(action, { phone: '+919876543210', consent: false, name: 'A' }),
    /consent/,
  );
  assert.throws(
    () =>
      vault.save(
        d.id,
        { enabled: true, mode: 'live', phoneNumberId: '123', apiVersion: 'v25.0' },
        'owner',
      ),
    /confirm live/,
  );
});
test('live adapter targets only Meta, confirms acceptance and protects ambiguous outcomes', async (t) => {
  const { store, d } = fixture();
  t.after(() => store.close());
  const vault = new ConnectorVault(store, randomBytes(32));
  vault.save(
    d.id,
    {
      enabled: true,
      mode: 'live',
      phoneNumberId: '123',
      apiVersion: 'v25.0',
      token: 'fixture-token',
      confirmLive: true,
    },
    'owner',
  );
  const action: any = {
      type: 'whatsapp',
      phoneField: 'phone',
      consentField: 'consent',
      template: 'notice',
      language: 'en_US',
      parameters: ['name'],
    },
    values = { phone: '+919876543210', consent: true, name: 'A' };
  const result = await vault.send(d.id, action, values, 'correlation', async (url, options) => {
    assert.equal(url, 'https://graph.facebook.com/v25.0/123/messages');
    assert.equal((options!.headers as any).Authorization, 'Bearer fixture-token');
    const payload = JSON.parse(options!.body as string);
    assert.equal(payload.to, '919876543210');
    assert.equal(payload.template.components[0].parameters[0].text, 'A');
    return new Response(JSON.stringify({ messages: [{ id: 'provider-id' }] }), { status: 200 });
  });
  assert.equal(result.accepted, true);
  await assert.rejects(
    () =>
      vault.send(d.id, action, values, 'x', async () => {
        throw new Error('timeout');
      }),
    ExternalOutcomeError,
  );
  await assert.rejects(
    () => vault.send(d.id, action, values, 'x', async () => new Response('{}', { status: 429 })),
    RetryableDeliveryError,
  );
});
test('selective exports include only selected automation, calculation and connector capabilities', async () => {
  const d = preset('procurement'),
    out = await compile(d, ['purchase_requests']);
  assert(out.files['src/automation-engine.ts']);
  assert(out.files['src/formulas.ts'].includes('formulaOrder'));
  assert(!out.files['src/connectors.ts']);
  assert(!out.files['public/automation-runtime.js'].includes('function mountConnector'));
  assert.equal(JSON.parse(out.files['app.json']).automations.length, 1);
  const onlyVendors = await compile(d, ['vendors']);
  assert(!onlyVendors.files['src/automation-engine.ts']);
  assert(!onlyVendors.files['src/formulas.ts'].includes('formulaOrder'));
  assert.deepEqual(JSON.parse(onlyVendors.files['app.json']).automations, []);
});
