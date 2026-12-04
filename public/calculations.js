import { esc } from './runtime.js';
const operators = [
  ['add', 'Add'],
  ['subtract', 'Subtract'],
  ['multiply', 'Multiply'],
  ['divide', 'Divide'],
  ['percentage', 'Percentage of'],
  ['concat', 'Join text'],
  ['uppercase', 'Uppercase'],
  ['lowercase', 'Lowercase'],
  ['days_between', 'Days between dates'],
  ['coalesce', 'First nonempty value'],
];
export function mountCalculationEditor(dialog, model, field, definition = { models: [model] }) {
  const area = document.createElement('section');
  area.className = 'calculation-editor';
  area.innerHTML = `<label>Calculation mode<select data-mode><option value="manual">Manual input</option><option value="formula" ${field?.formula ? 'selected' : ''}>Formula from this record</option><option value="related" ${field?.rollup ? 'selected' : ''}>Total from related records</option></select></label><label class="check-label" hidden><input type="checkbox" data-calculated ${field?.formula ? 'checked' : ''}>Calculate this field automatically</label><div data-calculation-controls><label>Operation<select data-operator>${operators.map(([id, name]) => `<option value="${id}" ${field?.formula?.operator === id ? 'selected' : ''}>${name}</option>`).join('')}</select></label><div data-operands></div><button class="button small" type="button" data-add-operand>+ Add input</button><label>Decimal places<input type="number" data-decimals min="0" max="6" value="${field?.formula?.decimals ?? 2}"></label><p class="muted">Inputs may be other calculated fields. Circular dependencies are rejected. No code or expressions are executed.</p></div><div data-related-controls></div><div class="form-grid" data-number-bounds><label>Minimum allowed<input type="number" step="any" name="minimum" value="${field?.minimum ?? ''}" placeholder="No minimum"></label><label>Maximum allowed<input type="number" step="any" name="maximum" value="${field?.maximum ?? ''}" placeholder="No maximum"></label></div>`;
  dialog.querySelector('.modal-fields').append(area);
  let operands = structuredClone(
    field?.formula?.operands || [{ field: model.fields[0]?.id || '' }, { value: 1 }],
  );
  const sources = definition.models.filter((m) =>
    m.fields.some((f) => f.type === 'relation' && f.relation === model.id),
  );
  let related = structuredClone(
    field?.rollup || { model: sources[0]?.id || '', relation: '', operation: 'sum' },
  );
  function relatedEditor() {
    const source = sources.find((m) => m.id === related.model),
      options = (fields, value) =>
        fields
          .map(
            (f) =>
              `<option value="${f.id}" ${f.id === value ? 'selected' : ''}>${esc(f.name)}</option>`,
          )
          .join('');
    area.querySelector('[data-related-controls]').innerHTML = sources.length
      ? `<label>Source model<select data-related-model>${options(sources, related.model)}</select></label><label>Relationship to this model<select data-related-relation>${options(
          source.fields.filter((f) => f.type === 'relation' && f.relation === model.id),
          related.relation,
        )}</select></label><label>Aggregation<select data-related-operation><option value="sum" ${related.operation === 'sum' ? 'selected' : ''}>Sum</option><option value="count" ${related.operation === 'count' ? 'selected' : ''}>Count records</option></select></label><label>Numeric source field<select data-related-field ${related.operation === 'count' ? 'disabled' : ''}>${options(
          source.fields.filter((f) => ['number', 'currency'].includes(f.type)),
          related.field,
        )}</select></label><label>Only when source field equals (optional)<select data-related-filter><option value="">All related records</option>${options(source.fields, related.filter?.field)}</select></label><label>Filter value<input data-related-value value="${esc(related.filter?.value || '')}"></label><p class="muted">Recomputed transactionally when source records change. Source models and their dependencies are included in exports.</p>`
      : '<p class="muted">First create another model with a relationship to this model.</p>';
    area.querySelector('[data-related-model]')?.addEventListener('change', (e) => {
      related = { model: e.target.value, relation: '', operation: 'sum' };
      relatedEditor();
    });
    area.querySelector('[data-related-operation]')?.addEventListener('change', (e) => {
      related = readRelated();
      related.operation = e.target.value;
      relatedEditor();
    });
  }
  function readRelated() {
    if (!sources.length) throw new Error('A source model with a relationship is required.');
    const get = (s) => area.querySelector(s).value;
    const r = {
      model: get('[data-related-model]'),
      relation: get('[data-related-relation]'),
      operation: get('[data-related-operation]'),
    };
    if (r.operation === 'sum') r.field = get('[data-related-field]');
    if (get('[data-related-filter]'))
      r.filter = { field: get('[data-related-filter]'), value: get('[data-related-value]') };
    return r;
  }
  relatedEditor();
  const collect = () =>
    [...area.querySelectorAll('[data-operand]')].map((row) => {
      if (row.querySelector('[data-kind]').value === 'field')
        return { field: row.querySelector('[data-source]').value };
      const value = row.querySelector('[data-literal]').value,
        type = dialog.querySelector('[name="type"]').value,
        operator = area.querySelector('[data-operator]').value;
      const numeric =
        ['add', 'subtract', 'multiply', 'divide', 'percentage'].includes(operator) ||
        (operator === 'coalesce' && ['number', 'currency'].includes(type));
      if (numeric && value.trim() !== '' && !Number.isFinite(Number(value)))
        throw new Error('Calculation literals must be valid numbers.');
      return { value: numeric ? (value.trim() === '' ? null : Number(value)) : value };
    });
  function render() {
    area.querySelector('[data-operands]').innerHTML = operands
      .map(
        (operand, index) =>
          `<div class="calculation-operand" data-operand><span>${index + 1}</span><select data-kind aria-label="Input ${index + 1} type"><option value="field" ${'field' in operand ? 'selected' : ''}>Field</option><option value="literal" ${'value' in operand ? 'selected' : ''}>Value</option></select><select data-source aria-label="Input ${index + 1} field" ${'value' in operand ? 'hidden' : ''}>${model.fields
            .filter(
              (f) =>
                f.id !== field?.id &&
                (['add', 'subtract', 'multiply', 'divide', 'percentage'].includes(
                  area.querySelector('[data-operator]').value,
                )
                  ? ['number', 'currency'].includes(f.type)
                  : area.querySelector('[data-operator]').value === 'days_between'
                    ? f.type === 'date'
                    : true),
            )
            .map(
              (f) =>
                `<option value="${f.id}" ${'field' in operand && operand.field === f.id ? 'selected' : ''}>${esc(f.name)} (${f.type})</option>`,
            )
            .join(
              '',
            )}</select><input data-literal aria-label="Input ${index + 1} value" value="${'value' in operand ? esc(operand.value ?? '') : ''}" ${'field' in operand ? 'hidden' : ''}><button type="button" data-remove-operand="${index}" aria-label="Remove input ${index + 1}">×</button></div>`,
      )
      .join('');
    area.querySelectorAll('[data-kind]').forEach(
      (select) =>
        (select.onchange = (e) => {
          const row = e.target.closest('[data-operand]');
          row.querySelector('[data-source]').hidden = e.target.value !== 'field';
          row.querySelector('[data-literal]').hidden = e.target.value === 'field';
        }),
    );
    area.querySelectorAll('[data-remove-operand]').forEach(
      (button) =>
        (button.onclick = () => {
          operands = collect();
          operands.splice(Number(button.dataset.removeOperand), 1);
          render();
        }),
    );
  }
  area.querySelector('[data-operator]').onchange = () => {
    operands = collect();
    render();
  };
  area.querySelector('[data-add-operand]').onclick = () => {
    operands = collect();
    if (operands.length >= 10) return;
    operands.push({ value: 1 });
    render();
  };
  const refresh = () => {
    const mode = area.querySelector('[data-mode]').value;
    area.querySelector('[data-calculated]').checked = mode === 'formula';
    area.querySelector('[data-related-controls]').hidden = mode !== 'related';
    const type = dialog.querySelector('[name="type"]').value,
      allowed = ['number', 'currency', 'text', 'textarea'].includes(type);
    area.querySelector('[data-calculated]').disabled = !allowed;
    if (!allowed) area.querySelector('[data-calculated]').checked = false;
    area.querySelector('[data-calculation-controls]').hidden =
      !area.querySelector('[data-calculated]').checked;
    area.querySelector('[data-number-bounds]').hidden = !['number', 'currency'].includes(type);
  };
  area.querySelector('[data-mode]').onchange = refresh;
  dialog.querySelector('[name="type"]').addEventListener('change', refresh);
  render();
  refresh();
  return Object.assign(
    () =>
      area.querySelector('[data-mode]').value === 'formula'
        ? {
            operator: area.querySelector('[data-operator]').value,
            operands: collect(),
            decimals: Number(area.querySelector('[data-decimals]').value),
          }
        : undefined,
    {
      rollup: () =>
        area.querySelector('[data-mode]').value === 'related' ? readRelated() : undefined,
    },
  );
}
