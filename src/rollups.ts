import type { Definition, Model, RecordRow } from './types.ts';
import type { Store } from './store.ts';
import type { Principal } from './auth.ts';
import { applyComputed } from './formulas.ts';
import { assert } from './errors.ts';
import { validators } from './validators.ts';
export function rollupOrder(d: Definition) {
  const result: string[] = [],
    active = new Set<string>(),
    done = new Set<string>();
  const visit = (id: string) => {
    if (done.has(id)) return;
    assert(!active.has(id), 'Related-record calculations contain a dependency cycle.');
    active.add(id);
    const m = d.models.find((m) => m.id === id)!;
    for (const f of m.fields) if (f.rollup) visit(f.rollup.model);
    active.delete(id);
    done.add(id);
    result.push(id);
  };
  for (const m of d.models) visit(m.id);
  return result;
}
export function validateRollups(d: Definition) {
  for (const m of d.models)
    for (const f of m.fields) {
      if (!f.rollup) continue;
      const r = f.rollup,
        source = d.models.find((m) => m.id === r.model),
        link = source?.fields.find((f) => f.id === r.relation);
      assert(
        !f.formula &&
          ['number', 'currency'].includes(f.type) &&
          source &&
          link?.type === 'relation' &&
          link.relation === m.id &&
          ['sum', 'count'].includes(r.operation),
        `${m.name}.${f.name}: invalid related-record calculation.`,
      );
      if (r.operation === 'sum')
        assert(
          source.fields.some((f) => f.id === r.field && ['number', 'currency'].includes(f.type)),
          `${f.name}: choose a numeric source field.`,
        );
      if (r.filter) {
        const field = source.fields.find((f) => f.id === r.filter!.field);
        assert(
          field && typeof r.filter.value === 'string' && r.filter.value.length <= 200,
          'Invalid related-record filter.',
        );
        const value =
          field.type === 'boolean'
            ? r.filter.value === 'true'
              ? true
              : r.filter.value === 'false'
                ? false
                : null
            : ['number', 'currency'].includes(field.type)
              ? r.filter.value.trim() === ''
                ? null
                : Number(r.filter.value)
              : r.filter.value;
        assert(
          validators[field.type](value, field),
          'Related-record filter value must match its field type.',
        );
      }
    }
  rollupOrder(d);
}
export function calculateRecord(
  store: Store,
  d: Definition,
  m: Model,
  input: Record<string, unknown>,
  id?: string,
) {
  const values = structuredClone(input);
  for (const f of m.fields) {
    const r = f.rollup;
    if (!r) continue;
    if (!id) {
      values[f.id] = 0;
      continue;
    }
    const source = d.models.find((m) => m.id === r.model)!;
    let where = 'app=? AND model=? AND json_extract(payload,?)=?';
    const args: any[] = [d.id, r.model, '$.' + r.relation, id];
    if (r.filter) {
      where += ' AND json_extract(payload,?)=?';
      const field = source.fields.find((f) => f.id === r.filter!.field)!;
      args.push(
        '$.' + r.filter.field,
        field.type === 'boolean'
          ? Number(r.filter.value === 'true')
          : ['number', 'currency'].includes(field.type)
            ? Number(r.filter.value)
            : r.filter.value,
      );
    }
    const expression =
      r.operation === 'count' ? 'COUNT(*)' : 'COALESCE(SUM(json_extract(payload,?)),0)';
    const result = store
      .tenant(d.id)
      .prepare(`SELECT ${expression} AS value FROM records WHERE ${where}`)
      .get(...(r.operation === 'sum' ? ['$.' + r.field] : []), ...args)!;
    const value = Number(result.value);
    assert(Number.isFinite(value), 'Related-record calculation is out of range.');
    values[f.id] = Number(value.toFixed(f.type === 'currency' ? 2 : 6));
  }
  return applyComputed(m, values);
}
export function refreshRollups(
  store: Store,
  d: Definition,
  source: string,
  before: RecordRow | null,
  after: RecordRow | null,
  actor: string | Principal,
  depth = 0,
) {
  assert(depth <= d.models.length, 'Related-record calculation cycle.');
  for (const parent of d.models) {
    const fields = parent.fields.filter((f) => f.rollup?.model === source);
    if (!fields.length) continue;
    const ids = new Set<string>();
    for (const f of fields)
      for (const row of [before, after]) {
        const value = row?.values[f.rollup!.relation];
        if (typeof value === 'string') ids.add(value);
      }
    for (const id of ids) {
      const original = store.get(d.id, parent.id, id),
        values = calculateRecord(store, d, parent, original.values, id);
      store.validate(d, parent, values, id);
      if (JSON.stringify(values) === JSON.stringify(original.values)) continue;
      store
        .tenant(d.id)
        .prepare(
          'UPDATE records SET payload=?,revision=revision+1,updated=? WHERE app=? AND model=? AND id=?',
        )
        .run(JSON.stringify(values), new Date().toISOString(), d.id, parent.id, id);
      store
        .tenant(d.id)
        .prepare('DELETE FROM record_origins WHERE app=? AND model=? AND record=?')
        .run(d.id, parent.id, id);
      store.audit(d.id, actor, 'record.rollup_updated', parent.id, id, {
        fields: fields.map((f) => f.id),
        sourceModel: source,
      });
      refreshRollups(
        store,
        d,
        parent.id,
        original,
        store.get(d.id, parent.id, id),
        actor,
        depth + 1,
      );
    }
  }
}
