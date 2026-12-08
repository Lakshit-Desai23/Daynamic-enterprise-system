import {
  conditionMatches,
  mountRuntimeTools,
  renderDashboard,
  mountRelated,
  mountFiles,
  printRecord,
} from './app-experience.js';
import { printDocument } from './documents.js';
import { authFetch, currentUser } from './auth.js';
export const esc = (value) =>
  String(value ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
export async function request(url, options = {}, role = 'admin') {
  const response = await authFetch(url, {
    ...options,
    headers: { ...(currentUser?.canPreview ? { 'X-Preview-Role': role } : {}), ...options.headers },
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'Request failed.');
  return result;
}
export function mountRuntime(root, definition, base) {
  let role = currentUser?.canPreview
      ? 'admin'
      : currentUser?.memberships[definition.id] || 'viewer',
    modelId = '',
    rows = [],
    search = '',
    relations = {},
    people = null,
    generation = 0,
    page = 1,
    total = 0,
    pages = 1,
    sort = '',
    filter = '',
    searchTimer;
  const d = definition,
    theme = d.theme;
  let activePage = '',
    toolsCleanup;
  const availablePages = () => (d.pages || []).filter((p) => p.roles.includes(role));
  activePage = availablePages()[0]?.id || '';
  const openRecord = async (model, id) => {
    try {
      activePage = '';
      modelId = model;
      shell();
      await load();
      await edit(await request(`${base}/records/${model}/${id}`, {}, role));
    } catch (e) {
      notice(e.message, true);
    }
  };
  const navigateModel = async (model) => {
    activePage = '';
    modelId = model;
    shell();
    await load();
  };
  root.className = `client-runtime ${theme.navigation} ${theme.density}`;
  root.style.setProperty('--client-primary', theme.primary);
  root.style.setProperty('--client-radius', theme.radius + 'px');
  root.style.setProperty(
    '--client-font',
    theme.font === 'serif' ? 'Georgia, serif' : "'Segoe UI', system-ui, sans-serif",
  );
  const permission = (id) =>
    d.roles.find((r) => r.id === role)?.permissions.find((p) => p.model === id);
  const models = () => d.models.filter((m) => m.enabled && permission(m.id)?.read);
  const fieldRule = (model, field) => permission(model)?.fields?.[field];
  // The model as the current role sees it: hidden fields are not shown anywhere.
  const shownModel = (m) => {
    if (!m || !Object.values(permission(m.id)?.fields || {}).includes('hidden')) return m;
    const keep = (id) => fieldRule(m.id, id) !== 'hidden';
    return {
      ...m,
      fields: m.fields.filter((f) => keep(f.id)),
      screen: { ...m.screen, visible: m.screen.visible.filter(keep) },
      ...(m.form?.order ? { form: { ...m.form, order: m.form.order.filter(keep) } } : {}),
    };
  };
  const endpoint = (model) => `${base}/records/${model}`;
  const flows = (m) => d.workflows.filter((w) => w.enabled && w.model === m.id);
  function notice(message, error = false) {
    const n = root.querySelector('.rt-notice');
    n.textContent = message;
    n.className = `rt-notice ${error ? 'error' : 'success'}`;
    n.hidden = false;
  }
  // Fields with several controls are a labelled group, not a <label>: a click inside a label
  // would activate its first button (for a signature pad, Clear drawing).
  const grouped = (f) => f.type === 'multiselect' || f.type === 'signature';
  const fileUrl = (row, value, inline) =>
    `${base}/files/${row.model}/${row.id}?download=${encodeURIComponent(value)}${inline ? '&inline=1' : ''}`;
  function format(f, value, row) {
    if (value === null || value === undefined || value === '')
      return '<span class="rt-muted">—</span>';
    if ((f.type === 'image' || f.type === 'signature') && row)
      return `<a href="${fileUrl(row, value)}"><img class="rt-thumb${f.type === 'signature' ? ' rt-signature-image' : ''}" alt="${esc(f.name)}" src="${fileUrl(row, value, true)}" loading="lazy"></a>`;
    if (f.type === 'file' && row) return `<a href="${fileUrl(row, value)}">Download</a>`;
    if (f.type === 'boolean')
      return `<span class="rt-badge ${value ? 'positive' : ''}">${value ? 'Yes' : 'No'}</span>`;
    if (f.type === 'currency')
      return esc(
        Number(value).toLocaleString('en-IN', {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        }),
      );
    if (f.type === 'select')
      return `<span class="rt-badge ${['Won', 'Approved', 'Shipped', 'Active'].includes(value) ? 'positive' : ''}">${esc(value)}</span>`;
    if (f.type === 'relation')
      return esc(relations[f.relation]?.find((r) => r.id === value)?.label || value);
    if (f.type === 'user') return esc(people?.find((p) => p.id === value)?.name || 'Former member');
    if (f.type === 'multiselect')
      return Array.isArray(value) && value.length
        ? value.map((v) => `<span class="rt-badge">${esc(v)}</span>`).join(' ')
        : '<span class="rt-muted">—</span>';
    if (f.type === 'url' && /^https?:\/\//i.test(value))
      return `<a href="${esc(value)}" target="_blank" rel="noopener noreferrer">${esc(value)}</a>`;
    if (f.type === 'datetime') return esc(String(value).replace('T', ' '));
    if (f.type === 'location' && /^-?[\d.]+,-?[\d.]+$/.test(value))
      return `<a href="https://www.google.com/maps?q=${esc(value)}" target="_blank" rel="noopener noreferrer">${esc(value.replace(',', ', '))}</a>`;
    return esc(value);
  }
  function shell() {
    toolsCleanup?.();
    const available = models();
    if (activePage && !availablePages().some((p) => p.id === activePage)) activePage = '';
    if (!available.some((m) => m.id === modelId)) modelId = available[0]?.id || '';
    root.innerHTML = `<div class="rt-demo">AUTHENTICATED WORKSPACE <span>${currentUser?.canPreview ? 'Owner preview - role simulation does not change assignments.' : 'Access is checked against your assigned membership.'}</span></div>
      <header class="rt-header"><div class="rt-brand"><span class="rt-logo">${esc(d.name.slice(0, 1))}</span><div><strong>${esc(d.name)}</strong><small>Your business workspace</small></div></div>${currentUser?.canPreview ? `<label class="rt-role">Preview as <select aria-label="Preview role">${d.roles.map((r) => `<option value="${r.id}" ${r.id === role ? 'selected' : ''}>${esc(r.name)}</option>`).join('')}</select></label>` : `<small>${esc(d.roles.find((r) => r.id === role)?.name || role)}</small>`}</header>
      <div class="rt-experience-tools"></div><div class="rt-body"><nav class="rt-nav" aria-label="Application models">${
        availablePages().length
          ? `<small>PAGES</small>${availablePages()
              .map(
                (p) =>
                  `<button data-app-page="${p.id}" class="${activePage === p.id ? 'active' : ''}">${esc(p.name)}</button>`,
              )
              .join('')}`
          : ''
      }<small>WORKSPACE</small>${modelNavigation(available)}<p>Configured for the way<br>your team works.</p></nav><main class="rt-main"><div class="rt-notice" role="status" hidden></div><div class="rt-content"></div></main></div><dialog class="rt-dialog"></dialog>`;
    if (root.querySelector('.rt-role select'))
      root.querySelector('.rt-role select').onchange = (e) => {
        role = e.target.value;
        activePage = availablePages()[0]?.id || '';
        search = '';
        page = 1;
        filter = '';
        sort = '';
        shell();
        load();
      };
    toolsCleanup = mountRuntimeTools(
      root.querySelector('.rt-experience-tools'),
      d,
      base,
      request,
      role,
      openRecord,
      navigateModel,
    );
    root.querySelectorAll('[data-app-page]').forEach(
      (b) =>
        (b.onclick = () => {
          activePage = b.dataset.appPage;
          shell();
          load();
        }),
    );
    root.querySelectorAll('[data-model]').forEach(
      (b) =>
        (b.onclick = () => {
          activePage = '';
          modelId = b.dataset.model;
          search = '';
          page = 1;
          filter = '';
          sort = '';
          shell();
          load();
        }),
    );
  }
  function modelNavigation(available) {
    const used = new Set(),
      button = (m) =>
        `<button data-model="${m.id}" class="${!activePage && m.id === modelId ? 'active' : ''}"><span>▤</span>${esc(m.name)}</button>`;
    let html = '';
    for (const group of d.modules || []) {
      const members = available.filter((m) => group.models.includes(m.id) && !used.has(m.id));
      if (!members.length) continue;
      members.forEach((m) => used.add(m.id));
      html += `<section class="rt-nav-group"><small>${esc(group.name)}</small>${members.map(button).join('')}</section>`;
    }
    return (
      html +
      available
        .filter((m) => !used.has(m.id))
        .map(button)
        .join('')
    );
  }
  async function load() {
    const token = ++generation;
    if (activePage) {
      try {
        const page = await request(`${base}/pages/${activePage}`, {}, role);
        if (token === generation)
          renderDashboard(root.querySelector('.rt-content'), page, openRecord);
      } catch (e) {
        if (token === generation) notice(e.message, true);
      }
      return;
    }
    if (!modelId) {
      root.querySelector('.rt-content').innerHTML =
        '<div class="rt-empty"><h2>No accessible models</h2><p>Enable a model and grant this role read access in the builder.</p></div>';
      return;
    }
    if (!root.querySelector('.rt-search'))
      root.querySelector('.rt-content').innerHTML = '<p class="rt-muted">Loading records…</p>';
    try {
      const m = shownModel(d.models.find((m) => m.id === modelId));
      const params = new URLSearchParams({ page: String(page), size: '50', search, sort });
      const sf = m.fields.find((f) => f.type === 'select');
      if (filter && sf) {
        params.set('filterField', sf.id);
        params.set('filterValue', filter);
      }
      const loaded = await request(endpoint(modelId) + '?' + params, {}, role);
      // Names of the app's members, loaded once when a model has a team-member field.
      if (people === null && d.models.some((x) => x.fields.some((f) => f.type === 'user')))
        people = await request(`${base}/people`, {}, role).catch(() => []);
      const lookup = {};
      await Promise.all(
        [...new Set(m.fields.filter((f) => f.type === 'relation').map((f) => f.relation))].map(
          async (id) => {
            if (!permission(id)?.read) return;
            const target = d.models.find((m) => m.id === id);
            const values = await request(endpoint(id), {}, role);
            lookup[id] = values.map((r) => ({
              id: r.id,
              label: String(r.values[target.fields[0].id] ?? r.id),
            }));
          },
        ),
      );
      if (token !== generation) return;
      const focused = root.querySelector('.rt-search') === document.activeElement;
      rows = loaded.rows;
      total = loaded.total;
      pages = loaded.pages;
      relations = lookup;
      renderRecords();
      if (focused) {
        const input = root.querySelector('.rt-search');
        input.focus();
        input.setSelectionRange(search.length, search.length);
      }
    } catch (e) {
      if (token === generation) {
        root.querySelector('.rt-content').innerHTML = '';
        notice(e.message, true);
      }
    }
  }
  function renderRecords() {
    const m = shownModel(d.models.find((m) => m.id === modelId)),
      fields = m.fields.filter((f) => m.screen.visible.includes(f.id));
    const filtered = rows,
      can = permission(modelId);
    const actions = (row) => `<button class="rt-link" data-open="${row.id}">Open →</button>`;
    const table = `<div class="rt-table-wrap"><table><thead><tr>${fields.map((f) => `<th>${esc(f.name)}</th>`).join('')}<th><span class="rt-sr">Actions</span></th></tr></thead><tbody>${filtered.map((row) => `<tr>${fields.map((f) => `<td>${format(f, row.values[f.id], row)}</td>`).join('')}<td>${actions(row)}</td></tr>`).join('')}</tbody></table></div>`;
    const cards = `<div class="rt-cards">${filtered
      .map(
        (row) =>
          `<article class="rt-card"><h3>${format(fields[0], row.values[fields[0].id], row)}</h3>${fields
            .slice(1)
            .map((f) => `<p><span>${esc(f.name)}</span>${format(f, row.values[f.id], row)}</p>`)
            .join('')}${actions(row)}</article>`,
      )
      .join('')}</div>`;
    root.querySelector('.rt-content').innerHTML =
      `<div class="rt-title"><div><small>WORKSPACE / ${esc(m.name.toUpperCase())}</small><h1>${esc(m.name)}</h1><p>${esc(m.description)}</p></div>${can.create ? '<button class="rt-primary" data-create>+ Add record</button>' : ''}</div><div class="rt-toolbar"><strong>${total} record${total === 1 ? '' : 's'}</strong><div class="rt-query-controls"><select class="rt-sort" aria-label="Sort records"><option value="">Newest first</option>${m.fields.map((f) => `<option value="${f.id}" ${sort === f.id ? 'selected' : ''}>${esc(f.name)} ascending</option>`).join('')}</select>${
        m.fields.some((f) => f.type === 'select')
          ? `<select class="rt-filter" aria-label="Filter records"><option value="">All ${esc(m.fields.find((f) => f.type === 'select').name)} values</option>${m.fields
              .find((f) => f.type === 'select')
              .options.map((o) => `<option ${filter === o ? 'selected' : ''}>${esc(o)}</option>`)
              .join('')}</select>`
          : ''
      }<input class="rt-search" type="search" placeholder="Search records…" aria-label="Search records" value="${esc(search)}"></div></div>${filtered.length ? (m.screen.layout === 'cards' ? cards : table) : `<div class="rt-empty"><h2>${search ? 'No matching records' : 'A fresh start'}</h2><p>${search ? 'Try another search.' : 'Add your first record to bring this workspace to life.'}</p></div>`}<div class="rt-pagination"><button data-page-prev ${page <= 1 ? 'disabled' : ''}>Previous</button><span>Page ${page} of ${pages}</span><button data-page-next ${page >= pages ? 'disabled' : ''}>Next</button><button data-export-csv>Export CSV</button>${can.create ? '<label class="rt-file-import">Import CSV<input type="file" accept=".csv,text/csv" data-import-csv hidden></label>' : ''}</div><p class="rt-footnote">${flows(m).length ? 'Workflow rules are enforced on the server.' : 'Changes are saved to the local SQLite database.'}</p>`;
    root.querySelector('.rt-search').oninput = (e) => {
      search = e.target.value;
      page = 1;
      clearTimeout(searchTimer);
      searchTimer = setTimeout(load, 250);
    };
    root.querySelector('.rt-sort').onchange = (e) => {
      sort = e.target.value;
      page = 1;
      load();
    };
    root.querySelector('.rt-filter')?.addEventListener('change', (e) => {
      filter = e.target.value;
      page = 1;
      load();
    });
    root.querySelector('[data-page-prev]').onclick = () => {
      page--;
      load();
    };
    root.querySelector('[data-page-next]').onclick = () => {
      page++;
      load();
    };
    root.querySelector('[data-export-csv]').onclick = async () => {
      try {
        const r = await authFetch(`${base}/csv/${modelId}`, {
          headers: currentUser?.canPreview ? { 'X-Preview-Role': role } : {},
        });
        if (!r.ok) throw new Error((await r.json()).error);
        const url = URL.createObjectURL(await r.blob()),
          a = document.createElement('a');
        a.href = url;
        a.download = modelId + '.csv';
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      } catch (e) {
        notice(e.message, true);
      }
    };
    root.querySelector('[data-import-csv]')?.addEventListener('change', async (e) => {
      try {
        const file = e.target.files[0];
        if (!file) return;
        if (file.size > 900000)
          throw new Error('CSV is too large. Maximum 900 KB and 500 records.');
        const result = await request(
          `${base}/csv/${modelId}`,
          { method: 'POST', body: JSON.stringify({ csv: await file.text() }) },
          role,
        );
        page = 1;
        await load();
        notice(`${result.created} records imported.`);
      } catch (error) {
        notice(error.message, true);
      }
    });
    root.querySelector('[data-create]')?.addEventListener('click', () => edit());
    root
      .querySelectorAll('[data-open]')
      .forEach((b) => (b.onclick = () => edit(rows.find((r) => r.id === b.dataset.open))));
  }
  async function edit(row, overriddenModel = modelId, prefill = {}, afterSave) {
    const m = shownModel(d.models.find((m) => m.id === overriddenModel)),
      can = permission(overriddenModel),
      dialog = document.createElement('dialog'),
      controlled = new Set(flows(m).map((w) => w.field));
    dialog.className = 'rt-dialog';
    root.append(dialog);
    dialog.onclose = () => dialog.remove();
    const editRelations = { ...relations };
    await Promise.all(
      [
        ...new Set(
          m.fields
            .filter((f) => f.type === 'relation' && permission(f.relation)?.read)
            .map((f) => f.relation),
        ),
      ].map(async (id) => {
        const target = d.models.find((m) => m.id === id),
          values = await request(endpoint(id), {}, role);
        editRelations[id] = values.map((r) => ({
          id: r.id,
          label: String(r.values[target.fields[0].id] ?? r.id),
        }));
      }),
    );
    const recordLocked =
      !!row && m.lockedWhen?.states.includes(String(row.values[m.lockedWhen.field]));
    const readonly = !!row && (!can.update || recordLocked);
    const input = (f) => {
      const w = flows(m).find((w) => w.field === f.id),
        value = row?.values[f.id] ?? prefill[f.id] ?? (w ? w.initial : ''),
        disabled =
          readonly ||
          controlled.has(f.id) ||
          !!(f.formula || f.rollup) ||
          fieldRule(m.id, f.id) === 'readonly';
      const attrs = `name="${f.id}" data-base-disabled="${disabled}" data-base-required="${f.required}" ${f.minimum !== undefined ? 'min="' + f.minimum + '"' : ''} ${f.maximum !== undefined ? 'max="' + f.maximum + '"' : ''} ${disabled ? 'disabled' : ''} ${f.required ? 'required' : ''}`;
      if (f.type === 'boolean')
        return `<select ${attrs}><option value="" ${value === '' ? 'selected' : ''}>Choose…</option><option value="true" ${value === true ? 'selected' : ''}>Yes</option><option value="false" ${value === false ? 'selected' : ''}>No</option></select>`;
      if (f.type === 'select' || f.type === 'relation' || f.type === 'user') {
        const options =
          f.type === 'select'
            ? f.options.map((o) => ({ id: o, label: o }))
            : f.type === 'user'
              ? (people || []).map((p) => ({ id: p.id, label: p.name }))
              : editRelations[f.relation] || [];
        return `<select ${attrs}><option value="">Choose…</option>${value && !options.some((o) => o.id === value) ? `<option value="${esc(value)}" selected>${esc(value)}</option>` : ''}${options.map((o) => `<option value="${esc(o.id)}" ${o.id === value ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}</select>${f.type === 'relation' && !permission(f.relation)?.read ? '<small>Read access to related records is needed to choose a value.</small>' : ''}`;
      }
      if (f.type === 'multiselect') {
        const chosen = Array.isArray(value) ? value : [];
        return `<div class="rt-multi">${f.options
          .map(
            (o) =>
              `<label class="rt-check"><input type="checkbox" name="${f.id}" value="${esc(o)}" data-base-disabled="${disabled}" data-base-required="false" ${chosen.includes(o) ? 'checked' : ''} ${disabled ? 'disabled' : ''}>${esc(o)}</label>`,
          )
          .join('')}</div>`;
      }
      if (f.type === 'file' || f.type === 'image') {
        // The hidden input keeps the current file; a new choice uploads after the record is saved.
        const current =
          value && row
            ? f.type === 'image'
              ? `<img class="rt-thumb large" alt="${esc(f.name)}" src="${fileUrl({ model: m.id, id: row.id }, value, true)}">`
              : `<a href="${fileUrl({ model: m.id, id: row.id }, value)}">Download current file</a>`
            : '';
        return `<div class="rt-file-field"><input type="hidden" name="${f.id}" value="${esc(value || '')}" data-base-disabled="${disabled}" data-base-required="false" ${disabled ? 'disabled' : ''}><span data-file-current="${f.id}">${current}</span>${
          disabled
            ? ''
            : `<input type="file" data-upload="${f.id}" data-base-disabled="false" data-base-required="false" ${f.type === 'image' ? 'accept="image/png,image/jpeg,image/gif,image/webp"' : ''}>${value ? `<button type="button" class="rt-link" data-clear-file="${f.id}">Remove file</button>` : ''}`
        }<small>Up to 500 KB${f.type === 'image' ? ' · PNG, JPEG, GIF or WebP' : ''}</small></div>`;
      }
      if (f.type === 'signature') {
        const current =
          value && row
            ? `<img class="rt-thumb large rt-signature-image" alt="Current ${esc(f.name)}" src="${fileUrl({ model: m.id, id: row.id }, value, true)}">`
            : '';
        return `<div class="rt-file-field"><input type="hidden" name="${f.id}" value="${esc(value || '')}" data-base-disabled="${disabled}" data-base-required="false" ${disabled ? 'disabled' : ''}><span data-file-current="${f.id}">${current}</span>${
          disabled
            ? ''
            : `<canvas class="rt-signature" data-signature="${f.id}" width="480" height="160" role="img" aria-label="Signature pad for ${esc(f.name)}. Draw with a mouse, pen or finger."></canvas><span class="rt-signature-actions"><button type="button" class="rt-link" data-signature-clear="${f.id}">Clear drawing</button>${value ? `<button type="button" class="rt-link" data-clear-file="${f.id}">Remove signature</button>` : ''}</span>`
        }<small>${value ? 'Draw a new signature to replace the current one.' : 'Sign inside the box.'}</small></div>`;
      }
      if (f.type === 'location')
        return `<div class="rt-location"><input ${attrs} type="text" inputmode="decimal" placeholder="21.170240,72.831061" value="${esc(value)}">${disabled ? '' : `<button type="button" class="rt-link" data-locate="${f.id}">Use my location</button>`}<small data-locate-status="${f.id}" role="status">Latitude,longitude</small></div>`;
      if (f.type === 'textarea') return `<textarea ${attrs} rows="3">${esc(value)}</textarea>`;
      return `<input ${attrs} type="${['number', 'currency'].includes(f.type) ? 'number' : f.type === 'date' ? 'date' : f.type === 'datetime' ? 'datetime-local' : f.type === 'time' ? 'time' : f.type === 'url' ? 'url' : f.type === 'email' ? 'email' : 'text'}" ${f.type === 'currency' ? 'step="0.01"' : f.type === 'number' ? 'step="any"' : ''} value="${esc(value)}">`;
    };
    const transitions =
      row && can.update
        ? flows(m).flatMap((w) =>
            w.transitions
              .filter((t) => t.from === row.values[w.field] && t.roles.includes(role))
              .map((t) => ({ w, t })),
          )
        : [];
    dialog.innerHTML = `<form><header><div><small>${row ? 'RECORD DETAILS' : 'NEW RECORD'}</small><h2>${esc(m.name)}</h2></div><button type="button" class="rt-close" aria-label="Close dialog">×</button></header><div class="rt-form-error" role="alert" hidden></div>${recordLocked ? '<p class="rt-lock-notice">This record is locked. Use an authorized workflow action to continue.</p>' : ''}<p class="rt-form-help">${esc(m.form?.help || '')}</p><div class="rt-fields">${[
      ...m.fields,
    ]
      .sort(
        (a, b) =>
          (m.form?.order || m.fields.map((f) => f.id)).indexOf(a.id) -
          (m.form?.order || m.fields.map((f) => f.id)).indexOf(b.id),
      )
      .map(
        (f) =>
          // A checkbox group cannot sit inside a <label>: a click on the field name would tick the first box.
          `<${grouped(f) ? `div role="group" class="rt-field-group" aria-labelledby="rt-group-${f.id}"` : 'label'} data-field-wrapper="${f.id}">${grouped(f) ? `<span id="rt-group-${f.id}">${esc(f.name)}${f.required ? ' *' : ''}</span>` : esc(f.name) + (f.required ? ' *' : '')}${input(f)}${controlled.has(f.id) ? '<small>Managed by workflow</small>' : fieldRule(m.id, f.id) === 'readonly' ? '<small>Read only for your role</small>' : f.rollup ? '<small>Calculated from related records</small>' : f.formula ? '<small>Calculated on the server</small>' : ''}</${grouped(f) ? 'div' : 'label'}>`,
      )
      .join('')}</div>${
      row
        ? '<section class="rt-extra-actions"><button type="button" class="rt-link" data-print-record>Print / Save PDF</button>' +
          (d.documents || [])
            .filter(
              (t) =>
                t.model === m.id &&
                t.roles.includes(role) &&
                (!t.condition || conditionMatches(t.condition, row.values[t.condition.field])),
            )
            .map(
              (t) =>
                `<button type="button" class="rt-link" data-document="${esc(t.id)}">${esc(t.name)} (PDF)</button>`,
            )
            .join('') +
          (d.recordActions || [])
            .filter(
              (a) =>
                a.model === m.id &&
                (!a.trigger || a.trigger === 'manual') &&
                a.roles.includes(role) &&
                (!a.condition || conditionMatches(a.condition, row.values[a.condition.field])),
            )
            .map(
              (a) =>
                `<button type="button" class="rt-link" data-record-action="${a.id}">${esc(a.name)}</button>`,
            )
            .join('') +
          '</section><div data-related-sections></div>' +
          (m.attachments ? '<section class="rt-files" data-files></section>' : '')
        : ''
    }${transitions.length ? `<section class="rt-workflow-actions"><small>AVAILABLE WORKFLOW ACTIONS</small>${transitions.map(({ w, t }) => `<button type="button" data-workflow="${w.id}" data-transition="${t.id}">${esc(t.name)}${t.approvals > 1 ? ` (${t.approvals} reviewers)` : ''} →</button>`).join('')}</section>` : ''}<footer>${row && can.delete && !recordLocked ? '<button type="button" class="rt-danger" data-delete>Delete record</button>' : ''}<div></div><button type="button" class="rt-close">Close</button>${!readonly && (row ? can.update : can.create) ? '<button class="rt-primary" type="submit">Save record</button>' : ''}</footer></form>`;
    dialog.querySelectorAll('.rt-close').forEach((b) => (b.onclick = () => dialog.close()));
    const run = async (fn) => {
      const buttons = [...dialog.querySelectorAll('button')];
      buttons.forEach((b) => (b.disabled = true));
      try {
        const outcome = await fn();
        dialog.close();
        await load();
        if (afterSave) await afterSave();
        notice(
          outcome?.approvalProgress
            ? `${outcome.approvalProgress.count} of ${outcome.approvalProgress.required} approvals recorded. The record stays in its current state until enough reviewers approve.`
            : 'Saved successfully.',
        );
      } catch (e) {
        const n = dialog.querySelector('.rt-form-error');
        n.textContent = e.message;
        n.hidden = false;
        buttons.forEach((b) => (b.disabled = false));
      }
    };
    dialog.querySelector('form').onsubmit = (e) => {
      e.preventDefault();
      const form = new FormData(e.target),
        values = {};
      for (const f of m.fields) {
        if (
          controlled.has(f.id) ||
          f.formula ||
          f.rollup ||
          fieldRule(m.id, f.id) === 'readonly' ||
          dialog.querySelector(`[data-field-wrapper="${f.id}"]`).hidden
        )
          continue;
        if (f.type === 'multiselect') {
          const chosen = form.getAll(f.id);
          values[f.id] = chosen.length ? chosen : null;
          continue;
        }
        const value = form.get(f.id);
        values[f.id] =
          value === '' || value === null
            ? null
            : ['number', 'currency'].includes(f.type)
              ? Number(value)
              : f.type === 'boolean'
                ? value === 'true'
                : f.type === 'location'
                  ? value.replace(/\s+/g, '')
                  : value;
      }
      const shown = (id) => !dialog.querySelector(`[data-field-wrapper="${id}"]`).hidden;
      const uploads = [...dialog.querySelectorAll('[data-upload]')]
        .filter((input) => input.files[0] && shown(input.dataset.upload))
        .map((input) => ({ field: input.dataset.upload, file: input.files[0] }));
      const signatures = [...dialog.querySelectorAll('[data-signature]')].filter(
        (canvas) => canvas.dataset.drawn === 'true' && shown(canvas.dataset.signature),
      );
      run(async () => {
        // A drawn signature uploads as a PNG file, exactly like a chosen image.
        for (const canvas of signatures) {
          const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
          uploads.push({
            field: canvas.dataset.signature,
            file: new File([blob], `${canvas.dataset.signature}-signature.png`, {
              type: 'image/png',
            }),
          });
        }
        for (const { file } of uploads)
          if (file.size > 500000) throw new Error(`${file.name}: the maximum file size is 500 KB.`);
        let saved = await request(
          endpoint(m.id) + (row ? '/' + row.id : ''),
          {
            method: row ? 'PATCH' : 'POST',
            body: JSON.stringify({ values, revision: row?.revision }),
          },
          role,
        );
        if (!uploads.length) return saved;
        // Files attach to the saved record, then the fields point at them in one more update.
        const changes = {};
        for (const { field, file } of uploads) {
          const content = await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result).split(',')[1]);
            reader.onerror = () => reject(new Error(`${file.name} could not be read.`));
            reader.readAsDataURL(file);
          });
          const uploaded = await request(
            `${base}/files/${m.id}/${saved.id}`,
            { method: 'POST', body: JSON.stringify({ name: file.name, content }) },
            role,
          );
          changes[field] = uploaded.id;
        }
        saved = await request(
          `${endpoint(m.id)}/${saved.id}`,
          { method: 'PATCH', body: JSON.stringify({ values: changes, revision: saved.revision }) },
          role,
        );
        return saved;
      });
    };
    dialog.querySelectorAll('[data-signature]').forEach((canvas) => {
      const pen = canvas.getContext('2d');
      pen.lineWidth = 3;
      pen.lineCap = 'round';
      pen.lineJoin = 'round';
      pen.strokeStyle = '#1d2b24';
      let drawing = false;
      const point = (e) => {
        const box = canvas.getBoundingClientRect();
        return [
          ((e.clientX - box.left) * canvas.width) / box.width,
          ((e.clientY - box.top) * canvas.height) / box.height,
        ];
      };
      canvas.onpointerdown = (e) => {
        drawing = true;
        try {
          canvas.setPointerCapture(e.pointerId);
        } catch {
          // Drawing still works without capture; strokes stop at the edge of the pad.
        }
        pen.beginPath();
        pen.moveTo(...point(e));
        pen.lineTo(...point(e));
        pen.stroke();
        canvas.dataset.drawn = 'true';
      };
      canvas.onpointermove = (e) => {
        if (!drawing) return;
        pen.lineTo(...point(e));
        pen.stroke();
      };
      canvas.onpointerup = canvas.onpointercancel = () => (drawing = false);
    });
    dialog.querySelectorAll('[data-signature-clear]').forEach(
      (b) =>
        (b.onclick = () => {
          const canvas = dialog.querySelector(`[data-signature="${b.dataset.signatureClear}"]`);
          canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height);
          delete canvas.dataset.drawn;
        }),
    );
    dialog.querySelectorAll('[data-locate]').forEach(
      (b) =>
        (b.onclick = () => {
          const input = dialog.querySelector(`[name="${b.dataset.locate}"]`),
            status = dialog.querySelector(`[data-locate-status="${b.dataset.locate}"]`);
          if (!navigator.geolocation) {
            status.textContent = 'This browser cannot share its location. Type the coordinates.';
            return;
          }
          status.textContent = 'Finding your location…';
          navigator.geolocation.getCurrentPosition(
            (p) => {
              input.value = `${p.coords.latitude.toFixed(6)},${p.coords.longitude.toFixed(6)}`;
              input.dispatchEvent(new Event('input', { bubbles: true }));
              status.textContent = `Found, accurate to about ${Math.round(p.coords.accuracy)} m.`;
            },
            (error) => {
              status.textContent =
                error.code === 1
                  ? 'Location permission was denied. Type the coordinates instead.'
                  : 'Location is not available here. Type the coordinates instead.';
            },
            { enableHighAccuracy: true, timeout: 15000 },
          );
        }),
    );
    dialog.querySelectorAll('[data-clear-file]').forEach(
      (b) =>
        (b.onclick = () => {
          dialog.querySelector(`input[name="${b.dataset.clearFile}"]`).value = '';
          dialog.querySelector(`[data-file-current="${b.dataset.clearFile}"]`).textContent =
            'The file will be removed from this field when you save.';
          b.remove();
        }),
    );
    dialog.querySelector('[data-delete]')?.addEventListener('click', (e) => {
      const button = e.currentTarget;
      if (button.dataset.confirm !== 'yes') {
        button.dataset.confirm = 'yes';
        button.textContent = 'Confirm permanent deletion';
        return;
      }
      run(() =>
        request(
          `${endpoint(m.id)}/${row.id}`,
          { method: 'DELETE', body: JSON.stringify({ revision: row.revision }) },
          role,
        ),
      );
    });
    dialog.querySelectorAll('[data-transition]').forEach(
      (b) =>
        (b.onclick = () =>
          run(() =>
            request(
              `${endpoint(m.id)}/${row.id}/transition`,
              {
                method: 'POST',
                body: JSON.stringify({
                  revision: row.revision,
                  workflow: b.dataset.workflow,
                  transition: b.dataset.transition,
                }),
              },
              role,
            ),
          )),
    );
    const inputValues = () =>
      Object.fromEntries(
        m.fields.map((f) => {
          if (f.type === 'multiselect')
            return [
              f.id,
              [...dialog.querySelectorAll(`[name="${f.id}"]:checked`)].map((el) => el.value),
            ];
          const el = dialog.querySelector(`[name="${f.id}"]`),
            value = el?.value;
          return [
            f.id,
            value === '' || value === undefined
              ? null
              : ['number', 'currency'].includes(f.type)
                ? Number(value)
                : f.type === 'boolean'
                  ? value === 'true'
                  : value,
          ];
        }),
      );
    const visibility = () => {
      const values = inputValues();
      for (const f of m.fields) {
        const wrapper = dialog.querySelector(`[data-field-wrapper="${f.id}"]`),
          shown = !f.showWhen || conditionMatches(f.showWhen, values[f.showWhen.field]);
        wrapper.hidden = !shown;
        for (const el of wrapper.querySelectorAll('input,select,textarea')) {
          el.disabled = !shown || el.dataset.baseDisabled === 'true';
          el.required = shown && el.dataset.baseRequired === 'true';
        }
      }
    };
    dialog.querySelector('form').addEventListener('input', visibility);
    dialog.querySelector('form').addEventListener('change', visibility);
    visibility();
    const initialInputs = JSON.stringify(inputValues());
    if (row) {
      dialog.querySelector('[data-print-record]').onclick = () => printRecord(d, m, row);
      dialog.querySelectorAll('[data-document]').forEach(
        (b) =>
          (b.onclick = () =>
            run(async () => {
              const data = await request(
                `${base}/documents/${m.id}/${row.id}?template=${encodeURIComponent(b.dataset.document)}`,
                {},
                role,
              );
              printDocument(d, data);
            })),
      );
      dialog.querySelectorAll('[data-record-action]').forEach((b) => {
        const key = crypto.randomUUID();
        b.onclick = () =>
          run(() =>
            request(
              `${base}/record-actions/${m.id}/${row.id}`,
              {
                method: 'POST',
                body: JSON.stringify({
                  action: b.dataset.recordAction,
                  key,
                  revision: row.revision,
                }),
              },
              role,
            ),
          );
      });
      mountRelated(
        dialog.querySelector('[data-related-sections]'),
        d,
        m,
        row,
        base,
        request,
        role,
        (child, childRow, values) =>
          edit(childRow, child, values, async () => {
            const fresh = await request(`${endpoint(m.id)}/${row.id}`, {}, role);
            dialog.close();
            await edit(fresh, m.id);
          }),
        () => JSON.stringify(inputValues()) !== initialInputs,
      );
      if (m.attachments)
        mountFiles(
          dialog.querySelector('[data-files]'),
          base,
          m.id,
          row,
          request,
          role,
          !!can.update,
        );
    }
    dialog.showModal();
  }
  shell();
  load();
  return () => {
    generation++;
    toolsCleanup?.();
    clearTimeout(searchTimer);
    root.replaceChildren();
  };
}
