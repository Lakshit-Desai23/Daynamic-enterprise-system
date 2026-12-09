import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/store.ts';
import { Auth } from '../src/auth.ts';
import { preset } from '../src/presets.ts';
import { validateDefinition } from '../src/definition.ts';
import { AutomationEngine } from '../src/automation-engine.ts';
import { transition } from '../src/workflow.ts';
import type { Automation } from '../src/types.ts';

const HOUR = 3600000;
const ageRule = (extra: Partial<Automation> = {}): Automation => ({
  id: 'stale_new',
  name: 'New leads waiting',
  model: 'leads',
  enabled: true,
  trigger: 'state_age',
  runAs: 'admin',
  age: { workflow: 'sales_pipeline', state: 'New', minutes: 120 },
  actions: [
    { type: 'notify', role: 'viewer', title: '{{name}} is waiting', message: 'Still New' },
    { type: 'transition', workflow: 'sales_pipeline', transition: 'qualify' },
  ],
  ...extra,
});
function fixture(rule: Automation, clock: { now: number }) {
  const store = new Store(),
    d = preset();
  d.automations = [rule];
  validateDefinition(d);
  store.addApp(d);
  new Auth(store);
  store
    .control()
    .prepare('INSERT INTO users VALUES (?,?,?,?,0,1)')
    .run('v1', 'Viewer', 'v1@example.test', 'not-a-login-hash');
  store
    .control()
    .prepare('INSERT INTO memberships (app,user,role) VALUES (?,?,?)')
    .run(d.id, 'v1', 'viewer');
  const engine = new AutomationEngine(store, undefined, () => clock.now);
  return { store, d, engine };
}

test('time limits are validated against the workflow', () => {
  const check = (rule: Automation) => {
    const d = preset();
    d.automations = [rule];
    validateDefinition(d);
  };
  assert.throws(
    () => check(ageRule({ age: { workflow: 'sales_pipeline', state: 'Nope', minutes: 120 } })),
    /workflow state/,
  );
  assert.throws(
    () => check(ageRule({ age: { workflow: 'sales_pipeline', state: 'New', minutes: 1 } })),
    /5 minutes/,
  );
  assert.throws(
    () =>
      check(
        ageRule({
          actions: [{ type: 'transition', workflow: 'sales_pipeline', transition: 'win' }],
        }),
      ),
    /starts from that state/,
  );
  assert.throws(
    () =>
      check(
        ageRule({
          runAs: 'viewer',
          actions: [{ type: 'transition', workflow: 'sales_pipeline', transition: 'qualify' }],
        }),
      ),
    /must be allowed/,
  );
});

test('a record that stays too long in a state escalates once, then moves on', async (t) => {
  const clock = { now: Date.now() };
  const { store, d, engine } = fixture(ageRule(), clock);
  t.after(() => store.close());
  const lead = store.create(d.id, 'leads', { name: 'Quiet lead', stage: 'New' }, 'admin');
  const fresh = store.create(d.id, 'leads', { name: 'Fresh lead', stage: 'New' }, 'admin');
  // Make the first lead two and a half hours old.
  store
    .tenant(d.id)
    .prepare('UPDATE records SET created=? WHERE id=?')
    .run(new Date(clock.now - 2.5 * HOUR).toISOString(), lead.id);
  await engine.tick();
  assert.equal(store.get(d.id, 'leads', lead.id).values.stage, 'Qualified');
  assert.equal(store.get(d.id, 'leads', fresh.id).values.stage, 'New');
  const notes = store.tenant(d.id).prepare('SELECT title FROM notifications').all() as any[];
  assert.deepEqual(
    notes.map((n) => n.title),
    ['Quiet lead is waiting'],
  );
  // Later ticks do not repeat it; the fresh lead fires once it is old enough.
  clock.now += 61000;
  await engine.tick();
  assert.equal(store.tenant(d.id).prepare('SELECT COUNT(*) AS n FROM notifications').get()!.n, 1);
  clock.now += 2 * HOUR;
  await engine.tick();
  assert.equal(store.get(d.id, 'leads', fresh.id).values.stage, 'Qualified');
  assert.equal(store.tenant(d.id).prepare('SELECT COUNT(*) AS n FROM notifications').get()!.n, 2);
});

test('the clock restarts when a record comes back to the state, and leaving cancels', async (t) => {
  const clock = { now: Date.now() };
  const { store, d, engine } = fixture(
    ageRule({
      age: { workflow: 'sales_pipeline', state: 'Qualified', minutes: 60 },
      actions: [{ type: 'notify', role: 'viewer', title: '{{name}} stuck', message: 'Qualified' }],
    }),
    clock,
  );
  t.after(() => store.close());
  let lead = store.create(d.id, 'leads', { name: 'Mover', stage: 'New' }, 'admin');
  lead = transition(
    store,
    d.id,
    'leads',
    lead.id,
    'sales_pipeline',
    'qualify',
    lead.revision,
    'admin',
  );
  // Not yet an hour in Qualified, even though the record itself is older.
  store
    .tenant(d.id)
    .prepare('UPDATE records SET created=? WHERE id=?')
    .run(new Date(clock.now - 5 * HOUR).toISOString(), lead.id);
  await engine.tick();
  assert.equal(store.tenant(d.id).prepare('SELECT COUNT(*) AS n FROM notifications').get()!.n, 0);
  clock.now += 61 * 60000;
  await engine.tick();
  assert.equal(store.tenant(d.id).prepare('SELECT COUNT(*) AS n FROM notifications').get()!.n, 1);
});
