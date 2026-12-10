import { qrSvg } from './qr.js';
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
/**
 * Signs the person in. An exported app passes its branding (name, colour, logo, tagline and
 * sign-in message), so the sign-in page looks like the client's own software.
 */
export async function ensureAuthenticated(brand = null) {
  const response = await fetch('/api/auth/state'),
    state = await response.json();
  if (state.user) {
    currentUser = state.user;
    csrf = state.csrf;
    return currentUser;
  }
  const setup = state.setupRequired;
  const logo =
    brand && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(brand.logo || '')
      ? `<img class="auth-logo" src="${brand.logo}" alt="${escape(brand.name)} logo">`
      : '';
  const intro = brand
    ? `<section class="auth-intro">${logo || `<div class="auth-wordmark">${escape(brand.name)}</div>`}${logo ? `<div class="auth-brand-name">${escape(brand.name)}</div>` : ''}<h1>${escape(brand.tagline || 'Welcome back.')}</h1><p>${escape(brand.loginMessage || 'Sign in with the account your administrator gave you.')}</p><small>Private workspace · ${escape(brand.name)}</small></section>`
    : '<section class="auth-intro"><div class="auth-wordmark">forma<span>.</span></div><h1>Your business.<br>Your process.<br>Your software.</h1><p>One place to build and run the way your team works.</p><small>Private workspace · No external account required</small></section>';
  document.body.innerHTML = `<main class="auth-shell${brand ? ' branded' : ''}" ${brand && /^#[0-9a-f]{6}$/i.test(brand.primary || '') ? `style="--auth-brand:${brand.primary}"` : ''}>${intro}<section class="auth-form-panel"><div><small class="eyebrow">${setup ? (brand ? 'FIRST-TIME SETUP' : 'WELCOME TO YOUR STUDIO') : 'YOUR WORKSPACE AWAITS'}</small><h2>${setup ? (brand ? 'Create the administrator account' : 'Create your owner account') : 'Welcome back.'}</h2><p>${setup ? 'Set up the first account. Existing apps and records will stay intact.' : 'Sign in to access your assigned client workspaces.'}</p><form id="sign-in">${setup && state.setupCode ? '<label>Setup code<input name="setupCode" autocomplete="off" required maxlength="40" placeholder="From the server log"><small>Shown in the server log when this new installation started.</small></label>' : ''}${setup ? '<label>Your name<input name="name" autocomplete="name" required maxlength="120"></label>' : ''}<label>Email<input type="email" name="email" autocomplete="username" required maxlength="320"></label><label>Password<input type="password" name="password" autocomplete="${setup ? 'new-password' : 'current-password'}" required minlength="${setup ? 12 : 1}" maxlength="128"></label>${setup ? '<label>Confirm password<input type="password" name="confirm" autocomplete="new-password" required minlength="12" maxlength="128"></label><small>Use at least 12 characters. No default password is created.</small>' : ''}<label data-code-field hidden>Code from your authenticator app<input name="code" autocomplete="one-time-code" maxlength="20" placeholder="123456 or a recovery code"></label><div class="auth-error" role="alert" hidden></div><button type="submit">${setup ? 'Create account & open workspace' : 'Sign in'} →</button></form></div></section></main>`;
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
      if (data.mfaRequired) {
        // Two-step sign-in: the password was right; now the code is needed.
        const field = e.target.querySelector('[data-code-field]');
        field.hidden = false;
        field.querySelector('input').required = true;
        field.querySelector('input').focus();
        error.textContent = 'Enter the 6-digit code from your authenticator app.';
        error.classList.add('auth-info');
        error.hidden = false;
        button.disabled = false;
        return;
      }
      location.reload();
    } catch (err) {
      error.textContent = err.message;
      error.classList.remove('auth-info');
      error.hidden = false;
      button.disabled = false;
    }
  };
  return new Promise(() => {});
}
export function sessionControls(parent) {
  const row = document.createElement('div');
  row.className = 'session-controls';
  row.innerHTML = `<span>Signed in as <strong>${escape(currentUser.name)}</strong></span><button type="button" data-mfa>Two-step sign-in: ${currentUser.mfa ? 'on' : 'off'}</button><button type="button" data-password>Change password</button><button type="button" data-signout>Sign out</button>`;
  row.querySelector('[data-signout]').onclick = signOut;
  row.querySelector('[data-mfa]').onclick = () => twoStepDialog();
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

const showCodes = (codes) =>
  `<p><strong>Save these recovery codes now.</strong> Each one works once if your phone is lost. They are not shown again.</p><ol class="recovery-codes">${codes.map((c) => `<li><code>${escape(c)}</code></li>`).join('')}</ol><button type="button" data-download-codes>Download as a text file</button>`;
function wireCodes(dialog, codes) {
  dialog.querySelector('[data-download-codes]').onclick = () => {
    const link = document.createElement('a');
    link.href = 'data:text/plain;charset=utf-8,' + encodeURIComponent(codes.join('\n') + '\n');
    link.download = 'recovery-codes.txt';
    link.click();
  };
}
/** Turns two-step sign-in on (scan a QR code) or off, and renews recovery codes. */
function twoStepDialog() {
  const dialog = document.createElement('dialog');
  dialog.className = 'account-dialog mfa-dialog';
  document.body.append(dialog);
  dialog.onclose = () => dialog.remove();
  const post = async (action, data) => {
    const r = await authFetch('/api/auth/mfa/' + action, {
        method: 'POST',
        body: JSON.stringify(data),
      }),
      result = await r.json();
    if (!r.ok) throw new Error(result.error);
    return result;
  };
  const fail = (error) => (dialog.querySelector('[role="alert"]').textContent = error.message);
  const done = (codes, title) => {
    dialog.innerHTML = `<form method="dialog"><h2>${title}</h2>${showCodes(codes)}<footer><button type="submit">Done</button></footer></form>`;
    wireCodes(dialog, codes);
    dialog.querySelector('form').onsubmit = () => location.reload();
  };
  if (!currentUser.mfa) {
    dialog.innerHTML = '<form><h2>Two-step sign-in</h2><p>Loading…</p></form>';
    dialog.showModal();
    post('setup', {})
      .then(({ secret, uri }) => {
        dialog.innerHTML = `<form><h2>Turn on two-step sign-in</h2><p>Sign-in will also ask for a code from an app on your phone, such as Google Authenticator or Microsoft Authenticator.</p><ol class="mfa-steps"><li>In the app, add an account and scan this code:<div class="mfa-qr">${qrSvg(uri, 180)}</div><small>Cannot scan? Enter this key: <code>${escape(secret.match(/.{1,4}/g).join(' '))}</code></small></li><li><label>Then type the 6-digit code it shows<input name="code" inputmode="numeric" autocomplete="one-time-code" required maxlength="6" pattern="\\d{6}"></label></li><li><label>And your password<input type="password" name="password" autocomplete="current-password" required></label></li></ol><p role="alert"></p><footer><button type="button" data-cancel>Cancel</button><button type="submit">Turn on</button></footer></form>`;
        dialog.querySelector('[data-cancel]').onclick = () => dialog.close();
        dialog.querySelector('form').onsubmit = async (e) => {
          e.preventDefault();
          try {
            const result = await post('enable', Object.fromEntries(new FormData(e.target)));
            done(result.recoveryCodes, 'Two-step sign-in is on');
          } catch (error) {
            fail(error);
          }
        };
      })
      .catch((error) => {
        dialog.innerHTML = `<form method="dialog"><h2>Two-step sign-in</h2><p role="alert">${escape(error.message)}</p><footer><button>Close</button></footer></form>`;
      });
    return;
  }
  dialog.innerHTML = `<form><h2>Two-step sign-in is on</h2><p>To change it, confirm with your password and a code from your app (or a recovery code).</p><label>Password<input type="password" name="password" autocomplete="current-password" required></label><label>Code<input name="code" autocomplete="one-time-code" required maxlength="20"></label><p role="alert"></p><footer><button type="button" data-cancel>Cancel</button><button type="submit" data-action="recovery">New recovery codes</button><button type="submit" data-action="disable">Turn off</button></footer></form>`;
  dialog.querySelector('[data-cancel]').onclick = () => dialog.close();
  dialog.querySelector('form').onsubmit = async (e) => {
    e.preventDefault();
    const action = e.submitter?.dataset.action || 'recovery';
    try {
      const result = await post(action, Object.fromEntries(new FormData(e.target)));
      if (action === 'disable') location.reload();
      else done(result.recoveryCodes, 'New recovery codes');
    } catch (error) {
      fail(error);
    }
  };
  dialog.showModal();
}
