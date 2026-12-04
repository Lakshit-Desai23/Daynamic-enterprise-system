import { request, esc } from './runtime.js';
export function mountReports(root, definition, base) {
  root.classList.add('client-report');
  root.innerHTML = `<form class="report-controls"><label>Model<select name="model">${definition.models.map((m) => `<option value="${m.id}">${esc(m.name)}</option>`).join('')}</select></label><label>Metric<select name="metric"><option value="count">Record count</option><option value="sum">Sum</option><option value="avg">Average</option><option value="min">Minimum</option><option value="max">Maximum</option></select></label><label>Numeric field<select name="field"></select></label><label>Group by<select name="group"></select></label><button class="primary" type="submit">Run report</button></form><div class="report-result" role="status"></div>`;
  const form = root.querySelector('form'),
    result = root.querySelector('.report-result');
  const fields = () => {
    const m = definition.models.find((m) => m.id === form.elements.model.value);
    form.elements.field.innerHTML = m.fields
      .filter((f) => ['number', 'currency'].includes(f.type))
      .map((f) => `<option value="${f.id}">${esc(f.name)}</option>`)
      .join('');
    form.elements.group.innerHTML =
      '<option value="">All records</option>' +
      m.fields.map((f) => `<option value="${f.id}">${esc(f.name)}</option>`).join('');
  };
  form.elements.model.onchange = fields;
  fields();
  form.onsubmit = async (e) => {
    e.preventDefault();
    const values = new FormData(form);
    try {
      const params = new URLSearchParams(values);
      params.delete('model');
      const data = await request(`${base}/reports/${values.get('model')}?${params}`);
      const max = Math.max(1, ...data.map((r) => Math.abs(Number(r.value) || 0)));
      result.innerHTML = data.length
        ? `<div class="report-bars">${data.map((r) => `<div><span>${esc(r.label)}</span><i style="width:${Math.max(1, (Math.abs(Number(r.value) || 0) / max) * 100)}%"></i><strong>${esc(Number(r.value || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 }))}</strong><small>${r.records} records</small></div>`).join('')}</div><p class="muted">Up to 100 groups · Current data · Calculated by the server</p>`
        : '<p class="muted">There are no records for this report.</p>';
    } catch (error) {
      result.textContent = error.message;
    }
  };
}
