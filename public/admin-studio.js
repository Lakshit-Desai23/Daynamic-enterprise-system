// Studio owner's overview of every client workspace: plan, usage against limits, pausing, notes,
// and the plans themselves.
import { request, esc } from './runtime.js';

const number = (n) => Number(n).toLocaleString('en-IN');
const mb = (bytes) => (bytes / 1_000_000).toLocaleString('en-IN', { maximumFractionDigits: 1 });
const when = (iso) =>
  iso
    ? new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
    : '—';

/** "used / limit" with a bar that turns amber at 80% and red at 100%. */
function meter(used, max, label, format = number) {
  if (max === null || max === undefined)
    return `<div class="usage"><span>${format(used)}</span><small>no limit</small></div>`;
  const ratio = max ? used / max : 1,
    level = ratio >= 1 ? 'full' : ratio >= 0.8 ? 'near' : '';
  return `<div class="usage ${level}" title="${esc(label)}"><span>${format(used)} / ${format(max)}</span><div class="usage-bar" role="meter" aria-label="${esc(label)}" aria-valuemin="0" aria-valuemax="${max}" aria-valuenow="${Math.min(used, max)}"><i style="width:${Math.min(100, Math.round(ratio * 100))}%"></i></div></div>`;
}

export async function mountAdmin(root, openWorkspace) {
  const data = await request('/api/admin/overview');
  render(root, data, openWorkspace);
}

function render(root, { plans, workspaces }, openWorkspace) {
  const planOf = (id) => plans.find((p) => p.id === id);
  const active = workspaces.filter((w) => w.status === 'active').length,
    totals = workspaces.reduce(
      (t, w) => ({ users: t.users + w.usage.users, records: t.records + w.usage.records }),
      { users: 0, records: 0 },
    );
  root.innerHTML = `<div class="admin-cards"><article><small>CLIENT WORKSPACES</small><strong>${workspaces.length}</strong><span>${active} active · ${workspaces.length - active} paused</span></article><article><small>PEOPLE WITH ACCESS</small><strong>${number(totals.users)}</strong><span>studio owners not counted</span></article><article><small>RECORDS</small><strong>${number(totals.records)}</strong><span>across all clients</span></article><article><small>WITHOUT A PLAN</small><strong>${workspaces.filter((w) => !w.plan).length}</strong><span>no limits apply</span></article></div>
<section class="panel"><div class="section-top"><div><h2>Clients</h2><p class="muted">Choose each client's plan. Pausing stops the client's people and API keys from using the workspace; you can still open it.</p></div></div><div class="table-wrap"><table class="admin-table"><thead><tr><th>CLIENT</th><th>PLAN</th><th>PEOPLE</th><th>RECORDS</th><th>STORAGE (MB)</th><th>API KEYS</th><th>LAST ACTIVITY</th><th>STATUS</th><th></th></tr></thead><tbody>${
    workspaces
      .map((w) => {
        const p = planOf(w.plan);
        return `<tr class="${w.status === 'paused' ? 'paused' : ''}"><td><strong>${esc(w.name)}</strong><small>${w.models} forms</small></td><td><select data-plan="${esc(w.id)}" aria-label="Plan for ${esc(w.name)}"><option value="">No plan</option>${plans.map((x) => `<option value="${esc(x.id)}" ${x.id === w.plan ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></td><td>${meter(w.usage.users, p?.max_users, 'People')}</td><td>${meter(w.usage.records, p?.max_records, 'Records')}</td><td>${meter(w.usage.storageBytes, p?.max_storage_mb == null ? p?.max_storage_mb : p.max_storage_mb * 1_000_000, 'Storage', mb)}</td><td>${meter(w.usage.apiKeys, p?.max_api_keys, 'API keys')}</td><td>${when(w.usage.lastActivity)}</td><td><button class="status-toggle ${w.status}" data-status="${esc(w.id)}" data-next="${w.status === 'active' ? 'paused' : 'active'}" aria-label="${w.status === 'active' ? 'Pause' : 'Resume'} ${esc(w.name)}">${w.status === 'active' ? 'Active' : 'Paused'}</button></td><td><button class="text-button" data-open="${esc(w.id)}">Open</button><button class="text-button" data-notes="${esc(w.id)}">Notes${w.notes ? ' ●' : ''}</button></td></tr>`;
      })
      .join('') || '<tr><td colspan="9" class="muted">No client workspaces yet.</td></tr>'
  }</tbody></table></div></section>
