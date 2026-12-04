import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/store.ts';
import { preset } from '../src/presets.ts';
import { validateDefinition } from '../src/definition.ts';
import {
  setupExperience,
  globalSearch,
  pageData,
  runRecordAction,
  installLocalTriggers,
} from '../src/experience-api.ts';
import { transition } from '../src/workflow.ts';
import { requirementsPlan } from '../src/requirements.ts';
import { PackLibrary } from '../src/pack-library.ts';
import { plan, compile } from '../src/compiler.ts';
import { previewPackInstall } from '../src/business-packs.ts';
const f = (id: string, type = 'text', extra: any = {}) => ({
  id,
  name: id,
  type,
  required: true,
  ...extra,
});
function fixture() {
  const d: any = preset('blank', 'Experience QA');
  d.models = [
    {
      id: 'projects',
      name: 'Projects',
      description: 'Projects',
      enabled: true,
      fields: [
        f('name'),
        f('stage', 'select', { options: ['Active', 'Closed'] }),
        f('budget', 'currency', { minimum: 0 }),
        f('approved', 'boolean'),
        f('details', 'text', { showWhen: { field: 'approved', operator: 'eq', value: 'true' } }),
      ],
      screen: { layout: 'table', visible: ['name', 'stage', 'budget'] },
    },
    {
      id: 'tasks',
      name: 'Tasks',
      description: 'Related tasks',
      enabled: true,
      fields: [
        f('name'),
        f('project', 'relation', { relation: 'projects' }),
        f('priority', 'select', { options: ['Normal', 'Urgent'] }),
      ],
      screen: { layout: 'table', visible: ['name', 'priority'] },
    },
  ];
  d.roles.forEach(
    (r: any) =>
      (r.permissions = d.models
        .filter((m: any) => r.id !== 'viewer' || m.id === 'projects')
        .map((m: any) => ({
          model: m.id,
          read: true,
          create: r.id === 'admin',
          update: r.id === 'admin',
          delete: r.id === 'admin',
        }))),
  );
  d.pages = [
    {
      id: 'overview',
      name: 'Overview',
      roles: ['admin', 'viewer'],
      layout: 'grid',
      widgets: [
        {
          id: 'count',
          kind: 'metric',
          title: 'Active projects',
          model: 'projects',
          metric: 'count',
          filter: { field: 'stage', operator: 'eq', value: 'Active' },
        },
        {
          id: 'sum',
          kind: 'metric',
          title: 'Budget',
          model: 'projects',
          metric: 'sum',
          field: 'budget',
        },
        {
          id: 'chart',
          kind: 'chart',
          title: 'By stage',
          model: 'projects',
          metric: 'count',
          group: 'stage',
        },
        { id: 'tasks', kind: 'list', title: 'Tasks', model: 'tasks' },
        { id: 'note', kind: 'text', title: 'Welcome', text: 'Hello' },
      ],
    },
  ];
  d.recordActions = [
    {
      id: 'followup',
      name: 'Create follow-up',
      model: 'projects',
      roles: ['admin'],
      steps: [
        {
          type: 'update',
          values: [
            { field: 'approved', value: true },
            { field: 'details', value: 'Reviewed' },
          ],
        },
        {
          type: 'create',
          model: 'tasks',
          relation: 'project',
          values: [
            { field: 'name', source: 'name' },
            { field: 'priority', value: 'Normal' },
          ],
        },
      ],
    },
  ];
  d.onboarding = {
    title: 'Welcome',
    steps: [
      {
        id: 'projects',
        title: 'Set up projects',
        description: 'Import or add projects.',
        model: 'projects',
      },
    ],
  };
  const s = new Store();
  setupExperience(s);
  s.addApp(validateDefinition(d));
  const create = (name = 'Example project', budget = 100, stage = 'Active') =>
    s.create(d.id, 'projects', { name, stage, budget, approved: false }, 'admin');
  return { s, d, create };
}
test('conditional required fields are enforced on the server and cyclic visibility is rejected', (t) => {
  const { s, d, create } = fixture();
  t.after(() => s.close());
  const row = create();
  assert.equal(row.values.details, undefined);
  assert.throws(
    () => s.update(d.id, 'projects', row.id, { approved: true }, 1, 'admin'),
    /details is required/,
  );
  assert.equal(s.get(d.id, 'projects', row.id).revision, 1);
  s.update(d.id, 'projects', row.id, { approved: true, details: 'Reviewed' }, 1, 'admin');
  const bad = structuredClone(d);
  bad.models[0].fields.find((f: any) => f.id === 'approved').showWhen = {
    field: 'details',
    operator: 'not_empty',
    value: '',
  };
  assert.throws(() => validateDefinition(bad), /cycle/);
});
test('global search and page widgets respect model permissions and aggregate the complete matching dataset', (t) => {
  const { s, d, create } = fixture();
  t.after(() => s.close());
  const row = create('Shared project', 100);
  create('Second project', 200);
  create('Closed project', 50, 'Closed');
  s.create(
    d.id,
    'tasks',
    { name: 'Secret shared task', project: row.id, priority: 'Normal' },
    'admin',
  );
  const viewer = globalSearch(s, d, 'viewer', 'Shared');
  assert.equal(viewer.total, 1);
  assert(viewer.results.every((r) => r.model === 'projects'));
  assert.equal(globalSearch(s, d, 'admin', 'Shared').total, 2);
  const page = pageData(s, d, 'viewer', 'overview');
  assert.equal((page.widgets.find((w) => w.id === 'count') as { value: unknown }).value, 2);
  assert.equal((page.widgets.find((w) => w.id === 'sum') as { value: unknown }).value, 350);
  assert(!page.widgets.some((w) => w.model === 'tasks'));
  assert.equal((page.widgets.find((w) => w.id === 'chart') as { rows: unknown[] }).rows.length, 2);
  assert.throws(() => pageData(s, d, 'member', 'overview'), /not available/);
  assert.throws(() => globalSearch(s, d, 'admin', 'x'), /2–100/);
});
test('record buttons update/create atomically and replay the same request without duplicate children', (t) => {
  const { s, d, create } = fixture();
  t.after(() => s.close());
  const row = create(),
    input = { action: 'followup', key: 'request_001', revision: 1 },
    first = runRecordAction(s, d, 'projects', row.id, 'admin', input);
  assert.equal(first.created.length, 1);
  assert.equal(s.rawList(d.id, 'tasks').length, 1);
  assert.equal(s.get(d.id, 'projects', row.id).values.approved, true);
  assert.deepEqual(runRecordAction(s, d, 'projects', row.id, 'admin', input), first);
  assert.equal(s.rawList(d.id, 'tasks').length, 1);
  assert.throws(
    () => runRecordAction(s, d, 'projects', row.id, 'admin', { ...input, revision: 2 }),
    /already used/,
  );
  assert.throws(() => runRecordAction(s, d, 'projects', row.id, 'viewer', input), /not available/);
  assert.throws(
    () => runRecordAction(s, d, 'projects', row.id, 'admin', { ...input, key: 'request_002' }),
    /Record changed/,
  );
});
test('a failed button step rolls back earlier updates, child inserts, audit events and request checkpoints', (t) => {
  const { s, d, create } = fixture();
  t.after(() => s.close());
  const bad = structuredClone(d);
  bad.recordActions[0].steps[1].values[1].value = 'Invalid';
  s.saveDefinition(validateDefinition(bad), 1);
  const row = create(),
    before = s.activity(d.id).length;
  assert.throws(
    () =>
      runRecordAction(s, s.definition(d.id), 'projects', row.id, 'admin', {
        action: 'followup',
        key: 'rollback_001',
        revision: 1,
      }),
    /priority must be a valid select/,
  );
  assert.equal(s.get(d.id, 'projects', row.id).values.approved, false);
  assert.equal(s.get(d.id, 'projects', row.id).revision, 1);
  assert.equal(s.rawList(d.id, 'tasks').length, 0);
  assert.equal(s.activity(d.id).length, before);
  assert.equal(s.tenant(d.id).prepare('SELECT COUNT(*) AS n FROM local_action_runs').get()!.n, 0);
});
test('page/action/form schema validation rejects unknown models, unsafe mappings and mismatched relationships', () => {
  const { s, d } = fixture();
  try {
    for (const change of [
      (x: any) => (x.pages[0].widgets[0].model = 'missing'),
      (x: any) => (x.recordActions[0].steps[0].values[0] = { field: 'budget', source: 'missing' }),
      (x: any) => (x.recordActions[0].steps[1].relation = 'name'),
      (x: any) => (x.models[0].form = { order: ['name'] }),
      (x: any) =>
        (x.models[0].form = {
          order: x.models[0].fields.map((f: any) => f.id),
          related: [{ model: 'tasks', relation: 'name', title: 'Bad' }],
        }),
    ]) {
      const next = structuredClone(d);
      change(next);
      assert.throws(() => validateDefinition(next));
    }
  } finally {
    s.close();
  }
});
test('requirements wizard builds editable modules, review flows, dashboard and onboarding without existing data', () => {
  const s = new Store();
  try {
    const library = new PackLibrary(s),
      before = s.apps().length,
      result = requirementsPlan(library, {
        name: 'Construction client',
        packs: [{ id: 'erp', modules: ['billing'] }],
        customForms: [{ name: 'Site visits', approval: true }],
        dashboard: true,
        attachments: true,
      });
    assert(result.definition.models.some((m) => m.id === 'site_visits'));
    assert(result.definition.workflows.some((w) => w.model === 'site_visits'));
    assert.equal(result.definition.pages!.length, 1);
    assert(result.definition.onboarding!.steps.length > 2);
    assert(result.definition.models.every((m) => m.attachments));
    assert.equal(s.apps().length, before);
    assert.throws(
      () => requirementsPlan(library, { name: 'Empty', packs: [], customForms: [] }),
      /at least one/,
    );
    const combined = requirementsPlan(library, {
      name: 'Combined',
      packs: [
        { id: 'erp', modules: ['masters'] },
        { id: 'srm', modules: ['suppliers'] },
      ],
    });
    assert.equal(combined.definition.models.filter((m) => m.id === 'vendors').length, 1);
  } finally {
    s.close();
  }
});
test('library copies rewire experience models and selective exports include action dependencies without the builder', async () => {
  const { s, d } = fixture();
  try {
    d.models[0].form = {
      order: d.models[0].fields.map((f: any) => f.id),
      related: [{ model: 'tasks', relation: 'project', title: 'Tasks' }],
    };
    const library = new PackLibrary(s),
      saved = library.save(
        validateDefinition(d),
        'Reusable experience',
        'Custom experience',
        'admin',
      ),
      copy = library.instantiate(saved.id, 'Client', undefined, 'branch');
    validateDefinition(copy);
    assert.equal((copy.recordActions![0].steps[1] as { model: string }).model, 'branch_tasks');
    assert.equal(copy.pages![0].widgets[0].model, 'branch_projects');
    assert.equal(copy.models[0].form!.related![0].model, 'branch_tasks');
    const blank = preset('blank', 'Install'),
      preview = previewPackInstall(blank, { pack: saved.id }, copy);
    assert.equal(preview.conflicts.length, 0);
    assert(preview.definition!.pages!.length);
    const output = await compile(copy, ['branch_projects']);
    assert(output.definition.models.some((m) => m.id === 'branch_tasks'));
    assert(output.files['src/experience-api.ts']);
    assert(output.files['public/app-experience.js']);
    assert(!output.files['public/experience-studio.js']);
    assert(!output.files['public/requirement-wizard.js']);
    validateDefinition(plan(copy, ['branch_tasks']).definition);
  } finally {
    s.close();
  }
});
test('local status-triggered actions update related balances and roll back the entire transition on failure', (t) => {
  const { s, d, create } = fixture();
  t.after(() => s.close());
  const next = structuredClone(d);
  next.models[1].fields.push(
    f('points', 'number', { minimum: 1 }),
    f('status', 'select', { options: ['Draft', 'Approved'] }),
  );
  next.workflows = [
    {
      id: 'task_review',
      name: 'Task review',
      model: 'tasks',
      field: 'status',
      initial: 'Draft',
      enabled: true,
      transitions: [
        { id: 'approve', name: 'Approve', from: 'Draft', to: 'Approved', roles: ['admin'] },
      ],
    },
  ];
  next.recordActions.push({
    id: 'consume_budget',
    name: 'Consume project budget',
    model: 'tasks',
    roles: ['admin'],
    trigger: 'transition',
    condition: { field: 'status', operator: 'eq', value: 'Approved' },
    steps: [
      {
        type: 'update_related',
        model: 'projects',
        relation: 'project',
        values: [{ field: 'budget', source: 'points', operation: 'subtract' }],
      },
    ],
  });
  s.saveDefinition(validateDefinition(next), 1);
  installLocalTriggers(s);
  const project = create(),
    task = s.create(
      d.id,
      'tasks',
      { name: 'Work', project: project.id, priority: 'Normal', points: 20 },
      'admin',
    );
  transition(s, d.id, 'tasks', task.id, 'task_review', 'approve', 1, 'admin');
  assert.equal(s.get(d.id, 'projects', project.id).values.budget, 80);
  const tooMuch = s.create(
      d.id,
      'tasks',
      { name: 'Too much', project: project.id, priority: 'Normal', points: 90 },
      'admin',
    ),
    audit = s.activity(d.id).length;
  assert.throws(
    () => transition(s, d.id, 'tasks', tooMuch.id, 'task_review', 'approve', 1, 'admin'),
    /budget must be at least 0/,
  );
  assert.equal(s.get(d.id, 'tasks', tooMuch.id).values.status, 'Draft');
  assert.equal(s.get(d.id, 'tasks', tooMuch.id).revision, 1);
  assert.equal(s.get(d.id, 'projects', project.id).values.budget, 80);
  assert.equal(s.activity(d.id).length, audit);
  assert.throws(
    () =>
      runRecordAction(s, s.definition(d.id), 'tasks', tooMuch.id, 'admin', {
        action: 'consume_budget',
        key: 'manual_denied',
        revision: 1,
      }),
    /different trigger/,
  );
});
test('approval quorum counts distinct users, enforces condition groups and invalidates votes after edits', (t) => {
  const d = preset('procurement'),
    approve = d.workflows[0].transitions.find((t) => t.id === 'approve')!;
  approve.approvals = 2;
  approve.conditions = {
    mode: 'all',
    items: [
      { field: 'total', operator: 'gte', value: '100' },
      { field: 'notes', operator: 'not_empty', value: '' },
    ],
  };
  const s = new Store();
  t.after(() => s.close());
  s.addApp(validateDefinition(d));
  const vendor = s.create(d.id, 'vendors', { name: 'Supplier' }, 'admin'),
    request = s.create(
      d.id,
      'purchase_requests',
      { name: 'Review', vendor: vendor.id, quantity: 1, unit_price: 100, notes: 'Check' },
      'admin',
    ),
    submitted = transition(
      s,
      d.id,
      'purchase_requests',
      request.id,
      'purchase_approval',
      'submit',
      1,
      'admin',
    ),
    a = { role: 'admin', userId: 'reviewer-a' },
    b = { role: 'admin', userId: 'reviewer-b' };
  const first = transition(
    s,
    d.id,
    'purchase_requests',
    request.id,
    'purchase_approval',
    'approve',
    submitted.revision,
    a,
  );
  assert.deepEqual(first.approvalProgress, { count: 1, required: 2 });
  assert.equal(
    transition(
      s,
      d.id,
      'purchase_requests',
      request.id,
      'purchase_approval',
      'approve',
      submitted.revision,
      a,
    ).approvalProgress!.count,
    1,
  );
  const edited = s.update(
    d.id,
    'purchase_requests',
    request.id,
    { notes: 'Updated review' },
    submitted.revision,
    'admin',
  );
  assert.equal(
    transition(
      s,
      d.id,
      'purchase_requests',
      request.id,
      'purchase_approval',
      'approve',
      edited.revision,
      b,
    ).approvalProgress!.count,
    1,
  );
  const done = transition(
    s,
    d.id,
    'purchase_requests',
    request.id,
    'purchase_approval',
    'approve',
    edited.revision,
    a,
  );
  assert.equal(done.values.status, 'Approved');
  assert.equal(done.revision, edited.revision + 1);
  assert.throws(
    () =>
      transition(
        s,
        d.id,
        'purchase_requests',
        request.id,
        'purchase_approval',
        'approve',
        edited.revision,
        b,
      ),
    /updated elsewhere/,
  );
  const bad = structuredClone(d);
  bad.workflows[0].transitions[1].conditions = { mode: 'any', items: [] };
  assert.throws(() => validateDefinition(bad), /one to ten/);
});
