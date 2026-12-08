import type { Definition, Model } from './types.ts';
import type { Store } from './store.ts';
import { assert } from './errors.ts';
import { validators } from './validators.ts';
export function validateRecordPolicies(d: Definition) {
  for (const m of d.models) {
    if (m.uniqueTogether) {
      assert(
        Array.isArray(m.uniqueTogether) && m.uniqueTogether.length <= 10,
        'Maximum ten unique key groups.',
      );
      for (const keys of m.uniqueTogether)
        assert(
          Array.isArray(keys) &&
            keys.length >= 2 &&
            keys.length <= 5 &&
            new Set(keys).size === keys.length &&
            keys.every((k) => m.fields.some((f) => f.id === k && !f.formula && !f.rollup)),
          'Invalid combined unique key.',
        );
    }
    if (m.lockedWhen) {
      const f = m.fields.find((f) => f.id === m.lockedWhen!.field);
      assert(
        f?.type === 'select' &&
          Array.isArray(m.lockedWhen.states) &&
          m.lockedWhen.states.length > 0 &&
          m.lockedWhen.states.every((s) => f.options?.includes(s)),
        `${m.name}: invalid locked states.`,
      );
    }
    if (m.referenceLocks) {
      assert(
        Array.isArray(m.referenceLocks) && m.referenceLocks.length <= 10,
        'Maximum ten parent-lock policies per model.',
      );
      for (const lock of m.referenceLocks) {
        assert(lock && typeof lock === 'object', 'Invalid parent lock.');
        const relation = m.fields.find((f) => f.id === lock.relation),
          target = d.models.find((m) => m.id === relation?.relation),
          field = target?.fields.find((f) => f.id === lock.field);
        assert(
          relation?.type === 'relation' &&
            field?.type === 'select' &&
            Array.isArray(lock.states) &&
            lock.states.length > 0 &&
            lock.states.every((s) => field.options?.includes(s)),
          'Invalid parent-record lock policy.',
        );
      }
    }
    if (m.rules) {
      assert(
        Array.isArray(m.rules) && m.rules.length <= 20,
        'Maximum twenty record rules per model.',
      );
      const ids = new Set<string>();
      for (const rule of m.rules) {
        assert(rule && typeof rule === 'object', 'Invalid record rule.');
        const left = m.fields.find((f) => f.id === rule.left),
          right = rule.rightField ? m.fields.find((f) => f.id === rule.rightField) : null;
        assert(
          rule &&
            typeof rule.id === 'string' &&
            /^[a-z][a-z0-9_]{0,47}$/.test(rule.id) &&
            !ids.has(rule.id) &&
            left &&
            ['eq', 'neq', 'gt', 'gte', 'lt', 'lte'].includes(rule.operator) &&
            typeof rule.message === 'string' &&
            rule.message.length > 0 &&
            rule.message.length <= 300,
          'Invalid record validation rule.',
        );
        ids.add(rule.id);
        assert(
          !['multiselect', 'file', 'image', 'signature'].includes(left.type),
          'Record rules cannot compare multi-select or file fields.',
        );
        if (rule.when) {
          const conditionField = m.fields.find((f) => f.id === rule.when!.field);
          assert(
            conditionField && validators[conditionField.type](rule.when.value, conditionField),
            'Rule condition value must match its field type.',
          );
        }
        if (rule.value !== undefined)
          assert(
            validators[left.type](rule.value, left),
            'Comparison value must match its field type.',
          );
        assert(
          !!rule.rightField !== (rule.value !== undefined),
          'Choose a comparison field or a literal value.',
        );
        if (right)
          assert(
            right.type === left.type ||
              (['number', 'currency'].includes(left.type) &&
                ['number', 'currency'].includes(right.type)),
            'Comparison fields need compatible types.',
          );
        if (rule.rightField) assert(right, 'Unknown comparison field.');
        if (!['eq', 'neq'].includes(rule.operator))
          assert(
            ['number', 'currency', 'date', 'datetime', 'time'].includes(left.type),
            'Ordered comparisons need numeric, date or time fields.',
          );
      }
    }
  }
}
export function checkRecordRules(m: Model, values: Record<string, unknown>) {
  for (const r of m.rules || []) {
    if (r.when && values[r.when.field] !== r.when.value) continue;
    const a = values[r.left],
      b = r.rightField ? values[r.rightField] : r.value;
    if (a === undefined || a === null || a === '' || b === undefined || b === null || b === '')
      continue;
    const ok =
      r.operator === 'eq'
        ? a === b
        : r.operator === 'neq'
          ? a !== b
          : r.operator === 'gt'
            ? (a as any) > b
            : r.operator === 'gte'
              ? (a as any) >= b
              : r.operator === 'lt'
                ? (a as any) < b
                : (a as any) <= b;
    assert(ok, r.message, 422);
  }
}
export function checkReferenceLocks(
  store: Store,
  d: Definition,
  m: Model,
  values: Record<string, unknown>,
) {
  for (const lock of m.referenceLocks || []) {
    const value = values[lock.relation];
    if (typeof value !== 'string' || !value) continue;
    const relation = m.fields.find((f) => f.id === lock.relation)!,
      parent = store.get(d.id, relation.relation!, value);
    assert(
      !lock.states.includes(String(parent.values[lock.field])),
      `${m.name} cannot be changed while the related record is ${parent.values[lock.field]}.`,
      409,
    );
  }
}
export function checkRecordLock(
  store: Store,
  d: Definition,
  m: Model,
  values: Record<string, unknown>,
  transition = false,
) {
  if (!transition && m.lockedWhen)
    assert(
      !m.lockedWhen.states.includes(String(values[m.lockedWhen.field])),
      `${m.name} is locked in state ${values[m.lockedWhen.field]}. Use an authorized workflow transition.`,
      409,
    );
  checkReferenceLocks(store, d, m, values);
}
