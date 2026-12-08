import type { Store } from './store.ts';
import type { Condition, Field, RecordRow } from './types.ts';
import { assert } from './errors.ts';
import { checkRecordLock } from './record-policies.ts';
import { roleOf, actorId } from './auth.ts';
import type { Principal } from './auth.ts';
export function matches(condition: Condition, value: unknown): boolean {
  const { operator: op, value: target } = condition;
  if (Array.isArray(value)) {
    if (op === 'not_empty') return value.length > 0;
    if (op === 'eq') return value.includes(target);
    if (op === 'neq') return !value.includes(target);
    return false;
  }
  if (op === 'not_empty') return value !== undefined && value !== null && value !== '';
  if (op === 'eq') return value !== undefined && value !== null && String(value) === target;
  if (op === 'neq') return String(value ?? '') !== target;
  if (typeof value !== 'number' || !Number.isFinite(Number(target))) return false;
  return op === 'gt'
    ? value > Number(target)
    : op === 'gte'
      ? value >= Number(target)
      : op === 'lt'
        ? value < Number(target)
        : op === 'lte'
          ? value <= Number(target)
          : false;
}
function actionValue(f: Field, value: string) {
  return ['number', 'currency'].includes(f.type)
    ? Number(value)
    : f.type === 'boolean'
      ? value === 'true'
      : value;
}
export function transition(
  store: Store,
  app: string,
  model: string,
  record: string,
  workflow: string,
  transitionId: string,
  revision: number,
  actor: string | Principal,
): RecordRow & { approvalProgress?: { count: number; required: number } } {
  return store.transaction(() => {
    const d = store.definition(app),
      m = store.model(d, model);
    store.authorize(d, model, actor, 'update');
    const row = store.get(app, model, record);
    assert(store.canSee(d, model, actor, row.values), 'Record not found.', 404);
    assert(
      row.revision === revision,
      'This record was updated elsewhere. Refresh and try again.',
      409,
    );
    const w = d.workflows.find((w) => w.id === workflow && w.model === model && w.enabled);
    assert(w, 'Workflow not found.', 404);
    const t = w.transitions.find((t) => t.id === transitionId);
    assert(t, 'Transition not found.', 404);
    assert(t.roles.includes(roleOf(actor)), 'Your role cannot run this transition.', 403);
    assert(row.values[w.field] === t.from, `This transition requires state ${t.from}.`, 409);
    checkRecordLock(store, d, m, row.values, true);
    if (t.condition)
      assert(
        matches(t.condition, row.values[t.condition.field]),
        'Transition condition was not met.',
        422,
      );
    if (t.conditions) {
      const results = t.conditions.items.map((c) => matches(c, row.values[c.field]));
      assert(
        t.conditions.mode === 'all' ? results.every(Boolean) : results.some(Boolean),
        'Transition condition group was not met.',
        422,
      );
    }
    if ((t.approvals || 1) > 1) {
      const required = t.approvals!,
        params = [app, model, record, w.id, t.id, d.revision, row.revision],
        inserted = store
          .tenant(app)
          .prepare('INSERT OR IGNORE INTO workflow_votes VALUES (?,?,?,?,?,?,?,?,?)')
          .run(...params, actorId(actor), new Date().toISOString());
      const count = Number(
        store
          .tenant(app)
          .prepare(
            'SELECT COUNT(*) AS n FROM workflow_votes WHERE app=? AND model=? AND record=? AND workflow=? AND transition=? AND schema=? AND revision=?',
          )
          .get(...params)!.n,
      );
      if (inserted.changes)
        store.audit(app, actor, 'workflow.approval_recorded', model, record, {
          workflow: w.id,
          transition: t.id,
          count,
          required,
        });
      if (count < required)
        return { ...store.redact(d, model, actor, row), approvalProgress: { count, required } };
    }
    return store.mutate(
      app,
      model,
      record,
      revision,
      actor,
      () => {
        const values = { ...row.values, [w.field]: t.to };
        if (t.action) {
          const f = m.fields.find((f) => f.id === t.action!.field)!;
          values[f.id] = actionValue(f, t.action.value);
        }
        return {
          values,
          event: 'workflow.transition',
          detail: {
            workflow,
            transition: t.id,
            from: t.from,
            to: t.to,
            approvals: t.approvals || 1,
          },
        };
      },
      true,
    );
  });
}
