const esc = (v) =>
  String(v ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
export function conditionMatches(c, v) {
  if (Array.isArray(v)) {
    if (c.operator === 'not_empty') return v.length > 0;
    if (c.operator === 'eq') return v.includes(c.value);
    if (c.operator === 'neq') return !v.includes(c.value);
    return false;
  }
  if (c.operator === 'not_empty') return v !== undefined && v !== null && v !== '';
  if (c.operator === 'eq') return v !== undefined && v !== null && String(v) === c.value;
  if (c.operator === 'neq') return String(v ?? '') !== c.value;
  if (typeof v !== 'number') return false;
  return c.operator === 'gt'
    ? v > Number(c.value)
    : c.operator === 'gte'
      ? v >= Number(c.value)
      : c.operator === 'lt'
        ? v < Number(c.value)
        : v <= Number(c.value);
}
export function renderDashboard(root, page, openRecord) {
  root.innerHTML = `<div class="rt-title"><div><small>WORKSPACE / DASHBOARD</small><h1>${esc(page.name)}</h1></div></div><div class="rt-dashboard ${page.layout}">${page.widgets
    .map(
      (w) =>
        `<section class="rt-widget"><h2>${esc(w.title)}</h2>${
          w.kind === 'text'
            ? `<p>${esc(w.text).replaceAll('\n', '<br>')}</p>`
            : w.kind === 'metric'
              ? `<strong class="rt-metric">${esc(Number(w.value).toLocaleString('en-IN', { maximumFractionDigits: 2 }))}</strong>`
              : w.kind === 'list'
                ? `<ul>${(w.rows || []).map((r) => `<li><button data-widget-model="${w.model}" data-widget-record="${r.id}">${esc(r.label)} →</button></li>`).join('') || '<li>No records yet.</li>'}</ul>`
                : (w.rows || [])
                    .map((r) => {
                      const max = Math.max(1, ...w.rows.map((r) => Math.abs(Number(r.value) || 0))),
                        value = Number(r.value) || 0;
                      return `<div class="rt-chart-row"><span>${esc(r.label)}</span><div><i style="width:${Math.min(100, (Math.abs(value) / max) * 100)}%"></i></div><b>${esc(value.toLocaleString('en-IN', { maximumFractionDigits: 2 }))}</b></div>`;
                    })
                    .join('') || '<p>No matching records.</p>'
        }</section>`,
    )
    .join('')}</div>`;
  root
    .querySelectorAll('[data-widget-record]')
    .forEach((b) => (b.onclick = () => openRecord(b.dataset.widgetModel, b.dataset.widgetRecord)));
}
export function mountRuntimeTools(root, d, base, request, role, openRecord, navigateModel) {
  let timer,
    generation = 0,
    closed = false;
  root.innerHTML = `<div class="rt-global-search"><label><span>Search this app</span><input type="search" data-app-search placeholder="Find a customer, employee, order…" maxlength="100"></label><div data-search-results></div></div>${d.onboarding || role === 'admin' ? '<button class="rt-link" data-onboarding>Company setup & checklist</button>' : ''}`;
  const input = root.querySelector('[data-app-search]');
  input.oninput = () => {
    clearTimeout(timer);
    const token = ++generation,
      q = input.value.trim(),
      target = root.querySelector('[data-search-results]');
    target.innerHTML = '';
    if (q.length < 2) return;
    timer = setTimeout(async () => {
      try {
        const result = await request(`${base}/search?q=${encodeURIComponent(q)}`, {}, role);
        if (closed || token !== generation) return;
        target.innerHTML = `<div class="rt-search-results"><small>${result.total} matches${result.total > result.results.length ? ' · showing the first ' + result.results.length : ''}</small>${result.results.map((r) => `<button data-result-model="${r.model}" data-result-record="${r.id}"><strong>${esc(r.label)}</strong><span>${esc(r.modelName)}</span></button>`).join('') || '<p>No matching records.</p>'}</div>`;
        target.querySelectorAll('[data-result-record]').forEach(
          (b) =>
            (b.onclick = () => {
              target.innerHTML = '';
              openRecord(b.dataset.resultModel, b.dataset.resultRecord);
            }),
        );
      } catch (e) {
        if (!closed && token === generation) target.textContent = e.message;
      }
    }, 250);
  };
  root.querySelector('[data-onboarding]')?.addEventListener('click', async () => {
    try {
      const data = await request(base + '/onboarding', {}, role),
        dialog = document.createElement('dialog');
      dialog.className = 'rt-dialog';
      const p = data.profile;
      dialog.innerHTML = `<form><header><h2>${esc(d.onboarding?.title || 'Company setup')}</h2><button type="button" data-close>×</button></header>${
        role === 'admin'
          ? `<div class="rt-fields">${[
              ['company', 'Company name'],
              ['address', 'Business address'],
              ['email', 'Contact email'],
              ['currency', 'Currency code'],
              ['timezone', 'Time zone'],
            ]
              .map(
                ([id, name]) =>
                  `<label>${name}<input name="${id}" maxlength="500" value="${esc(p[id] || '')}"></label>`,
              )
              .join(
                '',
              )}</div><button class="rt-primary" type="submit">Save company profile</button>`
          : ''
      }<section class="rt-onboarding">${(d.onboarding?.steps || [])
        .filter(
          (s) =>
            !s.model ||
            d.roles
              .find((r) => r.id === role)
              ?.permissions.some((p) => p.model === s.model && p.read),
        )
        .map(
          (s) =>
            `<article><label><input type="checkbox" data-check-step="${s.id}" ${data.completed.includes(s.id) ? 'checked' : ''}>${esc(s.title)}</label><p>${esc(s.description)}</p>${s.model ? `<button type="button" class="rt-link" data-step-model="${s.model}">Open form →</button>` : ''}</article>`,
        )
        .join(
          '',
        )}</section><p data-error class="rt-error" role="alert"></p><footer><button type="button" data-close>Close</button></footer></form>`;
      document.body.append(dialog);
      dialog.onclose = () => dialog.remove();
      dialog.querySelectorAll('[data-close]').forEach((b) => (b.onclick = () => dialog.close()));
      dialog.querySelectorAll('[data-step-model]').forEach(
        (b) =>
          (b.onclick = () => {
            dialog.close();
            navigateModel(b.dataset.stepModel);
          }),
      );
      dialog.querySelectorAll('[data-check-step]').forEach(
        (c) =>
          (c.onchange = async () => {
            try {
              await request(
                base + '/onboarding',
                {
                  method: 'POST',
                  body: JSON.stringify({ step: c.dataset.checkStep, done: c.checked }),
                },
                role,
              );
            } catch (e) {
              c.checked = !c.checked;
              dialog.querySelector('[data-error]').textContent = e.message;
            }
          }),
      );
      dialog.querySelector('form').onsubmit = async (e) => {
        e.preventDefault();
        try {
          await request(
            base + '/onboarding',
            {
              method: 'POST',
              body: JSON.stringify({ profile: Object.fromEntries(new FormData(e.target)) }),
            },
            role,
          );
          dialog.querySelector('[data-error]').textContent = 'Company profile saved.';
        } catch (e) {
          dialog.querySelector('[data-error]').textContent = e.message;
        }
      };
      dialog.showModal();
    } catch (e) {
      root.querySelector('[data-search-results]').textContent = e.message;
    }
  });
  return () => {
    closed = true;
    generation++;
    clearTimeout(timer);
  };
}
export async function mountRelated(root, d, parent, row, base, request, role, openChild, dirty) {
  const can = (id) => d.roles.find((r) => r.id === role)?.permissions.find((p) => p.model === id),
    sections =
      parent.form?.related ||
      d.models.flatMap((m) =>
        m.fields
          .filter((f) => f.type === 'relation' && f.relation === parent.id)
          .map((f) => ({ model: m.id, relation: f.id, title: m.name })),
      );
  for (const section of sections) {
    if (!can(section.model)?.read) continue;
    const box = document.createElement('section');
    box.className = 'rt-related';
    root.append(box);
    try {
      const result = await request(
          `${base}/records/${section.model}?page=1&size=10&filterField=${section.relation}&filterValue=${encodeURIComponent(row.id)}`,
          {},
          role,
        ),
        child = d.models.find((m) => m.id === section.model);
      box.innerHTML = `<h3>${esc(section.title)} <small>${result.total}</small></h3><div>${result.rows.map((r) => `<button type="button" class="rt-link" data-related-record="${r.id}">${esc(r.values[child.fields[0].id] ?? r.id)} →</button>`).join('') || '<p>No related records.</p>'}</div>${can(section.model)?.create ? '<button type="button" class="rt-link" data-related-add>+ Add related record</button>' : ''}${result.total > 10 ? '<p>Showing the latest 10. Open the full form list to see all records.</p>' : ''}<p data-error role="alert"></p>`;
      const open = async (id) => {
        try {
          if (dirty()) throw new Error('Save your form changes before editing related records.');
          const record = id
            ? await request(`${base}/records/${section.model}/${id}`, {}, role)
            : undefined;
          await openChild(section.model, record, { [section.relation]: row.id });
        } catch (e) {
          box.querySelector('[data-error]').textContent = e.message;
        }
      };
      box.querySelector('[data-related-add]')?.addEventListener('click', () => open());
      box
        .querySelectorAll('[data-related-record]')
        .forEach((b) => (b.onclick = () => open(b.dataset.relatedRecord)));
    } catch (e) {
      box.textContent = e.message;
    }
  }
}
export async function mountFiles(root, base, model, row, request, role, canUpdate) {
  const refresh = async () => {
    const files = await request(`${base}/files/${model}/${row.id}`, {}, role);
    root.innerHTML = `<h3>Attachments</h3><ul>${files.map((f) => `<li><a href="${base}/files/${model}/${row.id}?download=${f.id}" download>${esc(f.name)}</a> <small>${Math.ceil(f.size / 1000)} KB</small>${canUpdate ? `<button type="button" class="rt-link" data-file-delete="${f.id}">Remove</button>` : ''}</li>`).join('') || '<li>No files attached.</li>'}</ul>${canUpdate ? '<label>Add a file (maximum 500 KB)<input type="file" data-file-upload></label>' : ''}<p data-error role="alert"></p>`;
    root.querySelector('[data-file-upload]')?.addEventListener('change', async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      try {
        if (file.size > 500000) throw new Error('Maximum file size is 500 KB.');
        e.target.disabled = true;
        const content = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result).split(',')[1]);
          reader.onerror = () => reject(new Error('File could not be read.'));
          reader.readAsDataURL(file);
        });
        await request(
          `${base}/files/${model}/${row.id}`,
          { method: 'POST', body: JSON.stringify({ name: file.name, content }) },
          role,
        );
        await refresh();
      } catch (err) {
        root.querySelector('[data-error]').textContent = err.message;
        e.target.disabled = false;
      }
    });
    root.querySelectorAll('[data-file-delete]').forEach(
      (b) =>
        (b.onclick = async () => {
          if (b.dataset.confirm !== 'yes') {
            b.dataset.confirm = 'yes';
            b.textContent = 'Confirm removal';
            return;
          }
          try {
            await request(
              `${base}/files/${model}/${row.id}`,
              { method: 'DELETE', body: JSON.stringify({ file: b.dataset.fileDelete }) },
              role,
            );
            await refresh();
          } catch (e) {
            root.querySelector('[data-error]').textContent = e.message;
          }
        }),
    );
  };
  try {
    await refresh();
  } catch (e) {
    root.textContent = e.message;
  }
}
export function printRecord(d, m, row) {
  const frame = document.createElement('iframe');
  frame.style.position = 'fixed';
  frame.style.width = '1px';
  frame.style.height = '1px';
  frame.style.opacity = '0';
  frame.title = 'Printable record';
  frame.srcdoc = `<!doctype html><html><head><title>${esc(m.name)}</title><style>body{font:14px sans-serif;margin:35px;color:#182c22}table{width:100%;border-collapse:collapse}th,td{text-align:left;border-bottom:1px solid #ddd;padding:12px;white-space:pre-wrap}th{width:35%}small{color:#64736a}</style></head><body><small>${esc(d.name)}</small><h1>${esc(m.name)}</h1><table>${m.fields
    .filter((f) => !f.showWhen || conditionMatches(f.showWhen, row.values[f.showWhen.field]))
    .map((f) => `<tr><th>${esc(f.name)}</th><td>${esc(row.values[f.id])}</td></tr>`)
    .join(
      '',
    )}</table><p><small>Record ${esc(row.id)} · ${esc(row.updatedAt)}</small></p></body></html>`;
  frame.onload = () => {
    frame.contentWindow.focus();
    frame.contentWindow.print();
  };
  document.body.append(frame);
  setTimeout(() => frame.remove(), 120000);
}
