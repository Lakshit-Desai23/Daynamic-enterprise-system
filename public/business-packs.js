import { esc, request } from './runtime.js';
export async function mountBusinessPacks(root, d, install, created) {
  const drafts = await request('/api/apps?scope=pack-editors');
  let catalog = await request('/api/packs');
  let pack = catalog.find((p) => p.id === d.packSource?.id) ||
      catalog[0] || {
        id: '',
        name: 'New pack',
        description: 'Build a workspace, add modules and save it as a reusable pack.',
        limits: '',
        modules: [],
      },
    chosen = new Set(pack.modules.map((m) => m.id)),
    preview = null,
    busy = false,
    notice = '';
  const closure = () => {
    const selected = new Set();
    const add = (id) => {
      if (selected.has(id)) return;
      selected.add(id);
      pack.modules.find((m) => m.id === id).requires.forEach(add);
    };
    chosen.forEach(add);
    return [...selected];
  };
  const invalidate = () => {
    preview = null;
    root.querySelector('[data-pack-preview]').innerHTML = '';
  };
  const selection = () => ({
    pack: pack.id,
    modules: [...chosen],
    namespace: root.querySelector('[name="namespace"]').value.trim(),
    revision: d.revision,
  });
  function render() {
    const selected = closure();
    root.innerHTML = `<section class="panel pack-panel"><h2>Your editable pack library</h2><p class="muted">Edit a pack in its own workspace, change modules, models, fields and workflows, then save it back here. Installed client workspaces keep their current definitions.</p><div class="heading-actions"><button class="primary" data-new-pack>Create business pack</button><button class="button" data-save-pack>Save this workspace as a pack</button><button class="button" data-edit-pack ${pack.id ? '' : 'disabled'}>Edit selected pack</button><button class="button" data-delete-pack ${pack.id ? '' : 'disabled'}>Delete business pack</button></div><p class="feature-error" data-library-error role="alert"></p><p class="muted" data-library-notice role="status">${esc(notice)}</p></section><details class="panel pack-panel"><summary>Saved pack drafts (${drafts.length})</summary><p class="muted">Earlier editor drafts are kept here. They are separate from client projects.</p><label>Resume an earlier draft<select data-resume-draft><option value="">Choose a draft…</option>${drafts.map((draft) => `<option value="${draft.id}">${esc(draft.name)} · revision ${draft.revision} · ${esc(draft.id.slice(0, 8))}</option>`).join('')}</select></label><button class="button" data-fresh-draft ${pack.id ? '' : 'disabled'}>Start a new draft from the latest template</button></details><div class="pack-picker">${catalog.map((p) => `<button class="pack-choice ${p.id === pack.id ? 'active' : ''}" data-pack="${p.id}"><strong>${esc(p.name)}</strong><span>${p.modules.length} modules · ${p.modules.reduce((n, m) => n + m.models.length, 0)} models</span></button>`).join('')}</div><section class="panel pack-panel"><div class="section-top"><h2>${esc(pack.name)} business modules</h2><span class="badge green">${selected.length} modules selected</span></div><p class="muted">${esc(pack.description)}</p><div class="pack-modules">${pack.modules.map((m) => `<label class="pack-module"><input type="checkbox" data-module="${m.id}" ${chosen.has(m.id) ? 'checked' : ''}><span><strong>${esc(m.name)}</strong><small>${esc(m.description)}</small><small>${m.models.length} models · ${m.workflows} workflows${m.requires.length ? ' · Requires ' + m.requires.map((id) => esc(pack.modules.find((m) => m.id === id).name)).join(', ') : ''}</small>${!chosen.has(m.id) && selected.includes(m.id) ? '<b>Included automatically as a dependency</b>' : ''}<details><summary>Included records</summary>${m.models.map((m) => esc(m.name)).join(' · ')}</details></span></label>`).join('')}</div><div class="info-box"><p>${esc(pack.limits)}</p></div><div class="pack-options"><label>Optional namespace<input name="namespace" maxlength="12" pattern="[a-z][a-z0-9_]{0,11}" placeholder="e.g. branch"><small>Use a prefix to keep these models separate from existing models.</small></label><label>New workspace name<input name="workspace_name" maxlength="120" placeholder="e.g. Brightpath ${esc(pack.name)}"></label></div><div class="heading-actions"><button class="primary" data-preview ${chosen.size ? '' : 'disabled'}>Preview adding to this workspace</button><button class="button" data-create ${chosen.size ? '' : 'disabled'}>Create a separate workspace</button></div><p class="feature-error" role="alert" data-error></p><div data-pack-preview></div></section><section class="panel pack-panel"><h2>Installed packs</h2>${d.businessPacks?.length ? d.businessPacks.map((p) => `<p><strong>${esc(p.id.toUpperCase())}</strong> · v${esc(p.version)} · ${p.modules.map(esc).join(', ')}${p.namespace ? ' · Prefix ' + esc(p.namespace) : ''}</p>`).join('') : '<p class="muted">No packs installed. Existing custom models remain available.</p>'}</section>`;
    root.querySelector('[data-resume-draft]').onchange = async (e) => {
      if (!e.target.value) return;
      try {
        await created(drafts.find((draft) => draft.id === e.target.value));
      } catch (error) {
        root.querySelector('[data-library-error]').textContent = error.message;
      }
    };
    const libraryError = (e) =>
      (root.querySelector('[data-library-error]').textContent = e.message);
    root.querySelector('[data-new-pack]').onclick = () => {
      const el = document.createElement('dialog');
      el.className = 'feature-dialog';
      el.innerHTML = `<form><header><h2>Create business pack</h2></header><div class="dialog-body"><label>Pack name<input name="name" required maxlength="120" placeholder="e.g. Construction management"></label><label>Description<textarea name="description" maxlength="1000" placeholder="What should this pack help your clients manage?"></textarea></label><label>Start from<select name="from"><option value="">Blank pack — build your own</option>${catalog.map((p) => `<option value="${p.id}">Copy ${esc(p.name)}</option>`).join('')}</select></label><p class="muted">Opens a separate pack editor. Add models, group them into modules and configure workflows, then use Save pack. Client projects are kept separate.</p></div><p class="feature-error" role="alert"></p><footer><button type="button" data-close>Cancel</button><button type="submit">Create pack</button></footer></form>`;
      document.body.append(el);
      el.onclose = () => el.remove();
      el.querySelector('[data-close]').onclick = () => el.close();
      el.querySelector('form').onsubmit = async (e) => {
        e.preventDefault();
        const button = el.querySelector('[type="submit"]');
        button.disabled = true;
        try {
          const f = new FormData(e.target),
            next = await request('/api/packs/create', {
              method: 'POST',
              body: JSON.stringify({
                name: f.get('name').trim(),
                description: f.get('description'),
                from: f.get('from'),
              }),
            });
          el.close();
          await created(next);
        } catch (error) {
          el.querySelector('[role="alert"]').textContent = error.message;
        } finally {
          button.disabled = false;
        }
      };
      el.showModal();
    };

    root.querySelector('[data-fresh-draft]').onclick = async () => {
      try {
        const next = await request('/api/packs/' + pack.id + '/edit', {
          method: 'POST',
          body: JSON.stringify({ fresh: true }),
        });
        await created(next);
      } catch (e) {
        libraryError(e);
      }
    };
    root.querySelector('[data-edit-pack]').onclick = async () => {
      try {
        const next = await request('/api/packs/' + pack.id + '/edit', {
          method: 'POST',
          body: '{}',
        });
        await created(next);
      } catch (e) {
        libraryError(e);
      }
    };
    root.querySelector('[data-save-pack]').onclick = () => {
      const el = document.createElement('dialog');
      el.className = 'feature-dialog';
      const source = catalog.find((p) => p.id === d.packSource?.id);
      el.innerHTML = `<form><header><h2>Save a reusable business pack</h2></header><div class="dialog-body"><label>Pack name<input name="name" required maxlength="120" value="${esc(source?.name || d.name.replace(/ — pack editor$/, ''))}"></label><label>Description<textarea name="description" maxlength="1000">${esc(source?.description || d.description)}</textarea></label><label>Save target<select name="target"><option value="">Create a new pack</option>${catalog.map((p) => `<option value="${p.id}" ${source?.id === p.id ? 'selected' : ''}>Update ${esc(p.name)}</option>`).join('')}</select></label><p class="muted">Saves modules, models, fields, layouts, permissions, safeguards, workflows and automation definitions. Records, accounts and connector secrets are excluded. Updates affect future installations.</p></div><p role="alert" class="feature-error"></p><footer><button type="button" data-close>Cancel</button><button type="submit">Save pack</button></footer></form>`;
      document.body.append(el);
      el.onclose = () => el.remove();
      el.querySelector('[data-close]').onclick = () => el.close();
      el.querySelector('form').onsubmit = async (e) => {
        e.preventDefault();
        const button = el.querySelector('[type="submit"]');
        button.disabled = true;
        try {
          const f = new FormData(e.target),
            id = f.get('target'),
            target = catalog.find((p) => p.id === id),
            result = await request('/api/packs' + (id ? '/' + id : ''), {
              method: id ? 'PUT' : 'POST',
              body: JSON.stringify({
                app: d.id,
                appRevision: d.revision,
                name: f.get('name').trim(),
                description: f.get('description'),
                revision: id === d.packSource?.id ? d.packSource.revision : target?.revision,
              }),
            });
          el.close();
          await created(result.definition);
        } catch (e) {
          el.querySelector('[role="alert"]').textContent = e.message;
        } finally {
          button.disabled = false;
        }
      };
      el.showModal();
    };
    root.querySelector('[data-delete-pack]').onclick = async (e) => {
      if (e.target.dataset.confirm !== 'yes') {
        e.target.dataset.confirm = 'yes';
        e.target.textContent = 'Confirm removing ' + pack.name + ' from library';
        return;
      }
      try {
        await request('/api/packs/' + pack.id, {
          method: 'DELETE',
          body: JSON.stringify({ revision: pack.revision }),
        });
        catalog = await request('/api/packs');
        pack = catalog[0] || {
          id: '',
          name: 'New pack',
          description: 'Create modules and save this workspace as a pack.',
          limits: '',
          modules: [],
        };
        chosen = new Set(pack.modules.map((m) => m.id));
        preview = null;
        notice = 'Business pack removed. Client projects and saved drafts were kept.';
        render();
      } catch (e) {
        libraryError(e);
      }
    };
    root.querySelectorAll('[data-pack]').forEach(
      (b) =>
        (b.onclick = () => {
          pack = catalog.find((p) => p.id === b.dataset.pack);
          chosen = new Set(pack.modules.map((m) => m.id));
          preview = null;
          render();
        }),
    );
    root.querySelectorAll('[data-module]').forEach(
      (b) =>
        (b.onchange = () => {
          const namespace = root.querySelector('[name="namespace"]').value,
            name = root.querySelector('[name="workspace_name"]').value;
          b.checked ? chosen.add(b.dataset.module) : chosen.delete(b.dataset.module);
          preview = null;
          render();
          root.querySelector('[name="namespace"]').value = namespace;
          root.querySelector('[name="workspace_name"]').value = name;
        }),
    );
    root.querySelector('[name="namespace"]').oninput = invalidate;
    const run = (fn) => async () => {
      if (busy) return;
      busy = true;
      root.querySelector('[data-error]').textContent = '';
      try {
        await fn();
      } catch (e) {
        root.querySelector('[data-error]').textContent = e.message;
      } finally {
        busy = false;
      }
    };
    root.querySelector('[data-preview]').onclick = run(async () => {
      preview = await request(`/api/apps/${d.id}/pack-preview`, {
        method: 'POST',
        body: JSON.stringify(selection()),
      });
      const area = root.querySelector('[data-pack-preview]');
      area.innerHTML = `<section class="pack-review"><h3>${preview.conflicts.length ? 'Resolve conflicts before adding modules' : 'Review the module changes'}</h3><p>Dependencies: ${preview.modules.map(esc).join(', ')}. Existing field rules, workflows and role permissions are preserved.</p>${preview.conflicts.length ? `<ul class="feature-error">${preview.conflicts.map((s) => `<li>${esc(s)}</li>`).join('')}</ul><p>Choose a namespace to install separate models, or reconcile the existing definitions first.</p>` : ''}<details open><summary>${preview.changes.length} additions</summary><ul>${preview.changes.map((s) => `<li>${esc(s)}</li>`).join('') || '<li>These module definitions are already present.</li>'}</ul></details>${preview.definition && preview.changes.length ? '<button class="primary" data-install>Apply reviewed additions</button>' : ''}</section>`;
      area.querySelector('[data-install]')?.addEventListener(
        'click',
        run(async () => {
          await install(preview.definition);
        }),
      );
    });
    root.querySelector('[data-create]').onclick = run(async () => {
      const name = root.querySelector('[name="workspace_name"]').value.trim();
      if (!name) throw new Error('Enter a name for the new workspace.');
      const s = selection(),
        next = await request('/api/apps', {
          method: 'POST',
          body: JSON.stringify({
            name,
            template: s.pack,
            modules: s.modules,
            namespace: s.namespace,
          }),
        });
      await created(next);
    });
  }
  render();
}
