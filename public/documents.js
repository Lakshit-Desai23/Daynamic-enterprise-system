// Printable A4 documents (invoices, quotations, receipts) from a template and server data.
export const esc = (v) =>
  String(v ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function formatter(currency) {
  try {
    if (/^[A-Z]{3}$/.test(currency || ''))
      return new Intl.NumberFormat('en-IN', { style: 'currency', currency });
  } catch {
    // Unknown currency code: fall back to plain two-decimal numbers.
  }
  return new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function formatValue(field, value, money) {
  if (value === null || value === undefined || value === '') return '—';
  if (!field) return esc(value);
  if (field.type === 'currency') return esc(money.format(Number(value)));
  if (field.type === 'number')
    // Rates such as tax % or brokerage % are numbers limited to 100.
    return esc(
      Number(value).toLocaleString('en-IN') +
        (field.maximum === 100 && /rate|%/i.test(field.name) ? '%' : ''),
    );
  if (field.type === 'boolean') return value ? 'Yes' : 'No';
  if (field.type === 'signature')
    // The server embeds the signature as a PNG data URL; anything else prints as text only.
    return /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(value)
      ? `<img class="signature" alt="${esc(field.name)}" src="${value}">`
      : 'Signed';
  if (field.type === 'location') return esc(String(value).replace(',', ', '));
  if (field.type === 'file' || field.type === 'image') return 'Attached';
  if (field.type === 'multiselect') return esc(Array.isArray(value) ? value.join(', ') : value);
  if (field.type === 'date' && /^\d{4}-\d{2}-\d{2}$/.test(value))
    return esc(
      `${Number(value.slice(8))} ${months[Number(value.slice(5, 7)) - 1]} ${value.slice(0, 4)}`,
    );
  if (field.type === 'datetime') return esc(String(value).replace('T', ' '));
  return esc(value).replaceAll('\n', '<br>');
}

/** Complete HTML page for one document. */
export function documentHtml(definition, data) {
  const t = data.template,
    model = definition.models.find((m) => m.id === t.model),
    field = (m, id) => m?.fields.find((f) => f.id === id),
    money = formatter(data.company.currency),
    values = data.record.values,
    show = (m, id, source) => formatValue(field(m, id), source[id], money),
    lineModel = t.lines && definition.models.find((m) => m.id === t.lines.model),
    numeric = (m, id) => ['number', 'currency'].includes(field(m, id)?.type);
  // One box of a related record (the other party, or the second box), or nothing.
  const box = (related, spec, fallback) => {
    if (!related || !spec) return '';
    const m = definition.models.find((x) => x.id === related.model);
    return `<div><h2>${esc(related.title || m?.name || fallback)}</h2><dl>${spec.fields
      .map((id) => `<dt>${esc(field(m, id)?.name)}</dt><dd>${show(m, id, related.values)}</dd>`)
      .join('')}</dl></div>`;
  };
  // {field}, {party.field}, {reference.field} and {company} in the terms print the values.
  const fill = (text) =>
    esc(text).replace(/\{(?:(party|reference)\.)?([a-z][a-z0-9_]*)\}/g, (token, scope, id) => {
      if (!scope && id === 'company') return esc(company);
      const related = scope ? data[scope] : null,
        m = scope ? related && definition.models.find((x) => x.id === related.model) : model;
      if (scope && !related) return '—';
      return m?.fields.some((f) => f.id === id)
        ? show(m, id, scope ? related.values : values)
        : token;
    });
  const company = data.company.company || definition.name,
    // The accent colour is validated as #rrggbb on the server; anything else falls back.
    accent = /^#[0-9a-f]{6}$/i.test(t.accent || '') ? t.accent : '#176b52';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(t.title)} ${esc(t.number ? values[t.number] : '')}</title><style>
@page{size:A4;margin:14mm}
*{box-sizing:border-box}
@media screen{body{padding:14mm 0}}
body{margin:0;font:12.5px/1.45 'Segoe UI',system-ui,sans-serif;color:#1d2b24}
.doc{max-width:182mm;margin:0 auto}
header{display:flex;justify-content:space-between;gap:24px;border-bottom:2px solid ${accent};padding-bottom:14px}
.company strong{font-size:18px;display:block}
.company div{color:#4d5c54;white-space:pre-line}
.title{text-align:right}
.title h1{margin:0;font-size:20px;letter-spacing:.06em;color:${accent}}
.title dl{margin:6px 0 0;display:grid;grid-template-columns:auto auto;gap:2px 12px;justify-content:end}
dt{color:#6b7a72}dd{margin:0;font-weight:600}
.meta{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:24px;margin:18px 0}
.meta h2{font-size:10.5px;letter-spacing:.08em;text-transform:uppercase;color:#6b7a72;margin:0 0 6px}
.meta dl{display:grid;grid-template-columns:auto 1fr;gap:3px 12px;margin:0}
table{width:100%;border-collapse:collapse;margin-top:6px}
th{background:#eef4f1;text-align:left;font-size:11px;letter-spacing:.04em;text-transform:uppercase;color:#45564c}
th,td{padding:8px 10px;border-bottom:1px solid #dfe7e2;vertical-align:top}
.num{text-align:right;white-space:nowrap}
.totals{margin:14px 0 0 auto;width:55%}
.totals td{border:0;padding:4px 10px}
.totals tr:last-child td{border-top:2px solid ${accent};font-weight:700;font-size:14px;padding-top:8px}
.terms{margin-top:22px;padding:12px 14px;background:#f6f8f7;border-radius:6px;white-space:pre-line;color:#3c4b43}
.signature{display:block;max-width:60mm;max-height:22mm}
footer{margin-top:26px;color:#8a978f;font-size:10.5px;display:flex;justify-content:space-between}
</style></head><body><main class="doc">
<header><div class="company"><strong>${esc(company)}</strong>${data.company.address ? `<div>${esc(data.company.address)}</div>` : ''}${data.company.email ? `<div>${esc(data.company.email)}</div>` : ''}</div>
<div class="title"><h1>${esc(t.title)}</h1><dl>${t.number ? `<dt>No.</dt><dd>${show(model, t.number, values)}</dd>` : ''}${t.date ? `<dt>Date</dt><dd>${show(model, t.date, values)}</dd>` : ''}</dl></div></header>
<section class="meta">${[
    box(data.party, t.party, 'Party'),
    box(data.reference, t.reference, 'Reference'),
    t.details.length
      ? `<div><h2>Details</h2><dl>${t.details
          .map((id) => `<dt>${esc(field(model, id)?.name)}</dt><dd>${show(model, id, values)}</dd>`)
          .join('')}</dl></div>`
      : '',
  ]
    .filter(Boolean)
    .join('')}}</section>${
    data.lines
      ? `<table><thead><tr><th>#</th>${t.lines.columns
          .map(
            (id) =>
              `<th class="${numeric(lineModel, id) ? 'num' : ''}">${esc(field(lineModel, id)?.name)}</th>`,
          )
          .join('')}</tr></thead><tbody>${
          data.lines.length
            ? data.lines
                .map(
                  (line, i) =>
                    `<tr><td>${i + 1}</td>${t.lines.columns
                      .map(
                        (id) =>
                          `<td class="${numeric(lineModel, id) ? 'num' : ''}">${show(lineModel, id, line)}</td>`,
                      )
                      .join('')}</tr>`,
                )
                .join('')
            : `<tr><td colspan="${t.lines.columns.length + 1}">No line items.</td></tr>`
        }</tbody></table>`
      : ''
  }${
    t.totals.length
      ? `<table class="totals">${t.totals
          .map(
            (id) =>
              `<tr><td>${esc(field(model, id)?.name)}</td><td class="num">${show(model, id, values)}</td></tr>`,
          )
          .join('')}</table>`
      : ''
  }${t.terms ? `<div class="terms">${fill(t.terms)}</div>` : ''}
<footer><span>${esc(company)}</span><span>Generated ${esc(new Date(data.generatedAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }))}</span></footer>
</main></body></html>`;
}

/** Opens the browser's print dialog, where the person can choose "Save as PDF". */
export function printDocument(definition, data) {
  const frame = document.createElement('iframe');
  frame.style.position = 'fixed';
  frame.style.width = '1px';
  frame.style.height = '1px';
  frame.style.opacity = '0';
  frame.title = data.template.name;
  frame.srcdoc = documentHtml(definition, data);
  frame.onload = () => {
    frame.contentWindow.focus();
    frame.contentWindow.print();
  };
  document.body.append(frame);
  setTimeout(() => frame.remove(), 120000);
}
