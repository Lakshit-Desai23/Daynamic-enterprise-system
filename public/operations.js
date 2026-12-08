import { request, esc } from './runtime.js';
import { authFetch } from './auth.js';
export { mountReports } from './reports.js';
export async function mountVersions(root, d, base, pending, onApply) {
  const [versions, releases] = await Promise.all([
    request(base + '/versions'),
    request(base + '/releases'),
  ]);
  root.innerHTML = `<div class="section-top"><div><h2>Definition history & releases</h2><p class="muted">Every saved revision is preserved. Restoring creates a new revision.</p></div><button class="button" data-database-backup>Download database backup</button></div><div class="version-columns"><section><h3>Saved definitions</h3>${versions.map((v) => `<div class="version-row"><span><strong>Revision ${v.revision}</strong><small>${esc(new Date(v.at).toLocaleString())}</small></span><button class="text-button" data-restore-version="${v.revision}" ${v.revision === d.revision ? 'disabled' : ''}>Review restore</button></div>`).join('')}</section><section><h3>Immutable app releases</h3>${releases.map((r) => `<div class="version-row"><span><strong>Revision ${r.revision} · ${r.models.length} models</strong><small>${esc(r.hash.slice(0, 18))}… · ${esc(new Date(r.at).toLocaleDateString())}</small></span><button class="text-button" data-release="${r.id}">Download</button></div>`).join('') || '<p class="muted">Build an app to save its release archive.</p>'}</section></div><section class="daily-backups" data-daily-backups aria-live="polite"></section><div class="migration-workspace"><div class="section-top"><div><h3>Schema migration workspace</h3><p class="muted">Preview first. Apply only after reviewing the affected records. A database backup is created automatically.</p></div><label class="button">Import definition<input type="file" accept=".json,application/json" data-definition-file hidden></label></div><div data-migration></div></div><p class="migration-message" role="status"></p>`;
  const message = (text) => (root.querySelector('.migration-message').textContent = text);
  const download = (blob, name) => {
    const a = document.createElement('a'),
      url = URL.createObjectURL(blob);
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  root.querySelector('[data-database-backup]').onclick = async () => {
    try {
      const r = await authFetch('/api/backup', { method: 'POST', body: '{}' });
      if (!r.ok) throw new Error((await r.json()).error);
      download(await r.blob(), 'forma-studio-backup.sqlite');
      message(
        'Database backup downloaded. Keep it private: it includes all local clients and account password hashes.',
      );
    } catch (e) {
      message(e.message);
    }
  };
  const showBackups = async (run = false) => {
    const box = root.querySelector('[data-daily-backups]');
    try {
      const status = await request('/api/backups', run ? { method: 'POST', body: '{}' } : {});
      const latest = status.files[0],
        size = (bytes) =>
          bytes > 1e6 ? (bytes / 1e6).toFixed(1) + ' MB' : Math.ceil(bytes / 1000) + ' KB';
      box.innerHTML = `<div class="section-top"><div><h3>Automatic daily backups</h3><p class="muted">${
        status.enabled
          ? `One checked copy of the whole studio each day, the newest ${status.keep} kept. It runs a minute after the server starts and again when the date changes.`
          : 'Turned off for this server (FORMA_AUTO_BACKUP=off). You can still back up now.'
      }</p></div><button class="button" data-backup-now ${status.running ? 'disabled' : ''}>Back up now</button></div>${
        status.lastError
          ? `<p class="backup-error" role="alert">The last backup failed: ${esc(status.lastError.message)}</p>`
          : ''
      }<p><strong>${latest ? 'Latest: ' + esc(new Date(latest.at).toLocaleString()) : 'No daily backup yet.'}</strong> · ${status.files.length} kept in <code>${esc(status.directory)}</code></p>${
        status.files.length
          ? `<ul class="backup-list">${status.files.map((f) => `<li><span>${esc(f.day)}</span><small>${size(f.bytes)}</small></li>`).join('')}</ul>`
          : ''
      }<p class="muted">To restore one: stop the server, then run <code>npm run restore -- "${esc(status.directory)}${status.directory.includes('\\') ? '\\' : '/'}${esc(latest?.name || 'forma-daily-YYYY-MM-DD.sqlite')}" --apply</code>. Keep a copy of <code>connector-vault.key</code> as well; the backups do not include it.</p>`;
      box.querySelector('[data-backup-now]').onclick = async (e) => {
        e.target.disabled = true;
        e.target.textContent = 'Backing up…';
        await showBackups(true);
        message('Today’s backup is saved and checked.');
      };
    } catch (e) {
      box.innerHTML = '';
      message(e.message);
    }
  };
  showBackups();
  root.querySelectorAll('[data-release]').forEach(
    (b) =>
      (b.onclick = async () => {
        try {
          const r = await authFetch(base + '/releases/' + b.dataset.release);
          if (!r.ok) throw new Error((await r.json()).error);
          download(await r.blob(), 'forma-release.zip');
        } catch (e) {
          message(e.message);
        }
      }),
  );
  root.querySelectorAll('[data-restore-version]').forEach(
    (b) =>
      (b.onclick = async () => {
        try {
          const next = await request(base + '/versions/' + b.dataset.restoreVersion);
          next.revision = d.revision;
          draft(next);
        } catch (e) {
          message(e.message);
        }
      }),
  );
  root.querySelector('[data-definition-file]').onchange = async (e) => {
    try {
      const file = e.target.files[0];
      if (!file) return;
      if (file.size > 1000000) throw new Error('Definition file is too large.');
      const next = JSON.parse(await file.text());
      next.id = d.id;
      next.revision = d.revision;
      draft(next);
    } catch (e) {
      message(e.message);
    }
  };
  function draft(next) {
    const area = root.querySelector('[data-migration]'),
      fields = next.models
        .flatMap((m) => m.fields.map((f) => ({ m, f })))
        .filter(
          ({ m, f }) =>
            !d.models.find((old) => old.id === m.id)?.fields.some((old) => old.id === f.id) ||
            f.required,
        );
    area.innerHTML = `<form class="migration-form"><h3>Target: ${esc(next.name)} · new revision ${d.revision + 1}</h3><p class="muted">Optional defaults fill empty values only. Existing nonempty values are preserved. Type conversion requires a dedicated migration.</p><div class="migration-defaults">${fields.map(({ m, f }) => `<label>${esc(m.name)} / ${esc(f.name)} <small>${f.type}</small><input data-default-model="${m.id}" data-default-field="${f.id}" data-default-type="${f.type}" placeholder="Leave blank to preserve empty values"></label>`).join('')}</div><label class="check-label"><input name="allowRemoval" type="checkbox">Allow the reviewed removal of fields, models, and their data</label><button type="submit" class="primary">Preview migration</button></form><div class="migration-preview" role="status"></div>`;
    const form = area.querySelector('form'),
      preview = area.querySelector('.migration-preview');
    let approved;
    form.oninput = () => {
      approved = null;
      preview.innerHTML = '';
    };
    form.onsubmit = async (e) => {
      e.preventDefault();
      try {
        const defaults = {};
        form.querySelectorAll('[data-default-field]').forEach((input) => {
          if (input.value === '') return;
          const type = input.dataset.defaultType;
          let value = input.value;
          if (['number', 'currency'].includes(type)) value = Number(value);
          if (type === 'boolean') {
            if (!['true', 'false'].includes(value))
              throw new Error('Boolean defaults must be true or false.');
            value = value === 'true';
          }
          (defaults[input.dataset.defaultModel] ??= {})[input.dataset.defaultField] = value;
        });
        approved = {
          definition: next,
          revision: d.revision,
          defaults,
          allowRemoval: form.elements.allowRemoval.checked,
        };
        const p = await request(base + '/migration-preview', {
          method: 'POST',
          body: JSON.stringify(approved),
        });
        approved.token = p.token;
        preview.innerHTML = `<h3>Preview passed</h3><p>${p.updated} records updated · ${p.removed} records removed · Revision ${p.nextRevision}</p><ul>${[...p.changes, ...p.removals].map((s) => `<li>${esc(s)}</li>`).join('') || '<li>Definition settings will be restored.</li>'}</ul><button class="button" data-download-migration>Download defaults plan</button> <button class="primary" data-apply-migration>Back up & apply migration</button>`;
        preview.querySelector('[data-download-migration]').onclick = () =>
          download(
            new Blob([JSON.stringify(approved, null, 2)], { type: 'application/json' }),
            'migration-defaults-plan.json',
          );
        preview.querySelector('[data-apply-migration]').onclick = async () => {
          try {
            const result = await request(base + '/migration-apply', {
              method: 'POST',
              body: JSON.stringify(approved),
            });
            await onApply(result.definition);
          } catch (error) {
            preview.textContent = error.message;
          }
        };
      } catch (error) {
        preview.textContent = error.message;
      }
    };
  }
  if (pending) draft(pending);
  else
    root.querySelector('[data-migration]').innerHTML =
      '<p class="muted">Choose a saved revision to restore, import a definition, or return here after a model change requires migration.</p>';
}
