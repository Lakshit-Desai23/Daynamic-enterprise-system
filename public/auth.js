export let currentUser = null;
let csrf = '';
const escape = (v) =>
  String(v ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
export function authFetch(url, options = {}) {
  return fetch(url, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(csrf ? { 'X-CSRF-Token': csrf } : {}),
      ...options.headers,
    },
  });
}
export async function signOut() {
  await authFetch('/api/auth/logout', { method: 'POST', body: '{}' });
  location.reload();
}
export async function ensureAuthenticated() {
  const response = await fetch('/api/auth/state'),
    state = await response.json();
  if (state.user) {
    currentUser = state.user;
    csrf = state.csrf;
    return currentUser;
  }
  const setup = state.setupRequired;
  document.body.innerHTML = `<main class="auth-shell"><section class="auth-intro"><div class="auth-wordmark">forma<span>.</span></div><h1>Your business.<br>Your process.<br>Your software.</h1><p>One place to build and run the way your team works.</p><small>Private local workspace · No external account required</small></section><section class="auth-form-panel"><div><small class="eyebrow">${setup ? 'WELCOME TO YOUR STUDIO' : 'YOUR WORKSPACE AWAITS'}</small><h2>${setup ? 'Create your owner account' : 'Welcome back.'}</h2><p>${setup ? 'Set up the first account. Existing apps and records will stay intact.' : 'Sign in to access your assigned client workspaces.'}</p><form id="sign-in">${setup ? '<label>Your name<input name="name" autocomplete="name" required maxlength="120"></label>' : ''}<label>Email<input type="email" name="email" autocomplete="username" required maxlength="320"></label><label>Password<input type="password" name="password" autocomplete="${setup ? 'new-password' : 'current-password'}" required minlength="${setup ? 12 : 1}" maxlength="128"></label>${setup ? '<label>Confirm password<input type="password" name="confirm" autocomplete="new-password" required minlength="12" maxlength="128"></label><small>Use at least 12 characters. No default password is created.</small>' : ''}<div class="auth-error" role="alert" hidden></div><button type="submit">${setup ? 'Create account & open workspace' : 'Sign in'} →</button></form></div></section></main>`;
  document.querySelector('#sign-in').onsubmit = async (e) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.target)),
      button = e.target.querySelector('button'),
      error = e.target.querySelector('.auth-error');
    button.disabled = true;
    error.hidden = true;
    try {
      if (setup && f.password !== f.confirm) throw new Error('Passwords do not match.');
      const r = await fetch('/api/auth/' + (setup ? 'setup' : 'login'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(f),
        }),
        data = await r.json();
      if (!r.ok) throw new Error(data.error);
      location.reload();
    } catch (err) {
      error.textContent = err.message;
      error.hidden = false;
      button.disabled = false;
    }
  };
  return new Promise(() => {});
}
export function sessionControls(parent) {
  const row = document.createElement('div');
  row.className = 'session-controls';
  row.innerHTML = `<span>Signed in as <strong>${escape(currentUser.name)}</strong></span><button type="button" data-password>Change password</button><button type="button" data-signout>Sign out</button>`;
  row.querySelector('[data-signout]').onclick = signOut;
  row.querySelector('[data-password]').onclick = () => {
    const dialog = document.createElement('dialog');
    dialog.className = 'account-dialog';
    dialog.innerHTML =
      '<form><h2>Change password</h2><label>Current password<input type="password" name="current" autocomplete="current-password" required></label><label>New password<input type="password" name="password" autocomplete="new-password" required minlength="12" maxlength="128"></label><label>Confirm new password<input type="password" name="confirm" autocomplete="new-password" required minlength="12" maxlength="128"></label><p role="alert"></p><footer><button type="button">Cancel</button><button type="submit">Update password</button></footer></form>';
    document.body.append(dialog);
    dialog.querySelector('button').onclick = () => dialog.close();
    dialog.onclose = () => dialog.remove();
    dialog.querySelector('form').onsubmit = async (e) => {
      e.preventDefault();
      const data = Object.fromEntries(new FormData(e.target));
      try {
        if (data.password !== data.confirm) throw new Error('Passwords do not match.');
        const r = await authFetch('/api/auth/password', {
            method: 'POST',
            body: JSON.stringify(data),
          }),
          result = await r.json();
        if (!r.ok) throw new Error(result.error);
        location.reload();
      } catch (error) {
        dialog.querySelector('[role="alert"]').textContent = error.message;
      }
    };
    dialog.showModal();
  };
  parent.append(row);
}
