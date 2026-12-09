import { request, esc, readableDate } from './runtime.js';
import { currentUser, authFetch } from './auth.js';
import { xlsx } from './xlsx.js';
import { chartSvg, readableLabel } from './charts.js';

const measures = [
  ['sum', 'Total'],
  ['avg', 'Average'],
  ['min', 'Lowest'],
  ['max', 'Highest'],
];
const periods = [
  ['month', 'Month'],
  ['week', 'Week'],
  ['day', 'Day'],
  ['quarter', 'Quarter'],
  ['year', 'Year'],
];
const charts = [
  ['hbar', 'Bars'],
  ['bar', 'Columns'],
  ['line', 'Line'],
  ['donut', 'Donut'],
  ['table', 'Table'],
];
const ranges = [
  ['', 'All time'],
  ['this-month', 'This month'],
  ['last-month', 'Last month'],
  ['last-3-months', 'Last 3 months'],
  ['this-year', 'This year'],
  ['last-year', 'Last year'],
  ['custom', 'Custom dates…'],
];
// Fields that can group a report; pictures, files, long text and places cannot.
const groupable = (f) => !['image', 'file', 'signature', 'location', 'textarea'].includes(f.type);
const day = (d) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
/** [from, to) of a named date range, as YYYY-MM-DD. */
export function rangeDates(range, now = new Date()) {
  const y = now.getFullYear(),
    m = now.getMonth();
  if (range === 'this-month') return [day(new Date(y, m, 1)), day(new Date(y, m + 1, 1))];
  if (range === 'last-month') return [day(new Date(y, m - 1, 1)), day(new Date(y, m, 1))];
  if (range === 'last-3-months') return [day(new Date(y, m - 2, 1)), day(new Date(y, m + 1, 1))];
  if (range === 'this-year') return [day(new Date(y, 0, 1)), day(new Date(y + 1, 0, 1))];
  if (range === 'last-year') return [day(new Date(y - 1, 0, 1)), day(new Date(y, 0, 1))];
  return null;
}
const short = (text, n) => (text.length > n ? text.slice(0, n - 1) + '…' : text);

/**
 * The report builder: pick a form, a measure and a grouping (dates by month, week…), filter by a
 * value and a date range, see it as bars, columns, a line, a donut or a table, open the records
 * behind any group, and download Excel or CSV or print to PDF.
 */
