import { request, esc, readableDate } from './runtime.js';
import { xlsx } from './xlsx.js';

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
const palette = ['#176b52', '#2f6fde', '#d9822b', '#7c4dbd', '#c8402f', '#1f9aa8', '#b38b00'];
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
/** A group label as people read it: Jan 2026, Q1 2026, a person's name, Yes/No. */
function readableLabel(label, field, period, names) {
  if (label === '(empty)') return 'Not set';
  if (period === 'month' && /^\d{4}-\d{2}$/.test(label)) {
    const [y, m] = label.split('-').map(Number);
    return new Date(y, m - 1, 1).toLocaleDateString('en-IN', { month: 'short', year: 'numeric' });
  }
  if (period === 'quarter') return label.replace(/^(\d{4})-(Q\d)$/, '$2 $1');
  if (period === 'week') return label.replace(/^(\d{4})-W(\d+)$/, 'Week $2, $1');
  if (period === 'day' || (!period && field?.type === 'date')) return readableDate(label);
  if (field?.type === 'datetime') return readableDate(label, true);
  if (field?.type === 'boolean') return label === '1' || label === 'true' ? 'Yes' : 'No';
  if (field?.type === 'relation' || field?.type === 'user') return names[label] || label;
  if (field?.type === 'multiselect' && label.startsWith('['))
    try {
      return JSON.parse(label).join(', ') || 'Not set';
    } catch {
      return label;
    }
  return label;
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
  root.innerHTML = `<div class="rb rb-print-area"><form class="rb-controls" aria-label="Report settings">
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
  <section class="rb-drill" hidden></section></div>`;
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
    el('.rb-chart').innerHTML = chart === 'table' ? '' : svgChart();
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
  function svgChart() {
    // Round axis steps (1, 2 or 5 × 10ⁿ), so a count never shows half a record.
    const high = Math.max(0, ...data.map((r) => r.value)),
      low = Math.min(0, ...data.map((r) => r.value)),
      raw = (high - low || 1) / 4,
      magnitude = 10 ** Math.floor(Math.log10(raw)),
      unit = [1, 2, 5, 10].map((k) => k * magnitude).find((k) => k >= raw),
      niceStep = form.elements.measure.value === 'count' ? Math.max(1, unit) : unit,
      min = Math.floor(low / niceStep) * niceStep,
      max = Math.max(min + niceStep, Math.ceil(high / niceStep) * niceStep),
      span = max - min,
      width = Math.max(480, Math.round(el('.rb-chart').clientWidth || 720)),
      tip = (r) => `${esc(r.label)}: ${esc(formatValue(r.value))} (${r.records} records)`;
    if (chart === 'donut') {
      const positive = data.filter((r) => r.value > 0),
        total = positive.reduce((n, r) => n + r.value, 0) || 1,
        shown = positive.slice(0, 7),
        rest = positive.slice(7).reduce((n, r) => n + r.value, 0);
      let angle = -Math.PI / 2;
      const slices = [
          ...shown.map((r) => ({ r, v: r.value })),
          ...(rest ? [{ r: null, v: rest }] : []),
        ],
        arc = (a0, a1, r0, r1) => {
          const large = a1 - a0 > Math.PI ? 1 : 0,
            p = (a, r) =>
              `${(160 + r * Math.cos(a)).toFixed(2)},${(150 + r * Math.sin(a)).toFixed(2)}`;
          return `M${p(a0, r1)}A${r1},${r1} 0 ${large} 1 ${p(a1, r1)}L${p(a1, r0)}A${r0},${r0} 0 ${large} 0 ${p(a0, r0)}Z`;
        };
      const paths = slices
        .map((s, i) => {
          const a1 = angle + (s.v / total) * Math.PI * 2 - (slices.length > 1 ? 0.012 : 0),
            d =
              slices.length === 1
                ? `M160,20A130,130 0 1 1 159.99,20L159.99,70A80,80 0 1 0 160,70Z`
                : arc(angle, a1, 80, 130),
            index = s.r ? data.indexOf(s.r) : -1;
          angle += (s.v / total) * Math.PI * 2;
          return `<path d="${d}" fill="${s.r ? palette[i % palette.length] : '#a3aea8'}"${index >= 0 ? ` data-group="${index}" tabindex="0" role="button" aria-label="${tip(s.r)}"` : ''}><title>${s.r ? tip(s.r) : 'Other groups: ' + esc(formatValue(rest))}</title></path>`;
        })
        .join('');
      const legend = slices
        .map(
          (s, i) =>
            `<li><i style="background:${s.r ? palette[i % palette.length] : '#a3aea8'}"></i><span>${esc(s.r ? s.r.label : 'Other')}</span><b>${((s.v / total) * 100).toFixed(1)}%</b></li>`,
        )
        .join('');
      return `<div class="rb-donut"><svg viewBox="0 0 320 300" role="img" aria-label="${esc(title().main)}">${paths}<text x="160" y="146" text-anchor="middle" class="rb-donut-total">${esc(formatValue(total))}</text><text x="160" y="170" text-anchor="middle" class="rb-axis">total</text></svg><ul class="rb-legend">${legend}</ul></div>`;
    }
    if (chart === 'hbar') {
      const rowH = 30,
        labelW = Math.min(220, Math.round(width * 0.25)),
        w = width,
        plot = w - labelW - 90,
        h = data.length * rowH + 10,
        x = (v) => labelW + ((v - min) / span) * plot;
      return `<svg viewBox="0 0 ${w} ${h}" class="rb-svg" role="img" aria-label="${esc(title().main)}">${data
        .map((r, i) => {
          const y = i * rowH + 5,
            x0 = x(0),
            x1 = x(r.value);
          return `<g data-group="${i}" tabindex="0" role="button" aria-label="${tip(r)}"><title>${tip(r)}</title><rect x="0" y="${y}" width="${w}" height="${rowH}" class="rb-hit"/><text x="${labelW - 10}" y="${y + rowH / 2 + 4}" text-anchor="end" class="rb-label">${esc(short(r.label, 24))}</text><rect x="${Math.min(x0, x1)}" y="${y + 6}" width="${Math.max(2, Math.abs(x1 - x0))}" height="${rowH - 12}" rx="3" class="rb-bar"/><text x="${Math.max(x0, x1) + 6}" y="${y + rowH / 2 + 4}" class="rb-value">${esc(formatValue(r.value))}</text></g>`;
        })
        .join('')}</svg>`;
    }
    // Columns and line share a vertical value axis.
    const w = width,
      h = 300,
      left = 64,
      bottom = 52,
      top = 16,
      plotW = w - left - 16,
      plotH = h - top - bottom,
      step = plotW / data.length,
      y = (v) => top + plotH - ((v - min) / span) * plotH,
      ticks = Array.from({ length: Math.round(span / niceStep) + 1 }, (_, i) => min + i * niceStep),
      every = Math.ceil(data.length / Math.max(4, Math.floor(width / 90))),
      axis = `${ticks.map((t) => `<line x1="${left}" x2="${w - 16}" y1="${y(t)}" y2="${y(t)}" class="rb-grid"/><text x="${left - 8}" y="${y(t) + 4}" text-anchor="end" class="rb-axis">${esc(compact(t))}</text>`).join('')}${data
        .map((r, i) =>
          i % every
            ? ''
            : `<text x="${left + step * i + step / 2}" y="${h - bottom + 18}" text-anchor="middle" class="rb-axis">${esc(short(r.label, Math.max(8, Math.floor((step * every) / 7))))}</text>`,
        )
        .join('')}`;
    if (chart === 'line') {
      const points = data.map((r, i) => [left + step * i + step / 2, y(r.value)]);
      return `<svg viewBox="0 0 ${w} ${h}" class="rb-svg" role="img" aria-label="${esc(title().main)}">${axis}<path d="${points.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ',' + p[1].toFixed(1)).join('')}" class="rb-line"/>${data
        .map(
          (r, i) =>
            `<g data-group="${i}" tabindex="0" role="button" aria-label="${tip(r)}"><title>${tip(r)}</title><rect x="${left + step * i}" y="${top}" width="${step}" height="${plotH}" class="rb-hit"/><circle cx="${points[i][0]}" cy="${points[i][1]}" r="4.5" class="rb-point"/></g>`,
        )
        .join('')}</svg>`;
    }
    const barW = Math.max(3, Math.min(56, step * 0.64));
    return `<svg viewBox="0 0 ${w} ${h}" class="rb-svg" role="img" aria-label="${esc(title().main)}">${axis}${data
      .map((r, i) => {
        const cx = left + step * i + step / 2,
          y0 = y(0),
          y1 = y(r.value);
        return `<g data-group="${i}" tabindex="0" role="button" aria-label="${tip(r)}"><title>${tip(r)}</title><rect x="${left + step * i}" y="${top}" width="${step}" height="${plotH}" class="rb-hit"/><rect x="${cx - barW / 2}" y="${Math.min(y0, y1)}" width="${barW}" height="${Math.max(1, Math.abs(y1 - y0))}" rx="3" class="rb-bar"/></g>`;
      })
      .join('')}</svg>`;
  }
  const compact = (n) =>
    Math.abs(n) >= 1e7
      ? (n / 1e7).toFixed(1).replace(/\.0$/, '') + ' Cr'
      : Math.abs(n) >= 1e5
        ? (n / 1e5).toFixed(1).replace(/\.0$/, '') + ' L'
        : Math.abs(n) >= 1e3
          ? (n / 1e3).toFixed(1).replace(/\.0$/, '') + 'k'
          : String(Math.round(n * 100) / 100);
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
  fillControls();
  run();
}
