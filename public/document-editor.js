// Studio editor for printable document templates (invoices, quotations, receipts), with a live
// A4 preview built from sample values.
import { documentHtml, esc } from './documents.js';

const option = (id, name, value) =>
  `<option value="${esc(id)}" ${id === value ? 'selected' : ''}>${esc(name)}</option>`;
const newId = () => 'doc_' + crypto.randomUUID().replaceAll('-', '').slice(0, 12);
const defaultAccent = '#176b52';
const limits = { details: 30, totals: 12, party: 10, reference: 10, columns: 8 };
const operators = [
  ['eq', 'is'],
  ['neq', 'is not'],
  ['not_empty', 'is filled in'],
];

/**
 * Removes a deleted model (fieldId omitted) or a deleted field from every document template, so
 * the definition still validates after the removal. Call it after the model or field is removed.
 */
export function forgetInDocuments(n, modelId, fieldId) {
  if (!n.documents) return;
  const boxes = ['party', 'reference'];
  const link = (t, key) =>
    t[key] && n.models.find((m) => m.id === t.model)?.fields.find((f) => f.id === t[key].relation);
  if (!fieldId) {
    n.documents = n.documents.filter((t) => t.model !== modelId);
    for (const t of n.documents) {
      if (t.lines?.model === modelId) delete t.lines;
      for (const key of boxes)
        if (t[key] && (!link(t, key) || link(t, key).relation === modelId)) delete t[key];
    }
    return;
  }
  const without = (list) => list.filter((id) => id !== fieldId);
  for (const t of n.documents) {
    if (t.model === modelId) {
      t.details = without(t.details);
      t.totals = without(t.totals);
      if (t.number === fieldId) delete t.number;
      if (t.date === fieldId) delete t.date;
      if (t.condition?.field === fieldId) delete t.condition;
      for (const key of boxes) if (t[key]?.relation === fieldId) delete t[key];
    }
    if (t.lines?.model === modelId) {
      if (t.lines.relation === fieldId) delete t.lines;
      else {
        t.lines.columns = without(t.lines.columns);
        if (!t.lines.columns.length) delete t.lines;
      }
    }
    for (const key of boxes)
      if (t[key] && link(t, key)?.relation === modelId) {
        t[key].fields = without(t[key].fields);
        if (!t[key].fields.length) delete t[key];
      }
  }
}

/** A believable value for one field, used only in the studio preview. */
function sampleValue(d, f, i = 0, k = 0) {
  const today = new Date().toISOString().slice(0, 10);
  switch (f.type) {
    case 'number':
      return f.maximum === 100 ? 18 : [2, 5, 1][i % 3];
    case 'currency':
      return [12500, 4800, 30000, 2250, 9750][(i + k) % 5];
    case 'date':
      return today;
    case 'datetime':
      return today + 'T10:30';
    case 'time':
      return '10:30';
    case 'boolean':
      return true;
    case 'select':
      return f.options?.[i % (f.options.length || 1)] ?? '';
    case 'multiselect':
      return f.options?.slice(0, 2) ?? [];
    case 'email':
      return 'name@example.com';
    case 'phone':
      return '+91 98765 43210';
    case 'url':
      return 'https://example.com';
    case 'textarea':
      return `${f.name}, first line\nSecond line`;
    case 'relation':
      return `${d.models.find((m) => m.id === f.relation)?.name ?? 'Related record'} ${i + 1}`;
    case 'file':
    case 'image':
      return 'sample';
    case 'user':
      return 'Team member';
    case 'location':
      return '21.170240,72.831061';
    case 'signature':
      return 'sample';
    default:
      return i ? `${f.name} ${i + 1}` : f.name;
  }
}
const sampleValues = (d, m, i = 0) =>
  Object.fromEntries((m?.fields ?? []).map((f, k) => [f.id, sampleValue(d, f, i, k)]));

/** The same data shape the server returns for printing, filled with sample values. */
export function sampleDocument(d, t, company = {}) {
  const m = d.models.find((x) => x.id === t.model),
    values = sampleValues(d, m);
  if (t.number) values[t.number] = 'SAMPLE-001';
  const related = (spec) => {
    const link = spec && m?.fields.find((f) => f.id === spec.relation),
      target = link && d.models.find((x) => x.id === link.relation);
    return target ? { model: target.id, title: spec.title, values: sampleValues(d, target) } : null;
  };
  const lineModel = t.lines && d.models.find((x) => x.id === t.lines.model);
  return {
    template: t,
    record: { id: 'sample', values, updatedAt: new Date().toISOString() },
    party: related(t.party),
    reference: related(t.reference),
    lines: lineModel ? [0, 1, 2].map((i) => sampleValues(d, lineModel, i)) : null,
    company: { company: d.name, address: 'Your address from the company profile', ...company },
    generatedAt: new Date().toISOString(),
  };
}

