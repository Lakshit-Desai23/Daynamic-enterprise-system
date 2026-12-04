import type { Condition, Model } from './types.ts';
import { assert } from './errors.ts';
export function matches(c: Condition, value: unknown) {
  if (Array.isArray(value)) {
    if (c.operator === 'not_empty') return value.length > 0;
    if (c.operator === 'eq') return value.includes(c.value);
    if (c.operator === 'neq') return !value.includes(c.value);
    return false;
  }
  if (c.operator === 'not_empty') return value !== undefined && value !== null && value !== '';
  if (c.operator === 'eq')
    return value !== undefined && value !== null && String(value) === c.value;
  if (c.operator === 'neq') return String(value ?? '') !== c.value;
  if (typeof value !== 'number' || !Number.isFinite(Number(c.value))) return false;
  return c.operator === 'gt'
    ? value > Number(c.value)
    : c.operator === 'gte'
      ? value >= Number(c.value)
      : c.operator === 'lt'
        ? value < Number(c.value)
        : value <= Number(c.value);
}
export function validateCondition(m: Model, c: Condition) {
  assert(
    c &&
      typeof c === 'object' &&
      m.fields.some((f) => f.id === c.field) &&
      ['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'not_empty'].includes(c.operator) &&
      typeof c.value === 'string' &&
      c.value.length <= 1000,
    'Invalid condition.',
  );
  if (['gt', 'gte', 'lt', 'lte'].includes(c.operator))
    assert(
      m.fields.some((f) => f.id === c.field && ['number', 'currency'].includes(f.type)) &&
        c.value.trim() !== '' &&
        Number.isFinite(Number(c.value)),
      'Numeric comparisons need a numeric field and value.',
    );
}
