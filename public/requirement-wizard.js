import { esc, request } from './runtime.js';
export async function requirementWizard(created) {
  const catalog = await request('/api/packs'),
    dialog = document.createElement('dialog');
  dialog.className = 'feature-dialog';
  let plan = null;
  dialog.innerHTML = `<form><header><small>CLIENT REQUIREMENTS</small><h2>Tell us what your client needs.</h2></header><div class="dialog-body"><label>Client application name<input name="name" required maxlength="120" placeholder="e.g. Brightpath Operations"></label><p class="muted">Select business modules or add your own forms. Required modules and related models are included automatically. Everything remains editable afterward.</p>${catalog.map((p) => `<details class="pack-review"><summary>${esc(p.name)} · ${p.modules.length} modules</summary>${p.modules.map((m) => `<label class="feature-check"><input type="checkbox" data-pack="${p.id}" name="${p.id}" value="${m.id}">${esc(m.name)} <small>${esc(m.description)}</small></label>`).join('')}<label>Optional namespace<input data-namespace="${p.id}" maxlength="12" placeholder="Leave blank to share compatible models"></label></details>`).join('')}<label>Extra custom forms (one name per line)<textarea name="customForms" rows="3" placeholder="Projects&#10;Site visits&#10;Service requests"></textarea></label><label class="feature-check"><input type="checkbox" name="approval">Add a review/approval flow to custom forms</label><label class="feature-check"><input type="checkbox" name="dashboard" checked>Create an editable overview dashboard</label><label class="feature-check"><input type="checkbox" name="attachments">Enable local file attachments on forms</label><div data-plan></div></div><p class="feature-error" role="alert"></p><footer><button type="button" data-close>Cancel</button><button type="submit">Review application plan</button></footer></form>`;
  document.body.append(dialog);
  dialog.onclose = () => dialog.remove();
  dialog.querySelector('[data-close]').onclick = () => dialog.close();
  const invalidate = () => {
    plan = null;
    dialog.querySelector('[data-plan]').innerHTML = '';
    dialog.querySelector('[type="submit"]').textContent = 'Review application plan';
  };
  dialog.querySelector('form').oninput = invalidate;
  dialog.querySelector('form').onchange = invalidate;
  const input = () => {
    const f = new FormData(dialog.querySelector('form'));
    return {
      name: f.get('name').trim(),
      packs: catalog
        .map((p) => ({
          id: p.id,
          modules: f.getAll(p.id),
          namespace: dialog.querySelector(`[data-namespace="${p.id}"]`).value.trim(),
        }))
        .filter((p) => p.modules.length),
      customForms: f
        .get('customForms')
        .split('\n')
        .map((name) => name.trim())
        .filter(Boolean)
        .map((name) => ({ name, approval: f.has('approval') })),
      dashboard: f.has('dashboard'),
      attachments: f.has('attachments'),
    };
  };
  dialog.querySelector('form').onsubmit = async (e) => {
    e.preventDefault();
    const button = e.target.querySelector('[type="submit"]');
    button.disabled = true;
    try {
      if (!plan) {
        plan = await request('/api/requirements-plan', {
          method: 'POST',
          body: JSON.stringify(input()),
        });
        dialog.querySelector('[data-plan]').innerHTML =
          `<section class="pack-review"><h3>Review your client application</h3><p>${plan.summary.models.length} forms · ${plan.summary.workflows.length} workflows · ${plan.summary.roles.length} roles</p><ul>${plan.summary.models.map((m) => `<li>${esc(m.name)} · ${m.fields} fields</li>`).join('')}</ul><p>New projects start without records or copied accounts. Review and assign real team access after creating the project.</p></section>`;
        button.textContent = 'Create this application';
      } else {
        const next = await request('/api/apps', {
          method: 'POST',
          body: JSON.stringify({ template: 'requirements', requirements: input() }),
        });
        dialog.close();
        await created(next);
      }
    } catch (e) {
      dialog.querySelector('[role="alert"]').textContent = e.message;
    } finally {
      button.disabled = false;
    }
  };
  dialog.showModal();
}
