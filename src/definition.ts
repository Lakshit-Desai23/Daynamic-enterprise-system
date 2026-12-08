import { validateCondition } from './predicates.ts';
import { validateExperience } from './experience-schema.ts';
import { validateModules } from './modules.ts';
import type { Definition, Field } from './types.ts';
import { validators } from './validators.ts';
import { validateRollups } from './rollups.ts';
import { validateRecordPolicies } from './record-policies.ts';
import { validateFormulas } from './formulas.ts';
import { validateAutomations } from './automation-schema.ts';
import { assert } from './errors.ts';
export { AppError, assert } from './errors.ts';
const identifier = /^[a-z][a-z0-9_]{0,47}$/;
const forbidden = new Set(['__proto__', 'prototype', 'constructor']);
export function validId(id: unknown): id is string {
  return typeof id === 'string' && identifier.test(id) && !forbidden.has(id);
}
const bounded = (v: unknown, max = 120) =>
  typeof v === 'string' && v.trim().length > 0 && v.length <= max;
function uniqueIds(items: { id: string }[], label: string) {
  assert(Array.isArray(items) && items.length <= 100, `Invalid list of ${label}; maximum 100.`);
  const ids = new Set();
  for (const item of items) {
    assert(item && typeof item === 'object', `Invalid ${label} entry.`);
    assert(
      validId(item.id) && !ids.has(item.id),
      `Invalid or duplicate ${label} identifier: ${item.id}`,
    );
    ids.add(item.id);
  }
}
export function validateDefinition(input: unknown): Definition {
  assert(input && typeof input === 'object', 'Application definition is required.');
  const d = input as Definition;
  assert(d.version === 1, 'Unsupported definition version.');
  assert(typeof d.id === 'string' && /^[\w-]{1,100}$/.test(d.id), 'Invalid application ID.');
  assert(
    bounded(d.name) && typeof d.description === 'string' && d.description.length <= 1000,
    'Name or description is invalid.',
  );
  assert(Number.isInteger(d.revision) && d.revision > 0, 'Invalid revision.');
  assert(
    d.theme &&
      /^#[0-9a-f]{6}$/i.test(d.theme.primary) &&
      Number.isInteger(d.theme.radius) &&
      d.theme.radius >= 0 &&
      d.theme.radius <= 24 &&
      ['comfortable', 'compact'].includes(d.theme.density) &&
      ['sans', 'serif'].includes(d.theme.font) &&
      ['sidebar', 'top'].includes(d.theme.navigation),
    'Invalid theme.',
  );
  uniqueIds(d.models, 'models');
  uniqueIds(d.roles, 'roles');
  uniqueIds(d.workflows, 'workflows');
  assert(
    d.roles.some((r) => r.id === 'admin'),
    'Administrator role is required.',
  );
  for (const m of d.models) {
    assert(
      bounded(m.name) &&
        typeof m.description === 'string' &&
        m.description.length <= 1000 &&
        typeof m.enabled === 'boolean',
      'Invalid model.',
    );
    uniqueIds(m.fields, 'fields');
    assert(m.fields.length > 0, `${m.name} needs at least one field.`);
    for (const f of m.fields) {
      assert(
        bounded(f.name) &&
          Object.hasOwn(validators, f.type) &&
          typeof f.required === 'boolean' &&
          (f.unique === undefined || typeof f.unique === 'boolean'),
        `Invalid field: ${f.id}`,
      );
      assert(
        !(f.unique && f.type === 'multiselect'),
        `${f.name}: multi-select fields cannot be unique.`,
      );
      assert(
        !['file', 'image', 'signature'].includes(f.type) || (!f.required && !f.unique),
        `${f.name}: a file is attached after the record is saved, so file fields cannot be required or unique. Use a workflow condition "is not empty" to require one before a step.`,
      );
      if (f.type === 'select' || f.type === 'multiselect')
        assert(
          Array.isArray(f.options) &&
            f.options.length > 0 &&
            f.options.length <= 100 &&
            f.options.every((o) => bounded(o, 100)) &&
            new Set(f.options).size === f.options.length,
          `${f.name} needs unique, nonempty options.`,
        );
      if (f.type === 'relation')
        assert(
          d.models.some((target) => target.id === f.relation),
          `${f.name} needs an existing related model.`,
        );
    }
    validateFormulas(m);
    assert(
      m.screen &&
        ['table', 'cards'].includes(m.screen.layout) &&
        Array.isArray(m.screen.visible) &&
        m.screen.visible.length > 0 &&
        new Set(m.screen.visible).size === m.screen.visible.length &&
        m.screen.visible.every((id) => m.fields.some((f) => f.id === id)),
      `${m.name} needs valid visible fields.`,
    );
  }
  for (const role of d.roles) {
    assert(
      bounded(role.name) && Array.isArray(role.permissions) && role.permissions.length <= 100,
      'Invalid role.',
    );
    const seen = new Set();
    for (const p of role.permissions) {
      assert(p && typeof p === 'object', 'Invalid model permission.');
      assert(
        d.models.some((m) => m.id === p.model) &&
          !seen.has(p.model) &&
          ['read', 'create', 'update', 'delete'].every(
            (k) => typeof p[k as keyof typeof p] === 'boolean',
          ),
        'Invalid or duplicate model permission.',
      );
      seen.add(p.model);
      assert(
        p.read || !(p.create || p.update || p.delete),
        'Write permissions require read access.',
      );
      if (p.scope !== undefined) {
        const field = d.models
          .find((m) => m.id === p.model)!
          .fields.find((f) => f.id === p.scope!.field);
        assert(role.id !== 'admin', 'Administrators always see every record.');
        assert(
          field &&
            !field.formula &&
            !field.rollup &&
            ((p.scope.match === 'user' && field.type === 'user') ||
              (p.scope.match === 'branch' && ['text', 'select'].includes(field.type))),
          `${role.name}: record access needs a team-member field (own records) or a text/select field (branch).`,
        );
      }
      if (p.fields !== undefined) {
        const m = d.models.find((m) => m.id === p.model)!;
        assert(
          p.fields &&
            typeof p.fields === 'object' &&
            !Array.isArray(p.fields) &&
            Object.entries(p.fields).every(
              ([id, rule]) =>
                m.fields.some((f) => f.id === id) && ['hidden', 'readonly'].includes(rule),
            ),
          `${role.name}: invalid field access for ${m.name}.`,
        );
        assert(role.id !== 'admin', 'Administrators always see and edit every field.');
        for (const f of m.fields)
          assert(
            !p.create || !p.fields[f.id] || !f.required || !!f.formula || !!f.rollup,
            `${role.name} creates ${m.name} records, so the required field ${f.name} cannot be hidden or read-only for it.`,
          );
      }
    }
  }
  for (const w of d.workflows) {
    const model = d.models.find((m) => m.id === w.model);
    const state = model?.fields.find((f) => f.id === w.field);
    assert(
      bounded(w.name) &&
        typeof w.enabled === 'boolean' &&
        model &&
        state?.type === 'select' &&
        !state.formula &&
        !state.rollup &&
        state.options?.includes(w.initial),
      `${w.name}: choose a select field and valid initial state.`,
    );
    assert(
      !w.enabled ||
        d.workflows.filter(
          (other) => other.enabled && other.model === w.model && other.field === w.field,
        ).length === 1,
      'Only one active workflow may control a state field.',
    );
    uniqueIds(w.transitions, 'transitions');
    for (const t of w.transitions) {
      assert(
        bounded(t.name) &&
          state.options?.includes(t.from) &&
          state.options?.includes(t.to) &&
          t.from !== t.to,
        `${w.name}: invalid transition states.`,
      );
      assert(
        Array.isArray(t.roles) &&
          t.roles.length > 0 &&
          new Set(t.roles).size === t.roles.length &&
          t.roles.every((id) => d.roles.some((r) => r.id === id)),
        'Choose at least one valid transition role.',
      );
      if (t.approvals !== undefined)
        assert(
          Number.isInteger(t.approvals) && t.approvals >= 1 && t.approvals <= 20,
          'Approvals must be between one and twenty distinct users.',
        );
      if (t.conditions) {
        assert(
          ['all', 'any'].includes(t.conditions.mode) &&
            Array.isArray(t.conditions.items) &&
            t.conditions.items.length > 0 &&
            t.conditions.items.length <= 10,
          'Choose one to ten grouped conditions.',
        );
        t.conditions.items.forEach((c) => validateCondition(model, c));
      }
      if (t.condition) {
        const field = model.fields.find((f) => f.id === t.condition!.field);
        assert(
          field &&
            ['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'not_empty'].includes(t.condition.operator) &&
            typeof t.condition.value === 'string' &&
            t.condition.value.length <= 1000,
          'Invalid workflow condition.',
        );
        if (['gt', 'gte', 'lt', 'lte'].includes(t.condition.operator))
          assert(
            ['number', 'currency'].includes(field.type) &&
              t.condition.value.trim() !== '' &&
              Number.isFinite(Number(t.condition.value)),
            'Numeric comparisons require a numeric field and value.',
          );
      }
      if (t.action) {
        const field = model.fields.find((f) => f.id === t.action!.field);
        assert(
          field &&
            !field.formula &&
            !field.rollup &&
            typeof t.action.value === 'string' &&
            t.action.value.length <= 10000,
          'Invalid workflow action.',
        );
        assert(
          !d.workflows.some(
            (other) => other.enabled && other.model === w.model && other.field === field.id,
          ),
          'Actions cannot overwrite workflow state fields.',
        );
        coerceAction(field, t.action.value);
      }
    }
  }
  validateExperience(d);
  validateModules(d);
  validateRollups(d);
  validateRecordPolicies(d);
  if (d.businessPacks) {
    assert(
      Array.isArray(d.businessPacks) && d.businessPacks.length <= 50,
      'Too many installed packs.',
    );
    for (const p of d.businessPacks) {
      assert(
        p &&
          bounded(p.id) &&
          bounded(p.version) &&
          typeof p.namespace === 'string' &&
          p.namespace.length <= 12 &&
          Array.isArray(p.modules) &&
          p.modules.length <= 100 &&
          p.modules.every(validId) &&
          Array.isArray(p.models) &&
          p.models.length <= 100 &&
          p.models.every((id) => d.models.some((m) => m.id === id)),
        'Invalid installed pack metadata.',
      );
      if (p.moduleModels)
        assert(
          typeof p.moduleModels === 'object' &&
            !Array.isArray(p.moduleModels) &&
            Object.entries(p.moduleModels).every(
              ([id, models]) =>
                p.modules.includes(id) &&
                Array.isArray(models) &&
                models.every((model) => p.models.includes(model)),
            ),
          'Invalid business module model mapping.',
        );
    }
  }
  validateAutomations(d);
  return structuredClone(d);
}
export function coerceAction(field: Field, value: string): unknown {
  const converted = ['number', 'currency'].includes(field.type)
    ? value.trim() === ''
      ? NaN
      : Number(value)
    : field.type === 'boolean'
      ? value === 'true'
        ? true
        : value === 'false'
          ? false
          : undefined
      : value;
  assert(validators[field.type](converted, field), `Action value is invalid for ${field.name}.`);
  return converted;
}
