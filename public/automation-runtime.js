import { request, esc } from './runtime.js';
export async function mountInbox(root, base) {
  const notes = await request(base + '/notifications');
  root.className = 'feature-panel inbox-panel';
  root.innerHTML = `<div class="feature-heading"><div><h2>Notifications <span>${notes.filter((n) => !n.is_read).length} unread</span></h2><p>Updates for your assigned workspace and role.</p></div><button data-refresh>Refresh</button></div>${notes.map((n) => `<article class="inbox-item ${n.is_read ? 'read' : ''}"><div><strong>${esc(n.title)}</strong><p>${esc(n.message)}</p><small>${esc(new Date(n.at).toLocaleString())}</small></div>${n.is_read ? '' : `<button data-read="${n.id}">Mark read</button>`}</article>`).join('') || '<p class="feature-muted">No notifications yet.</p>'}`;
  root.querySelector('[data-refresh]').onclick = () => mountInbox(root, base);
  root.querySelectorAll('[data-read]').forEach(
    (b) =>
      (b.onclick = async () => {
        try {
          await request(base + '/notifications/' + b.dataset.read, { method: 'POST', body: '{}' });
          await mountInbox(root, base);
        } catch (e) {
          b.textContent = e.message;
        }
      }),
  );
}
/** The last 100 emails automations recorded for this workspace (test mode: none were sent). */
export async function mountEmailOutbox(root, definition, base) {
  const mails = await request(base + '/email-outbox');
  root.className = 'feature-panel outbox-panel';
  root.innerHTML = `<div class="feature-heading"><div><h2>Email outbox <span>test mode</span></h2><p>Emails your automations would send. Nothing leaves this computer until a mail server is connected.</p></div><button data-refresh>Refresh</button></div>${
    mails
      .map(
        (e) =>
          `<details class="outbox-item"><summary><strong>${esc(e.subject)}</strong><span>to ${esc(e.to_name ? e.to_name + ' <' + e.to_address + '>' : e.to_address)}</span><small>${esc(new Date(e.at).toLocaleString())} · ${esc(definition.models.find((m) => m.id === e.model)?.name || e.model)}</small></summary><pre>${esc(e.body)}</pre></details>`,
      )
      .join('') ||
    '<p class="feature-muted">No emails yet. Add a “Send an email” step to an automation.</p>'
  }`;
  root.querySelector('[data-refresh]').onclick = () => mountEmailOutbox(root, definition, base);
}
export async function mountJobs(root, definition, base) {
  const jobs = await request(base + '/jobs'),
    rules = definition.automations || [];
  root.className = 'feature-panel jobs-panel';
  root.innerHTML = `<div class="feature-heading"><div><h2>Automation runs</h2><p>Queued work, durable progress, and external delivery outcomes.</p></div><button data-refresh>Refresh</button></div><div class="feature-table-wrap"><table><thead><tr><th>AUTOMATION</th><th>STATUS</th><th>PROGRESS</th><th>DETAILS</th><th></th></tr></thead><tbody>${jobs.map((j) => `<tr><td><strong>${esc(rules.find((r) => r.id === j.rule)?.name || j.rule)}</strong><small>${esc(new Date(j.created).toLocaleString())}</small></td><td><span class="job-status ${j.status}">${esc(j.status)}</span></td><td>${j.kind === 'scan' ? 'Record scan' : j.progress + ' step' + (j.progress === 1 ? '' : 's') + ' completed'}<small>${j.attempts} attempt${j.attempts === 1 ? '' : 's'}</small></td><td>${esc(j.error || j.results.map((r) => (r.simulated ? 'Test mode: no message sent' : r.type === 'notify' ? r.recipients + ' recipients' : r.type === 'email' ? r.recipients + ' email' + (r.recipients === 1 ? '' : 's') + ' in the outbox' : r.type === 'schedule_scan' ? r.matched + ' records queued' : r.type === 'whatsapp' ? 'Accepted by provider' : r.type)).join(' · '))}</td><td>${j.status === 'queued' ? `<button data-cancel="${j.id}">Cancel</button>` : ['failed', 'uncertain', 'cancelled'].includes(j.status) ? `<button data-retry="${j.id}" data-uncertain="${j.status === 'uncertain'}">${j.status === 'uncertain' ? 'Review retry' : 'Retry'}</button>` : ''}</td></tr>`).join('') || '<tr><td colspan="5">No automation runs yet. Enable a rule, create a matching record, or run it once.</td></tr>'}</tbody></table></div><p class="feature-message" role="status"></p>`;
  root.querySelector('[data-refresh]').onclick = () => mountJobs(root, definition, base);
  const operate = async (id, data) => {
    try {
      await request(base + '/jobs/' + id, { method: 'POST', body: JSON.stringify(data) });
      await mountJobs(root, definition, base);
    } catch (e) {
      root.querySelector('.feature-message').textContent = e.message;
    }
  };
  root
    .querySelectorAll('[data-cancel]')
    .forEach((b) => (b.onclick = () => operate(b.dataset.cancel, { action: 'cancel' })));
  root.querySelectorAll('[data-retry]').forEach(
    (b) =>
      (b.onclick = () => {
        if (b.dataset.uncertain === 'true' && b.dataset.confirm !== 'yes') {
          b.dataset.confirm = 'yes';
          b.textContent = 'Retry; may duplicate message';
          root.querySelector('.feature-message').textContent =
            'The provider outcome is unknown. Check provider records first. Retrying may send the same message again.';
          return;
        }
        operate(b.dataset.retry, {
          action: 'retry',
          confirmDuplicate: b.dataset.confirm === 'yes',
        });
      }),
  );
}
export async function mountConnector(root, base) {
  const config = await request(base + '/connectors');
  root.className = 'feature-panel connector-panel';
  root.innerHTML = `<div class="feature-heading"><div><h2>WhatsApp Business connector</h2><p>Approved template messages through Meta Cloud API. Credentials stay outside app definitions and exports.</p></div><span class="job-status ${config.mode === 'live' && config.enabled ? 'running' : 'queued'}">${config.enabled ? config.mode + ' mode' : 'Disabled'}</span></div><form><div class="feature-form-grid"><label>Phone-number ID<input name="phoneNumberId" inputmode="numeric" value="${esc(config.phoneNumberId)}" placeholder="From your Meta business app"></label><label>Graph API version<input name="apiVersion" value="${esc(config.apiVersion)}" placeholder="Version from your Meta app, e.g. vXX.0"></label><label>Access token<input name="token" type="password" autocomplete="new-password" placeholder="${config.tokenConfigured ? 'Token saved; leave blank to keep it' : 'No token saved'}" maxlength="4096"></label><label>Mode<select name="mode"><option value="test" ${config.mode === 'test' ? 'selected' : ''}>Test — no external message is sent</option><option value="live" ${config.mode === 'live' ? 'selected' : ''}>Live — send through Meta</option></select></label></div><label class="feature-check"><input name="enabled" type="checkbox" ${config.enabled ? 'checked' : ''}>Enable this connector</label><label class="feature-check"><input name="confirmLive" type="checkbox">Activate live sending using this client's business account and approved recipients</label><p class="feature-muted">Test mode can run without credentials. Live mode requires a valid business phone-number ID, API version, token, approved message template, and consent on each recipient record. Provider charges may apply.</p><button type="submit">Save connector</button><span class="feature-message" role="status"></span></form>`;
  root.querySelector('form').onsubmit = async (e) => {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(e.target));
    data.enabled = !!data.enabled;
    data.confirmLive = !!data.confirmLive;
    try {
      await request(base + '/connectors/whatsapp', { method: 'PUT', body: JSON.stringify(data) });
      await mountConnector(root, base);
      root.querySelector('.feature-message').textContent =
        'Connector saved. No message was sent by this action.';
    } catch (error) {
      root.querySelector('.feature-message').textContent = error.message;
    }
  };
}
export async function showRunDialog(definition, rule, base, onComplete) {
  const records = await request(`${base}/records/${rule.model}?page=1&size=200`),
    m = definition.models.find((m) => m.id === rule.model),
    dialog = document.createElement('dialog');
  dialog.className = 'account-dialog automation-run-dialog';
  dialog.innerHTML = `<h2>${esc(rule.name)}</h2><p>Choose a record and preview the actions. A preview does not modify data or send messages.</p><label>Record<select>${records.rows.map((r) => `<option value="${r.id}">${esc(r.values[m.fields[0].id] || r.id)}</option>`).join('')}</select></label><div class="run-preview" role="status"></div><footer><button type="button" data-close>Close</button><button data-preview ${!records.rows.length ? 'disabled' : ''}>Preview actions</button><button data-run disabled>Queue this run</button></footer>`;
  document.body.append(dialog);
  let previewed = '',
    previewRevision = 0;
  dialog.onclose = () => dialog.remove();
  dialog.querySelector('[data-close]').onclick = () => dialog.close();
  dialog.querySelector('select').onchange = () => {
    previewed = '';
    dialog.querySelector('[data-run]').disabled = true;
  };
  dialog.querySelector('[data-preview]').onclick = async () => {
    try {
      const id = dialog.querySelector('select').value,
        result = await request(base + '/automation-preview/' + rule.id, {
          method: 'POST',
          body: JSON.stringify({ record: id }),
        });
      previewed = id;
      previewRevision = result.revision;
      dialog.querySelector('.run-preview').innerHTML =
        `<p><strong>${result.conditionMatched ? 'Condition matched' : 'Condition did not match'}</strong> · Record revision ${result.revision}</p><ol>${result.actions.map((a) => `<li>${a.type === 'update' ? 'Set ' + esc(a.field) + ' to ' + esc(a.value) : a.type === 'notify' ? 'Notify ' + esc(a.role) + ': ' + esc(a.title) : a.type === 'email' ? 'Email “' + esc(a.subject) + '” to ' + (a.addresses.length ? esc(a.addresses.join(', ')) : 'nobody (no address)') : 'WhatsApp template ' + esc(a.template) + ' to ' + esc(a.phone) + ' · consent ' + (a.consent ? 'yes' : 'no')}</li>`).join('')}</ol>`;
      dialog.querySelector('[data-run]').disabled = !result.conditionMatched || !rule.enabled;
    } catch (e) {
      dialog.querySelector('.run-preview').textContent = e.message;
    }
  };
  dialog.querySelector('[data-run]').onclick = async () => {
    try {
      await request(base + '/automation-run/' + rule.id, {
        method: 'POST',
        body: JSON.stringify({ record: previewed, revision: previewRevision }),
      });
      dialog.close();
      await onComplete?.();
    } catch (e) {
      dialog.querySelector('.run-preview').textContent = e.message;
    }
  };
  dialog.showModal();
}
