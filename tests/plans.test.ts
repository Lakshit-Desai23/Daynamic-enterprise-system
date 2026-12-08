import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/store.ts';
import { Auth } from '../src/auth.ts';
import { preset } from '../src/presets.ts';
import { Plans } from '../src/plans.ts';
import { ApiKeys, setupPublicApi } from '../src/public-api.ts';
import { setupExperience } from '../src/experience-api.ts';

function studio() {
  const store = new Store(),
    d = preset();
  setupExperience(store);
  store.addApp(d);
  const auth = new Auth(store);
  setupPublicApi(store);
  const plans = new Plans(store);
  return { store, d, auth, plans };
}

test('ready-made plans exist and a plan can be added, edited and removed', () => {
  const { plans, d } = studio();
  assert.deepEqual(
    plans.plans().map((p) => p.name),
    ['Starter', 'Growth', 'Business'],
  );
  const id = plans.savePlan({
    name: 'Trial',
    max_users: 2,
    max_records: null,
    price: 'Free for 14 days',
  });
  assert.equal(plans.plans().find((p) => p.id === id)!.max_records, null);
  assert.throws(() => plans.savePlan({ name: 'Trial' }), /Another plan/);
  assert.throws(() => plans.savePlan({ name: 'Bad', max_users: -1 as any }), /whole numbers/);
  plans.assign(d.id, { plan: id }, 'owner');
  assert.throws(() => plans.removePlan(id), /Move the clients/);
  plans.assign(d.id, { plan: null }, 'owner');
  plans.removePlan(id);
});

test('limits stop records, people, storage and API keys going over the plan', async () => {
  const { store, d, auth, plans } = studio();
  const before = plans.usage(d.id).records;
  const id = plans.savePlan({
    name: 'Tiny',
    max_users: 1,
    max_records: before + 1,
    max_storage_mb: 1,
    max_api_keys: 1,
  });
  plans.assign(d.id, { plan: id }, 'owner');
  store.create(d.id, 'employees', { name: 'One', email: 'one@example.test' }, 'admin');
  assert.throws(
    () => store.create(d.id, 'employees', { name: 'Two', email: 'two@example.test' }, 'admin'),
    (e: any) => e.status === 402 && /Tiny plan allows/.test(e.message),
  );
  const keys = new ApiKeys(store);
  keys.create(d.id, 'First', 'admin', 'owner');
  assert.throws(() => keys.create(d.id, 'Second', 'admin', 'owner'), /API keys/);
  const person = await auth.createUser(
    { name: 'Asha', email: 'asha@example.test', password: 'A long enough password 1' },
    false,
  );
  auth.assign(d.id, person, 'member');
  assert.equal(plans.usage(d.id).users, 1);
  assert.throws(() => store.checkLimit!(d.id, 'users'), /1 people/);
  assert.throws(() => store.checkLimit!(d.id, 'storage', 2_000_000), /MB of storage/);
  store.checkLimit!(d.id, 'storage', 1000);
  // A workspace without a plan has no limits.
  plans.assign(d.id, { plan: null }, 'owner');
  store.create(d.id, 'employees', { name: 'Two', email: 'two@example.test' }, 'admin');
});

test('a paused workspace is refused, and the overview shows plan, status and usage', () => {
  const { store, d, plans } = studio();
  store.create(d.id, 'employees', { name: 'One', email: 'one@example.test' }, 'admin');
  plans.assign(d.id, { status: 'paused', notes: 'Renewal due 1 Jan' }, 'owner');
  assert.throws(
    () => store.checkActive!(d.id),
    (e: any) => e.status === 423,
  );
  const view = plans.overview();
  const w = view.workspaces.find((x) => x.id === d.id)!;
  assert.equal(w.status, 'paused');
  assert.equal(w.notes, 'Renewal due 1 Jan');
  assert.ok(w.usage.records > 0 && w.usage.storageBytes > 0);
  assert.throws(() => plans.assign(d.id, { status: 'deleted' }, 'owner'), /active or paused/);
  plans.assign(d.id, { status: 'active' }, 'owner');
  store.checkActive!(d.id);
});
