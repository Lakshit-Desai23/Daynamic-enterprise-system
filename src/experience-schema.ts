import type { Definition, Model, ValueMapping } from './types.ts';
import { assert } from './errors.ts';
import { validateCondition } from './predicates.ts';
import { pruneDocuments, validateDocuments } from './documents.ts';
const id = (v: unknown) =>
  typeof v === 'string' &&
  /^[a-z][a-z0-9_]{0,47}$/.test(v) &&
  !['constructor', 'prototype', '__proto__'].includes(v);
const text = (v: unknown, max = 120) =>
  typeof v === 'string' && v.trim().length > 0 && v.length <= max;
function list(items: any[], max: number, label: string) {
  assert(Array.isArray(items) && items.length <= max, `Invalid ${label} list.`);
  const seen = new Set();
  for (const item of items) {
    assert(item && id(item.id) && !seen.has(item.id), `Invalid or duplicate ${label} identifier.`);
    seen.add(item.id);
  }
}
function mappings(d: Definition, source: Model, target: Model, values: ValueMapping[]) {
  assert(
    Array.isArray(values) &&
      values.length <= 100 &&
      new Set(values.map((v) => v?.field)).size === values.length,
    'Invalid action field mappings.',
  );
  for (const v of values) {
    assert(
      v &&
        target.fields.some((f) => f.id === v.field && !f.formula && !f.rollup) &&
        !d.workflows.some((w) => w.enabled && w.model === target.id && w.field === v.field),
      'Action targets must be editable fields; use transitions for workflow states.',
    );
    assert(
      (v.source !== undefined) !== Object.hasOwn(v, 'value'),
      'Map a source field or a fixed value.',
    );
    if (v.source !== undefined)
      assert(
        ['$record', '$today'].includes(v.source) || source.fields.some((f) => f.id === v.source),
        'Unknown source mapping.',
      );
    if (v.operation)
      assert(
        ['set', 'add', 'subtract'].includes(v.operation) &&
          (v.operation === 'set' ||
            target.fields.some((f) => f.id === v.field && ['number', 'currency'].includes(f.type))),
        'Arithmetic mapping needs a numeric target.',
      );
    if (v.source === undefined)
      assert(
        v.value === null ||
          (['string', 'number', 'boolean'].includes(typeof v.value) &&
            (!(typeof v.value === 'number') || Number.isFinite(v.value))),
        'Invalid fixed value.',
      );
  }
}
export function validateExperience(d: Definition) {
  validateDocuments(d);
  for (const m of d.models) {
    if (m.attachments !== undefined)
      assert(typeof m.attachments === 'boolean', 'Invalid attachment setting.');
    for (const f of m.fields)
      if (f.showWhen) {
        validateCondition(m, f.showWhen);
        assert(
          f.showWhen.field !== f.id && !f.formula && !f.rollup,
          'Conditional visibility requires another input field.',
        );
      }
    if (m.form) {
      assert(
        Array.isArray(m.form.order) &&
          m.form.order.length === m.fields.length &&
          new Set(m.form.order).size === m.fields.length &&
          m.form.order.every((id) => m.fields.some((f) => f.id === id)),
        'Form order must include every field once.',
      );
      assert(
        m.form.help === undefined ||
          (typeof m.form.help === 'string' && m.form.help.length <= 1000),
        'Form help is too long.',
      );
      assert(
        !m.form.related || (Array.isArray(m.form.related) && m.form.related.length <= 20),
        'Invalid related sections.',
      );
      const seen = new Set();
      for (const section of m.form.related || []) {
        const child = d.models.find((m) => m.id === section?.model);
        assert(
          child &&
            child.fields.some(
              (f) => f.id === section.relation && f.type === 'relation' && f.relation === m.id,
            ) &&
            text(section.title) &&
            !seen.has(section.model + ':' + section.relation),
          'Choose a child model and its relationship to this model.',
        );
        seen.add(section.model + ':' + section.relation);
      }
    }
  }
  for (const m of d.models) {
    const active = new Set<string>(),
      done = new Set<string>();
    const visit = (id: string) => {
      if (done.has(id)) return;
      assert(!active.has(id), 'Conditional field visibility contains a cycle.');
      active.add(id);
      const f = m.fields.find((f) => f.id === id)!;
      if (f.showWhen) visit(f.showWhen.field);
      active.delete(id);
      done.add(id);
    };
    m.fields.forEach((f) => visit(f.id));
  }
  if (d.pages) {
    list(d.pages, 25, 'pages');
    for (const p of d.pages) {
      assert(
        text(p.name) &&
          ['grid', 'stack'].includes(p.layout) &&
          Array.isArray(p.roles) &&
          p.roles.length > 0 &&
          p.roles.every((id) => d.roles.some((r) => r.id === id)),
        'Invalid page settings.',
      );
      list(p.widgets, 20, 'widgets');
      for (const w of p.widgets) {
        assert(
          text(w.title) && ['metric', 'chart', 'list', 'text'].includes(w.kind),
          'Invalid widget.',
        );
        if (w.kind === 'text') {
          assert(typeof w.text === 'string' && w.text.length <= 3000, 'Widget text is too long.');
          continue;
        }
        const m = d.models.find((m) => m.id === w.model);
        assert(m, 'Widget needs an existing model.');
        if (w.filter) validateCondition(m, w.filter);
        if (w.kind !== 'list') {
          assert(
            ['count', 'sum', 'avg', 'min', 'max'].includes(w.metric || 'count'),
            'Invalid widget metric.',
          );
          if (w.metric && w.metric !== 'count')
            assert(
              m.fields.some((f) => f.id === w.field && ['number', 'currency'].includes(f.type)),
              'Choose a numeric widget field.',
            );
          if (w.kind === 'chart')
            assert(
              m.fields.some((f) => f.id === w.group),
              'Choose a grouping field.',
            );
        }
      }
    }
  }
  if (d.recordActions) {
    list(d.recordActions, 50, 'record actions');
    for (const a of d.recordActions) {
      const m = d.models.find((m) => m.id === a.model);
      assert(
        m &&
          text(a.name) &&
          Array.isArray(a.roles) &&
          a.roles.length > 0 &&
          a.roles.every((id) => d.roles.some((r) => r.id === id)) &&
          Array.isArray(a.steps) &&
          a.steps.length > 0 &&
          a.steps.length <= 10,
        'Invalid action button.',
      );
      if (a.trigger)
        assert(
          ['manual', 'created', 'updated', 'transition'].includes(a.trigger),
          'Invalid local action trigger.',
        );
      if (a.condition) validateCondition(m, a.condition);
      for (const step of a.steps) {
        assert(
          step && ['update', 'create', 'update_related'].includes(step.type),
          'Unknown local action.',
        );
        const target = step.type === 'update' ? m : d.models.find((m) => m.id === step.model);
        assert(target, 'Action target model does not exist.');
        if (step.type === 'update_related')
          assert(
            m.fields.some(
              (f) => f.id === step.relation && f.type === 'relation' && f.relation === target.id,
            ),
            'Choose a source relationship to the target record.',
          );
        if (step.type === 'update') assert(step.values.length > 0, 'Choose fields to update.');
        if (step.type === 'create')
          assert(
            step.values.every((v) => !v.operation || v.operation === 'set'),
            'Creation mappings must set values.',
          );
        if (step.type === 'create')
          assert(
            target.fields.some(
              (f) => f.id === step.relation && f.type === 'relation' && f.relation === m.id,
            ) && !step.values?.some((v) => v.field === step.relation),
            'Choose the child relationship; it is filled automatically.',
          );
        mappings(d, m, target, step.values);
      }
    }
  }
  if (d.onboarding) {
    assert(text(d.onboarding.title), 'Enter an onboarding title.');
    list(d.onboarding.steps, 20, 'onboarding steps');
    for (const step of d.onboarding.steps)
      assert(
        text(step.title) &&
          typeof step.description === 'string' &&
          step.description.length <= 1000 &&
          (!step.model || d.models.some((m) => m.id === step.model)),
        'Invalid onboarding step.',
      );
  }
}
export function pruneExperience(d: Definition, selected: Set<string>) {
  pruneDocuments(d, selected);
  for (const m of d.models)
    if (m.form?.related) m.form.related = m.form.related.filter((s) => selected.has(s.model));
  if (d.pages)
    d.pages = d.pages
      .map((p) => ({
        ...p,
        widgets: p.widgets.filter((w) => w.kind === 'text' || selected.has(w.model!)),
      }))
      .filter((p) => p.widgets.length);
  if (d.recordActions)
    d.recordActions = d.recordActions.filter(
      (a) =>
        selected.has(a.model) && a.steps.every((s) => s.type === 'update' || selected.has(s.model)),
    );
  if (d.onboarding)
    d.onboarding.steps = d.onboarding.steps.filter((s) => !s.model || selected.has(s.model));
}
