import type { Model, Formula } from './types.ts';
import { assert } from './errors.ts';
const numeric = new Set(['add', 'subtract', 'multiply', 'divide', 'percentage', 'days_between']);
export function formulaOrder(model: Model): string[] {
  const order: string[] = [],
    visiting = new Set<string>(),
    done = new Set<string>();
  const visit = (id: string) => {
    if (done.has(id)) return;
    assert(!visiting.has(id), `${model.name}: calculated fields contain a dependency cycle.`);
    visiting.add(id);
    const field = model.fields.find((f) => f.id === id)!;
    for (const operand of field.formula?.operands || [])
      if ('field' in operand && model.fields.find((f) => f.id === operand.field)?.formula)
        visit(operand.field);
    visiting.delete(id);
    done.add(id);
    if (field.formula) order.push(id);
  };
  for (const f of model.fields) visit(f.id);
  return order;
}
export function validateFormulas(model: Model) {
  for (const f of model.fields) {
    if (f.minimum !== undefined || f.maximum !== undefined) {
      assert(
        ['number', 'currency'].includes(f.type),
        'Minimum and maximum rules require a numeric field.',
      );
      assert(
        (f.minimum === undefined || Number.isFinite(f.minimum)) &&
          (f.maximum === undefined || Number.isFinite(f.maximum)) &&
          (f.minimum === undefined || f.maximum === undefined || f.minimum <= f.maximum),
        'Invalid numeric bounds.',
      );
    }
    if (!f.formula) continue;
    const x = f.formula;
    assert(
      x &&
        [
          'add',
          'subtract',
          'multiply',
          'divide',
          'percentage',
          'concat',
          'uppercase',
          'lowercase',
          'days_between',
          'coalesce',
        ].includes(x.operator) &&
        Array.isArray(x.operands) &&
        x.operands.length >= 1 &&
        x.operands.length <= 10,
      `${f.name}: invalid calculation.`,
    );
    assert(
      x.decimals === undefined ||
        (Number.isInteger(x.decimals) && x.decimals >= 0 && x.decimals <= 6),
      'Choose 0–6 decimal places.',
    );
    if (['subtract', 'divide', 'percentage', 'days_between'].includes(x.operator))
      assert(x.operands.length === 2, `${x.operator} needs two operands.`);
    if (['uppercase', 'lowercase'].includes(x.operator))
      assert(x.operands.length === 1, 'Text case operations need one operand.');
    if (numeric.has(x.operator))
      assert(
        ['number', 'currency'].includes(f.type),
        'This calculation needs a numeric result field.',
      );
    if (['concat', 'uppercase', 'lowercase'].includes(x.operator))
      assert(['text', 'textarea'].includes(f.type), 'This calculation needs a text result field.');
    for (const operand of x.operands) {
      assert(
        operand && typeof operand === 'object' && 'field' in operand !== 'value' in operand,
        'Choose a field or a literal value.',
      );
      const source =
        'field' in operand ? model.fields.find((other) => other.id === operand.field) : undefined;
      if ('field' in operand) assert(source, `${f.name}: calculation references an unknown field.`);
      else
        assert(
          operand.value === null ||
            (typeof operand.value === 'string' && operand.value.length <= 10000) ||
            (typeof operand.value === 'number' && Number.isFinite(operand.value)) ||
            typeof operand.value === 'boolean',
          'Invalid calculation literal.',
        );
      if (numeric.has(x.operator) && x.operator !== 'days_between')
        assert(
          source
            ? ['number', 'currency'].includes(source.type)
            : 'value' in operand && (operand.value === null || typeof operand.value === 'number'),
          'Arithmetic operands must be numeric fields or numbers.',
        );
      if (x.operator === 'days_between')
        assert(
          source
            ? source.type === 'date'
            : 'value' in operand &&
                typeof operand.value === 'string' &&
                /^\d{4}-\d{2}-\d{2}$/.test(operand.value),
          'Day differences need date operands.',
        );
    }
  }
  formulaOrder(model);
}
function evaluate(formula: Formula, values: Record<string, unknown>, currency: boolean): unknown {
  const args = formula.operands.map((o) => ('field' in o ? values[o.field] : o.value)),
    empty = (v: unknown) => v === undefined || v === null || v === '';
  if (formula.operator === 'coalesce') return args.find((v) => !empty(v)) ?? null;
  if (formula.operator === 'concat')
    return args
      .map((v) => v ?? '')
      .join('')
      .slice(0, 50000);
  if (formula.operator === 'uppercase' || formula.operator === 'lowercase') {
    const v = String(args[0] ?? '');
    return formula.operator === 'uppercase' ? v.toUpperCase() : v.toLowerCase();
  }
  if (args.some(empty)) return null;
  let value: number;
  if (formula.operator === 'days_between') {
    assert(
      args.every(
        (v) =>
          typeof v === 'string' &&
          /^\d{4}-\d{2}-\d{2}$/.test(v) &&
          Number.isFinite(Date.parse(v)) &&
          new Date(v).toISOString().slice(0, 10) === v,
      ),
      'A calculation contains an invalid date.',
      422,
    );
    value = (Date.parse(args[1] as string) - Date.parse(args[0] as string)) / 86400000;
  } else {
    assert(
      args.every((v) => typeof v === 'number' && Number.isFinite(v)),
      'A calculation needs numeric values.',
      422,
    );
    const numbers = args as number[];
    if (formula.operator === 'add') value = numbers.reduce((n, v) => n + v, 0);
    else if (formula.operator === 'multiply') value = numbers.reduce((n, v) => n * v, 1);
    else if (formula.operator === 'subtract') value = numbers[0] - numbers[1];
    else if (formula.operator === 'percentage') value = (numbers[0] * numbers[1]) / 100;
    else {
      assert(numbers[1] !== 0, 'A calculation attempted division by zero.', 422);
      value = numbers[0] / numbers[1];
    }
  }
  assert(
    Number.isFinite(value) && Math.abs(value) <= 1e15,
    'Calculation result is out of range.',
    422,
  );
  const decimals = formula.decimals ?? (currency ? 2 : 6);
  return Number(value.toFixed(decimals));
}
export function applyComputed(
  model: Model,
  input: Record<string, unknown>,
): Record<string, unknown> {
  const values = structuredClone(input);
  for (const id of formulaOrder(model)) {
    const f = model.fields.find((f) => f.id === id)!;
    values[id] = evaluate(f.formula!, values, f.type === 'currency');
  }
  return values;
}
export function rejectComputedInput(model: Model, input: Record<string, unknown>) {
  assert(
    model.fields.every((f) => !(f.formula || f.rollup) || !Object.hasOwn(input, f.id)),
    'Calculated fields are read-only. Change their input fields instead.',
  );
}
