import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/store.ts';
import { preset } from '../src/presets.ts';
import { validateDefinition } from '../src/definition.ts';
import { transition } from '../src/workflow.ts';
import { plan, compile } from '../src/compiler.ts';
import { zip } from '../src/zip.ts';
import type { Definition } from '../src/types.ts';
const fixture = (kind = 'operations') => {
  const d = validateDefinition(preset(kind)),
    store = new Store();
  store.addApp(d);
  return { d, store };
};
function expectStatus(fn: () => unknown, status: number) {
  assert.throws(fn, (error: any) => error.status === status);
}

test('required fields, primitive types, real dates, and unknown fields are validated', (t) => {
  const { d, store } = fixture();
  t.after(() => store.close());
  expectStatus(() => store.create(d.id, 'employees', { name: 'A' }, 'admin'), 400);
  expectStatus(() => store.create(d.id, 'employees', { name: 'A', email: 'bad' }, 'admin'), 400);
  expectStatus(
    () =>
      store.create(
        d.id,
        'employees',
        { name: 'A', email: 'a@example.com', joined: '2026-02-30' },
        'admin',
      ),
    400,
  );
  expectStatus(
    () =>
      store.create(d.id, 'employees', { name: 'A', email: 'a@example.com', secret: 1 }, 'admin'),
    400,
  );
  expectStatus(() => store.create(d.id, 'leads', { name: 'A', value: '100' }, 'admin'), 400);
  expectStatus(() => store.create(d.id, 'leads', { name: 'A', value: 1.234 }, 'admin'), 400);
  expectStatus(() => store.create(d.id, 'leads', undefined as any, 'admin'), 400);
  const row = store.create(d.id, 'leads', { name: 'A', value: 1.23 }, 'admin');
  assert.equal(row.values.stage, 'New');
});
test('permissions default to deny and role checks run on writes and reads', (t) => {
  const { d, store } = fixture();
  t.after(() => store.close());
  expectStatus(() => store.create(d.id, 'leads', { name: 'A' }, 'viewer'), 403);
  expectStatus(() => store.list(d.id, 'leads', 'unknown'), 403);
  const row = store.create(d.id, 'leads', { name: 'A' }, 'member');
  expectStatus(() => store.delete(d.id, 'leads', row.id, 1, 'member'), 403);
  assert.equal(store.list(d.id, 'leads', 'viewer').length, 1);
});
test('records and unique constraints are isolated by application and model', (t) => {
  const { d, store } = fixture();
  t.after(() => store.close());
  const other = preset();
  store.addApp(other);
  store.create(d.id, 'employees', { name: 'A', email: 'same@example.com' }, 'admin');
  expectStatus(
    () => store.create(d.id, 'employees', { name: 'B', email: 'same@example.com' }, 'admin'),
    409,
  );
  store.create(other.id, 'employees', { name: 'C', email: 'same@example.com' }, 'admin');
  assert.equal(store.list(d.id, 'employees', 'admin')[0].values.name, 'A');
  assert.equal(store.list(other.id, 'employees', 'admin')[0].values.name, 'C');
});
test('relationships require an existing record in the same app and block referenced deletes', (t) => {
  const { d, store } = fixture();
  t.after(() => store.close());
  const other = preset();
  store.addApp(other);
  const outsider = store.create(
    other.id,
    'employees',
    { name: 'Outside', email: 'o@example.com' },
    'admin',
  );
  expectStatus(
    () =>
      store.create(
        d.id,
        'leave_requests',
        { employee: outsider.id, start: '2026-10-30', days: 2 },
        'admin',
      ),
    400,
  );
  const employee = store.create(d.id, 'employees', { name: 'A', email: 'a@example.com' }, 'admin');
  const leave = store.create(
    d.id,
    'leave_requests',
    { employee: employee.id, start: '2026-10-30', days: 2 },
    'admin',
  );
  expectStatus(() => store.delete(d.id, 'employees', employee.id, 1, 'admin'), 409);
  store.delete(d.id, 'leave_requests', leave.id, 1, 'admin');
  store.delete(d.id, 'employees', employee.id, 1, 'admin');
  assert.equal(store.list(d.id, 'employees', 'admin').length, 0);
});
test('optimistic revision checks prevent lost record and definition updates', (t) => {
  const { d, store } = fixture();
  t.after(() => store.close());
  const row = store.create(d.id, 'leads', { name: 'A' }, 'admin');
  const next = store.update(d.id, 'leads', row.id, { name: 'B' }, 1, 'admin');
  assert.equal(next.revision, 2);
  expectStatus(() => store.update(d.id, 'leads', row.id, { name: 'C' }, 1, 'admin'), 409);
  expectStatus(() => store.delete(d.id, 'leads', row.id, 1, 'admin'), 409);
  store.saveDefinition(structuredClone(d), 1);
  expectStatus(() => store.saveDefinition(structuredClone(d), 1), 409);
  assert.equal(store.get(d.id, 'leads', row.id).values.name, 'B');
});
test('state changes cannot bypass the workflow through create or update', (t) => {
  const { d, store } = fixture();
  t.after(() => store.close());
  expectStatus(() => store.create(d.id, 'leads', { name: 'A', stage: 'Won' }, 'admin'), 400);
  const row = store.create(d.id, 'leads', { name: 'A' }, 'admin');
  expectStatus(() => store.update(d.id, 'leads', row.id, { stage: 'Won' }, 1, 'admin'), 400);
  expectStatus(
    () => transition(store, d.id, 'leads', row.id, 'sales_pipeline', 'win', 1, 'admin'),
    409,
  );
});
test('transition conditions, role restrictions, atomic actions and audit trail', (t) => {
  const { d, store } = fixture();
  t.after(() => store.close());
  const row = store.create(d.id, 'leads', { name: 'A', value: 0 }, 'admin');
  transition(store, d.id, 'leads', row.id, 'sales_pipeline', 'qualify', 1, 'member');
  transition(store, d.id, 'leads', row.id, 'sales_pipeline', 'propose', 2, 'member');
  const before = store.activity(d.id).length;
  expectStatus(
    () => transition(store, d.id, 'leads', row.id, 'sales_pipeline', 'win', 3, 'member'),
    422,
  );
  assert.equal(store.get(d.id, 'leads', row.id).revision, 3);
  assert.equal(store.activity(d.id).length, before);
  store.update(d.id, 'leads', row.id, { value: 100 }, 3, 'admin');
  const won = transition(store, d.id, 'leads', row.id, 'sales_pipeline', 'win', 4, 'admin');
  assert.equal(won.values.stage, 'Won');
  const employee = store.create(d.id, 'employees', { name: 'A', email: 'a@example.com' }, 'admin');
  const leave = store.create(
    d.id,
    'leave_requests',
    { employee: employee.id, start: '2026-10-30', days: 2 },
    'member',
  );
  transition(store, d.id, 'leave_requests', leave.id, 'leave_approval', 'submit', 1, 'member');
  expectStatus(
    () =>
      transition(store, d.id, 'leave_requests', leave.id, 'leave_approval', 'approve', 2, 'member'),
    403,
  );
  const next = structuredClone(d);
  next.workflows[1].transitions[1].action = { field: 'reason', value: 'Reviewed by manager' };
  store.saveDefinition(validateDefinition(next), 1);
  const approved = transition(
    store,
    d.id,
    'leave_requests',
    leave.id,
    'leave_approval',
    'approve',
    2,
    'admin',
  );
  assert.equal(approved.values.status, 'Approved');
  assert.equal(approved.values.reason, 'Reviewed by manager');
  assert.equal(store.activity(d.id)[0].event, 'workflow.transition');
});
test('incompatible schema edits fail without modifying the saved definition', (t) => {
  const { d, store } = fixture();
  t.after(() => store.close());
  store.create(d.id, 'employees', { name: 'A', email: 'a@example.com' }, 'admin');
  const next = structuredClone(d);
  next.models[1].fields[0].type = 'number';
  expectStatus(() => store.saveDefinition(validateDefinition(next), 1), 409);
  const required = structuredClone(d);
  required.models[1].fields.find((f) => f.id === 'joined')!.required = true;
  expectStatus(() => store.saveDefinition(validateDefinition(required), 1), 400);
  assert.equal(store.definition(d.id).revision, 1);
  assert.equal(store.definition(d.id).models[1].fields[0].type, 'text');
});
test('definition rejects unsafe identifiers, invalid references, invalid workflow actions and duplicate controllers', () => {
  const cases: ((d: Definition) => void)[] = [
    (d) => (d.models[0].id = 'constructor'),
    (d) => (d.models[0].fields[0].id = 'bad.name'),
    (d) => (d.models[2].fields[0].relation = 'missing'),
    (d) => d.workflows.push({ ...d.workflows[0], id: 'copy' }),
    (d) => (d.workflows[0].transitions[0].action = { field: 'value', value: 'abc' }),
    (d) => (d.workflows[0].transitions[0].action = { field: 'stage', value: 'Won' }),
    (d) => d.roles[0].permissions.push(d.roles[0].permissions[0]),
  ];
  for (const change of cases) {
    const d = preset();
    change(d);
    expectStatus(() => validateDefinition(d), 400);
  }
});
test('selective build resolves relationships transitively and removes unrelated configuration', () => {
  const d = preset();
  const p = plan(d, ['leave_requests']);
  assert.deepEqual(
    p.definition.models.map((m) => m.id),
    ['employees', 'leave_requests'],
  );
  assert.deepEqual(p.dependencies, ['employees']);
  assert.deepEqual(p.workflows, ['leave_approval']);
  assert.deepEqual(p.excluded, ['leads']);
  assert(p.definition.roles.every((r) => r.permissions.every((p) => p.model !== 'leads')));
  const circular = preset('erp_starter');
  circular.models[0].fields.push({
    id: 'order',
    name: 'Order',
    type: 'relation',
    required: false,
    relation: 'orders',
  });
  assert.equal(plan(circular, ['orders']).definition.models.length, 2);
  expectStatus(() => plan(d, []), 400);
  expectStatus(() => plan(d, ['missing']), 400);
});
test('compiler omits builder, presets, excluded modules, unused validators and unnecessary workflow engine', async () => {
  const d = preset();
  const out = await compile(d, ['employees']);
  assert(
    !Object.keys(out.files).some(
      (f) =>
        f.includes('studio') ||
        f.includes('presets') ||
        f.includes('compiler') ||
        f.includes('workflow.ts'),
    ),
  );
  assert(!out.files['app.json'].includes('leads'));
  assert(!out.files['src/validators.ts'].includes('currency:'));
  assert(out.files['src/validators.ts'].includes('email:'));
  assert(!out.files['server.ts'].includes('import { transition }'));
  const built = await compile(d, ['leads']);
  assert(built.files['src/workflow.ts']);
  assert.equal(JSON.parse(built.files['build-manifest.json']).definitionRevision, 1);
  const archive = zip(out.files);
  assert.equal(archive.readUInt32LE(), 0x04034b50);
  assert.equal(archive.readUInt32LE(archive.length - 22), 0x06054b50);
});
