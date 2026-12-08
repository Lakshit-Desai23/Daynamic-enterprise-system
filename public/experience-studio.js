import { esc, menuIcons } from './runtime.js';
import { documentEditor, duplicateTemplate } from './document-editor.js';
const uid = (prefix) => prefix + '_' + crypto.randomUUID().replaceAll('-', '').slice(0, 12);
const option = (id, name, value) =>
  `<option value="${esc(id)}" ${id === value ? 'selected' : ''}>${esc(name)}</option>`;
function modal(title, content, onSave) {
  const el = document.createElement('dialog');
  el.className = 'feature-dialog';
  el.innerHTML = `<form><header><h2>${esc(title)}</h2></header><div data-body>${content}</div><p role="alert" class="feature-error"></p><footer><button type="button" data-close>Cancel</button><button type="submit">Save</button></footer></form>`;
  document.body.append(el);
  el.onclose = () => el.remove();
  el.querySelector('[data-close]').onclick = () => el.close();
  el.querySelector('form').onsubmit = async (e) => {
    e.preventDefault();
    const b = el.querySelector('[type="submit"]');
    b.disabled = true;
    try {
      await onSave(new FormData(e.target), el);
      el.close();
    } catch (e) {
      el.querySelector('[role="alert"]').textContent = e.message;
    } finally {
      b.disabled = false;
    }
  };
  el.showModal();
  return el;
}
const roleChecks = (d, roles = ['admin']) =>
  `<fieldset><legend>Who can use this?</legend>${d.roles.map((r) => `<label class="feature-check"><input type="checkbox" name="roles" value="${r.id}" ${roles.includes(r.id) ? 'checked' : ''}>${esc(r.name)}</label>`).join('')}</fieldset>`;
