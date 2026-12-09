import { chartSvg, readableLabel } from './charts.js';

const esc = (v) =>
  String(v ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
/** Text blocks: # heading, - bullet, **bold**; everything else is plain text. */
export function richText(text) {
  const inline = (line) => esc(line).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  let html = '',
    list = false;
  for (const line of String(text || '').split('\n')) {
    const bullet = /^\s*[-•]\s+(.*)$/.exec(line);
    if (bullet) {
      if (!list) html += '<ul>';
      list = true;
      html += `<li>${inline(bullet[1])}</li>`;
      continue;
    }
    if (list) html += '</ul>';
    list = false;
    const heading = /^(#{1,3})\s+(.*)$/.exec(line);
    if (heading)
      html += `<h${heading[1].length + 2}>${inline(heading[2])}</h${heading[1].length + 2}>`;
    else if (line.trim()) html += `<p>${inline(line)}</p>`;
  }
  return html + (list ? '</ul>' : '');
}
const numberText = (value, currency) =>
  (currency ? '₹' : '') + Number(value || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });
const ROW = 36;

/**
 * A page of blocks. On a canvas page each block keeps its place on a 12-column grid; older
 * pages flow in one or two columns. ctx: { definition, openRecord, openModel, createRecord,
 * openPage, can(model, action), format(field, value, row) }.
 */
export function renderPage(root, page, ctx) {
  const d = ctx.definition,
    model = (id) => d?.models.find((m) => m.id === id),
    field = (w, id) => model(w.model)?.fields.find((f) => f.id === id),
    canvas = page.layout === 'canvas' || page.widgets.some((w) => w.x !== undefined);
  const block = (w) => {
    const m = model(w.model),
      measure = w.metric && w.metric !== 'count' ? field(w, w.field) : null,
      currency = measure?.type === 'currency',
      place = canvas
        ? ` style="grid-column:${w.x + 1} / span ${w.w};grid-row:${w.y + 1} / span ${w.h};--rows:${w.h}"`
        : '';
    if (w.kind === 'button') {
      const a = w.action,
        allowed = a.type !== 'create' || ctx.can?.(a.model, 'create') !== false;
      return `<section class="rt-widget rt-widget-button" data-widget="${esc(w.id)}"${place}>${
        allowed
          ? `<button type="button" class="${w.tone === 'secondary' ? '' : 'rt-primary'}" data-widget-action="${esc(w.id)}">${esc(w.title)}</button>`
          : ''
      }</section>`;
    }
    let inner = '';
    if (w.kind === 'text') inner = `<div class="rt-rich">${richText(w.text)}</div>`;
    else if (w.kind === 'metric') {
      const value = Number(w.value || 0),
        share = w.target ? Math.min(100, Math.round((value / w.target) * 100)) : null;
      inner = `<strong class="rt-metric-value">${esc(numberText(value, currency))}</strong>${
        share !== null
          ? `<div class="rt-goal" role="img" aria-label="${share}% of the goal"><i style="width:${share}%"></i></div><small class="rt-goal-text">${share}% of ${esc(numberText(w.target, currency))}</small>`
          : ''
      }`;
    } else if (w.kind === 'list')
      inner = `<ul class="rt-list-items">${(w.rows || []).map((r) => `<li><button data-widget-model="${esc(w.model)}" data-widget-record="${esc(r.id)}">${esc(r.label)}<span aria-hidden="true">→</span></button></li>`).join('') || '<li class="rt-muted">No records yet.</li>'}</ul>`;
    else if (w.kind === 'table') {
      const cols = (w.columns || []).map((id) => field(w, id) || { id, name: id, type: 'text' });
      inner = `<div class="rt-table-scroll"><table><thead><tr>${cols.map((f) => `<th>${esc(f.name)}</th>`).join('')}</tr></thead><tbody>${
        (w.rows || [])
          .map(
            (r) =>
              `<tr data-widget-model="${esc(w.model)}" data-widget-record="${esc(r.id)}" tabindex="0">${cols
                .map((f) => {
                  const v = r.values?.[f.id];
                  return `<td>${['relation', 'user'].includes(f.type) || !ctx.format ? esc(v ?? '') : ctx.format(f, v, { model: w.model, id: r.id })}</td>`;
                })
                .join('')}</tr>`,
          )
          .join('') || `<tr><td colspan="${cols.length}" class="rt-muted">No records yet.</td></tr>`
      }</tbody></table></div>`;
    } else if (w.kind === 'chart') {
      const g = field(w, w.group);
      w._data = (w.rows || []).map((r) => ({
        key: r.label,
        label: readableLabel(String(r.label), g, w.period || '', {}),
        value: Number(r.value || 0),
        records: r.records === undefined ? undefined : Number(r.records),
      }));
      inner = w._data.length
        ? `<div class="rt-chart-host" data-chart-for="${esc(w.id)}"></div>`
        : '<p class="rt-muted">No matching records.</p>';
    }
    return `<section class="rt-widget rt-widget-${w.kind}" data-widget="${esc(w.id)}"${place}>${w.kind === 'text' && !canvas ? '' : `<h2>${esc(w.title)}</h2>`}${inner}</section>`;
  };
  root.innerHTML = `<div class="rt-title"><div><h1>${esc(page.name)}</h1></div></div><div class="rt-dashboard ${canvas ? 'canvas' : page.layout}"${canvas ? ` style="--row:${ROW}px"` : ''}>${[
    ...page.widgets,
  ]
    .sort((a, b) => (canvas ? a.y - b.y || a.x - b.x : 0))
    .map(block)
    .join('')}</div>`;
  // Charts are drawn once their block has a width.
  for (const w of page.widgets) {
    const host = root.querySelector(`[data-chart-for="${CSS.escape(w.id)}"]`);
    if (!host) continue;
    const g = field(w, w.group),
      measure = w.metric && w.metric !== 'count' ? field(w, w.field) : null,
      kind = w.chart || (w.period ? 'line' : 'hbar');
    host.innerHTML = chartSvg({
      chart: kind,
      data: w._data,
      width: host.clientWidth || 480,
      height: canvas ? Math.max(160, w.h * ROW - 70) : 240,
      formatValue: (v) => numberText(v, measure?.type === 'currency'),
      counting: !w.metric || w.metric === 'count',
      label: w.title + (g ? ' by ' + g.name : ''),
    });
  }
  root.querySelectorAll('[data-widget-record]').forEach((el) => {
    const open = () => ctx.openRecord?.(el.dataset.widgetModel, el.dataset.widgetRecord);
    el.onclick = open;
    el.onkeydown = (e) => e.key === 'Enter' && open();
  });
  root.querySelectorAll('[data-widget-action]').forEach((b) => {
    const w = page.widgets.find((x) => x.id === b.dataset.widgetAction),
      a = w.action;
    b.onclick = () =>
      a.type === 'create'
        ? ctx.createRecord?.(a.model)
        : a.type === 'open'
          ? ctx.openModel?.(a.model)
          : ctx.openPage?.(a.page);
  });
}
