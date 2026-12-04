import { esc } from './runtime.js';
const option = (id, label, value) =>
  `<option value="${esc(id)}" ${id === value ? 'selected' : ''}>${esc(label)}</option>`;
const selections = (el) => [...el.selectedOptions].map((o) => o.value);
const literal = (field, value) => {
  if (['number', 'currency'].includes(field.type)) {
    if (value.trim() === '' || !Number.isFinite(Number(value)))
      throw new Error('Enter a valid numeric comparison value.');
    return Number(value);
  }
  if (field.type === 'boolean') {
    if (!['true', 'false'].includes(value))
      throw new Error('Use true or false for boolean comparisons.');
    return value === 'true';
  }
  return value;
};
export function editRecordPolicies(d, model, save, refresh) {
  const dialog = document.createElement('dialog');
  dialog.className = 'feature-dialog';
  document.body.append(dialog);
  const draft = structuredClone(model);
  let busy = false;
  const fields = (value, filter = () => true) =>
    model.fields
      .filter(filter)
      .map((f) => option(f.id, f.name, value))
      .join('');
  const relations = model.fields.filter((f) => f.type === 'relation');
  function collect() {
    const lockField = dialog.querySelector('[data-own-field]').value,
      states = selections(dialog.querySelector('[data-own-states]'));
    draft.lockedWhen = lockField && states.length ? { field: lockField, states } : undefined;
    draft.rules = [...dialog.querySelectorAll('[data-rule]')].map((row) => {
      const get = (k) => row.querySelector(`[data-${k}]`).value,
        field = model.fields.find((f) => f.id === get('left')),
        r = {
          id: row.dataset.rule,
          left: field.id,
          operator: get('operator'),
          message: get('message'),
        };
      if (get('right')) r.rightField = get('right');
      else r.value = literal(field, get('value'));
      if (get('when'))
        r.when = {
          field: get('when'),
          value: literal(
            model.fields.find((f) => f.id === get('when')),
            get('when-value'),
          ),
        };
      return r;
    });
    draft.referenceLocks = [...dialog.querySelectorAll('[data-parent-lock]')].map((row) => ({
      relation: row.querySelector('[data-lock-relation]').value,
      field: row.querySelector('[data-lock-field]').value,
      states: selections(row.querySelector('[data-lock-states]')),
    }));
    draft.uniqueTogether = [...dialog.querySelectorAll('[data-unique-group]')].map(selections);
  }
  function render() {
    const own = model.fields.find((f) => f.id === draft.lockedWhen?.field);
    dialog.innerHTML = `<form><header><small>MODEL SAFEGUARDS</small><h2>${esc(model.name)}</h2></header><p class="muted">Validate records, lock approved documents and prevent duplicate combinations. The server enforces these rules in the studio and exported apps.</p><section><h3>Lock ordinary edits in selected states</h3><div class="feature-form-grid"><label>State field<select data-own-field><option value="">No record lock</option>${fields(draft.lockedWhen?.field, (f) => f.type === 'select')}</select></label><label>Locked states (select multiple)<select multiple size="4" data-own-states>${own?.options.map((s) => `<option ${draft.lockedWhen.states.includes(s) ? 'selected' : ''}>${esc(s)}</option>`).join('') || ''}</select></label></div><p class="muted">Authorized workflow transitions remain available.</p></section><section><h3>Cross-field validation</h3>${(
      draft.rules || []
    )
      .map(
        (r, i) =>
          `<div class="pack-review" data-rule="${r.id}"><div class="feature-form-grid"><label>Field<select data-left>${fields(r.left)}</select></label><label>Comparison<select data-operator>${[
            ['eq', 'Equals'],
            ['neq', 'Does not equal'],
            ['gt', 'Greater than'],
            ['gte', 'At least'],
            ['lt', 'Less than'],
            ['lte', 'At most'],
          ]
            .map(([v, n]) => option(v, n, r.operator))
            .join(
              '',
            )}</select></label><label>Compare with field<select data-right><option value="">Use a fixed value</option>${fields(r.rightField)}</select></label><label>Fixed value<input data-value value="${esc(r.value ?? '')}" placeholder="For booleans: true / false"></label></div><label>Validation message<input data-message maxlength="300" value="${esc(r.message)}" required></label><div class="feature-form-grid"><label>Only when field equals (optional)<select data-when><option value="">Always enforce</option>${fields(r.when?.field)}</select></label><label>Condition value<input data-when-value value="${esc(r.when?.value ?? '')}"></label></div><button type="button" class="button small" data-remove-rule="${i}">Remove rule</button></div>`,
      )
      .join(
        '',
      )}<button type="button" class="button" data-add-rule>Add validation rule</button></section><section><h3>Lock child records when their parent is locked</h3>${(
      draft.referenceLocks || []
    )
      .map((lock, i) => {
        const parent = d.models.find(
            (m) => m.id === relations.find((f) => f.id === lock.relation)?.relation,
          ),
          state = parent?.fields.find((f) => f.id === lock.field);
        return `<div class="pack-review" data-parent-lock><div class="feature-form-grid"><label>Parent relationship<select data-lock-relation="${i}">${relations.map((f) => option(f.id, f.name, lock.relation)).join('')}</select></label><label>Parent state field<select data-lock-field="${i}">${
          parent?.fields
            .filter((f) => f.type === 'select')
            .map((f) => option(f.id, f.name, lock.field))
            .join('') || ''
        }</select></label><label>Parent states (select multiple)<select multiple size="4" data-lock-states>${state?.options.map((s) => `<option ${lock.states.includes(s) ? 'selected' : ''}>${esc(s)}</option>`).join('') || ''}</select></label></div><button type="button" class="button small" data-remove-lock="${i}">Remove parent lock</button></div>`;
      })
      .join(
        '',
      )}<button type="button" class="button" data-add-lock ${relations.length ? '' : 'disabled'}>Add parent lock</button></section><section><h3>Unique combinations</h3><p class="muted">Select 2–5 fields together, for example Employee + Payroll run. Hold Ctrl or Command to select multiple fields.</p>${(
      draft.uniqueTogether || []
    )
      .map(
        (keys, i) =>
          `<div class="feature-form-grid"><select multiple size="5" data-unique-group aria-label="Unique combination ${i + 1}">${model.fields
            .filter((f) => !f.formula && !f.rollup)
            .map(
              (f) =>
                `<option value="${f.id}" ${keys.includes(f.id) ? 'selected' : ''}>${esc(f.name)}</option>`,
            )
            .join(
              '',
            )}</select><button type="button" class="button" data-remove-unique="${i}">Remove combination</button></div>`,
      )
      .join(
        '',
      )}<button type="button" class="button" data-add-unique>Add unique combination</button></section><p class="feature-error" role="alert"></p><footer><button type="button" data-close>Cancel</button><button type="submit">Save safeguards</button></footer></form>`;
    const error = (e) => (dialog.querySelector('[role="alert"]').textContent = e.message);
    const action = (fn) => () => {
      try {
        collect();
        fn();
        render();
      } catch (e) {
        error(e);
      }
    };
    dialog.querySelector('[data-own-field]').onchange = (e) => {
      const field = e.target.value;
      try {
        collect();
        draft.lockedWhen = field ? { field, states: [] } : undefined;
        render();
      } catch (err) {
        error(err);
      }
    };
    dialog
      .querySelectorAll('[data-remove-rule]')
      .forEach(
        (b) => (b.onclick = action(() => draft.rules.splice(Number(b.dataset.removeRule), 1))),
      );
    dialog.querySelector('[data-add-rule]').onclick = action(() => {
      if (draft.rules.length >= 20) throw new Error('Maximum twenty rules.');
      draft.rules.push({
        id: 'rule_' + crypto.randomUUID().replaceAll('-', '').slice(0, 16),
        left: model.fields[0].id,
        operator: 'eq',
        value: '',
        message: 'Check this value.',
      });
    });
    dialog.querySelectorAll('[data-lock-relation]').forEach(
      (el) =>
        (el.onchange = action(() => {
          const lock = draft.referenceLocks[Number(el.dataset.lockRelation)],
            parent = d.models.find(
              (m) => m.id === relations.find((f) => f.id === lock.relation).relation,
            );
          lock.field = parent.fields.find((f) => f.type === 'select')?.id || '';
          lock.states = [];
        })),
    );
    dialog
      .querySelectorAll('[data-lock-field]')
      .forEach(
        (el) =>
          (el.onchange = action(
            () => (draft.referenceLocks[Number(el.dataset.lockField)].states = []),
          )),
      );
    dialog
      .querySelectorAll('[data-remove-lock]')
      .forEach(
        (b) =>
          (b.onclick = action(() => draft.referenceLocks.splice(Number(b.dataset.removeLock), 1))),
      );
    dialog.querySelector('[data-add-lock]').onclick = action(() => {
      const relation = relations.find((r) =>
        d.models.find((m) => m.id === r.relation).fields.some((f) => f.type === 'select'),
      );
      if (!relation) throw new Error('A related model needs a select field for its state.');
      if (draft.referenceLocks.length >= 10) throw new Error('Maximum ten parent locks.');
      const parent = d.models.find((m) => m.id === relation.relation);
      draft.referenceLocks.push({
        relation: relation.id,
        field: parent.fields.find((f) => f.type === 'select').id,
        states: [],
      });
    });
    dialog
      .querySelectorAll('[data-remove-unique]')
      .forEach(
        (b) =>
          (b.onclick = action(() =>
            draft.uniqueTogether.splice(Number(b.dataset.removeUnique), 1),
          )),
      );
    dialog.querySelector('[data-add-unique]').onclick = action(() => {
      if (draft.uniqueTogether.length >= 10) throw new Error('Maximum ten combinations.');
      draft.uniqueTogether.push([]);
    });
    dialog.querySelector('[data-close]').onclick = () => dialog.close();
    dialog.querySelector('form').onsubmit = async (e) => {
      e.preventDefault();
      if (busy) return;
      busy = true;
      try {
        collect();
        await save((n) => {
          const target = n.models.find((m) => m.id === model.id);
          for (const k of ['rules', 'lockedWhen', 'referenceLocks', 'uniqueTogether']) {
            if (draft[k] && (Array.isArray(draft[k]) ? draft[k].length : true))
              target[k] = draft[k];
            else delete target[k];
          }
        });
        dialog.close();
        refresh();
      } catch (e) {
        error(e);
      } finally {
        busy = false;
      }
    };
  }
  render();
  dialog.onclose = () => dialog.remove();
  dialog.showModal();
}