export function mountExperienceStudio(root, d, save, refresh) {
  root.innerHTML = `<section class="pack-picker"><article class="panel pack-panel"><h2>Pages & dashboards</h2><p class="muted">Build pages from metrics, charts, recent records and text.</p><button class="primary" data-new-page>Add page</button>${(d.pages || []).map((p) => `<p><button class="text-button" data-page="${p.id}">${esc(p.name)} · ${p.widgets.length} widgets</button><button class="text-button" data-delete-page="${p.id}">Remove</button></p>`).join('')}</article><article class="panel pack-panel"><h2>Forms & related records</h2><p class="muted">Order fields, add help, show fields conditionally and enable attachments.</p><label>Choose a form<select data-form><option value="">Choose…</option>${d.models.map((m) => option(m.id, m.name)).join('')}</select></label></article><article class="panel pack-panel"><h2>Custom record buttons</h2><p class="muted">Update fields or create related records in one transaction, with the user's permissions.</p><button class="primary" data-new-action ${d.models.length ? '' : 'disabled'}>Add button</button>${(d.recordActions || []).map((a) => `<p><button class="text-button" data-action-edit="${a.id}">${esc(a.name)}</button><button class="text-button" data-action-delete="${a.id}">Remove</button></p>`).join('')}</article><article class="panel pack-panel"><h2>Printable documents</h2><p class="muted">Design invoices, quotations, receipts and cost sheets that people save as PDF.</p><button class="primary" data-new-document ${d.models.length ? '' : 'disabled'}>Add document</button>${d.documents?.length ? `<ul class="doc-template-list">${d.documents.map((t) => `<li><div><button class="text-button" data-document-edit="${esc(t.id)}">${esc(t.name)}</button><small>${esc(d.models.find((m) => m.id === t.model)?.name || '')}</small></div><span><button class="text-button" data-document-copy="${esc(t.id)}" aria-label="Duplicate ${esc(t.name)}">Duplicate</button><button class="text-button" data-document-delete="${esc(t.id)}" aria-label="Remove ${esc(t.name)}">Remove</button></span></li>`).join('')}</ul>` : ''}</article></section><section class="panel pack-panel"><h2>App menu & home page</h2><p class="muted">Choose the order of forms in the menu, their icons, which ones stay out of the menu, and the screen that opens first.</p><button class="button" data-menu>Edit menu</button></section><section class="panel pack-panel"><h2>Client onboarding</h2><p class="muted">Set up the welcome checklist for each installation. Company details and completion progress stay in that installation.</p><button class="button" data-onboarding>Edit checklist</button></section>`;
  const run = (fn) => async () => {
    try {
      await fn();
    } catch (e) {
      const box = document.createElement('p');
      box.className = 'feature-error';
      box.textContent = e.message;
      root.prepend(box);
    }
  };
  root.querySelector('[data-new-page]').onclick = () => pageEditor();
  root
    .querySelectorAll('[data-page]')
    .forEach((b) => (b.onclick = () => pageEditor(d.pages.find((p) => p.id === b.dataset.page))));
  root.querySelectorAll('[data-delete-page]').forEach(
    (b) =>
      (b.onclick = run(async () => {
        await save((n) => (n.pages = n.pages.filter((p) => p.id !== b.dataset.deletePage)));
        refresh();
      })),
  );
  function pageEditor(existing) {
    const draft = structuredClone(
      existing || {
        id: uid('page'),
        name: 'Overview',
        roles: ['admin'],
        layout: 'grid',
        widgets: [],
      },
    );
    const el = modal(
      existing ? 'Edit page' : 'Create page',
      `<label>Page name<input name="name" required maxlength="120" value="${esc(draft.name)}"></label><label>Layout<select name="layout">${option('grid', 'Two columns', draft.layout)}${option('stack', 'One column', draft.layout)}</select></label>${roleChecks(d, draft.roles)}<div data-widgets></div><button type="button" class="button" data-add-widget>Add widget</button>`,
      async (f) => {
        draft.name = f.get('name').trim();
        draft.layout = f.get('layout');
        draft.roles = f.getAll('roles');
        await save((n) => {
          n.pages ??= [];
          const at = n.pages.findIndex((p) => p.id === draft.id);
          if (at < 0) n.pages.push(draft);
          else n.pages[at] = draft;
        });
        refresh();
      },
    );
    const render = () => {
      el.querySelector('[data-widgets]').innerHTML = draft.widgets
        .map(
          (w, i) =>
            `<div class="pack-review"><strong>${esc(w.title)}</strong> · ${w.kind}<button type="button" data-widget-edit="${i}">Edit</button><button type="button" data-widget-up="${i}" ${i ? '' : 'disabled'}>↑</button><button type="button" data-widget-remove="${i}">Remove</button></div>`,
        )
        .join('');
      el.querySelectorAll('[data-widget-remove]').forEach(
        (b) =>
          (b.onclick = () => {
            draft.widgets.splice(Number(b.dataset.widgetRemove), 1);
            render();
          }),
      );
      el.querySelectorAll('[data-widget-up]').forEach(
        (b) =>
          (b.onclick = () => {
            const i = Number(b.dataset.widgetUp);
            [draft.widgets[i - 1], draft.widgets[i]] = [draft.widgets[i], draft.widgets[i - 1]];
            render();
          }),
      );
      el.querySelectorAll('[data-widget-edit]').forEach(
        (b) =>
          (b.onclick = () =>
            widgetEditor(draft.widgets[Number(b.dataset.widgetEdit)], (w) => {
              draft.widgets[Number(b.dataset.widgetEdit)] = w;
              render();
            })),
      );
    };
    el.querySelector('[data-add-widget]').onclick = () => {
      if (draft.widgets.length >= 20) return;
      widgetEditor(null, (w) => {
        draft.widgets.push(w);
        render();
      });
    };
    render();
  }
  function widgetEditor(existing, done) {
    const w = existing || {
        id: uid('widget'),
        title: 'New widget',
        kind: d.models.length ? 'metric' : 'text',
        model: d.models[0]?.id,
        metric: 'count',
      },
      el = modal(
        'Configure widget',
        `<label>Title<input name="title" required maxlength="120" value="${esc(w.title)}"></label><label>Widget type<select name="kind">${[
          ['metric', 'Number / metric'],
          ['chart', 'Grouped bar chart'],
          ['list', 'Recent records'],
          ['text', 'Text block'],
        ]
          .map(([id, name]) => option(id, name, w.kind))
          .join(
            '',
          )}</select></label><label data-model-area>Data form<select name="model">${d.models.map((m) => option(m.id, m.name, w.model)).join('')}</select></label><div data-metric-area><label>Calculation<select name="metric">${['count', 'sum', 'avg', 'min', 'max'].map((id) => option(id, id, w.metric)).join('')}</select></label><label data-number-area>Numeric field<select name="field"></select></label><label data-group-area>Group by<select name="group"></select></label></div><label data-text-area>Text<textarea name="text" maxlength="3000">${esc(w.text || '')}</textarea></label><fieldset data-filter-area><legend>Optional filter</legend><label>Field<select name="filterField"><option value="">All records</option></select></label><label>Equals<input name="filterValue" value="${esc(w.filter?.value || '')}"></label></fieldset>`,
        (f) => {
          const kind = f.get('kind'),
            next = { id: w.id, title: f.get('title').trim(), kind };
          if (kind === 'text') next.text = f.get('text');
          else {
            next.model = f.get('model');
            if (kind !== 'list') {
              next.metric = f.get('metric');
              if (next.metric !== 'count') next.field = f.get('field');
              if (kind === 'chart') next.group = f.get('group');
            }
            if (f.get('filterField'))
              next.filter = {
                field: f.get('filterField'),
                operator: 'eq',
                value: f.get('filterValue'),
              };
          }
          done(next);
        },
      );
    const updateFields = () => {
      const m = d.models.find((m) => m.id === el.querySelector('[name="model"]').value);
      el.querySelector('[name="field"]').innerHTML = (m?.fields || [])
        .filter((f) => ['number', 'currency'].includes(f.type))
        .map((f) => option(f.id, f.name, w.field))
        .join('');
      el.querySelector('[name="group"]').innerHTML = (m?.fields || [])
        .map((f) => option(f.id, f.name, w.group))
        .join('');
      el.querySelector('[name="filterField"]').innerHTML =
        '<option value="">All records</option>' +
        (m?.fields || []).map((f) => option(f.id, f.name, w.filter?.field)).join('');
    };
    const update = () => {
      const k = el.querySelector('[name="kind"]').value;
      el.querySelector('[data-model-area]').hidden = k === 'text';
      el.querySelector('[data-metric-area]').hidden = ['text', 'list'].includes(k);
      el.querySelector('[data-text-area]').hidden = k !== 'text';
      el.querySelector('[data-filter-area]').hidden = k === 'text';
      el.querySelector('[data-group-area]').hidden = k !== 'chart';
      el.querySelector('[data-number-area]').hidden =
        el.querySelector('[name="metric"]').value === 'count';
    };
    el.querySelector('[name="model"]').onchange = updateFields;
    el.querySelector('[name="kind"]').onchange = update;
    el.querySelector('[name="metric"]').onchange = update;
    updateFields();
    update();
  }
  root.querySelector('[data-form]').onchange = (e) => {
    if (e.target.value) formEditor(d.models.find((m) => m.id === e.target.value));
  };
  function formEditor(m) {
    const fields = structuredClone(m.fields),
      order = [...(m.form?.order || m.fields.map((f) => f.id))],
      headings = Object.fromEntries((m.form?.sections || []).map((s) => [s.start, s.title])),
      sections = d.models.flatMap((child) =>
        child.fields
          .filter((f) => f.type === 'relation' && f.relation === m.id)
          .map((f) => ({ model: child.id, relation: f.id, title: child.name })),
      );
    const el = modal(
      'Customize ' + m.name,
      `<label>Instructions shown above the form<textarea name="help" maxlength="1000">${esc(m.form?.help || '')}</textarea></label><label>Fields per row<select name="columns">${[1, 2, 3].map((n) => option(String(n), n === 1 ? 'One column' : n + ' columns', String(m.form?.columns || 2))).join('')}</select></label><label class="feature-check"><input type="checkbox" name="attachments" ${m.attachments ? 'checked' : ''}>Enable local file attachments</label><h3>Field order and visibility</h3><p class="muted">Details sets a heading before the field, help text, an example, a default value and full width.</p><div data-field-order></div><fieldset><legend>Related records shown on the same screen</legend>${sections.map((s, i) => `<label class="feature-check"><input type="checkbox" name="related" value="${i}" ${m.form?.related ? (m.form.related.some((r) => r.model === s.model && r.relation === s.relation) ? 'checked' : '') : 'checked'}>${esc(s.title)}</label>`).join('') || '<p>No other form has a relationship to this one yet.</p>'}</fieldset>`,
      async (f) => {
        await save((n) => {
          const target = n.models.find((model) => model.id === m.id);
          target.fields = fields;
          target.attachments = f.has('attachments');
          const sectionList = order
            .filter((id) => headings[id]?.trim())
            .map((id) => ({ title: headings[id].trim(), start: id }));
          target.form = {
            order,
            help: f.get('help'),
            related: f.getAll('related').map((i) => sections[Number(i)]),
            ...(f.get('columns') !== '2' ? { columns: Number(f.get('columns')) } : {}),
            ...(sectionList.length ? { sections: sectionList } : {}),
          };
        });
        refresh();
      },
    );
    const render = () => {
      el.querySelector('[data-field-order]').innerHTML = order
        .map((id, i) => {
          const f = fields.find((f) => f.id === id);
          const notes = [
            headings[id] && 'Heading: ' + headings[id],
            f.showWhen && 'Conditional',
            f.defaultValue !== undefined && 'Default',
            f.width === 'full' && 'Full width',
          ].filter(Boolean);
          return `<div class="pack-review"><strong>${esc(f.name)}</strong>${notes.length ? ' · ' + esc(notes.join(' · ')) : ''}<button type="button" data-order-up="${i}" ${i ? '' : 'disabled'}>↑</button><button type="button" data-details="${id}">Details</button><button type="button" data-condition="${id}" ${f.formula || f.rollup ? 'disabled' : ''}>Visibility</button></div>`;
        })
        .join('');
      el.querySelectorAll('[data-order-up]').forEach(
        (b) =>
          (b.onclick = () => {
            const i = Number(b.dataset.orderUp);
            [order[i - 1], order[i]] = [order[i], order[i - 1]];
            render();
          }),
      );
      el.querySelectorAll('[data-details]').forEach(
        (b) =>
          (b.onclick = () => {
            const field = fields.find((f) => f.id === b.dataset.details),
              controlled = d.workflows.some((w) => w.model === m.id && w.field === field.id),
              canDefault =
                !field.formula &&
                !field.rollup &&
                !controlled &&
                !['file', 'image', 'signature', 'relation', 'multiselect'].includes(field.type),
              current = field.defaultValue === undefined ? '' : String(field.defaultValue);
            const defaultInput = !canDefault
              ? '<p class="muted">This field cannot have a default value.</p>'
              : field.type === 'select'
                ? `<label>Default value<select name="defaultValue"><option value="">No default</option>${field.options.map((o) => option(o, o, current)).join('')}</select></label>`
                : field.type === 'boolean'
                  ? `<label>Default value<select name="defaultValue">${option('', 'No default', current)}${option('true', 'Yes', current)}${option('false', 'No', current)}</select></label>`
                  : ['date', 'datetime'].includes(field.type)
                    ? `<label>Default value<select name="defaultValue">${option('', 'No default', current)}${option('$today', 'Today', current)}</select></label>`
                    : field.type === 'user'
                      ? `<label>Default value<select name="defaultValue">${option('', 'No default', current)}${option('$me', 'The person creating the record', current)}</select></label>`
                      : `<label>Default value<input name="defaultValue" value="${esc(current)}" maxlength="500"></label>`;
            modal(
              field.name + ': details',
              `<label>Heading before this field (optional)<input name="heading" maxlength="80" value="${esc(headings[field.id] || '')}" placeholder="e.g. Contact details"></label><label>Help text under the input<input name="help" maxlength="300" value="${esc(field.help || '')}"></label><label>Example inside the empty input<input name="placeholder" maxlength="120" value="${esc(field.placeholder || '')}"></label>${defaultInput}<label class="feature-check"><input type="checkbox" name="full" ${field.width === 'full' ? 'checked' : ''}>Use the full width of the form</label>`,
              (f) => {
                const text = (key) => String(f.get(key) || '').trim();
                headings[field.id] = text('heading');
                for (const key of ['help', 'placeholder'])
                  if (text(key)) field[key] = text(key);
                  else delete field[key];
                if (f.has('full')) field.width = 'full';
                else delete field.width;
                const value = f.has('defaultValue') ? String(f.get('defaultValue')) : '';
                if (!canDefault || value === '') delete field.defaultValue;
                else if (['number', 'currency'].includes(field.type)) {
                  if (!Number.isFinite(Number(value))) throw new Error('Enter a number.');
                  field.defaultValue = Number(value);
                } else if (field.type === 'boolean') field.defaultValue = value === 'true';
                else field.defaultValue = value;
                render();
              },
            );
          }),
      );
      el.querySelectorAll('[data-condition]').forEach(
        (b) =>
          (b.onclick = () => {
            const field = fields.find((f) => f.id === b.dataset.condition);
            modal(
              'When to show ' + field.name,
              `<label class="feature-check"><input type="checkbox" name="enabled" ${field.showWhen ? 'checked' : ''}>Show only when a condition is met</label><label>Other field<select name="field">${fields
                .filter((f) => f.id !== field.id)
                .map((f) => option(f.id, f.name, field.showWhen?.field))
                .join(
                  '',
                )}</select></label><label>Comparison<select name="operator">${['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'not_empty'].map((id) => option(id, id, field.showWhen?.operator)).join('')}</select></label><label>Value<input name="value" value="${esc(field.showWhen?.value || '')}"></label>`,
              (f) => {
                if (f.has('enabled'))
                  field.showWhen = {
                    field: f.get('field'),
                    operator: f.get('operator'),
                    value: f.get('value'),
                  };
                else delete field.showWhen;
                render();
              },
            );
          }),
      );
    };
    render();
  }
  root.querySelector('[data-new-document]').onclick = () => documentEditor(d, null, save, refresh);
  const template = (id) => d.documents.find((t) => t.id === id);
  root
    .querySelectorAll('[data-document-edit]')
    .forEach(
      (b) => (b.onclick = () => documentEditor(d, template(b.dataset.documentEdit), save, refresh)),
    );
  root
    .querySelectorAll('[data-document-copy]')
    .forEach(
      (b) =>
        (b.onclick = () =>
          documentEditor(d, duplicateTemplate(template(b.dataset.documentCopy)), save, refresh)),
    );
  root.querySelectorAll('[data-document-delete]').forEach(
    (b) =>
      (b.onclick = run(async () => {
        await save(
          (n) => (n.documents = n.documents.filter((t) => t.id !== b.dataset.documentDelete)),
        );
        refresh();
      })),
  );
  root.querySelector('[data-menu]').onclick = () => menuEditor();
  function menuEditor() {
    const menu = structuredClone(d.menu || {}),
      order = [
        ...(menu.order || []).filter((id) => d.models.some((m) => m.id === id)),
        ...d.models.map((m) => m.id).filter((id) => !(menu.order || []).includes(id)),
      ],
      hidden = new Set(menu.hidden || []),
      icons = { ...(menu.icons || {}) };
    const name = (id) => d.models.find((m) => m.id === id)?.name || id;
    const el = modal(
      'App menu & home page',
      `<label>Opens on<select name="home"><option value="">The first screen in the menu</option>${(d.pages || []).map((p) => option('page:' + p.id, 'Page: ' + p.name, menu.home)).join('')}${d.models.map((m) => option('model:' + m.id, 'Form: ' + m.name, menu.home)).join('')}</select></label><div data-menu-list class="menu-list"></div><p class="muted">Forms out of the menu can still be opened from related records, search and buttons. Group forms under headings in Modules.</p>`,
      async (f) => {
        const next = {
          order,
          ...(hidden.size ? { hidden: [...hidden] } : {}),
          ...(Object.keys(icons).length ? { icons } : {}),
          ...(f.get('home') ? { home: f.get('home') } : {}),
        };
        if (next.home && next.home.startsWith('model:') && hidden.has(next.home.slice(6)))
          throw new Error('The home screen cannot be a form that is out of the menu.');
        await save((n) => (n.menu = next));
        refresh();
      },
    );
    const render = () => {
      el.querySelector('[data-menu-list]').innerHTML = order
        .map(
          (id, i) =>
            `<div class="menu-row"><select data-icon="${id}" aria-label="Icon for ${esc(name(id))}">${menuIcons.map((icon) => option(icon, icon[0].toUpperCase() + icon.slice(1), icons[id] || 'list')).join('')}</select><strong>${esc(name(id))}</strong><label class="feature-check"><input type="checkbox" data-shown="${id}" ${hidden.has(id) ? '' : 'checked'}>In menu</label><button type="button" data-menu-up="${i}" aria-label="Move ${esc(name(id))} up" ${i ? '' : 'disabled'}>↑</button><button type="button" data-menu-down="${i}" aria-label="Move ${esc(name(id))} down" ${i < order.length - 1 ? '' : 'disabled'}>↓</button></div>`,
        )
        .join('');
      el.querySelectorAll('[data-icon]').forEach(
        (s) =>
          (s.onchange = () => {
            if (s.value === 'list') delete icons[s.dataset.icon];
            else icons[s.dataset.icon] = s.value;
          }),
      );
      el.querySelectorAll('[data-shown]').forEach(
        (c) =>
          (c.onchange = () =>
            c.checked ? hidden.delete(c.dataset.shown) : hidden.add(c.dataset.shown)),
      );
      const move = (i, step) => {
        [order[i], order[i + step]] = [order[i + step], order[i]];
        render();
        // Keep focus on the moved row; at the top or bottom the other arrow takes it.
        const same = el.querySelector(`[data-menu-${step < 0 ? 'up' : 'down'}="${i + step}"]`),
          other = el.querySelector(`[data-menu-${step < 0 ? 'down' : 'up'}="${i + step}"]`);
        (same && !same.disabled ? same : other)?.focus();
      };
      el.querySelectorAll('[data-menu-up]').forEach(
        (b) => (b.onclick = () => move(Number(b.dataset.menuUp), -1)),
      );
      el.querySelectorAll('[data-menu-down]').forEach(
        (b) => (b.onclick = () => move(Number(b.dataset.menuDown), 1)),
      );
    };
    render();
  }
  root.querySelector('[data-new-action]').onclick = () => actionEditor();
  root
    .querySelectorAll('[data-action-edit]')
    .forEach(
      (b) =>
        (b.onclick = () =>
          actionEditor(d.recordActions.find((a) => a.id === b.dataset.actionEdit))),
    );
  root.querySelectorAll('[data-action-delete]').forEach(
    (b) =>
      (b.onclick = run(async () => {
        await save(
          (n) => (n.recordActions = n.recordActions.filter((a) => a.id !== b.dataset.actionDelete)),
        );
        refresh();
      })),
  );
  function actionEditor(existing) {
    const draft = structuredClone(
      existing || {
        id: uid('button'),
        name: 'Create follow-up',
        model: d.models[0]?.id,
        roles: ['admin'],
        steps: [],
      },
    );
    const el = modal(
      'Configure record button',
      `<label>Button label<input name="name" required maxlength="120" value="${esc(draft.name)}"></label><label>Run when<select name="trigger">${[
        ['manual', 'User clicks this button'],
        ['created', 'Record created'],
        ['updated', 'Record updated'],
        ['transition', 'Workflow status changes'],
      ]
        .map(([id, name]) => option(id, name, draft.trigger || 'manual'))
        .join(
          '',
        )}</select></label><label>Source form<select name="model">${d.models.map((m) => option(m.id, m.name, draft.model)).join('')}</select></label>${roleChecks(d, draft.roles)}<fieldset><legend>Only when (optional)</legend><label>Source field<select name="conditionField"><option value="">Always</option>${d.models
        .find((m) => m.id === draft.model)
        .fields.map((f) => option(f.id, f.name, draft.condition?.field))
        .join(
          '',
        )}</select></label><label>Equals<input name="conditionValue" value="${esc(draft.condition?.value || '')}"></label></fieldset><div data-action-steps></div><button type="button" class="button" data-add-step>Add local action</button><p class="muted">Changing the source form clears draft steps. All actions run with the clicking user's create/update permissions and roll back together if validation fails.</p>`,
      async (f) => {
        draft.name = f.get('name').trim();
        draft.roles = f.getAll('roles');
        draft.trigger = f.get('trigger');
        if (f.get('conditionField'))
          draft.condition = {
            field: f.get('conditionField'),
            operator: 'eq',
            value: f.get('conditionValue'),
          };
        else delete draft.condition;
        await save((n) => {
          n.recordActions ??= [];
          const at = n.recordActions.findIndex((a) => a.id === draft.id);
          if (at < 0) n.recordActions.push(draft);
          else n.recordActions[at] = draft;
        });
        refresh();
      },
    );
    const render = () => {
      el.querySelector('[data-action-steps]').innerHTML = draft.steps
        .map(
          (s, i) =>
            `<div class="pack-review"><strong>${i + 1}. ${s.type === 'update' ? 'Update this record' : s.type === 'update_related' ? 'Update referenced ' + esc(d.models.find((m) => m.id === s.model)?.name) : 'Create ' + esc(d.models.find((m) => m.id === s.model)?.name)}</strong><button type="button" data-edit-step="${i}">Edit mappings</button><button type="button" data-remove-step="${i}">Remove</button></div>`,
        )
        .join('');
      el.querySelectorAll('[data-remove-step]').forEach(
        (b) =>
          (b.onclick = () => {
            draft.steps.splice(Number(b.dataset.removeStep), 1);
            render();
          }),
      );
      el.querySelectorAll('[data-edit-step]').forEach(
        (b) =>
          (b.onclick = () =>
            stepEditor(draft.model, draft.steps[Number(b.dataset.editStep)], (s) => {
              draft.steps[Number(b.dataset.editStep)] = s;
              render();
            })),
      );
    };
    el.querySelector('[name="model"]').onchange = (e) => {
      draft.model = e.target.value;
      draft.steps = [];
      el.querySelector('[name="conditionField"]').innerHTML =
        '<option value="">Always</option>' +
        d.models
          .find((m) => m.id === draft.model)
          .fields.map((f) => option(f.id, f.name))
          .join('');
      render();
    };
    el.querySelector('[data-add-step]').onclick = () => {
      if (draft.steps.length < 10)
        stepEditor(draft.model, null, (s) => {
          draft.steps.push(s);
          render();
        });
    };
    render();
  }
  function stepEditor(sourceId, existing, done) {
    const source = d.models.find((m) => m.id === sourceId),
      parents = d.models.filter((m) =>
        source.fields.some((f) => f.type === 'relation' && f.relation === m.id),
      ),
      children = d.models.filter((m) =>
        m.fields.some((f) => f.type === 'relation' && f.relation === sourceId),
      ),
      draft = existing || { type: 'update', values: [] };
    const el = modal(
      'Local action field mappings',
      `<label>Action<select name="type">${option('update', 'Update source record', draft.type)}${option('create', 'Create related record', draft.type)}${option('update_related', 'Update a referenced parent record', draft.type)}</select></label><label data-target-area>Related form<select name="target">${children.map((m) => option(m.id, m.name, draft.model)).join('')}</select></label><label data-relation-area>Relationship back to source<select name="relation"></select></label><div data-mappings></div>`,
      (f) => {
        const type = f.get('type'),
          target = d.models.find((m) => m.id === (type === 'update' ? sourceId : f.get('target'))),
          values = [...el.querySelectorAll('[data-map-row]')]
            .filter((row) => row.querySelector('[data-map-enabled]').checked)
            .map((row) => {
              const field = target.fields.find((f) => f.id === row.dataset.mapRow),
                source = row.querySelector('[data-map-source]').value,
                value = row.querySelector('[data-map-value]').value;
              const operation = row.querySelector('[data-map-operation]').value;
              if (source) return { field: field.id, source, operation };
              if (['number', 'currency'].includes(field.type)) {
                if (value.trim() === '' || !Number.isFinite(Number(value)))
                  throw new Error('Enter a numeric fixed value.');
                return { field: field.id, value: Number(value), operation };
              }
              if (field.type === 'boolean') {
                if (!['true', 'false'].includes(value))
                  throw new Error('Use true or false for boolean values.');
                return { field: field.id, value: value === 'true' };
              }
              return { field: field.id, value: value || null };
            });
        if (!target) throw new Error('Choose a valid related form first.');
        if (type === 'update' && !values.length)
          throw new Error('Select at least one field to update.');
        done(
          type === 'update'
            ? { type, values }
            : { type, model: target.id, relation: f.get('relation'), values },
        );
      },
    );
    const render = () => {
      const type = el.querySelector('[name="type"]').value,
        targetSelect = el.querySelector('[name="target"]'),
        targets = type === 'update_related' ? parents : children,
        selected = targetSelect.value;
      targetSelect.innerHTML = targets
        .map((m) =>
          option(m.id, m.name, targets.some((m) => m.id === selected) ? selected : draft.model),
        )
        .join('');
      const target = type === 'update' ? source : targets.find((m) => m.id === targetSelect.value);
      el.querySelector('[data-target-area]').hidden = type === 'update';
      el.querySelector('[data-relation-area]').hidden = type === 'update';
      const relation = el.querySelector('[name="relation"]'),
        selectedRelation = relation.value,
        relations =
          type === 'update_related'
            ? source.fields.filter((f) => f.type === 'relation' && f.relation === target?.id)
            : (target?.fields || []).filter(
                (f) => f.type === 'relation' && f.relation === sourceId,
              );
      if (type !== 'update')
        relation.innerHTML = relations
          .map((f) =>
            option(
              f.id,
              f.name,
              relations.some((f) => f.id === selectedRelation) ? selectedRelation : draft.relation,
            ),
          )
          .join('');
      el.querySelector('[data-mappings]').innerHTML =
        (target?.fields || [])
          .filter(
            (f) =>
              !f.formula &&
              !f.rollup &&
              !(type === 'create' && f.id === relation.value) &&
              !d.workflows.some((w) => w.enabled && w.model === target.id && w.field === f.id),
          )
          .map((f) => {
            const mapping = draft.values.find((v) => v.field === f.id);
            return `<div class="pack-review" data-map-row="${f.id}"><label class="feature-check"><input type="checkbox" data-map-enabled ${mapping ? 'checked' : ''}>Set ${esc(f.name)} (${f.type})</label><select data-map-source>${option('', 'Fixed value', mapping?.source)}${option('$record', 'Source record ID', mapping?.source)}${option('$today', 'Today (UTC date)', mapping?.source)}${source.fields.map((f) => option(f.id, 'Copy ' + f.name, mapping?.source)).join('')}</select><select data-map-operation>${option('set', 'Set value', mapping?.operation || 'set')}${['number', 'currency'].includes(f.type) && type !== 'create' ? option('add', 'Add to current value', mapping?.operation) + option('subtract', 'Subtract from current value', mapping?.operation) : ''}</select><input data-map-value value="${esc(mapping?.value ?? '')}" placeholder="Fixed value; true/false for boolean"></div>`;
          })
          .join('') || '<p>No editable target fields. Create a related form first if needed.</p>';
    };
    el.querySelector('[name="type"]').onchange = render;
    el.querySelector('[name="target"]').onchange = render;
    el.querySelector('[name="relation"]').onchange = render;
    render();
  }
  root.querySelector('[data-onboarding]').onclick = () => {
    let steps = structuredClone(d.onboarding?.steps || []);
    const el = modal(
      'Client onboarding checklist',
      `<label>Welcome title<input name="title" required maxlength="120" value="${esc(d.onboarding?.title || 'Welcome to your workspace')}"></label><div data-onboarding-steps></div><button type="button" class="button" data-add-onboarding>Add checklist step</button>`,
      async (f) => {
        steps = [...el.querySelectorAll('[data-onboarding-row]')].map((row) => ({
          id: row.dataset.onboardingRow,
          title: row.querySelector('[data-step-title]').value,
          description: row.querySelector('[data-step-description]').value,
          ...(row.querySelector('[data-step-model]').value
            ? { model: row.querySelector('[data-step-model]').value }
            : {}),
        }));
        await save((n) => (n.onboarding = { title: f.get('title').trim(), steps }));
        refresh();
      },
    );
    const collect = () =>
      [...el.querySelectorAll('[data-onboarding-row]')].map((row) => ({
        id: row.dataset.onboardingRow,
        title: row.querySelector('[data-step-title]').value,
        description: row.querySelector('[data-step-description]').value,
        model: row.querySelector('[data-step-model]').value || undefined,
      }));
    const render = () => {
      el.querySelector('[data-onboarding-steps]').innerHTML = steps
        .map(
          (s, i) =>
            `<section class="pack-review" data-onboarding-row="${s.id}"><label>Step title<input data-step-title required maxlength="120" value="${esc(s.title)}"></label><label>Instructions<textarea data-step-description maxlength="1000">${esc(s.description)}</textarea></label><label>Open this form<select data-step-model><option value="">No form link</option>${d.models.map((m) => option(m.id, m.name, s.model)).join('')}</select></label><button type="button" data-remove-onboarding="${i}">Remove</button></section>`,
        )
        .join('');
      el.querySelectorAll('[data-remove-onboarding]').forEach(
        (b) =>
          (b.onclick = () => {
            steps = collect();
            steps.splice(Number(b.dataset.removeOnboarding), 1);
            render();
          }),
      );
    };
    el.querySelector('[data-add-onboarding]').onclick = () => {
      steps = collect();
      if (steps.length < 20) {
        steps.push({ id: uid('step'), title: 'Set up your data', description: '' });
        render();
      }
    };
    render();
  };
}
