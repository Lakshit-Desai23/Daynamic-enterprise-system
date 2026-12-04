import { test } from 'node:test';
import assert from 'node:assert/strict';
import { prepareWorkflow, availableStateFields } from '../public/workflow-setup.js';
import { preset } from '../src/presets.ts';
import { validateDefinition } from '../src/definition.ts';
import { Store } from '../src/store.ts';
import { transition } from '../src/workflow.ts';
import { previewMigration } from '../src/lifecycle.ts';
test('guided setup creates a model, state field and usable workflow atomically from a blank pack', () => {
  const d = preset('blank', 'Blank pack'),
    s = new Store();
  try {
    s.addApp(d);
    const result = prepareWorkflow(d, {
      name: 'Request approval',
      model: '__new',
      modelName: 'Requests',
      field: '__new',
      fieldName: 'Status',
      states: 'Draft\nSubmitted\nApproved',
      initial: 'Draft',
      sequential: true,
    });
    assert.equal(d.models.length, 0);
    assert.equal(result.createdModel, true);
    assert.equal(result.createdField, true);
    s.saveDefinition(validateDefinition(result.definition), 1);
    const row = s.create(d.id, result.workflow.model, { name: 'Example request' }, 'admin');
    assert.equal(row.values.status, 'Draft');
    const moved = transition(
      s,
      d.id,
      result.workflow.model,
      row.id,
      result.workflow.id,
      'step_1',
      1,
      'admin',
    );
    assert.equal(moved.values.status, 'Submitted');
    assert.deepEqual(result.workflow.transitions[0].roles, ['admin']);
  } finally {
    s.close();
  }
});
test('guided setup excludes controlled fields, preserves existing options and accepts an available select field', () => {
  const d = preset('crm'),
    model = d.models[0];
  model.fields.push({
    id: 'review',
    name: 'Review',
    type: 'select',
    required: false,
    options: ['Waiting', 'Reviewed'],
  });
  assert.deepEqual(
    availableStateFields(d, model).map((f: { id: string }) => f.id),
    ['review'],
  );
  const result = prepareWorkflow(d, {
    name: 'Review process',
    model: model.id,
    field: 'review',
    initial: 'Waiting',
    sequential: false,
  });
  validateDefinition(result.definition);
  assert.equal(result.createdField, false);
  assert.equal(result.workflow.transitions.length, 0);
  assert.deepEqual(d.models[0].fields.at(-1)!.options, ['Waiting', 'Reviewed']);
  assert.throws(
    () =>
      prepareWorkflow(d, {
        name: 'Duplicate control',
        model: model.id,
        field: 'stage',
        initial: 'New',
      }),
    /only one active workflow/,
  );
});
test('adding workflow states to populated models uses a non-mutating migration preview with initial-state defaults', () => {
  const d = preset('crm'),
    s = new Store();
  try {
    s.addApp(d);
    s.create(d.id, 'leads', { name: 'Existing client' }, 'admin');
    const result = prepareWorkflow(d, {
      name: 'Internal review',
      model: 'leads',
      field: '__new',
      fieldName: 'Status',
      states: 'Draft\nReviewed',
      initial: 'Draft',
    });
    const next = validateDefinition(result.definition);
    assert.throws(() => s.saveDefinition(next, 1), /Status is required/);
    assert.equal(s.definition(d.id).revision, 1);
    const preview = previewMigration(s, d.id, {
      definition: next,
      revision: 1,
      allowRemoval: false,
      defaults: { leads: { status: 'Draft' } },
    });
    assert.equal(preview.updated, 1);
    assert.equal(s.rawList(d.id, 'leads')[0].values.status, undefined);
  } finally {
    s.close();
  }
});
test('invalid states, missing initial states and bad models fail before any definition changes', () => {
  const d = preset('blank'),
    input = {
      name: 'Review',
      model: '__new',
      modelName: 'Requests',
      field: '__new',
      states: 'Draft\nReviewed',
      initial: 'Draft',
    };
  for (const change of [
    { states: 'Draft\nDraft' },
    { states: 'Draft' },
    { initial: 'Unknown' },
    { name: '' },
    { model: 'missing' },
  ])
    assert.throws(() => prepareWorkflow(d, { ...input, ...change }));
  assert.equal(d.models.length, 0);
  assert.equal(d.workflows.length, 0);
});