export function mountReports(root, definition, base, options = {}) {
  const models = definition.models.filter((m) => m.enabled !== false);
  root.classList.add('client-report');
  if (!models.length) {
    root.innerHTML = '<p class="muted">There are no forms to report on.</p>';
    return;
  }
  root.innerHTML = `<div class="rb rb-print-area"><div class="rb-saved"><label>Saved report<select data-saved><option value="">New report</option></select></label><button type="button" data-save>Save</button><button type="button" data-save-as hidden>Save as new</button><button type="button" data-schedule>Share &amp; schedule…</button><button type="button" data-delete hidden>Delete</button><span class="rb-saved-note" role="status"></span></div><form class="rb-controls" aria-label="Report settings">
    <label>Form<select name="model">${models.map((m) => `<option value="${m.id}">${esc(m.name)}</option>`).join('')}</select></label>
    <label>Show<select name="measure"></select></label>
    <label>Group by<select name="group"></select></label>
    <label data-period hidden>By<select name="period">${periods.map(([v, n]) => `<option value="${v}">${n}</option>`).join('')}</select></label>
    <label>Only<select name="filterField"></select></label>
    <label data-filter-value hidden>Value<select name="filterValue"></select></label>
    <label data-dates>Dates<select name="dateField"></select></label>
    <label data-range hidden>Period<select name="range">${ranges.map(([v, n]) => `<option value="${v}">${n}</option>`).join('')}</select></label>
    <label data-custom hidden>From<input type="date" name="from"></label>
    <label data-custom hidden>To<input type="date" name="to"></label>
    <label>Order<select name="order"><option value="">Most records first</option><option value="value">Largest value first</option><option value="label">A–Z / by date</option></select></label>
  </form>
  <section class="rb-result" aria-live="polite">
    <header class="rb-head"><div><h2 class="rb-title"></h2><p class="rb-subtitle"></p></div><div class="rb-actions"><div class="rb-charts" role="group" aria-label="Chart type">${charts.map(([v, n]) => `<button type="button" data-chart="${v}" aria-pressed="false">${n}</button>`).join('')}</div><button type="button" data-download="xlsx">Excel</button><button type="button" data-download="csv">CSV</button><button type="button" data-print>Print / PDF</button></div></header>
    <div class="rb-summary"></div><div class="rb-chart"></div><div class="rb-table"></div>
  </section>
  <section class="rb-drill" hidden></section><section class="rb-copies" hidden></section></div>`;
  const form = root.querySelector('form'),
    el = (s) => root.querySelector(s);
  let chart = '',
    data = [],
    drillRows = null,
    drillLabel = '',
    timer,
    generation = 0;
  const names = {};
  const model = () => models.find((m) => m.id === form.elements.model.value);
  const field = (id) => model().fields.find((f) => f.id === id);
  const show = (selector, visible) =>
    root.querySelectorAll(selector).forEach((n) => (n.hidden = !visible));

  function fillControls() {
    const m = model(),
      numeric = m.fields.filter((f) => ['number', 'currency'].includes(f.type));
    form.elements.measure.innerHTML =
      '<option value="count">Number of records</option>' +
      numeric
        .map((f) =>
          measures
            .map(
              ([k, n]) => `<option value="${k}:${f.id}">${n} ${esc(f.name.toLowerCase())}</option>`,
            )
            .join(''),
        )
        .join('');
    form.elements.group.innerHTML =
      '<option value="">Nothing (one total)</option>' +
      m.fields
        .filter(groupable)
        .map((f) => `<option value="${f.id}">${esc(f.name)}</option>`)
        .join('');
    // Start with the first choice list, the way most people read a report.
    const stateField = (definition.workflows || []).find(
        (w) => w.enabled !== false && w.model === m.id,
      )?.field,
      firstSelect =
        m.fields.find((f) => f.id === stateField && f.type === 'select') ||
        m.fields.find((f) => f.type === 'select');
    form.elements.group.value = firstSelect?.id || '';
    form.elements.filterField.innerHTML =
      '<option value="">All records</option>' +
      m.fields
        .filter((f) => ['select', 'boolean'].includes(f.type))
        .map((f) => `<option value="${f.id}">${esc(f.name)}</option>`)
        .join('');
    const dates = m.fields.filter((f) => ['date', 'datetime'].includes(f.type));
    form.elements.dateField.innerHTML =
      '<option value="">Any date</option>' +
      dates.map((f) => `<option value="${f.id}">${esc(f.name)}</option>`).join('');
    show('[data-dates]', dates.length > 0);
    chart = '';
    syncControls();
  }
  function syncControls() {
    const g = field(form.elements.group.value),
      f = field(form.elements.filterField.value);
    show('[data-period]', !!g && ['date', 'datetime'].includes(g.type));
    show('[data-filter-value]', !!f);
    if (f) {
      const current = form.elements.filterValue.value,
        options = f.type === 'boolean' ? ['true', 'false'] : f.options || [];
      form.elements.filterValue.innerHTML = options
        .map(
          (o) =>
            `<option value="${esc(o)}">${esc(f.type === 'boolean' ? (o === 'true' ? 'Yes' : 'No') : o)}</option>`,
        )
        .join('');
      if (options.includes(current)) form.elements.filterValue.value = current;
    }
    show('[data-range]', !!form.elements.dateField.value);
    show(
      '[data-custom]',
      !!form.elements.dateField.value && form.elements.range.value === 'custom',
    );
  }
  function params() {
    const v = Object.fromEntries(new FormData(form)),
      p = new URLSearchParams(),
      g = field(v.group);
    const [metric, metricField] = (v.measure || 'count').split(':');
    p.set('metric', metric);
    if (metricField) p.set('field', metricField);
    if (g) p.set('group', g.id);
    if (g && ['date', 'datetime'].includes(g.type)) p.set('period', v.period);
    if (v.filterField && v.filterValue !== undefined) {
      p.set('filterField', v.filterField);
      p.set('filterValue', v.filterValue);
    }
    if (v.dateField) {
      const span = v.range === 'custom' ? [v.from, v.to] : rangeDates(v.range);
      if (span && span[0] && span[1]) {
        // The custom "To" day is included.
        const to =
          v.range === 'custom'
            ? day(new Date(new Date(span[1] + 'T00:00').getTime() + 86400000))
            : span[1];
        p.set('rangeField', v.dateField);
        p.set('rangeFrom', span[0]);
        p.set('rangeTo', to);
      }
    }
    if (v.order) p.set('order', v.order);
    return p;
  }
  /** Names for people and related records, so groups read as names rather than ids. */
  async function loadNames(g) {
    if (!g || !['relation', 'user'].includes(g.type)) return;
    try {
      if (g.type === 'user') {
        for (const person of await request(`${base}/people`)) names[person.id] = person.name;
      } else {
        const target = definition.models.find((m) => m.id === g.relation);
        if (!target) return;
        for (const r of await request(`${base}/records/${target.id}`))
          names[r.id] = String(r.values[target.fields[0].id] ?? r.id);
      }
    } catch {
      // Ids are shown when names cannot be read.
    }
  }
  const measureText = () => form.elements.measure.selectedOptions[0]?.textContent || '';
  function formatValue(value) {
    const [metric, metricField] = form.elements.measure.value.split(':'),
      f = metricField && field(metricField),
      n = Number(value || 0);
    if (metric === 'count') return n.toLocaleString('en-IN');
    return (
      (f?.type === 'currency' ? '₹' : '') + n.toLocaleString('en-IN', { maximumFractionDigits: 2 })
    );
  }
  async function run() {
    const token = ++generation,
      g = field(form.elements.group.value),
      p = params();
    closeDrill();
    el('.rb-chart').innerHTML = '<p class="muted">Calculating…</p>';
    try {
      await loadNames(g);
      const rows = await request(`${base}/reports/${model().id}?${p}`);
      if (token !== generation) return;
      data = rows.map((r) => ({
        key: r.label,
        label: readableLabel(String(r.label), g, p.get('period'), names),
        value: Number(r.value || 0),
        records: Number(r.records || 0),
      }));
      if (!chart) chart = p.get('period') ? 'line' : data.length <= 6 && g ? 'donut' : 'hbar';
      render();
    } catch (error) {
      if (token === generation) {
        el('.rb-chart').innerHTML = `<p class="rb-error">${esc(error.message)}</p>`;
        el('.rb-table').innerHTML = '';
        el('.rb-summary').innerHTML = '';
      }
    }
  }
  function title() {
    const g = field(form.elements.group.value),
      f = field(form.elements.filterField.value);
    return {
      main: `${measureText()}${g ? ' by ' + g.name.toLowerCase() : ''}`,
      sub: [
        model().name,
        f ? `${f.name}: ${form.elements.filterValue.selectedOptions[0]?.textContent || ''}` : '',
        form.elements.dateField.value
          ? `${field(form.elements.dateField.value).name}: ${form.elements.range.selectedOptions[0]?.textContent.replace('…', '')}${form.elements.range.value === 'custom' ? ` ${form.elements.from.value || '…'} to ${form.elements.to.value || '…'}` : ''}`
          : '',
      ]
        .filter(Boolean)
        .join(' · '),
    };
  }
  function render() {
    const t = title(),
      metric = form.elements.measure.value.split(':')[0],
      totalRecords = data.reduce((n, r) => n + r.records, 0),
      overall =
        metric === 'count' || metric === 'sum'
          ? data.reduce((n, r) => n + r.value, 0)
          : metric === 'avg'
            ? data.reduce((n, r) => n + r.value * r.records, 0) / Math.max(1, totalRecords)
            : metric === 'min'
              ? Math.min(...data.map((r) => r.value))
              : Math.max(...data.map((r) => r.value));
    el('.rb-title').textContent = t.main;
    el('.rb-subtitle').textContent = t.sub;
    root
      .querySelectorAll('[data-chart]')
      .forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.chart === chart)));
    if (!data.length) {
      el('.rb-summary').innerHTML = '';
      el('.rb-chart').innerHTML = '<p class="muted rb-empty">No records match this report.</p>';
      el('.rb-table').innerHTML = '';
      return;
    }
    const counting = metric === 'count';
    el('.rb-summary').innerHTML =
      `<div><span>${esc(counting ? 'Records' : measureText())}</span><strong>${esc(formatValue(overall))}</strong></div>${counting ? '' : `<div><span>Records counted</span><strong>${totalRecords.toLocaleString('en-IN')}</strong></div>`}<div><span>Groups</span><strong>${data.length}${data.length === 100 ? '+' : ''}</strong></div>`;
    el('.rb-chart').innerHTML =
      chart === 'table'
        ? ''
        : chartSvg({
            chart,
            data,
            width: el('.rb-chart').clientWidth || 720,
            formatValue,
            counting: form.elements.measure.value === 'count',
            label: title().main,
          });
    const share = metric === 'count' || metric === 'sum';
    el('.rb-table').innerHTML =
      `<table><thead><tr><th>${esc(field(form.elements.group.value)?.name || 'Group')}</th><th class="num">${esc(measureText())}</th>${counting ? '' : '<th class="num">Records</th>'}${share ? '<th class="num">Share</th>' : ''}</tr></thead><tbody>${data
        .map(
          (r, i) =>
            `<tr data-group="${i}" tabindex="0" title="Show these records"><td>${esc(r.label)}</td><td class="num">${esc(formatValue(r.value))}</td>${counting ? '' : `<td class="num">${r.records.toLocaleString('en-IN')}</td>`}${share ? `<td class="num">${overall ? ((r.value / overall) * 100).toFixed(1) + '%' : '—'}</td>` : ''}</tr>`,
        )
        .join('')}</tbody></table>`;
    wireChart();
    root.querySelectorAll('.rb-table [data-group]').forEach((n) => {
      n.onclick = () => drill(Number(n.dataset.group));
      n.onkeydown = (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          drill(Number(n.dataset.group));
        }
      };
    });
  }
  function closeDrill() {
    drillRows = null;
    el('.rb-drill').hidden = true;
    el('.rb-drill').innerHTML = '';
  }
  /** Columns of the drill-down table: the fields the list shows, up to six. */
  const drillFields = () => {
    const m = model(),
      visible = m.fields.filter((f) => m.screen?.visible?.includes(f.id));
    return (visible.length ? visible : m.fields).slice(0, 6);
  };
  const plain = (f, value) => {
    if (value === null || value === undefined || value === '') return '';
    if (Array.isArray(value)) return value.join(', ');
    if (f.type === 'date') return readableDate(value);
    if (f.type === 'datetime') return readableDate(value, true);
    if (f.type === 'boolean') return value ? 'Yes' : 'No';
    if (f.type === 'relation' || f.type === 'user') return names[value] || '';
    if (['image', 'file', 'signature'].includes(f.type)) return 'Attached';
    return String(value);
  };
  async function drill(index) {
    const group = data[index];
    if (!group) return;
    const p = params();
    p.set('drill', group.key);
    const section = el('.rb-drill');
    section.hidden = false;
    section.innerHTML = '<p class="muted">Loading records…</p>';
    try {
      // Related names for the table, loaded once per form.
      await Promise.all(
        drillFields()
          .filter((f) => ['relation', 'user'].includes(f.type))
          .map(loadNames),
      );
      const result = await request(`${base}/reports/${model().id}?${p}`);
      drillRows = result.rows;
      drillLabel = group.label;
      const fields = drillFields();
      section.innerHTML = `<header><div><h3>${esc(group.label)}</h3><p>${result.rows.length}${result.more ? '+' : ''} record${result.rows.length === 1 ? '' : 's'}${result.more ? ' · showing the first 200' : ''}${options.openRecord ? ' · click a row to open it' : ''}</p></div><div><button type="button" data-download="drill">Excel</button><button type="button" data-close-drill aria-label="Close records">×</button></div></header><div class="rb-drill-table"><table><thead><tr>${fields.map((f) => `<th>${esc(f.name)}</th>`).join('')}</tr></thead><tbody>${result.rows
        .map(
          (r) =>
            `<tr data-record="${esc(r.id)}"${options.openRecord ? ' tabindex="0"' : ''}>${fields.map((f) => `<td>${esc(plain(f, r.values[f.id]))}</td>`).join('')}</tr>`,
        )
        .join('')}</tbody></table></div>`;
      section.querySelector('[data-close-drill]').onclick = closeDrill;
      section.querySelector('[data-download="drill"]').onclick = () => download('drill');
      if (options.openRecord)
        section.querySelectorAll('[data-record]').forEach((tr) => {
          tr.onclick = () => options.openRecord(model().id, tr.dataset.record);
          tr.onkeydown = (e) =>
            e.key === 'Enter' && options.openRecord(model().id, tr.dataset.record);
        });
      section.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    } catch (error) {
      section.innerHTML = `<p class="rb-error">${esc(error.message)}</p>`;
    }
  }
  function tableRows() {
    const metric = form.elements.measure.value.split(':')[0];
    return [
      [field(form.elements.group.value)?.name || 'Group', measureText(), 'Records'],
      ...data.map((r) => [
        r.label,
        metric === 'count' ? r.value : Math.round(r.value * 100) / 100,
        r.records,
      ]),
    ];
  }
  function drillTable() {
    const fields = drillFields();
    return [
      fields.map((f) => f.name),
      ...(drillRows || []).map((r) =>
        fields.map((f) => {
          const v = r.values[f.id];
          return ['number', 'currency'].includes(f.type) &&
            v !== null &&
            v !== '' &&
            v !== undefined
            ? Number(v)
            : plain(f, v);
        }),
      ),
    ];
  }
  function download(kind) {
    const name =
      `${model().name} ${title().main}`.replace(/[^\p{L}\p{N} _-]+/gu, '').trim() || 'report';
    let blob, file;
    if (kind === 'csv') {
      const cell = (v) => {
        const s = String(v ?? '');
        // A leading = + - @ would run as a formula in a spreadsheet.
        const safe = /^[=+\-@\t\r]/.test(s) && typeof v !== 'number' ? "'" + s : s;
        return /[",\n\r]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
      };
      blob = new Blob(
        [
          '﻿' +
            tableRows()
              .map((r) => r.map(cell).join(','))
              .join('\r\n'),
        ],
        {
          type: 'text/csv;charset=utf-8',
        },
      );
      file = name + '.csv';
    } else {
      const sheets = kind === 'drill' ? [] : [{ name: 'Report', rows: tableRows() }];
      if (drillRows) sheets.push({ name: short(drillLabel, 31) || 'Records', rows: drillTable() });
      blob = xlsx(sheets);
      file = (kind === 'drill' ? `${name} ${drillLabel}` : name) + '.xlsx';
    }
    const url = URL.createObjectURL(blob),
      a = document.createElement('a');
    a.href = url;
    a.download = file;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  form.elements.model.onchange = () => {
    fillControls();
    run();
  };
  form.onchange = (e) => {
    if (e.target === form.elements.model) return;
    // A new grouping picks its own chart again: a line for dates, a donut or bars otherwise.
    if (e.target === form.elements.group) chart = '';
    syncControls();
    clearTimeout(timer);
    timer = setTimeout(run, 150);
  };
  form.onsubmit = (e) => e.preventDefault();
  root.querySelectorAll('[data-chart]').forEach(
    (b) =>
      (b.onclick = () => {
        chart = b.dataset.chart;
        render();
      }),
  );
  root.querySelector('[data-download="xlsx"]').onclick = () => download('xlsx');
  root.querySelector('[data-download="csv"]').onclick = () => download('csv');
  root.querySelector('[data-print]').onclick = () => {
    document.body.classList.add('rb-printing');
    const done = () => {
      document.body.classList.remove('rb-printing');
      window.removeEventListener('afterprint', done);
    };
    window.addEventListener('afterprint', done);
    window.print();
  };
  // Clicking a bar, point or slice opens its records too.
  function wireChart() {
    el('.rb-chart')
      .querySelectorAll('[data-group]')
      .forEach((n) => {
        n.onclick = () => drill(Number(n.dataset.group));
        n.onkeydown = (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            drill(Number(n.dataset.group));
          }
        };
      });
  }
  // Saved reports: the person's own and the shared ones, with e-mailed copies on a schedule.
  const role = currentUser?.studioAdmin ? 'admin' : currentUser?.memberships?.[definition.id],
    isAdmin = role === 'admin' || !!currentUser?.canPreview;
  let saved = [],
    current = null;
  const note = (text, error = false) => {
    const n = el('.rb-saved-note');
    n.textContent = text;
    n.classList.toggle('rb-error', error);
  };
  const canEdit = (r) => !!r && (r.owner === currentUser?.id || isAdmin);
  /** The settings a saved report keeps: only the ones in use. */
  function settings() {
    const v = Object.fromEntries(new FormData(form)),
      g = field(v.group),
      out = { measure: v.measure || 'count' };
    if (g) out.group = g.id;
    if (g && ['date', 'datetime'].includes(g.type)) out.period = v.period;
    if (v.filterField) {
      out.filterField = v.filterField;
      out.filterValue = v.filterValue ?? '';
    }
    if (v.dateField) {
      out.dateField = v.dateField;
      out.range = v.range || '';
      if (v.range === 'custom') {
        out.from = v.from || '';
        out.to = v.to || '';
      }
    }
    if (v.order) out.order = v.order;
    return out;
  }
  function apply(r) {
    form.elements.model.value = r.model;
    fillControls();
    const set = (name, value) => {
      if (value !== undefined && form.elements[name]) form.elements[name].value = value;
    };
    const st = r.settings;
    set('measure', st.measure || 'count');
    set('group', st.group || '');
    set('filterField', st.filterField || '');
    set('dateField', st.dateField || '');
    syncControls();
    for (const name of ['period', 'filterValue', 'range', 'from', 'to', 'order'])
      set(name, st[name] || (name === 'period' ? 'month' : ''));
    syncControls();
    chart = r.chart;
  }
  function showSaved() {
    const select = el('[data-saved]');
    select.innerHTML =
      '<option value="">New report</option>' +
      saved
        .filter((r) => models.some((m) => m.id === r.model))
        .map(
          (r) =>
            `<option value="${esc(r.id)}">${esc(r.name)}${r.owner !== currentUser?.id ? ' (shared)' : ''}${r.schedule ? ' ✉' : ''}</option>`,
        )
        .join('');
    select.value = current?.id || '';
    el('[data-save-as]').hidden = !current;
    el('[data-delete]').hidden = !canEdit(current);
    el('[data-save]').textContent = current && canEdit(current) ? 'Save changes' : 'Save';
  }
  async function loadSaved() {
    try {
      saved = await request(`${base}/saved-reports`);
      if (current) current = saved.find((r) => r.id === current.id) || null;
      showSaved();
    } catch {
      el('.rb-saved').hidden = true;
    }
  }
  async function showCopies() {
    const section = el('.rb-copies');
    if (!current) {
      section.hidden = true;
      return;
    }
    try {
      const runs = await request(`${base}/saved-reports/${current.id}/runs`);
      section.hidden = !runs.length && !current.schedule;
      section.innerHTML = `<header><h3>Sent copies</h3><p>${current.schedule ? esc(scheduleText(current.schedule)) : 'Not scheduled.'}</p></header>${
        runs.length
          ? `<ul>${runs.map((run) => `<li><span>${esc(new Date(run.at).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }))}</span><button type="button" data-copy="${esc(run.id)}">Excel</button></li>`).join('')}</ul>`
          : '<p class="muted">No copies yet. The first one goes out at the next scheduled time.</p>'
      }`;
      section.querySelectorAll('[data-copy]').forEach(
        (b) =>
          (b.onclick = async () => {
            try {
              const r = await authFetch(`${base}/report-runs/${b.dataset.copy}`);
              if (!r.ok) throw new Error((await r.json()).error);
              const url = URL.createObjectURL(await r.blob()),
                a = document.createElement('a');
              a.href = url;
              a.download = `${current.name} ${b.previousElementSibling.textContent}.xlsx`;
              a.click();
              setTimeout(() => URL.revokeObjectURL(url), 1000);
            } catch (error) {
              note(error.message, true);
            }
          }),
      );
    } catch {
      section.hidden = true;
    }
  }
  const weekdays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
    hourText = (h) => `${h % 12 || 12}:00 ${h < 12 ? 'AM' : 'PM'}`,
    toText = (to) =>
      to === 'me'
        ? 'you'
        : `everyone with the ${definition.roles.find((r) => 'role:' + r.id === to)?.name || 'chosen'} role`;
  function scheduleText(s) {
    const when =
      s.every === 'day'
        ? 'Every day'
        : s.every === 'week'
          ? `Every ${weekdays[s.weekday]}`
          : `On day ${s.day} of every month`;
    return `${when} at ${hourText(s.hour)}, e-mailed to ${toText(s.to)} with an Excel copy.`;
  }
  async function store(details, asNew) {
    const payload = {
      name: details.name,
      model: model().id,
      settings: settings(),
      chart,
      shared: details.shared,
      schedule: details.schedule,
    };
    const result =
      current && !asNew && canEdit(current)
        ? await request(`${base}/saved-reports/${current.id}`, {
            method: 'PATCH',
            body: JSON.stringify(payload),
          })
        : await request(`${base}/saved-reports`, { method: 'POST', body: JSON.stringify(payload) });
    current = result;
    await loadSaved();
    showCopies();
    note(`Saved “${result.name}”.`);
  }
  function detailsDialog(asNew = false) {
    const r = asNew ? null : current && canEdit(current) ? current : null,
      s = r?.schedule,
      dialog = document.createElement('dialog');
    dialog.className = 'rb-dialog';
    dialog.innerHTML = `<form method="dialog"><h2>${r ? 'Report settings' : 'Save report'}</h2>
      <label>Name<input name="name" required maxlength="80" value="${esc(r?.name || title().main)}"></label>
      <label class="rb-check check-label"><input type="checkbox" name="shared" ${r?.shared ? 'checked' : ''}> Share with everyone who can see ${esc(model().name)}</label>
      <fieldset><legend>Send by e-mail</legend>
        <label>How often<select name="every"><option value="">Never</option><option value="day">Every day</option><option value="week">Every week</option><option value="month">Every month</option></select></label>
        <label data-when="week">On<select name="weekday">${weekdays.map((w, i) => `<option value="${i}">${w}</option>`).join('')}</select></label>
        <label data-when="month">On day<select name="day">${Array.from({ length: 28 }, (_, i) => `<option>${i + 1}</option>`).join('')}</select></label>
        <label data-when="any">At<select name="hour">${Array.from({ length: 24 }, (_, h) => `<option value="${h}">${hourText(h)}</option>`).join('')}</select></label>
        <label data-when="any">To<select name="to"><option value="me">Only me</option>${
          isAdmin
            ? definition.roles
                .filter((ro) => ro.permissions.some((p) => p.model === model().id && p.read))
                .map(
                  (ro) => `<option value="role:${esc(ro.id)}">Everyone: ${esc(ro.name)}</option>`,
                )
                .join('')
            : ''
        }</select></label>
        <p class="muted">Each person gets the figures their own access allows, with an Excel copy. Until the app is on a server, e-mails wait in the outbox.</p>
      </fieldset>
      <p class="rb-error" role="alert"></p>
      <footer>${s ? '<button type="button" data-send-now>Send now</button>' : ''}<span></span><button type="button" data-cancel>Cancel</button><button type="submit" class="rb-primary">Save</button></footer></form>`;
    root.append(dialog);
    const f = dialog.querySelector('form');
    f.elements.every.value = s?.every || '';
    f.elements.weekday.value = String(s?.weekday ?? 1);
    f.elements.day.value = String(s?.day ?? 1);
    f.elements.hour.value = String(s?.hour ?? 9);
    f.elements.to.value = s?.to || 'me';
    const sync = () =>
      dialog.querySelectorAll('[data-when]').forEach((n) => {
        const when = n.dataset.when,
          every = f.elements.every.value;
        n.hidden = !every || (when !== 'any' && when !== every);
      });
    f.elements.every.onchange = sync;
    sync();
    dialog.querySelector('[data-cancel]').onclick = () => dialog.close();
    dialog.querySelector('[data-send-now]')?.addEventListener('click', async () => {
      try {
        const result = await request(`${base}/saved-reports/${r.id}/send`, { method: 'POST' });
        dialog.close();
        note(`Sent to ${result.sent} ${result.sent === 1 ? 'person' : 'people'}.`);
        showCopies();
      } catch (error) {
        dialog.querySelector('[role="alert"]').textContent = error.message;
      }
    });
    dialog.onclose = () => dialog.remove();
    f.onsubmit = async (e) => {
      e.preventDefault();
      const every = f.elements.every.value;
      try {
        await store(
          {
            name: f.elements.name.value.trim(),
            shared: f.elements.shared.checked,
            schedule: every
              ? {
                  every,
                  hour: Number(f.elements.hour.value),
                  ...(every === 'week' ? { weekday: Number(f.elements.weekday.value) } : {}),
                  ...(every === 'month' ? { day: Number(f.elements.day.value) } : {}),
                  to: f.elements.to.value,
                }
              : null,
          },
          asNew,
        );
        dialog.close();
      } catch (error) {
        dialog.querySelector('[role="alert"]').textContent = error.message;
      }
    };
    dialog.showModal();
  }
  el('[data-saved]').onchange = (e) => {
    current = saved.find((r) => r.id === e.target.value) || null;
    note('');
    if (current) apply(current);
    showSaved();
    showCopies();
    run();
  };
  el('[data-save]').onclick = async () => {
    if (current && canEdit(current))
      try {
        await store(
          { name: current.name, shared: current.shared, schedule: current.schedule },
          false,
        );
      } catch (error) {
        note(error.message, true);
      }
    else detailsDialog();
  };
  el('[data-save-as]').onclick = () => detailsDialog(true);
  el('[data-schedule]').onclick = () => detailsDialog();
  el('[data-delete]').onclick = async () => {
    if (!current || !confirm(`Delete the saved report “${current.name}”? Its sent copies go too.`))
      return;
    try {
      await request(`${base}/saved-reports/${current.id}`, { method: 'DELETE' });
      note(`Deleted “${current.name}”.`);
      current = null;
      await loadSaved();
      showCopies();
    } catch (error) {
      note(error.message, true);
    }
  };
  fillControls();
  run();
  loadSaved();
}
