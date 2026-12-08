// Studio page for a workspace's public API: keys, a readable reference, webhooks and deliveries.
import { request, esc } from './runtime.js';

const events = [
  ['record.created', 'Created'],
  ['record.updated', 'Updated'],
  ['record.deleted', 'Deleted'],
  ['record.transition', 'Workflow step'],
];
const when = (value) => (value ? new Date(value).toLocaleString('en-IN') : '—');
const option = (value, label, current) =>
  `<option value="${esc(value)}" ${value === current ? 'selected' : ''}>${esc(label)}</option>`;

export async function mountApiStudio(root, d, base) {
  const [keys, hooks, deliveries] = await Promise.all([
    request(base + '/api-keys'),
    request(base + '/webhooks'),
    request(base + '/webhook-deliveries'),
  ]);
  const role = (id) => d.roles.find((r) => r.id === id)?.name || id,
    origin = location.origin;
  root.innerHTML = `<section class="panel api-panel"><div class="section-top"><div><h2>API keys</h2><p class="muted">Other software (a website form, an accounting tool, a mobile app) reads and writes records with a key. A key acts with one role: its permissions, record access and hidden fields all apply.</p></div></div><form class="api-key-form" data-key-form><label>Key name<input name="name" required maxlength="80" placeholder="e.g. Website enquiry form"></label><label>Acts as role<select name="role">${d.roles.map((r) => option(r.id, r.name, 'admin')).join('')}</select></label><button class="primary" type="submit">Create key</button></form><div data-new-key></div><div class="table-wrap"><table class="api-table"><thead><tr><th>NAME</th><th>ROLE</th><th>KEY</th><th>CREATED</th><th>LAST USED</th><th></th></tr></thead><tbody>${
    keys
      .map(
        (k) =>
          `<tr class="${k.revoked_at ? 'revoked' : ''}"><td>${esc(k.name)}</td><td>${esc(role(k.role))}</td><td><code>${esc(k.prefix)}…</code></td><td>${when(k.created_at)}</td><td>${when(k.last_used)}</td><td>${k.revoked_at ? `<span class="muted">Revoked ${when(k.revoked_at)}</span>` : `<button class="text-button danger-text" data-revoke="${esc(k.id)}">Revoke</button>`}</td></tr>`,
      )
      .join('') || '<tr><td colspan="6" class="muted">No keys yet.</td></tr>'
  }</tbody></table></div></section>
<section class="panel api-panel"><div class="section-top"><div><h2>API reference</h2><p class="muted">What a key with this role can do. Import the OpenAPI file into Postman or Swagger to try it.</p></div><div class="api-ref-tools"><label>Role<select data-ref-role>${d.roles.map((r) => option(r.id, r.name, 'admin')).join('')}</select></label><button class="button" data-openapi>Download openapi.json</button></div></div><div data-reference></div></section>
<section class="panel api-panel"><div class="section-top"><div><h2>Webhooks</h2><p class="muted">Send record changes to another system as they happen. Each request is signed: <code>X-Forma-Signature: sha256=HMAC(secret, body)</code>. Failed sends are retried 6 times over about 9 hours.</p></div><button class="primary" data-new-hook>Add webhook</button></div><div class="table-wrap"><table class="api-table"><thead><tr><th>NAME</th><th>ADDRESS</th><th>SENDS</th><th>AS ROLE</th><th>STATUS</th><th></th></tr></thead><tbody>${
    hooks
      .map(
        (h) =>
          `<tr><td>${esc(h.name)}</td><td><code>${esc(h.url)}</code></td><td>${esc(h.model ? d.models.find((m) => m.id === h.model)?.name || h.model : 'All forms')}: ${esc(h.events.map((e) => events.find((x) => x[0] === e)?.[1] || e).join(', '))}</td><td>${esc(role(h.role))}</td><td>${h.enabled ? '<span class="badge green">On</span>' : '<span class="badge">Paused</span>'}</td><td><button class="text-button" data-edit-hook="${esc(h.id)}">Edit</button><button class="text-button danger-text" data-delete-hook="${esc(h.id)}">Delete</button></td></tr>`,
      )
      .join('') || '<tr><td colspan="6" class="muted">No webhooks yet.</td></tr>'
  }</tbody></table></div><h3>Recent deliveries</h3><div class="table-wrap"><table class="api-table"><thead><tr><th>WHEN</th><th>WEBHOOK</th><th>EVENT</th><th>STATUS</th><th>ANSWER</th><th></th></tr></thead><tbody>${
    deliveries
      .map(
        (x) =>
          `<tr><td>${when(x.created_at)}</td><td>${esc(hooks.find((h) => h.id === x.hook)?.name || 'Deleted webhook')}</td><td>${esc(x.event)}</td><td><span class="badge ${x.status === 'delivered' ? 'green' : x.status === 'failed' ? 'red' : ''}">${esc(x.status)}</span> <small class="muted">${x.attempts} attempt${x.attempts === 1 ? '' : 's'}${x.status === 'pending' && x.attempts ? ' · next ' + esc(new Date(x.next_at).toLocaleTimeString('en-IN')) : ''}</small></td><td>${esc(x.error || (x.response ? 'HTTP ' + x.response : '—'))}</td><td>${x.status === 'failed' ? `<button class="text-button" data-retry="${esc(x.id)}">Send again</button>` : ''}</td></tr>`,
      )
      .join('') || '<tr><td colspan="6" class="muted">Nothing sent yet.</td></tr>'
  }</tbody></table></div><p class="api-message" role="status"></p></section>`;
  const message = (text) => (root.querySelector('.api-message').textContent = text);
  const reload = () => mountApiStudio(root, d, base);

  root.querySelector('[data-key-form]').onsubmit = async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    try {
      const created = await request(base + '/api-keys', {
        method: 'POST',
        body: JSON.stringify({ name: f.get('name'), role: f.get('role') }),
      });
      await reload();
      root.querySelector('[data-new-key]').innerHTML =
        `<div class="new-key" role="alert"><strong>Copy this key now. It is shown only once.</strong><div><code data-key-value>${esc(created.key)}</code><button type="button" class="button" data-copy>Copy</button></div><small>Keep it secret, like a password. Anyone with it can act as ${esc(role(created.role))} in ${esc(d.name)}. Revoke it here if it leaks.</small></div>`;
      root.querySelector('[data-copy]').onclick = async (ev) => {
        await navigator.clipboard?.writeText(created.key).catch(() => {});
        ev.target.textContent = 'Copied';
      };
    } catch (error) {
      message(error.message);
    }
  };
  root.querySelectorAll('[data-revoke]').forEach(
    (b) =>
      (b.onclick = async () => {
        if (b.dataset.confirm !== 'yes') {
          b.dataset.confirm = 'yes';
          b.textContent = 'Confirm revoke';
          return;
        }
        try {
          await request(base + '/api-keys/' + b.dataset.revoke, { method: 'DELETE', body: '{}' });
          await reload();
        } catch (error) {
          message(error.message);
        }
      }),
  );

  const showReference = async () => {
    const roleId = root.querySelector('[data-ref-role]').value,
      spec = await request(base + '/openapi?role=' + encodeURIComponent(roleId));
    const methods = ['get', 'post', 'patch', 'delete'];
    const byTag = {};
    for (const [path, item] of Object.entries(spec.paths))
      for (const method of methods)
        if (item[method])
          (byTag[item[method].tags[0]] ||= []).push({ path, method, op: item[method] });
    root.querySelector('[data-reference]').innerHTML = Object.keys(byTag).length
      ? `<p class="muted">Base address: <code>${esc(origin)}/api/v1</code> · Header: <code>Authorization: Bearer fk_live_…</code></p>${Object.entries(
          byTag,
        )
          .map(([tag, ops]) => {
            const model = d.models.find((m) => m.name === tag),
              schema = model && spec.components.schemas[model.id]?.properties.values.properties;
            return `<details class="api-model"><summary><strong>${esc(tag)}</strong> <small>${ops.length} endpoint${ops.length === 1 ? '' : 's'}</small></summary><ul class="api-endpoints">${ops
              .map(
                ({ path, method, op }) =>
                  `<li><span class="method ${method}">${method.toUpperCase()}</span><code>${esc(path)}</code><span>${esc(op.summary)}</span></li>`,
              )
              .join('')}</ul>${
              schema
                ? `<table class="api-table"><thead><tr><th>FIELD</th><th>TYPE</th><th>NOTES</th></tr></thead><tbody>${Object.entries(
                    schema,
                  )
                    .map(
                      ([id, s]) =>
                        `<tr><td><code>${esc(id)}</code></td><td>${esc(s.type + (s.format ? ' (' + s.format + ')' : ''))}</td><td>${esc(s.enum ? 'One of: ' + s.enum.join(', ') : s.description || '')}</td></tr>`,
                    )
                    .join('')}</tbody></table>`
                : ''
            }<pre class="api-example">curl ${esc(origin)}/api/v1/records/${esc(model?.id || '')}?page=1 \\
  -H "Authorization: Bearer fk_live_…"</pre></details>`;
          })
          .join('')}`
      : '<p class="muted">This role cannot read any form.</p>';
  };
  root.querySelector('[data-ref-role]').onchange = () =>
    showReference().catch((e) => message(e.message));
  showReference().catch((e) => message(e.message));
  root.querySelector('[data-openapi]').onclick = async () => {
    try {
      const spec = await request(
        base + '/openapi?role=' + encodeURIComponent(root.querySelector('[data-ref-role]').value),
      );
      const blob = new Blob([JSON.stringify(spec, null, 2)], { type: 'application/json' }),
        link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = 'openapi.json';
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    } catch (error) {
      message(error.message);
    }
  };

  const hookDialog = (existing) => {
    const h = existing || {
      name: '',
      url: '',
      model: null,
      events: ['record.created'],
      role: 'admin',
      enabled: true,
    };
    const dialog = document.createElement('dialog');
    dialog.className = 'feature-dialog';
    dialog.innerHTML = `<form><header><h2>${existing ? 'Edit webhook' : 'Add webhook'}</h2></header><div data-body><label>Name<input name="name" required maxlength="80" value="${esc(h.name)}" placeholder="e.g. Accounting sync"></label><label>Send to address<input name="url" type="url" required maxlength="2000" value="${esc(h.url)}" placeholder="https://example.com/forma-hook"></label><label>Form<select name="model">${option('', 'All forms', h.model || '')}${d.models.map((m) => option(m.id, m.name, h.model || '')).join('')}</select></label><fieldset><legend>Events</legend>${events.map(([id, name]) => `<label class="feature-check"><input type="checkbox" name="events" value="${id}" ${h.events.includes(id) ? 'checked' : ''}>${name}</label>`).join('')}</fieldset><label>Send the record as this role sees it<select name="role">${d.roles.map((r) => option(r.id, r.name, h.role)).join('')}</select></label><label class="feature-check"><input type="checkbox" name="enabled" ${h.enabled ? 'checked' : ''}>Sending is on</label>${existing ? `<label>Signing secret<input readonly value="${esc(existing.secret)}" data-secret></label>` : '<p class="muted">A signing secret is created when you save.</p>'}</div><p role="alert" class="feature-error"></p><footer><button type="button" data-close>Cancel</button><button type="submit">Save</button></footer></form>`;
    document.body.append(dialog);
    dialog.onclose = () => dialog.remove();
    dialog.querySelector('[data-close]').onclick = () => dialog.close();
    dialog.querySelector('form').onsubmit = async (e) => {
      e.preventDefault();
      const f = new FormData(e.target);
      try {
        const saved = await request(base + '/webhooks' + (existing ? '/' + existing.id : ''), {
          method: existing ? 'PUT' : 'POST',
          body: JSON.stringify({
            name: f.get('name'),
            url: f.get('url'),
            model: f.get('model') || null,
            events: f.getAll('events'),
            role: f.get('role'),
            enabled: f.has('enabled'),
          }),
        });
        dialog.close();
        await reload();
        if (!existing)
          message(
            `Webhook saved. Its signing secret is ${saved.secret}. Open Edit to see it again.`,
          );
      } catch (error) {
        dialog.querySelector('[role="alert"]').textContent = error.message;
      }
    };
    dialog.showModal();
  };
  root.querySelector('[data-new-hook]').onclick = () => hookDialog();
  root
    .querySelectorAll('[data-edit-hook]')
    .forEach((b) => (b.onclick = () => hookDialog(hooks.find((h) => h.id === b.dataset.editHook))));
  root.querySelectorAll('[data-delete-hook]').forEach(
    (b) =>
      (b.onclick = async () => {
        if (b.dataset.confirm !== 'yes') {
          b.dataset.confirm = 'yes';
          b.textContent = 'Confirm delete';
          return;
        }
        try {
          await request(base + '/webhooks/' + b.dataset.deleteHook, {
            method: 'DELETE',
            body: '{}',
          });
          await reload();
        } catch (error) {
          message(error.message);
        }
      }),
  );
  root.querySelectorAll('[data-retry]').forEach(
    (b) =>
      (b.onclick = async () => {
        try {
          await request(base + '/webhook-deliveries/' + b.dataset.retry, {
            method: 'POST',
            body: '{}',
          });
          await reload();
          message('Queued to send again.');
        } catch (error) {
          message(error.message);
        }
      }),
  );
}
