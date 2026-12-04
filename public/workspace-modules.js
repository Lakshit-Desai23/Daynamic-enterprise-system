import { esc, request } from './runtime.js';
const slug = (s) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^[^a-z]+/, '')
    .slice(0, 40) || 'module';
export async function mountWorkspaceModules(root, d, save, refresh, apply, open) {
  const modules = await request(`/api/apps/${d.id}/modules`),
    byModel = (id) => d.models.find((m) => m.id === id);
  root.innerHTML = `<div class="heading-actions"><button class="primary" data-new-module>Add module</button></div><p class="muted">Modules group editable records and their workflows. You can change membership and dependencies, remove only the group, or review removal of its models and data.</p><div class="pack-modules">${modules
    .map(
      (m) =>
        `<article class="panel pack-panel"><h2>${esc(m.name)}</h2><p class="muted">${esc(m.description)}</p><p>${m.models.length} models · ${d.workflows.filter((w) => m.models.includes(w.model)).length} workflows</p><div class="heading-actions"><button class="button" data-edit-module="${m.id}">Edit module</button><button class="button" data-remove-module="${m.id}">Remove module</button></div><h3>Editable models</h3>${m.models.map((id) => `<button class="text-button" data-open-model="${id}">${esc(byModel(id).name)}</button>`).join(' ') || '<p class="muted">No models selected. Add records in Data models, then include them here.</p>'}<h3>Editable workflows</h3>${
          d.workflows
            .filter((w) => m.models.includes(w.model))
            .map(
              (w) =>
                `<button class="text-button" data-open-workflow="${w.id}">${esc(w.name)}</button>`,
            )
            .join(' ') || '<p class="muted">Create workflows from the Workflows screen.</p>'
        }${m.requires.length ? `<p>Requires: ${m.requires.map((id) => esc(modules.find((m) => m.id === id).name)).join(', ')}</p>` : ''}</article>`,
    )
    .join('')}</div><section class="panel pack-panel"><h2>Ungrouped models</h2>${
    d.models
      .filter((m) => !modules.some((group) => group.models.includes(m.id)))
      .map((m) => `<button class="text-button" data-open-model="${m.id}">${esc(m.name)}</button>`)
      .join(' ') || '<p class="muted">All models belong to a module.</p>'
  }</section>`;
  root
    .querySelectorAll('[data-open-model]')
    .forEach((b) => (b.onclick = () => open('models', b.dataset.openModel)));
  root
    .querySelectorAll('[data-open-workflow]')
    .forEach((b) => (b.onclick = () => open('workflows', b.dataset.openWorkflow)));
  const dialog = (title, html, submit) => {
    const el = document.createElement('dialog');
    el.className = 'feature-dialog';
    el.innerHTML = `<form><header><h2>${title}</h2></header><div class="dialog-body">${html}</div><p class="feature-error" role="alert"></p><footer><button type="button" data-close>Cancel</button><button type="submit">Save module</button></footer></form>`;
    document.body.append(el);
    el.querySelector('[data-close]').onclick = () => el.close();
    el.onclose = () => el.remove();
    el.querySelector('form').onsubmit = async (e) => {
      e.preventDefault();
      const button = el.querySelector('[type="submit"]');
      button.disabled = true;
      try {
        await submit(new FormData(e.target), el);
      } catch (e) {
        el.querySelector('[role="alert"]').textContent = e.message;
      } finally {
        button.disabled = false;
      }
    };
    el.showModal();
    return el;
  };
  const edit = (m) =>
    dialog(
      m ? 'Edit module' : 'Create module',
      `<label>Module name<input name="name" required maxlength="120" value="${esc(m?.name || '')}"></label><label>Description<textarea name="description" maxlength="1000">${esc(m?.description || '')}</textarea></label><fieldset><legend>Included models</legend>${d.models.map((model) => `<label class="feature-check"><input type="checkbox" name="models" value="${model.id}" ${m?.models.includes(model.id) ? 'checked' : ''}>${esc(model.name)}</label>`).join('')}</fieldset><fieldset><legend>Required modules</legend>${
        modules
          .filter((group) => group.id !== m?.id)
          .map(
            (group) =>
              `<label class="feature-check"><input type="checkbox" name="requires" value="${group.id}" ${m?.requires.includes(group.id) ? 'checked' : ''}>${esc(group.name)}</label>`,
          )
          .join('') || '<p class="muted">No other modules.</p>'
      }</fieldset>`,
      async (f, el) => {
        let id = m?.id || slug(f.get('name')),
          i = 2;
        while (!m && modules.some((m) => m.id === id)) id = slug(f.get('name')) + '_' + i++;
        const next = {
          id,
          name: f.get('name').trim(),
          description: f.get('description'),
          models: f.getAll('models'),
          requires: f.getAll('requires'),
        };
        await save((n) => {
          n.modules = structuredClone(modules);
          if (m) n.modules = n.modules.map((old) => (old.id === id ? next : old));
          else n.modules.push(next);
        });
        el.close();
        refresh();
      },
    );
  root.querySelector('[data-new-module]').onclick = () => edit();
  root
    .querySelectorAll('[data-edit-module]')
    .forEach((b) => (b.onclick = () => edit(modules.find((m) => m.id === b.dataset.editModule))));
  root.querySelectorAll('[data-remove-module]').forEach(
    (b) =>
      (b.onclick = () => {
        const m = modules.find((m) => m.id === b.dataset.removeModule);
        let preview = null;
        const el = dialog(
          'Remove ' + esc(m.name),
          `<label class="feature-check"><input type="checkbox" name="removeModels">Also remove models owned only by this module</label><label class="feature-check"><input type="checkbox" name="cascade">Include dependent modules and related models</label><p class="muted">Shared models remain unless included by the dependency cascade. Existing records require a reviewed migration and backup. Removing only the group keeps its models and workflows.</p><div data-review></div>`,
          async (f, el) => {
            if (!preview) {
              preview = await request(`/api/apps/${d.id}/module-preview`, {
                method: 'POST',
                body: JSON.stringify({
                  module: m.id,
                  revision: d.revision,
                  removeModels: f.has('removeModels'),
                  cascade: f.has('cascade'),
                }),
              });
              el.querySelector('[data-review]').innerHTML =
                `<div class="pack-review"><p>Remove groups: ${preview.modules.map(esc).join(', ')}</p><ul>${preview.records.map((r) => `<li>${esc(r.name)}: ${r.count} records</li>`).join('') || '<li>Keep all models and records</li>'}</ul><p>Workflows removed: ${preview.workflows.map(esc).join(', ') || 'none'}</p><p>Automations removed: ${preview.automations.map(esc).join(', ') || 'none'}</p></div>`;
              el.querySelector('[type="submit"]').textContent = 'Apply reviewed removal';
            } else {
              el.close();
              await apply(preview.definition);
            }
          },
        );
        el.querySelector('[type="submit"]').textContent = 'Preview removal';
        el.querySelectorAll('input').forEach(
          (input) =>
            (input.onchange = () => {
              preview = null;
              el.querySelector('[data-review]').innerHTML = '';
              el.querySelector('[type="submit"]').textContent = 'Preview removal';
            }),
        );
      }),
  );
}
