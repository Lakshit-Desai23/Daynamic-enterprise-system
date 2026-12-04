import { authFetch, currentUser } from './auth.js';
const esc = (v) =>
  String(v ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
async function call(url, options = {}) {
  const r = await authFetch(url, options),
    data = await r.json();
  if (!r.ok) throw new Error(data.error);
  return data;
}
export async function mountMembers(root, base, roles) {
  const users = await call(base + '/members');
  root.innerHTML = `<div class="members-heading"><div><h2>People in this client workspace</h2><p>Accounts use real sessions. A person sees only their assigned client apps.</p></div><button class="primary" data-add-member>+ Add person</button></div><div class="table-wrap"><table class="members-table"><thead><tr><th>PERSON</th><th>EMAIL</th><th>ROLE</th><th>BRANCH</th><th></th></tr></thead><tbody>${users.map((u) => `<tr><td>${esc(u.name)}${u.id === currentUser.id ? ' (you)' : ''}</td><td>${esc(u.email)}</td><td><select data-member-role="${u.id}" ${u.id === currentUser.id ? 'disabled' : ''}>${roles.map((r) => `<option value="${r.id}" ${u.role === r.id ? 'selected' : ''}>${esc(r.name)}</option>`).join('')}</select></td><td><input data-member-branch="${u.id}" value="${esc(u.branch || '')}" maxlength="120" placeholder="e.g. Surat" aria-label="Branch of ${esc(u.name)}" ${u.id === currentUser.id ? 'disabled' : ''}></td><td>${u.id !== currentUser.id ? `<button class="danger-text" data-remove-member="${u.id}">Remove access</button>` : ''}</td></tr>`).join('')}</tbody></table></div><p class="members-error" role="status"></p>`;
  const error = (message) => (root.querySelector('.members-error').textContent = message);
  root.querySelectorAll('[data-member-role]').forEach(
    (el) =>
      (el.onchange = async () => {
        try {
          await call(base + '/members', {
            method: 'PATCH',
            body: JSON.stringify({
              user: el.dataset.memberRole,
              role: el.value,
              branch: root.querySelector(`[data-member-branch="${el.dataset.memberRole}"]`).value,
            }),
          });
          error('Role updated. Existing sessions for this person were revoked.');
        } catch (e) {
          error(e.message);
        }
      }),
  );
  root.querySelectorAll('[data-member-branch]').forEach(
    (el) =>
      (el.onchange = async () => {
        try {
          await call(base + '/members', {
            method: 'PATCH',
            body: JSON.stringify({
              user: el.dataset.memberBranch,
              role: root.querySelector(`[data-member-role="${el.dataset.memberBranch}"]`).value,
              branch: el.value,
            }),
          });
          error('Branch updated. Existing sessions for this person were revoked.');
        } catch (e) {
          error(e.message);
        }
      }),
  );
  root.querySelectorAll('[data-remove-member]').forEach(
    (el) =>
      (el.onclick = async () => {
        if (el.dataset.confirm !== 'yes') {
          el.dataset.confirm = 'yes';
          el.textContent = 'Confirm removal';
          return;
        }
        try {
          await call(base + '/members', {
            method: 'PATCH',
            body: JSON.stringify({ user: el.dataset.removeMember, remove: true }),
          });
          await mountMembers(root, base, roles);
        } catch (e) {
          error(e.message);
        }
      }),
  );
  root.querySelector('[data-add-member]').onclick = () => {
    const dialog = document.createElement('dialog');
    dialog.className = 'account-dialog';
    dialog.innerHTML = `<form><h2>Add a person</h2><label>Account<select name="mode"><option value="new">Create new account</option><option value="existing">Assign an existing account</option></select></label><label data-new>Name<input name="name" required maxlength="120" autocomplete="off"></label><label>Email<input type="email" name="email" required maxlength="320" autocomplete="off"></label><label data-new>Initial password<input type="password" name="password" required minlength="12" maxlength="128" autocomplete="new-password"></label><label>Branch (optional)<input name="branch" maxlength="120" placeholder="e.g. Surat"></label><label>Client role<select name="role">${roles.map((r) => `<option value="${r.id}" ${r.id === 'viewer' ? 'selected' : ''}>${esc(r.name)}</option>`).join('')}</select></label><p>This creates client access only. Share the initial password privately; the person can change it after signing in.</p><p role="alert"></p><footer><button type="button">Cancel</button><button type="submit">Add person</button></footer></form>`;
    document.body.append(dialog);
    dialog.querySelector('button[type="button"]').onclick = () => dialog.close();
    dialog.onclose = () => dialog.remove();
    dialog.querySelector('[name="mode"]').onchange = (e) =>
      dialog.querySelectorAll('[data-new]').forEach((label) => {
        label.hidden = e.target.value === 'existing';
        label.querySelector('input').required = !label.hidden;
      });
    dialog.querySelector('form').onsubmit = async (e) => {
      e.preventDefault();
      const fields = Object.fromEntries(new FormData(e.target)),
        button = e.target.querySelector('[type="submit"]');
      button.disabled = true;
      try {
        await call(base + '/members', {
          method: 'POST',
          body: JSON.stringify({ ...fields, existing: fields.mode === 'existing' }),
        });
        dialog.close();
        await mountMembers(root, base, roles);
      } catch (err) {
        dialog.querySelector('[role="alert"]').textContent = err.message;
        button.disabled = false;
      }
    };
    dialog.showModal();
  };
}