const blank = (d, model) => ({
  id: newId(),
  name: 'New document',
  model,
  roles: d.roles.some((r) => r.id === 'admin') ? ['admin'] : [d.roles[0]?.id].filter(Boolean),
  title: (d.models.find((m) => m.id === model)?.name ?? 'Document').toUpperCase(),
  details: [],
  totals: [],
});

/** A copy of a template under a new identifier, such as a pro-forma invoice from a tax invoice. */
export function duplicateTemplate(t) {
  return { ...structuredClone(t), id: newId(), name: `${t.name} (copy)`.slice(0, 120) };
}

/** Opens the template editor. `save(change)` stores the definition; `done()` refreshes the page. */
export function documentEditor(d, existing, save, done) {
  const draft = structuredClone(existing || blank(d, d.models[0]?.id));
  const el = document.createElement('dialog');
  el.className = 'feature-dialog doc-editor';
  el.innerHTML = `<form novalidate><header><small>PRINTABLE DOCUMENT</small><h2>${existing ? 'Edit document template' : 'New document template'}</h2></header><div class="doc-editor-body"><div class="doc-settings" data-settings></div><aside class="doc-preview" aria-label="Preview"><div class="doc-paper"><iframe title="Document preview" sandbox="" tabindex="-1"></iframe></div><p class="muted">Preview with sample values. Real records print from the app with the company profile.</p></aside></div><p role="alert" class="feature-error"></p><footer><button type="button" data-close>Cancel</button><button type="submit" class="primary">Save template</button></footer></form>`;
  document.body.append(el);
  el.onclose = () => el.remove();
  el.querySelector('[data-close]').onclick = () => el.close();
  const settings = el.querySelector('[data-settings]'),
    frame = el.querySelector('iframe'),
    alert = el.querySelector('[role="alert"]');
  const model = () => d.models.find((m) => m.id === draft.model);
  const fieldName = (m, id) => m?.fields.find((f) => f.id === id)?.name ?? id;
  const boxModel = (key) => {
    const link = draft[key] && model()?.fields.find((f) => f.id === draft[key].relation);
    return link && d.models.find((m) => m.id === link.relation);
  };
  const partyModel = () => boxModel('party');
  const lineModel = () => draft.lines && d.models.find((m) => m.id === draft.lines.model);
  const children = () =>
    d.models.flatMap((child) =>
      child.fields
        .filter((f) => f.type === 'relation' && f.relation === draft.model)
        .map((f) => ({
          key: child.id + ':' + f.id,
          name: child.id === draft.model ? `${child.name} (${f.name})` : child.name,
        })),
    );
  const lists = {
    details: () => [model(), draft.details],
    totals: () => [model(), draft.totals],
    party: () => [partyModel(), draft.party?.fields],
    reference: () => [boxModel('reference'), draft.reference?.fields],
    columns: () => [lineModel(), draft.lines?.columns],
  };

  function picker(key, help) {
    const [m, list] = lists[key](),
      available = m?.fields.filter((f) => !list.includes(f.id)) ?? [];
    return `<div class="doc-picker" data-picker="${key}"><p class="muted">${help}</p><ol>${list
      .map((id, i) => {
        const name = esc(fieldName(m, id));
        return `<li><span>${name}</span><button type="button" data-move="${key}:${i}:-1" aria-label="Move ${name} up" ${i ? '' : 'disabled'}>↑</button><button type="button" data-move="${key}:${i}:1" aria-label="Move ${name} down" ${i < list.length - 1 ? '' : 'disabled'}>↓</button><button type="button" data-drop="${key}:${i}" aria-label="Remove ${name}">✕</button></li>`;
      })
      .join(
        '',
      )}</ol>${list.length < limits[key] && available.length ? `<select data-add="${key}" aria-label="Add a field"><option value="">+ Add a field…</option>${available.map((f) => option(f.id, f.name)).join('')}</select>` : ''}</div>`;
  }

  function conditionValue(m) {
    const c = draft.condition;
    if (!c || c.operator === 'not_empty') return '';
    const f = m.fields.find((x) => x.id === c.field);
    return f?.type === 'select'
      ? `<label>Value<select name="conditionValue">${f.options.map((o) => option(o, o, c.value)).join('')}</select></label>`
      : `<label>Value<input name="conditionValue" maxlength="1000" value="${esc(c.value)}"></label>`;
  }

  function render() {
    const m = model();
    if (!m) {
      settings.innerHTML = '<p>Add a form first.</p>';
      return;
    }
    const relations = m.fields.filter((f) => f.type === 'relation'),
      kids = children();
    settings.innerHTML = `<section><h3>Basics</h3><div class="doc-grid"><label>Template name<input name="name" required maxlength="120" value="${esc(draft.name)}"></label><label>Printed title<input name="title" required maxlength="80" value="${esc(draft.title)}" placeholder="TAX INVOICE"></label><label>Print from form<select name="model">${d.models.map((x) => option(x.id, x.name, draft.model)).join('')}</select></label><label>Accent colour<input type="color" name="accent" value="${esc(draft.accent || defaultAccent)}"></label></div><fieldset><legend>Who can print it?</legend>${d.roles.map((r) => `<label class="feature-check"><input type="checkbox" name="roles" value="${esc(r.id)}" ${draft.roles.includes(r.id) ? 'checked' : ''}>${esc(r.name)}</label>`).join('')}</fieldset></section>
<section><h3>Heading</h3><div class="doc-grid"><label>Document number<select name="number"><option value="">Not printed</option>${m.fields.map((f) => option(f.id, f.name, draft.number)).join('')}</select></label><label>Document date<select name="date"><option value="">Not printed</option>${m.fields
      .filter((f) => ['date', 'datetime'].includes(f.type))
      .map((f) => option(f.id, f.name, draft.date))
      .join('')}</select></label></div></section>
<section><h3>Other party</h3><p class="muted">The customer, supplier or buyer, read through a relationship.</p><div class="doc-grid"><label>Relationship<select name="party"><option value="">No other party</option>${relations.map((f) => option(f.id, f.name, draft.party?.relation)).join('')}</select></label>${draft.party ? `<label>Box heading<input name="partyTitle" maxlength="60" value="${esc(draft.party.title || '')}" placeholder="${esc(partyModel()?.name || '')}"></label>` : ''}</div>${draft.party ? picker('party', 'Fields printed for the other party (up to 10).') : ''}</section>
<section><h3>Second box (optional)</h3><p class="muted">Another related record in its own box, such as the pay period of a salary slip.</p><div class="doc-grid"><label>Relationship<select name="reference"><option value="">No second box</option>${relations.map((f) => option(f.id, f.name, draft.reference?.relation)).join('')}</select></label>${draft.reference ? `<label>Box heading<input name="referenceTitle" maxlength="60" value="${esc(draft.reference.title || '')}" placeholder="${esc(boxModel('reference')?.name || '')}"></label>` : ''}</div>${draft.reference ? picker('reference', 'Fields printed in the second box (up to 10).') : ''}</section>
<section><h3>Details</h3>${picker('details', 'Fields printed beside the other party (up to 30).')}</section>
<section><h3>Line items</h3><label>Table of related records<select name="lines"><option value="">No table</option>${kids.map((k) => option(k.key, k.name, draft.lines ? draft.lines.model + ':' + draft.lines.relation : '')).join('')}</select></label>${kids.length ? '' : `<p class="muted">No other form is linked to ${esc(m.name)} yet.</p>`}${draft.lines ? picker('columns', 'Columns (up to 8). Numbers and amounts align right.') : ''}</section>
<section><h3>Totals</h3>${picker('totals', 'Printed under the table; the last row is shown in bold (up to 12).')}</section>
<section><h3>Terms, notes or letter text</h3><p class="muted">Insert values with {field_id}, {party.field_id}, {reference.field_id} or {company}, for example: Dear {party.full_name},</p><label>Printed at the bottom<textarea name="terms" maxlength="2000">${esc(draft.terms || '')}</textarea></label></section>
<section><h3>Print only when</h3><div class="doc-grid"><label>Field<select name="conditionField"><option value="">Always available</option>${m.fields.map((f) => option(f.id, f.name, draft.condition?.field)).join('')}</select></label>${draft.condition ? `<label>Condition<select name="conditionOperator">${operators.map(([id, name]) => option(id, name, draft.condition.operator)).join('')}</select></label>${conditionValue(m)}` : ''}</div></section>`;
  }

  function preview() {
    try {
      frame.srcdoc = documentHtml(d, sampleDocument(d, draft));
    } catch {
      // A half-finished template can fail to render; the next change refreshes it.
    }
  }

  function refresh() {
    const active = document.activeElement,
      key = active && settings.contains(active) && (active.name || active.dataset.add);
    render();
    preview();
    if (key)
      settings
        .querySelector(`[name="${key}"], [data-add="${key}"]`)
        ?.focus({ preventScroll: true });
  }

  settings.addEventListener('input', (e) => {
    const t = e.target;
    if (t.name === 'name') draft.name = t.value;
    else if (t.name === 'title') draft.title = t.value;
    else if (t.name === 'terms') draft.terms = t.value;
    else if (t.name === 'partyTitle') draft.party.title = t.value;
    else if (t.name === 'referenceTitle') draft.reference.title = t.value;
    else if (t.name === 'accent') draft.accent = t.value;
    else if (t.name === 'conditionValue' && t.tagName === 'INPUT') draft.condition.value = t.value;
    else return;
    preview();
  });

  settings.addEventListener('change', (e) => {
    const t = e.target;
    if (t.name === 'model') {
      const keep = {
        id: draft.id,
        name: draft.name,
        title: draft.title,
        roles: draft.roles,
        accent: draft.accent,
      };
      for (const k of Object.keys(draft)) delete draft[k];
      Object.assign(draft, blank(d, t.value), keep);
      if (!keep.accent) delete draft.accent;
    } else if (t.name === 'roles')
      draft.roles = [...settings.querySelectorAll('[name="roles"]:checked')].map((x) => x.value);
    else if (t.name === 'number' || t.name === 'date') {
      if (t.value) draft[t.name] = t.value;
      else delete draft[t.name];
    } else if (t.name === 'party' || t.name === 'reference') {
      if (!t.value) delete draft[t.name];
      else {
        const target = d.models.find(
            (x) => x.id === model().fields.find((f) => f.id === t.value).relation,
          ),
          first = target?.fields.find((f) => f.type !== 'relation') ?? target?.fields[0];
        draft[t.name] = { relation: t.value, fields: first ? [first.id] : [] };
      }
    } else if (t.name === 'lines') {
      if (!t.value) delete draft.lines;
      else {
        const [childId, relation] = t.value.split(':'),
          child = d.models.find((x) => x.id === childId);
        draft.lines = {
          model: childId,
          relation,
          columns: child.fields
            .filter((f) => f.id !== relation)
            .slice(0, 4)
            .map((f) => f.id),
        };
      }
    } else if (t.name === 'conditionField') {
      if (!t.value) delete draft.condition;
      else {
        const f = model().fields.find((x) => x.id === t.value);
        draft.condition = {
          field: t.value,
          operator: draft.condition?.operator ?? 'eq',
          value: f.type === 'select' ? (f.options[0] ?? '') : '',
        };
      }
    } else if (t.name === 'conditionOperator') {
      draft.condition.operator = t.value;
      if (t.value === 'not_empty') draft.condition.value = '';
    } else if (t.name === 'conditionValue' && t.tagName === 'SELECT')
      draft.condition.value = t.value;
    else if (t.dataset.add && t.value) lists[t.dataset.add]()[1].push(t.value);
    else return;
    refresh();
  });

  settings.addEventListener('click', (e) => {
    const b = e.target.closest('[data-move], [data-drop]');
    if (!b) return;
    const [key, index, step] = (b.dataset.move || b.dataset.drop).split(':'),
      list = lists[key]()[1],
      i = Number(index);
    if (b.dataset.drop) list.splice(i, 1);
    else {
      const j = i + Number(step);
      [list[i], list[j]] = [list[j], list[i]];
    }
    refresh();
    // Keep keyboard focus on the row that moved, or on its neighbour after a removal.
    const box = settings.querySelector(`[data-picker="${key}"]`),
      at = b.dataset.drop ? Math.min(i, list.length - 1) : i + Number(step),
      row = at >= 0 ? box?.querySelectorAll('li')[at] : null,
      same = row?.querySelector(`[data-move="${key}:${at}:${step}"]:not(:disabled)`);
    (same || row?.querySelector('[data-drop]') || box?.querySelector('[data-add]'))?.focus({
      preventScroll: true,
    });
  });

  el.querySelector('form').onsubmit = async (e) => {
    e.preventDefault();
    alert.textContent = '';
    const t = structuredClone(draft);
    t.name = t.name.trim();
    t.title = t.title.trim();
    if (!t.name || !t.title)
      return (alert.textContent = 'Enter a template name and printed title.');
    if (!t.roles.length) return (alert.textContent = 'Choose at least one role that may print it.');
    if (t.party && !t.party.fields.length)
      return (alert.textContent = 'Choose at least one field for the other party.');
    if (t.lines && !t.lines.columns.length)
      return (alert.textContent = 'Choose at least one column for the line items.');
    if (t.reference && !t.reference.fields.length)
      return (alert.textContent = 'Choose at least one field for the second box.');
    for (const key of ['party', 'reference'])
      if (t[key] && !t[key].title?.trim()) delete t[key].title;
    if (!t.terms?.trim()) delete t.terms;
    if (!t.accent || t.accent.toLowerCase() === defaultAccent) delete t.accent;
    const button = el.querySelector('[type="submit"]');
    button.disabled = true;
    try {
      await save((n) => {
        n.documents ??= [];
        const at = n.documents.findIndex((x) => x.id === t.id);
        if (at < 0) n.documents.push(t);
        else n.documents[at] = t;
      });
      el.close();
      done();
    } catch (error) {
      alert.textContent = error.message;
    } finally {
      button.disabled = false;
    }
  };

  render();
  preview();
  el.showModal();
  return el;
}