<section class="panel"><div class="section-top"><div><h2>Plans</h2><p class="muted">Limits apply as soon as a plan is chosen. Leave a limit empty for no limit. The price is a note for you; payments are not taken here yet.</p></div><button class="primary" data-new-plan>Add plan</button></div><div class="table-wrap"><table class="admin-table"><thead><tr><th>PLAN</th><th>PEOPLE</th><th>RECORDS</th><th>STORAGE (MB)</th><th>API KEYS</th><th>PRICE</th><th>CLIENTS</th><th></th></tr></thead><tbody>${plans
    .map(
      (p) =>
        `<tr><td><strong>${esc(p.name)}</strong></td><td>${p.max_users ?? '∞'}</td><td>${p.max_records == null ? '∞' : number(p.max_records)}</td><td>${p.max_storage_mb == null ? '∞' : number(p.max_storage_mb)}</td><td>${p.max_api_keys ?? '∞'}</td><td>${esc(p.price || '—')}</td><td>${workspaces.filter((w) => w.plan === p.id).length}</td><td><button class="text-button" data-edit-plan="${esc(p.id)}">Edit</button><button class="text-button danger-text" data-delete-plan="${esc(p.id)}">Delete</button></td></tr>`,
    )
    .join('')}</tbody></table></div><p class="admin-message" role="status"></p></section>`;
  const message = (text) => (root.querySelector('.admin-message').textContent = text);
  const act = async (fn) => {
    try {
      render(root, await fn(), openWorkspace);
    } catch (error) {
      message(error.message);
    }
  };
  const put = (id, change) =>
    request('/api/admin/workspaces/' + id, { method: 'PUT', body: JSON.stringify(change) });
  root
    .querySelectorAll('[data-plan]')
    .forEach((s) => (s.onchange = () => act(() => put(s.dataset.plan, { plan: s.value || null }))));
  root
    .querySelectorAll('[data-status]')
    .forEach(
      (b) => (b.onclick = () => act(() => put(b.dataset.status, { status: b.dataset.next }))),
    );
  root
    .querySelectorAll('[data-open]')
    .forEach((b) => (b.onclick = () => openWorkspace(b.dataset.open)));
  root.querySelectorAll('[data-notes]').forEach(
    (b) =>
      (b.onclick = () => {
        const w = workspaces.find((x) => x.id === b.dataset.notes);
        dialog(
          `Notes: ${w.name}`,
          `<label>Private notes (contact, billing, renewal date)<textarea name="notes" rows="5" maxlength="1000">${esc(w.notes)}</textarea></label>`,
          (f) => put(w.id, { notes: f.get('notes') }),
        );
      }),
  );
  const planForm = (p = {}) =>
    `<label>Plan name<input name="name" required maxlength="60" value="${esc(p.name || '')}"></label><div class="feature-form-grid">${[
      ['max_users', 'People'],
      ['max_records', 'Records'],
      ['max_storage_mb', 'Storage (MB)'],
      ['max_api_keys', 'API keys'],
    ]
      .map(
        ([key, label]) =>
          `<label>${label}<input name="${key}" type="number" min="0" step="1" value="${p[key] ?? ''}" placeholder="No limit"></label>`,
      )
      .join(
        '',
      )}</div><label>Price note<input name="price" maxlength="80" value="${esc(p.price || '')}" placeholder="e.g. ₹2,999 / month"></label>`;
  const values = (f) =>
    Object.fromEntries([...f.entries()].map(([k, v]) => [k, v === '' ? null : v]));
  root.querySelector('[data-new-plan]').onclick = () =>
    dialog('Add plan', planForm(), (f) =>
      request('/api/admin/plans', { method: 'POST', body: JSON.stringify(values(f)) }),
    );
  root.querySelectorAll('[data-edit-plan]').forEach(
    (b) =>
      (b.onclick = () => {
        const p = planOf(b.dataset.editPlan);
        dialog('Edit plan', planForm(p), (f) =>
          request('/api/admin/plans/' + p.id, { method: 'PUT', body: JSON.stringify(values(f)) }),
        );
      }),
  );
  root.querySelectorAll('[data-delete-plan]').forEach(
    (b) =>
      (b.onclick = () => {
        if (b.dataset.confirm !== 'yes') {
          b.dataset.confirm = 'yes';
          b.textContent = 'Confirm delete';
          return;
        }
        act(() =>
          request('/api/admin/plans/' + b.dataset.deletePlan, { method: 'DELETE', body: '{}' }),
        );
      }),
  );
  function dialog(title, body, save) {
    const el = document.createElement('dialog');
    el.className = 'feature-dialog';
    el.innerHTML = `<form><header><h2>${esc(title)}</h2></header><div data-body>${body}</div><p role="alert" class="feature-error"></p><footer><button type="button" data-close>Cancel</button><button type="submit">Save</button></footer></form>`;
    document.body.append(el);
    el.onclose = () => el.remove();
    el.querySelector('[data-close]').onclick = () => el.close();
    el.querySelector('form').onsubmit = async (e) => {
      e.preventDefault();
      try {
        const next = await save(new FormData(e.target));
        el.close();
        render(root, next, openWorkspace);
      } catch (error) {
        el.querySelector('[role="alert"]').textContent = error.message;
      }
    };
    el.showModal();
  }
}
