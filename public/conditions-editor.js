import { esc } from './runtime.js';
export function mountConditionGroup(dialog, model, group) {
  const section = document.createElement('section');
  section.className = 'pack-review';
  let items = structuredClone(group?.items || []);
  section.innerHTML = `<label class="check-label"><input type="checkbox" data-group-enabled ${group ? 'checked' : ''}>Use additional conditions</label><div data-group-controls><label>Match<select data-group-mode><option value="all" ${group?.mode === 'all' ? 'selected' : ''}>All conditions (AND)</option><option value="any" ${group?.mode === 'any' ? 'selected' : ''}>Any condition (OR)</option></select></label><div data-group-items></div><button type="button" class="button small" data-group-add>Add condition</button></div>`;
  dialog.querySelector('.modal-fields').append(section);
  const collect = () =>
    [...section.querySelectorAll('[data-condition-row]')].map((row) => ({
      field: row.querySelector('[data-condition-field]').value,
      operator: row.querySelector('[data-condition-op]').value,
      value: row.querySelector('[data-condition-value]').value,
    }));
  const render = () => {
    section.querySelector('[data-group-items]').innerHTML = items
      .map(
        (c, i) =>
          `<div class="form-grid" data-condition-row><label>Field<select data-condition-field>${model.fields.map((f) => `<option value="${f.id}" ${c.field === f.id ? 'selected' : ''}>${esc(f.name)}</option>`).join('')}</select></label><label>Comparison<select data-condition-op>${['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'not_empty'].map((op) => `<option ${op === c.operator ? 'selected' : ''}>${op}</option>`).join('')}</select></label><label>Value<input data-condition-value value="${esc(c.value)}"></label><button type="button" data-condition-remove="${i}">Remove</button></div>`,
      )
      .join('');
    section.querySelectorAll('[data-condition-remove]').forEach(
      (b) =>
        (b.onclick = () => {
          items = collect();
          items.splice(Number(b.dataset.conditionRemove), 1);
          render();
        }),
    );
  };
  section.querySelector('[data-group-add]').onclick = () => {
    items = collect();
    if (items.length < 10) {
      items.push({ field: model.fields[0].id, operator: 'not_empty', value: '' });
      render();
    }
  };
  const toggle = () =>
    (section.querySelector('[data-group-controls]').hidden =
      !section.querySelector('[data-group-enabled]').checked);
  section.querySelector('[data-group-enabled]').onchange = toggle;
  render();
  toggle();
  return () =>
    section.querySelector('[data-group-enabled]').checked
      ? { mode: section.querySelector('[data-group-mode]').value, items: collect() }
      : undefined;
}
