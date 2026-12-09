/** Charts drawn as SVG, shared by reports and page blocks: bars, columns, a line or a donut. */
const esc = (value) =>
  String(value ?? '').replace(
    /[&<>"']/g,
    (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch],
  );
export const palette = [
  '#176b52',
  '#2f6fde',
  '#d9822b',
  '#7c4dbd',
  '#c8402f',
  '#1f9aa8',
  '#b38b00',
];
/** A date or date-time as people read it: 8 Dec 2026 (, 10:30). */
function readableDate(value, withTime = false) {
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/.exec(String(value || ''));
  if (!match) return String(value || '');
  const [, y, mo, d, h, mi] = match,
    date = new Date(Number(y), Number(mo) - 1, Number(d)).toLocaleDateString('en-IN', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
  return withTime && h ? `${date}, ${h}:${mi}` : date;
}
/** A group label as people read it: Jan 2026, Q1 2026, a person's name, Yes/No. */
export function readableLabel(label, field, period, names) {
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
/** 1.2k, 3.4 L, 1.1 Cr: short numbers for axes. */
export const compact = (n) =>
  Math.abs(n) >= 1e7
    ? (n / 1e7).toFixed(1).replace(/\.0$/, '') + ' Cr'
    : Math.abs(n) >= 1e5
      ? (n / 1e5).toFixed(1).replace(/\.0$/, '') + ' L'
      : Math.abs(n) >= 1e3
        ? (n / 1e3).toFixed(1).replace(/\.0$/, '') + 'k'
        : String(Math.round(n * 100) / 100);
export function chartSvg({
  chart,
  data,
  width: available = 720,
  formatValue,
  counting = false,
  label = 'Chart',
  height = 300,
}) {
  // Round axis steps (1, 2 or 5 × 10ⁿ), so a count never shows half a record.
  const high = Math.max(0, ...data.map((r) => r.value)),
    low = Math.min(0, ...data.map((r) => r.value)),
    raw = (high - low || 1) / 4,
    magnitude = 10 ** Math.floor(Math.log10(raw)),
    unit = [1, 2, 5, 10].map((k) => k * magnitude).find((k) => k >= raw),
    niceStep = counting ? Math.max(1, unit) : unit,
    min = Math.floor(low / niceStep) * niceStep,
    max = Math.max(min + niceStep, Math.ceil(high / niceStep) * niceStep),
    span = max - min,
    width = Math.max(260, Math.round(available)),
    tip = (r) =>
      `${esc(r.label)}: ${esc(formatValue(r.value))}${r.records !== undefined ? ` (${r.records} records)` : ''}`;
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
    return `<div class="rb-donut"><svg viewBox="0 0 320 300" role="img" aria-label="${esc(label)}">${paths}<text x="160" y="146" text-anchor="middle" class="rb-donut-total">${esc(formatValue(total))}</text><text x="160" y="170" text-anchor="middle" class="rb-axis">total</text></svg><ul class="rb-legend">${legend}</ul></div>`;
  }
  if (chart === 'hbar') {
    const rowH = 30,
      labelW = Math.min(220, Math.round(width * 0.25)),
      w = width,
      plot = w - labelW - 90,
      h = data.length * rowH + 10,
      x = (v) => labelW + ((v - min) / span) * plot;
    return `<svg viewBox="0 0 ${w} ${h}" class="rb-svg" role="img" aria-label="${esc(label)}">${data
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
    h = height,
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
    return `<svg viewBox="0 0 ${w} ${h}" class="rb-svg" role="img" aria-label="${esc(label)}">${axis}<path d="${points.map((p, i) => (i ? 'L' : 'M') + p[0].toFixed(1) + ',' + p[1].toFixed(1)).join('')}" class="rb-line"/>${data
      .map(
        (r, i) =>
          `<g data-group="${i}" tabindex="0" role="button" aria-label="${tip(r)}"><title>${tip(r)}</title><rect x="${left + step * i}" y="${top}" width="${step}" height="${plotH}" class="rb-hit"/><circle cx="${points[i][0]}" cy="${points[i][1]}" r="4.5" class="rb-point"/></g>`,
      )
      .join('')}</svg>`;
  }
  const barW = Math.max(3, Math.min(56, step * 0.64));
  return `<svg viewBox="0 0 ${w} ${h}" class="rb-svg" role="img" aria-label="${esc(label)}">${axis}${data
    .map((r, i) => {
      const cx = left + step * i + step / 2,
        y0 = y(0),
        y1 = y(r.value);
      return `<g data-group="${i}" tabindex="0" role="button" aria-label="${tip(r)}"><title>${tip(r)}</title><rect x="${left + step * i}" y="${top}" width="${step}" height="${plotH}" class="rb-hit"/><rect x="${cx - barW / 2}" y="${Math.min(y0, y1)}" width="${barW}" height="${Math.max(1, Math.abs(y1 - y0))}" rx="3" class="rb-bar"/></g>`;
    })
    .join('')}</svg>`;
}
