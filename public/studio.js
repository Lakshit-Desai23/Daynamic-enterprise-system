import { mountConditionGroup } from './conditions-editor.js';
import { mountExperienceStudio } from './experience-studio.js';
import { forgetInDocuments } from './document-editor.js';
import { requirementWizard } from './requirement-wizard.js';
import { setupHome, setupPath, setupButtons } from './setup-guide.js';
import { workflowSetup } from './workflow-setup.js';
import { workflowGraph } from './workflow-graph.js';
import { openLayoutDesigner } from './layout-designer.js';
import { openScreenDesigner } from './screen-designer.js';
import { designForm } from './form-designer.js';
import { mountWorkspaceModules } from './workspace-modules.js';
import { editRecordPolicies } from './record-policies.js';
import { mountBusinessPacks } from './business-packs.js';
import { mountAutomationStudio } from './automation-studio.js';
import { mountApiStudio } from './api-studio.js';
import { mountAdmin } from './admin-studio.js';
import { mountInbox, mountConnector } from './automation-runtime.js';
import { mountCalculationEditor } from './calculations.js';
import { ensureAuthenticated, currentUser, sessionControls, authFetch } from './auth.js';
import { mountMembers } from './members.js';
import { mountVersions, mountReports } from './operations.js';
import { esc, request, mountRuntime } from './runtime.js';

const icons = {
  grid: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  database:
    'M20 6c0 2-4 3-8 3S4 8 4 6s4-3 8-3 8 1 8 3Z M4 6v12c0 2 4 3 8 3s8-1 8-3V6 M4 12c0 2 4 3 8 3s8-1 8-3',
  flow: 'M5 3h6v6H5z M13 15h6v6h-6z M8 9v6h8 M16 15v-5h5 M16 7v3',
  design: 'M3 4h18v16H3z M3 9h18 M8 9v11',
  users:
    'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2 M16 3a4 4 0 0 1 0 8 M22 21v-2a4 4 0 0 0-3-3.87 M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z',
  play: 'm8 5 11 7-11 7V5Z',
  box: 'm12 3 9 5-9 5-9-5 9-5Z M3 8v9l9 5 9-5V8 M12 13v9 M7 5l10 6',
  activity: 'M3 12h4l3-8 4 16 3-8h4',
  arrow: 'M5 12h14 M13 6l6 6-6 6',
  check: 'm5 12 4 4L19 6',
  plus: 'M12 5v14 M5 12h14',
  settings:
    'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8 M12 2v3 M12 19v3 M2 12h3 M19 12h3 M5 5l2 2 M17 17l2 2 M5 19l2-2 M17 7l2-2',
  download: 'M12 3v12 M7 10l5 5 5-5 M4 16v5h16v-5',
  chevron: 'm9 5 7 7-7 7',
  code: 'm8 6-6 6 6 6 M16 6l6 6-6 6 M14 3l-4 18',
  leaf: 'M20 3c-9 0-16 4-16 10a7 7 0 0 0 7 7c6 0 9-8 9-17Z M4 21l11-11',
  clock: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18 M12 7v5l3 2',
};
const icon = (name, size = 19) =>
  `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${icons[name] || icons.grid}"/></svg>`;
const slug = (s) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/^[^a-z]+/, '')
    .slice(0, 48) || 'untitled';
const unique = (name, items) => {
  const base = slug(name);
  let id = base,
    n = 2;
  while (items.some((i) => i.id === id)) id = base.slice(0, 43) + '_' + n++;
  return id;
};
const $ = (s) => document.querySelector(s);
let apps = [],
  d,
  tab = 'overview',
  modelId = '',
  workflowId = '',
  selected = new Set(),
  plan = null,
  activity = [],
  saving = false,
  cleanup,
  toastTimer,
  lastBuildRevision = 0,
  pendingMigration = null,
  openPackSave = false;
const tabs = [
  ['overview', 'Setup guide', 'grid'],
  ['models', 'Data & forms', 'database'],
  ['experience', 'Pages & buttons', 'design'],
  ['packs', 'Business packs', 'box'],
  ['modules', 'Modules', 'box'],
  ['workflows', 'Approval flows', 'flow'],
  ['automations', 'Automations', 'flow'],
  ['designer', 'App designer', 'design'],
  ['roles', 'Team & access', 'users'],
  ['preview', 'Preview app', 'play'],
  ['reports', 'Reports', 'grid'],
  ['notifications', 'Notifications', 'activity'],
  ['integrations', 'Integrations', 'settings'],
  ['api', 'API & webhooks', 'code'],
  ['clients', 'Clients & plans', 'users'],
  ['build', 'Build & export', 'box'],
  ['versions', 'Versions & migrations', 'clock'],
  ['activity', 'Activity log', 'activity'],
];
const editingPack = (value = d) =>
  value?.workspaceKind === 'pack-editor' ||
  (value?.workspaceKind === undefined &&
    !!value?.packSource &&
    /(?:—|-) pack editor$/.test(value.name));
let advancedTools = localStorage.getItem('forma.advanced') === 'true';
const primaryTabs = [
  'experience',
  'overview',
  'modules',
  'models',
  'workflows',
  'roles',
  'preview',
  'build',
];
const model = () => d.models.find((m) => m.id === modelId) || d.models[0];
const workflow = () => d.workflows.find((w) => w.id === workflowId) || d.workflows[0];
const modelName = (id) => d.models.find((m) => m.id === id)?.name || id;
const countFields = () => d.models.reduce((n, m) => n + m.fields.length, 0);

/** Record access for one role and model: every record, own records, or the person's branch. */
function scopePicker(role, m) {
  const p = role.permissions.find((x) => x.model === m.id);
  if (role.id === 'admin') return '<span class="muted">All</span>';
  const current = p?.scope ? p.scope.match + ':' + p.scope.field : '';
  const options = [
    ['', 'All records'],
    ...m.fields
      .filter((f) => f.type === 'user' && !f.formula && !f.rollup)
      .map((f) => ['user:' + f.id, 'Own (' + f.name + ')']),
    ...m.fields
      // Branch-like fields: choices, or text fields named like a branch or place.
      .filter(
        (f) =>
          !f.formula &&
          !f.rollup &&
          f.id !== 'status' &&
          (f.type === 'select'
            ? /branch|location|city|region|office|zone|site|area|state/i.test(
                f.name + ' ' + f.id,
              ) || f.id === current.split(':')[1]
            : f.type === 'text' &&
              /branch|location|city|region|office|zone|site|area/i.test(f.name + ' ' + f.id)),
      )
      .map((f) => ['branch:' + f.id, 'Same branch (' + f.name + ')']),
  ];
  return `<select aria-label="${esc(role.name)} record access for ${esc(m.name)}" data-scope-role="${role.id}" data-scope-model="${m.id}" ${p?.read ? '' : 'disabled'}>${options
    .map(
      ([value, label]) =>
        `<option value="${esc(value)}" ${value === current ? 'selected' : ''}>${esc(label)}</option>`,
    )
    .join('')}</select>`;
}
/** Summary button for one role's field access on one model. */
function fieldAccessButton(role, m) {
  if (role.id === 'admin') return '<span class="muted">All</span>';
  const p = role.permissions.find((x) => x.model === m.id),
    rules = Object.values(p?.fields || {}),
    hidden = rules.filter((r) => r === 'hidden').length,
    readonly = rules.length - hidden,
    label =
      [hidden && `${hidden} hidden`, readonly && `${readonly} read-only`]
        .filter(Boolean)
        .join(', ') || 'All fields';
  return `<button type="button" class="text-button" data-field-access="${role.id}" data-field-access-model="${m.id}" aria-label="${esc(role.name)} field access for ${esc(m.name)}: ${label}" ${p?.read ? '' : 'disabled'}>${label}</button>`;
}
/** Lets a role see every field, see some read-only, or not see some at all. */
function fieldAccessDialog(roleId, modelId) {
  const role = d.roles.find((r) => r.id === roleId),
    m = d.models.find((x) => x.id === modelId),
    p = role.permissions.find((x) => x.model === m.id),
    locked = (f) => p?.create && f.required && !f.formula && !f.rollup;
  openDialog(
    `${role.name}: ${m.name} fields`,
    'FIELD ACCESS',
    `<p class="muted">Hidden fields are never sent to people with this role: not in lists, forms, search, reports, exports or printed documents. Read-only fields are shown but cannot be changed. Calculated fields that use a hidden field still show their result.</p><div class="field-access-list">${m.fields
      .map((f) => {
        const rule = p?.fields?.[f.id] || '';
        return `<div class="field-access-row"><span id="field-access-${esc(f.id)}">${esc(f.name)}${locked(f) ? '<small>Required for creating records</small>' : ''}</span><select name="${esc(f.id)}" aria-labelledby="field-access-${esc(f.id)}" ${locked(f) ? 'disabled' : ''}>${[
          ['', 'Can see and edit'],
          ['readonly', 'Read only'],
          ['hidden', 'Hidden'],
        ]
          .map(
            ([value, name]) =>
              `<option value="${value}" ${value === rule ? 'selected' : ''}>${name}</option>`,
          )
          .join('')}</select></div>`;
      })
      .join('')}</div>`,
    async (data) => {
      const rules = Object.fromEntries(
        m.fields.map((f) => [f.id, data.get(f.id)]).filter(([, rule]) => rule),
      );
      await save((n) => {
        const target = n.roles
          .find((r) => r.id === role.id)
          .permissions.find((x) => x.model === m.id);
        if (Object.keys(rules).length) target.fields = rules;
        else delete target.fields;
      });
      render();
    },
  );
}
/** Ready-made looks; choosing one fills the appearance form. */
const themePresets = [
  { name: 'Forest', primary: '#176b52', radius: 10, font: 'sans', sidebar: 'light', mode: 'light' },
  { name: 'Ocean', primary: '#1f5fa8', radius: 12, font: 'sans', sidebar: 'dark', mode: 'light' },
  {
    name: 'Royal',
    primary: '#5b3cc4',
    radius: 14,
    font: 'geometric',
    sidebar: 'brand',
    mode: 'light',
  },
  {
    name: 'Sunset',
    primary: '#c2410c',
    radius: 10,
    font: 'rounded',
    sidebar: 'light',
    mode: 'light',
  },
  { name: 'Ruby', primary: '#b91c3c', radius: 6, font: 'serif', sidebar: 'light', mode: 'light' },
  {
    name: 'Corporate',
    primary: '#334155',
    radius: 4,
    font: 'sans',
    sidebar: 'dark',
    mode: 'light',
    density: 'compact',
  },
  {
    name: 'Saffron',
    primary: '#c26a06',
    radius: 12,
    font: 'indic',
    sidebar: 'brand',
    mode: 'light',
  },
  { name: 'Midnight', primary: '#3b82f6', radius: 12, font: 'sans', sidebar: 'dark', mode: 'dark' },
];
/** Reads an image and scales it to at most 360×120, so the logo stays small in the definition. */
async function shrinkLogo(file) {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type))
    throw new Error('Choose a PNG, JPEG or WebP image.');
  if (file.size > 5_000_000) throw new Error('Choose an image under 5 MB.');
  // Read as a data URL: the studio's content policy allows data: images but not blob: ones.
  const url = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('This image could not be read.'));
    reader.readAsDataURL(file);
  });
  const image = await new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('This image could not be read.'));
    img.src = url;
  });
  const scale = Math.min(1, 360 / image.width, 120 / image.height),
    canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(image.width * scale));
  canvas.height = Math.max(1, Math.round(image.height * scale));
  canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
  let data = canvas.toDataURL('image/png');
  if (data.length > 190_000) data = canvas.toDataURL('image/webp', 0.85);
  if (data.length > 190_000) throw new Error('The logo is still too large after scaling.');
  return data;
}

function toast(message, error = false) {
  const el = $('#toast');
  clearTimeout(toastTimer);
  el.textContent = message;
  el.className = error ? 'error' : '';
  el.hidden = false;
  toastTimer = setTimeout(() => (el.hidden = true), 5500);
}
function safe(fn) {
  return async (...args) => {
    try {
      await fn(...args);
    } catch (e) {
      toast(e.message, true);
    }
  };
}
async function refreshApps() {
  apps = await request('/api/apps');
}
async function load(id) {
  d = await request(`/api/apps/${id}/definition`);
  activity = await request(`/api/apps/${id}/activity`);
  lastBuildRevision = activity.find((a) => a.event === 'build.exported')?.detail.revision || 0;
  selected = new Set(d.models.filter((m) => m.enabled).map((m) => m.id));
  modelId = d.models[0]?.id || '';
  workflowId = d.workflows[0]?.id || '';
  if (!editingPack()) localStorage.setItem('forma.app', id);
  await navigate(tab);
}
async function save(change, message = 'Changes saved') {
  if (saving) throw new Error('Please wait for the current save.');
  const next = structuredClone(d);
  change(next);
  saving = true;
  try {
    try {
      d = await request(`/api/apps/${d.id}/definition`, {
        method: 'PUT',
        body: JSON.stringify({ definition: next, revision: d.revision }),
      });
      pendingMigration = null;
    } catch (error) {
      pendingMigration = next;
      throw error;
    }
    apps = apps.map((a) =>
      a.id === d.id ? { ...a, name: d.name, models: d.models.length, revision: d.revision } : a,
    );
    if (message) toast(message);
  } finally {
    saving = false;
  }
}
async function applyProposal(proposed) {
  if (proposed.revision !== d.revision) throw new Error('Definition changed. Preview again.');
  try {
    await save((n) => Object.assign(n, proposed), 'Reviewed changes applied');
    selected = new Set(d.models.filter((m) => m.enabled).map((m) => m.id));
    render();
  } catch (error) {
    pendingMigration = proposed;
    await navigate('versions');
    toast(
      'Review the proposed change and existing data in the migration preview: ' + error.message,
      true,
    );
  }
}
async function navigate(next) {
  if (!primaryTabs.includes(next) && next !== 'packs' && next !== 'clients') advancedTools = true;
  tab = next;
  if (next === 'activity') activity = await request(`/api/apps/${d.id}/activity`);
  if (next === 'build') await buildPlan();
  render();
}
async function buildPlan() {
  selected = new Set([...selected].filter((id) => d.models.some((m) => m.id === id)));
  plan = selected.size
    ? await request(`/api/apps/${d.id}/build-plan`, {
        method: 'POST',
        body: JSON.stringify({ models: [...selected] }),
      })
    : null;
}
function header(eyebrow, title, description, actions = '') {
  return `<div class="page-heading"><div><div class="eyebrow">${eyebrow}</div><h1>${title}</h1><p>${description}</p></div><div class="heading-actions">${actions}</div></div>`;
}
function empty(title, text, action, label) {
  return `<div class="empty-state"><span class="empty-icon">${icon('leaf', 28)}</span><h2>${title}</h2><p>${text}</p>${action ? `<button class="primary" data-action="${action}">${icon('plus', 15)}${label}</button>` : ''}</div>`;
}
function badge(text, cls = '') {
  return `<span class="badge ${cls}">${esc(text)}</span>`;
}
function pageOverview() {
  return setupHome(d, editingPack(), lastBuildRevision);
}

function modelCard(m, i = 0) {
  const flows = d.workflows.filter((w) => w.model === m.id && w.enabled).length;
  return `<article class="model-card"><div class="model-card-top"><span class="model-avatar tone-${i % 3}">${icon(i === 1 ? 'users' : i === 2 ? 'flow' : 'database', 22)}</span>${badge(m.enabled ? 'Enabled' : 'Disabled', m.enabled ? 'green' : '')}</div><h3>${esc(m.name)}</h3><p>${esc(m.description) || 'A custom model for your client’s business.'}</p><div class="model-card-bottom"><span>${m.fields.length} fields <b>·</b> ${flows} workflow${flows === 1 ? '' : 's'}</span><button data-model-open="${m.id}" aria-label="Open ${esc(m.name)}">${icon('arrow', 18)}</button></div></article>`;
}
function pageModels() {
  const m = model();
  return `${header('APPLICATION / DATA', 'What information does your client need?', 'Each data model becomes a form and a list. Start with one, such as Employees or Orders.', `<button class="primary" data-action="new-model">${icon('plus', 16)}New form</button>`)}${!m ? empty('Everything starts with a model', 'A model can be a lead, employee, order, project, or anything your client needs.', 'new-model', 'Create form') : `<div class="workspace-grid"><aside class="list-panel"><div class="list-title">FORMS <span>${d.models.length}</span></div>${d.models.map((m) => `<button class="list-item ${m.id === model().id ? 'active' : ''}" data-select-model="${m.id}">${icon('database', 17)}<span>${esc(m.name)}<small>${m.fields.length} fields</small></span><span class="status-dot ${m.enabled ? 'on' : ''}"></span></button>`).join('')}<button class="list-add" data-action="new-model">${icon('plus', 15)}Add a model</button></aside><section class="panel model-editor"><div class="editor-heading"><div class="model-heading"><span class="model-avatar">${icon('database', 23)}</span><div><h2>${esc(m.name)}</h2><code>${m.id}</code></div></div><div class="inline-actions"><label class="switch-label"><input type="checkbox" data-enable-model="${m.id}" ${m.enabled ? 'checked' : ''}>Enabled</label><button class="icon-button" data-action="edit-model" aria-label="Edit model">${icon('settings', 17)}</button></div></div><p class="muted">${esc(m.description)}</p><div class="subheading"><h3>Fields <span>${m.fields.length}</span></h3><button class="button small" data-action="safeguards">Record safeguards</button><button class="button small" data-action="new-field">${icon('plus', 14)}Add field</button></div><div class="table-wrap"><table class="fields-table"><thead><tr><th>FIELD NAME</th><th>TYPE</th><th>RULES</th><th></th></tr></thead><tbody>${m.fields.map((f) => `<tr><td><strong>${esc(f.name)}</strong><code>${f.id}</code></td><td>${badge(f.type)}${f.formula || f.rollup ? ' ' + badge('Calculated', 'green') : ''}${f.type === 'relation' ? `<small class="relation-target">→ ${esc(modelName(f.relation))}</small>` : ''}</td><td>${f.required ? badge('Required', 'outline') : ''} ${f.unique ? badge('Unique', 'outline') : ''}${!f.required && !f.unique ? '<span class="muted">Optional</span>' : ''}</td><td><button class="text-button" data-edit-field="${f.id}">Edit</button></td></tr>`).join('')}</tbody></table></div><div class="info-box">${icon('database', 17)}<p>Forms and tables are created from these fields. Related records are checked by the server, and existing data is protected when the model changes.</p></div></section></div>`}`;
}
function pageWorkflows() {
  const w = workflow(),
    m = d.models.find((m) => m.id === w?.model),
    state = m?.fields.find((f) => f.id === w?.field);
  return `${header('APPLICATION / LOGIC', 'Who reviews or approves the work?', 'Choose statuses and allowed moves. A missing Status field can be created here.', `<button class="primary" data-action="new-workflow">${icon('plus', 16)}New approval flow</button>`)}${!w ? empty('Turn a process into a workflow', 'Add a select field to a model, then connect its states with transitions.', 'new-workflow', 'Create workflow') : `<div class="workspace-grid"><aside class="list-panel"><div class="list-title">WORKFLOWS <span>${d.workflows.length}</span></div>${d.workflows.map((x) => `<button class="list-item ${x.id === w.id ? 'active' : ''}" data-select-workflow="${x.id}">${icon('flow', 17)}<span>${esc(x.name)}<small>${esc(modelName(x.model))}</small></span><span class="status-dot ${x.enabled ? 'on' : ''}"></span></button>`).join('')}</aside><section class="workflow-editor"><div class="panel"><div class="editor-heading"><div><h2>${esc(w.name)}</h2><p class="muted">${esc(m.name)} <span class="divider-dot">·</span> State field: ${esc(state.name)}</p></div><div class="inline-actions"><label class="switch-label"><input type="checkbox" data-enable-workflow="${w.id}" ${w.enabled ? 'checked' : ''}>Active</label><button class="icon-button" data-action="edit-workflow" aria-label="Edit approval flow">${icon('settings', 17)}</button></div></div><div class="flow-canvas"><div class="canvas-label">WORKFLOW MAP <span>Start: ${esc(w.initial)} · click a state to give it a time limit</span></div><div data-workflow-graph></div></div></div><div class="panel transitions-panel"><div class="subheading"><div><h3>Allowed moves</h3><p class="muted">Each rule defines one permitted move between states.</p></div><button class="button small" data-action="new-transition">${icon('plus', 14)}Add allowed move</button></div>${w.transitions.length ? w.transitions.map((t) => `<button class="transition-row" data-edit-transition="${t.id}"><span class="transition-icon">${icon('flow', 18)}</span><span class="transition-copy"><strong>${esc(t.name)}</strong><small>${t.condition ? `${esc(m.fields.find((f) => f.id === t.condition.field)?.name)} ${esc(t.condition.operator)} ${esc(t.condition.value)}` : 'No condition · always available to allowed roles'}${t.action ? ' · sets ' + esc(m.fields.find((f) => f.id === t.action.field)?.name) : ''}</small></span><span class="transition-states">${badge(t.from)}${icon('arrow', 14)}${badge(t.to, 'green')}</span><span class="transition-roles">${t.roles.length} role${t.roles.length === 1 ? '' : 's'}</span>${icon('chevron', 15)}</button>`).join('') : '<p class="muted">No transitions yet. Add the first step in this process.</p>'}</div><div class="info-box">${icon('flow', 18)}<p>Transitions run atomically with record validation and an audit event. Users cannot change a workflow state through a regular form.</p></div></section></div>`}`;
}
const badgeColors = ['gray', 'green', 'blue', 'amber', 'red', 'purple', 'teal', 'pink'];
/** List-screen options for one model: view, columns, order, filter, grouping, colours. */
function screenForm(m) {
  const s = m.screen,
    opt = (value, label, current) =>
      `<option value="${esc(value)}" ${value === (current ?? '') ? 'selected' : ''}>${esc(label)}</option>`,
    fieldOptions = (types, current, none) =>
      opt('', none, current) +
      m.fields
        .filter((f) => !types || types.includes(f.type))
        .map((f) => opt(f.id, f.name, current))
        .join(''),
    selects = m.fields.filter((f) => f.type === 'select'),
    coloured = m.fields.filter((f) => ['select', 'multiselect'].includes(f.type));
  return `<form id="screen-form" class="panel"><h2>Model screens</h2><div class="header-actions"><button type="button" class="primary" data-screen-designer>Design this screen</button><button type="button" class="button" data-form-designer>Design the form</button></div><label>Model<select id="screen-model">${d.models.map((x) => `<option value="${x.id}" ${x.id === m.id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label><label>Layout<select name="layout">${[
    ['table', 'Data table'],
    ['cards', 'Record cards'],
    ['kanban', 'Kanban board'],
    ['calendar', 'Calendar'],
  ]
    .map(([v, n]) => opt(v, n, s.layout))
    .join(
      '',
    )}</select></label><label>Board columns from<select name="board">${fieldOptions(['select'], s.board, 'Choose a select field')}</select></label><label>Calendar date<select name="dateField">${fieldOptions(['date', 'datetime'], s.dateField, 'Choose a date field')}</select></label><div class="form-grid"><label>Open sorted by<select name="sortField">${fieldOptions(null, s.sort?.field, 'Newest first')}</select></label><label>Direction<select name="sortDirection">${opt('asc', 'Ascending (A–Z, 1–9)', s.sort?.direction || 'asc')}${opt('desc', 'Descending (Z–A, 9–1)', s.sort?.direction)}</select></label></div><label>Open filtered to<select name="filter">${opt('', 'All records', s.filter ? s.filter.field + '|' + s.filter.value : '')}${selects
    .flatMap((f) =>
      f.options.map((o) =>
        opt(
          f.id + '|' + o,
          f.name + ': ' + o,
          s.filter ? s.filter.field + '|' + s.filter.value : '',
        ),
      ),
    )
    .join(
      '',
    )}</select></label><label>Group table rows by<select name="groupBy">${fieldOptions(['select', 'relation', 'user', 'boolean', 'text'], s.groupBy, 'No grouping')}</select></label><label>Colour rows by<select name="rowColor">${fieldOptions(['select'], s.rowColor, 'No colour')}</select></label><label class="check-label"><input type="checkbox" name="totals" ${s.totals ? 'checked' : ''}> Show a total row for numbers and amounts</label><fieldset class="checkbox-list"><legend>Visible fields</legend>${m.fields.map((f) => `<label><input name="visible" type="checkbox" value="${f.id}" ${s.visible.includes(f.id) ? 'checked' : ''}>${esc(f.name)}</label>`).join('')}</fieldset>${
    coloured.length
      ? `<details class="option-colors"><summary>Badge colours</summary>${coloured
          .map(
            (f) =>
              `<div><strong>${esc(f.name)}</strong>${f.options
                .map(
                  (o) =>
                    `<label><span class="rt-badge c-${esc(f.optionColors?.[o] || 'gray')}" data-color-sample>${esc(o)}</span><select name="color:${esc(f.id)}:${esc(o)}" aria-label="${esc(f.name)} ${esc(o)} colour"><option value="">Automatic</option>${badgeColors.map((c) => `<option value="${c}" ${f.optionColors?.[o] === c ? 'selected' : ''}>${c[0].toUpperCase() + c.slice(1)}</option>`).join('')}</select></label>`,
                )
                .join('')}</div>`,
          )
          .join('')}</details>`
      : ''
  }<button class="button" type="submit">Save screen</button></form>`;
}
function pageDesigner() {
  const m = model();
  return `${header('APPLICATION / EXPERIENCE', 'Make it feel like their software.', 'Set the brand, arrange the screens, and see the result.', `<span class="header-actions"><button class="primary" data-layout-designer>Design layout: menu, top bar, footer</button><button class="button" data-nav="preview">${icon('play', 15)}Full preview</button></span>`)}<div class="designer-grid"><section class="designer-controls"><form id="theme-form" class="panel"><div class="section-top"><h2>Brand & appearance</h2>${icon('design', 18)}</div><div class="theme-presets" role="group" aria-label="Ready-made themes">${themePresets.map((p, i) => `<button type="button" class="theme-preset" data-theme-preset="${i}" style="--preset:${p.primary}" title="${esc(p.name)}"><span></span>${esc(p.name)}</button>`).join('')}</div><label>Application name<input name="name" required maxlength="120" value="${esc(d.name)}"></label><label>Tagline under the name<input name="tagline" maxlength="120" placeholder="Your business workspace" value="${esc(d.theme.tagline || '')}"></label><div class="logo-field"><span class="logo-preview" data-logo-preview>${d.theme.logo ? `<img src="${d.theme.logo}" alt="Current logo">` : esc(d.name.slice(0, 1))}</span><div><label class="button small">Upload logo<input type="file" accept="image/png,image/jpeg,image/webp" data-logo-file hidden></label>${d.theme.logo ? '<button type="button" class="text-button" data-logo-remove>Remove logo</button>' : ''}<small>PNG, JPEG or WebP. Large images are scaled down.</small></div><input type="hidden" name="logo" value="${esc(d.theme.logo || '')}"></div><label>Brand color<div class="color-field"><input name="primary" type="color" value="${d.theme.primary}"><code>${d.theme.primary}</code></div></label><div class="form-grid"><label>Colour mode<select name="mode">${[
    ['light', 'Light'],
    ['dark', 'Dark'],
    ['auto', 'Follow the device'],
  ]
    .map(
      ([v, n]) =>
        `<option value="${v}" ${(d.theme.mode || 'light') === v ? 'selected' : ''}>${n}</option>`,
    )
    .join('')}</select></label><label>Side menu<select name="sidebar">${[
    ['light', 'Light'],
    ['dark', 'Dark'],
    ['brand', 'Brand colour'],
  ]
    .map(
      ([v, n]) =>
        `<option value="${v}" ${(d.theme.sidebar || 'light') === v ? 'selected' : ''}>${n}</option>`,
    )
    .join(
      '',
    )}</select></label></div><label>Navigation<select name="navigation"><option value="sidebar" ${d.theme.navigation === 'sidebar' ? 'selected' : ''}>Sidebar navigation</option><option value="top" ${d.theme.navigation === 'top' ? 'selected' : ''}>Top navigation</option></select></label><div class="form-grid"><label>Typeface<select name="font">${[
    ['sans', 'Modern sans'],
    ['serif', 'Classic serif'],
    ['indic', 'Gujarati & Hindi friendly'],
    ['rounded', 'Friendly rounded'],
    ['geometric', 'Geometric'],
    ['mono', 'Technical mono'],
  ]
    .map(([v, n]) => `<option value="${v}" ${d.theme.font === v ? 'selected' : ''}>${n}</option>`)
    .join(
      '',
    )}</select></label><label>Density<select name="density"><option value="comfortable" ${d.theme.density === 'comfortable' ? 'selected' : ''}>Comfortable</option><option value="compact" ${d.theme.density === 'compact' ? 'selected' : ''}>Compact</option></select></label></div><label>Corner radius <output>${d.theme.radius}px</output><input type="range" name="radius" min="0" max="24" value="${d.theme.radius}"></label><label>Sign-in page message (exported app)<textarea name="loginMessage" maxlength="300" rows="2" placeholder="Welcome to your ${esc(d.name)} workspace.">${esc(d.theme.loginMessage || '')}</textarea></label><button class="primary" type="submit">Save appearance ${icon('check', 15)}</button></form>${m ? screenForm(m) : ''}</section><section class="designer-preview"><div class="preview-browser"><span></span><span></span><span></span><div>${esc(d.name)} / live preview</div>${badge('Saved definition', 'green')}</div><div id="client-mount"></div><p class="muted preview-help">This is a working app preview. Record changes here are saved to this workspace.</p></section></div>`;
}
function pageRoles() {
  return `${header('APPLICATION / PERMISSIONS', 'The right access. For each person.', 'Set model permissions, then test them in the client preview.', `<button class="primary" data-action="new-role">${icon('plus', 16)}Add role</button>`)}<div class="warning-note">${icon('users', 19)}<div><strong>Accounts and client memberships are enforced.</strong><p>People sign in with individual accounts. Assign each person to this client workspace below. Owner preview can simulate a role without changing their membership.</p></div></div><div class="roles-grid">${d.roles.map((role) => `<article class="panel role-panel"><div class="section-top"><div class="role-title"><span class="model-avatar">${icon('users', 20)}</span><div><h2>${esc(role.name)}</h2><code>${role.id}</code></div></div>${role.id === 'admin' ? badge('Client admin', 'green') : ''}</div><div class="table-wrap"><table class="permissions-table"><thead><tr><th>MODEL</th>${['read', 'create', 'update', 'delete'].map((p) => `<th>${p.toUpperCase()}</th>`).join('')}<th>RECORDS</th><th>FIELDS</th></tr></thead><tbody>${d.models.map((m) => `<tr><td>${esc(m.name)}</td>${['read', 'create', 'update', 'delete'].map((p) => `<td><input type="checkbox" aria-label="${esc(role.name)} ${p} ${esc(m.name)}" data-permission="${p}" data-role="${role.id}" data-permission-model="${m.id}" ${role.permissions.find((x) => x.model === m.id)?.[p] ? 'checked' : ''}></td>`).join('')}<td>${scopePicker(role, m)}</td><td>${fieldAccessButton(role, m)}</td></tr>`).join('')}</tbody></table></div><p class="role-note">Missing permissions default to deny. Workflow actions also check their allowed roles.</p></article>`).join('')}</div>`;
}
function pagePreview() {
  return `${header('APPLICATION / PREVIEW', 'Meet your client’s next workspace.', 'A live app, generated from your saved definition.', `<button class="button" data-nav="designer">${icon('design', 16)}Customize</button><button class="primary" data-nav="build">${icon('box', 16)}Build this app</button>`)}<div class="preview-browser"><span></span><span></span><span></span><div>localhost / ${esc(slug(d.name))}</div>${badge('Live preview', 'green')}</div><div id="client-mount"></div>`;
}
function pageBuild() {
  return `${header('APPLICATION / DELIVERY', 'Their app. Only their app.', 'Choose the models to include. We’ll resolve relationships and package the source.', `<button class="button" data-action="backup">${icon('download', 16)}Definition backup</button>`)}<div class="build-grid"><section><div class="panel"><div class="section-top"><h2>Choose your modules</h2>${badge(`${selected.size} selected`, 'green')}</div><p class="muted">Every model brings its screen, fields, and enabled workflows.</p>${d.models.length ? d.models.map((m) => `<label class="build-module"><input type="checkbox" data-build-model="${m.id}" ${selected.has(m.id) ? 'checked' : ''}><span class="model-avatar">${icon('database', 21)}</span><span><strong>${esc(m.name)}</strong><small>${m.fields.length} fields · ${d.workflows.filter((w) => w.model === m.id && w.enabled).length} workflows</small></span>${plan?.dependencies.includes(m.id) ? badge('Dependency', 'amber') : ''}</label>`).join('') : '<p class="muted">Create a form first.</p>'}</div><div class="panel build-explanation"><h2>A small, independent application.</h2>${[
    [
      'check',
      'Your selected models & screens',
      'No unrelated model definitions or sample records.',
    ],
    [
      'flow',
      'Only the workflow rules you enabled',
      'The workflow engine is omitted if no workflow is selected.',
    ],
    [
      'code',
      'Source you can own and extend',
      'Node.js + TypeScript, SQLite, browser JavaScript and CSS.',
    ],
    [
      'leaf',
      'No builder or external service required',
      'Shared CRUD and validation remain as necessary runtime code.',
    ],
  ]
    .map(
      ([i, t, s]) =>
        `<div>${icon(i, 19)}<span><strong>${t}</strong><small>${s}</small></span></div>`,
    )
    .join(
      '',
    )}</div></section><aside><div class="build-summary"><span class="summary-icon">${icon('box', 29)}</span><div class="eyebrow">BUILD SUMMARY</div><h2>${esc(d.name)}</h2><p>Definition revision ${d.revision}</p><div class="summary-line"><span>Models included</span><strong>${plan?.models.length || 0}</strong></div><div class="summary-line"><span>Active workflows</span><strong>${plan?.workflows.length || 0}</strong></div><div class="summary-line"><span>Field validators</span><strong>${plan?.fieldTypes.length || 0}</strong></div><div class="summary-line"><span>Related dependencies</span><strong>${plan?.dependencies.length || 0}</strong></div>${plan?.dependencies.length ? `<div class="dependency-note">Automatically included: ${plan.dependencies.map((id) => esc(modelName(id))).join(', ')}. Related models are needed to preserve data integrity.</div>` : ''}<div class="summary-separator"></div><small class="manifest-label">INCLUDED FIELD TYPES</small><div class="type-pills">${plan?.fieldTypes.map((t) => badge(t)).join('') || '<span>Select a model to see the build plan.</span>'}</div><button class="primary export-button" data-action="export" ${!plan ? 'disabled' : ''}>${icon('download', 18)}Generate & download ZIP</button><small class="summary-bottom">No installation or paid API needed.<br>Extract → npm start → open localhost:4318</small></div><div class="delivery-note"><strong>Local prototype export</strong><p>Exports include source and a build manifest, with an empty database. Authentication, production hosting, and schema migrations remain deployment work.</p></div></aside></div>`;
}
function pageActivity() {
  return `${header('APPLICATION / HISTORY', 'Every meaningful change, recorded.', 'The latest 100 events for this client workspace.', `<button class="button" data-action="refresh-activity">${icon('activity', 16)}Refresh</button>`)}<section class="panel retention-panel"><label>Keep the activity log of all workspaces for<select data-retention aria-describedby="retention-help">${[
    [0, 'Always (never remove)'],
    [90, '90 days'],
    [180, '6 months'],
    [365, '1 year'],
    [730, '2 years'],
    [1825, '5 years'],
    [2555, '7 years'],
  ]
    .map(([v, n]) => `<option value="${v}">${n}</option>`)
    .join(
      '',
    )}</select></label><small id="retention-help">Older entries are removed once an hour. Check how long your client must keep records (tax, labour or contract rules) before shortening this.</small></section><section class="panel activity-panel">${activity.map((a) => `<div class="activity-row"><span class="activity-symbol">${icon(a.event.startsWith('workflow') ? 'flow' : a.event.startsWith('build') ? 'box' : a.event.startsWith('record') ? 'database' : 'settings', 18)}</span><div><strong>${esc(a.event.replaceAll('.', ' / ').replaceAll('_', ' '))}</strong><small>${esc(a.actor)}${a.model ? ' · ' + esc(modelName(a.model)) : ''}${a.detail.revision ? ' · revision ' + a.detail.revision : ''}${a.detail.from ? ' · ' + esc(a.detail.from) + ' → ' + esc(a.detail.to) : ''}</small></div><time>${esc(new Date(a.at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }))}</time></div>`).join('') || '<p class="muted">Your application history will appear here.</p>'}</section>`;
}
function render() {
  cleanup?.();
  cleanup = null;
  const content = {
    experience: () =>
      header(
        'APPLICATION / CUSTOMIZE',
        'Build the app your client needs.',
        'Pages, form behavior, related records, buttons and onboarding are saved as editable definitions.',
      ) + '<section id="experience-mount"></section>',
    modules: () =>
      header(
        'APPLICATION / MODULES',
        'Shape every module around your client.',
        'Add, edit, regroup and remove modules. Models and workflows remain fully editable.',
      ) + '<section id="modules-mount"></section>',
    packs: () =>
      header(
        'APPLICATION / BUSINESS PACKS',
        'Start with the way your team works.',
        'Select operational modules, review dependencies, then customize the models and flows.',
      ) + '<section id="packs-mount"></section>',
    overview: pageOverview,
    models: pageModels,
    workflows: pageWorkflows,
    designer: pageDesigner,
    roles: pageRoles,
    preview: pagePreview,
    build: pageBuild,
    activity: pageActivity,
    reports: () =>
      header(
        'APPLICATION / INSIGHTS',
        'Understand the work.',
        'Count, group, and summarize your records without writing queries.',
      ) + '<section class="panel" id="report-mount"></section>',
    automations: () =>
      header(
        'APPLICATION / AUTOMATION',
        'Let the process do the work.',
        'Event rules, schedules, ordered actions, and durable execution.',
      ) + '<section class="panel" id="automations-mount"></section>',
    clients: () =>
      header(
        'STUDIO / CLIENTS',
        'Every client, at a glance.',
        'Plans, usage against their limits, and pausing a workspace.',
      ) + '<section id="admin-mount"></section>',
    api: () =>
      header(
        'APPLICATION / API',
        'Connect other software.',
        'API keys, a reference for developers, and webhooks that send record changes as they happen.',
      ) + '<section id="api-mount"></section>',
    integrations: () =>
      header(
        'APPLICATION / CONNECTIONS',
        'Connect the right tools.',
        'Configure per-client credentials and start with test mode.',
      ) + '<section id="connectors-mount"></section>',
    notifications: () =>
      header(
        'APPLICATION / INBOX',
        'Keep the team in the loop.',
        'Notifications for your account in this client workspace.',
      ) + '<section id="inbox-mount"></section>',
    versions: () =>
      header(
        'APPLICATION / LIFECYCLE',
        'Change with confidence.',
        'Version history, reviewed migrations, backups, and immutable releases.',
      ) + '<section class="panel" id="versions-mount"></section>',
  }[tab]();
  $('#studio').innerHTML =
    `<aside class="studio-sidebar"><a class="brand" href="#overview" data-nav="overview"><img src="/mark.svg" alt=""><span>forma<span class="brand-dot">.</span><small>ENTERPRISE STUDIO</small></span></a>${editingPack() ? `<div class="pack-context"><small>PACK EDITOR</small><strong>${esc(d.name.replace(/ — pack editor$/, ''))}</strong><span>Reusable template</span><button class="text-button" data-action="return-client">← Back to client project</button></div>` : `<div class="workspace-selector"><span class="workspace-letter">${esc(d.name[0])}</span><select aria-label="Client workspace" id="workspace">${apps.map((a) => `<option value="${a.id}" ${a.id === d.id ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select></div>`}<div class="sidebar-section-label">BUILD YOUR APPLICATION</div><nav class="studio-nav" aria-label="Studio navigation">${tabs
      .filter((t) => primaryTabs.includes(t[0]) && (!editingPack() || t[0] !== 'build'))
      .map(
        ([id, label, i], idx) =>
          `${id === 'build' ? '<div class="nav-divider"></div><div class="sidebar-section-label">DELIVER & MONITOR</div>' : ''}<button data-nav="${id}" class="${tab === id ? 'active' : ''}">${icon(i)}<span>${label}</span>${id === 'models' ? `<small>${d.models.length}</small>` : id === 'workflows' ? `<small>${d.workflows.length}</small>` : ''}</button>`,
      )
      .join(
        '',
      )}<div class="nav-divider"></div><button data-nav="packs" class="${tab === 'packs' ? 'active' : ''}">${icon('box')}<span>Reusable pack library</span></button><button data-nav="clients" class="${tab === 'clients' ? 'active' : ''}">${icon('users')}<span>Clients & plans</span></button><button data-action="toggle-advanced" class="advanced-toggle" aria-expanded="${advancedTools}">${icon('settings')}<span>${advancedTools ? 'Hide advanced tools' : 'Show advanced tools'}</span></button>${
      advancedTools
        ? tabs
            .filter(
              (t) =>
                (!primaryTabs.includes(t[0]) && t[0] !== 'packs' && t[0] !== 'clients') ||
                (editingPack() && t[0] === 'build'),
            )
            .map(
              ([id, label, i]) =>
                `<button data-nav="${id}" class="${tab === id ? 'active' : ''}">${icon(i)}<span>${label}</span></button>`,
            )
            .join('')
        : ''
    }</nav><div class="sidebar-bottom"><div class="local-card"><span class="local-icon">${icon('leaf', 18)}</span><strong>Made for your clients.</strong><p>One studio.<br>Many ways of working.</p><button data-action="new-app">${icon('plus', 14)}New client workspace</button></div><div class="profile"><span>YOU</span><div><strong>Your studio</strong><small>Local development</small></div><span class="online-dot"></span></div></div></aside><div class="studio-body"><header class="topbar"><div class="breadcrumb">${editingPack() ? 'Pack library' : 'Workspace'} ${icon('chevron', 12)} <strong>${esc(d.name)}</strong> ${icon('chevron', 12)} <span>${tabs.find((t) => t[0] === tab)[1]}</span></div><div class="topbar-right"><span class="save-state"><i></i>Saved revision</span><span class="revision">v${d.revision}</span><button data-action="architecture" class="help-button" aria-label="How Forma works">?</button></div></header><main class="studio-main">${editingPack() ? `<section class="pack-editor-banner"><div><strong>Editing a reusable pack</strong><p>1. Choose modules → 2. Edit fields and workflows → 3. Save the pack. Client projects keep their current setup.</p></div><button class="primary" data-action="save-pack-editor">Save pack</button><button class="button" data-action="return-client">Back to client project</button></section>` : ''}${setupPath(editingPack(), tab)}${content}${setupButtons(editingPack(), tab)}<footer class="studio-footer"><span>FORMA STUDIO <b> / </b> A foundation for the software you imagine.</span><span>Local prototype · v0.6</span></footer></main></div>`;
  $('#studio').onclick = safe(async (e) => {
    const nav = e.target.closest('[data-nav]');
    if (nav) {
      e.preventDefault();
      return navigate(nav.dataset.nav);
    }
    const mo = e.target.closest('[data-model-open]');
    if (mo) {
      modelId = mo.dataset.modelOpen;
      return navigate('models');
    }
    const sm = e.target.closest('[data-select-model]');
    if (sm) {
      modelId = sm.dataset.selectModel;
      return render();
    }
    const sw = e.target.closest('[data-select-workflow]');
    if (sw) {
      workflowId = sw.dataset.selectWorkflow;
      return render();
    }
    const field = e.target.closest('[data-edit-field]');
    if (field) return fieldDialog(field.dataset.editField);
    const transition = e.target.closest('[data-edit-transition]');
    if (transition) return transitionDialog(transition.dataset.editTransition);
    const action = e.target.closest('[data-action]');
    if (action) await actions[action.dataset.action]?.(action);
  });
  $('#studio').onchange = safe(async (e) => {
    const el = e.target;
    if (el.id === 'workspace') return load(el.value);
    if (el.dataset.enableModel) {
      await save(
        (n) => (n.models.find((m) => m.id === el.dataset.enableModel).enabled = el.checked),
      );
      selected = new Set(d.models.filter((m) => m.enabled).map((m) => m.id));
      render();
    }
    if (el.dataset.enableWorkflow) {
      await save(
        (n) => (n.workflows.find((w) => w.id === el.dataset.enableWorkflow).enabled = el.checked),
      );
      render();
    }
    if (el.dataset.buildModel) {
      el.checked ? selected.add(el.dataset.buildModel) : selected.delete(el.dataset.buildModel);
      await buildPlan();
      render();
    }
    if (el.dataset.scopeRole) {
      await save((n) => {
        const p = n.roles
          .find((r) => r.id === el.dataset.scopeRole)
          .permissions.find((p) => p.model === el.dataset.scopeModel);
        if (!p) return;
        const [match, field] = el.value.split(':');
        if (match && field) p.scope = { match, field };
        else delete p.scope;
      });
      render();
    }
    if (el.dataset.permission) {
      await save((n) => {
        const role = n.roles.find((r) => r.id === el.dataset.role);
        let p = role.permissions.find((p) => p.model === el.dataset.permissionModel);
        if (!p) {
          p = {
            model: el.dataset.permissionModel,
            read: false,
            create: false,
            update: false,
            delete: false,
          };
          role.permissions.push(p);
        }
        p[el.dataset.permission] = el.checked;
        if (el.dataset.permission === 'read' && !el.checked) {
          p.create = false;
          p.update = false;
          p.delete = false;
          delete p.scope;
          delete p.fields;
        }
        if (el.dataset.permission !== 'read' && el.checked) p.read = true;
      });
      render();
    }
  });
  sessionControls(document.querySelector('.studio-body'));
  document
    .querySelectorAll('[data-field-access]')
    .forEach(
      (b) =>
        (b.onclick = () => fieldAccessDialog(b.dataset.fieldAccess, b.dataset.fieldAccessModel)),
    );
  if ($('[data-retention]')) {
    const select = $('[data-retention]');
    request('/api/audit-retention')
      .then((r) => (select.value = String(r.days)))
      .catch((e) => toast(e.message, true));
    select.onchange = safe(async () => {
      const r = await request('/api/audit-retention', {
        method: 'PUT',
        body: JSON.stringify({ days: Number(select.value) }),
      });
      toast(
        r.days
          ? `Activity is kept for ${select.selectedOptions[0].text}. ${r.removed} older entries removed.`
          : 'Activity is kept forever.',
      );
      activity = await request(`/api/apps/${d.id}/activity`);
    });
  }
  if (tab === 'roles') {
    const section = document.createElement('section');
    section.className = 'panel members-panel';
    document.querySelector('.roles-grid').after(section);
    mountMembers(section, `/api/apps/${d.id}`, d.roles).catch((e) => toast(e.message, true));
  }
  if ($('#experience-mount')) mountExperienceStudio($('#experience-mount'), d, save, render);
  if ($('#modules-mount'))
    mountWorkspaceModules($('#modules-mount'), d, save, render, applyProposal, (target, id) => {
      if (target === 'models') modelId = id;
      else workflowId = id;
      navigate(target);
    }).catch((e) => toast(e.message, true));
  if ($('#packs-mount'))
    mountBusinessPacks($('#packs-mount'), d, applyProposal, async (next) => {
      await refreshApps();
      tab = editingPack(next) && next.models?.length ? 'modules' : 'models';
      await load(next.id);
    })
      .then(() => {
        if (openPackSave) {
          openPackSave = false;
          $('#packs-mount [data-save-pack]')?.click();
        }
      })
      .catch((e) => toast(e.message, true));
  if ($('#automations-mount'))
    mountAutomationStudio($('#automations-mount'), d, `/api/apps/${d.id}`, save, render).catch(
      (e) => toast(e.message, true),
    );
  if ($('#admin-mount'))
    mountAdmin($('#admin-mount'), async (id) => {
      tab = 'overview';
      await load(id);
    }).catch((e) => toast(e.message, true));
  if ($('#api-mount'))
    mountApiStudio($('#api-mount'), d, `/api/apps/${d.id}`).catch((e) => toast(e.message, true));
  if ($('#connectors-mount'))
    mountConnector($('#connectors-mount'), `/api/apps/${d.id}`).catch((e) =>
      toast(e.message, true),
    );
  if ($('#inbox-mount'))
    mountInbox($('#inbox-mount'), `/api/apps/${d.id}`).catch((e) => toast(e.message, true));
  if ($('#report-mount')) mountReports($('#report-mount'), d, `/api/apps/${d.id}`);
  if ($('[data-workflow-graph]')) mountWorkflowGraph($('[data-workflow-graph]'));
  $('[data-layout-designer]')?.addEventListener('click', () => layoutDesigner());
  $('[data-screen-designer]')?.addEventListener('click', () =>
    openScreenDesigner({
      d,
      model: model().id,
      base: `/api/apps/${d.id}`,
      onSave: async (screen) => {
        await save(
          (n) => (n.models.find((x) => x.id === model().id).screen = screen),
          'Screen saved',
        );
        render();
      },
    }),
  );
  $('[data-form-designer]')?.addEventListener('click', () =>
    designForm({ d, model: model().id, save: (fn) => save(fn, 'Form saved') }).then(
      (saved) => saved && render(),
    ),
  );
  if ($('#versions-mount'))
    mountVersions($('#versions-mount'), d, `/api/apps/${d.id}`, pendingMigration, async (next) => {
      d = next;
      pendingMigration = null;
      toast('Migration applied. A backup was saved.');
      render();
    }).catch((e) => toast(e.message, true));
  if ($('#client-mount')) cleanup = mountRuntime($('#client-mount'), d, `/api/apps/${d.id}`);
  if ($('#theme-form')) {
    $('#theme-form').onsubmit = safe(async (e) => {
      e.preventDefault();
      const f = new FormData(e.target);
      await save((n) => {
        n.name = f.get('name').trim();
        const optional = (key) => String(f.get(key) || '').trim();
        n.theme = {
          primary: f.get('primary'),
          radius: Number(f.get('radius')),
          font: f.get('font'),
          density: f.get('density'),
          navigation: f.get('navigation'),
          mode: f.get('mode'),
          sidebar: f.get('sidebar'),
          ...(optional('logo') ? { logo: optional('logo') } : {}),
          ...(optional('tagline') ? { tagline: optional('tagline') } : {}),
          ...(optional('loginMessage') ? { loginMessage: optional('loginMessage') } : {}),
        };
      });
      render();
    });
    $('#theme-form input[type="color"]').oninput = (e) =>
      ($('#theme-form .color-field code').textContent = e.target.value);
    $('#theme-form input[type="range"]').oninput = (e) =>
      ($('#theme-form output').textContent = e.target.value + 'px');
    const form = $('#theme-form');
    form.querySelectorAll('[data-theme-preset]').forEach(
      (b) =>
        (b.onclick = () => {
          const p = themePresets[Number(b.dataset.themePreset)];
          for (const key of ['primary', 'font', 'density', 'mode', 'sidebar', 'navigation'])
            if (p[key]) form.elements[key].value = p[key];
          form.elements.radius.value = p.radius;
          form.querySelector('output').textContent = p.radius + 'px';
          form.querySelector('.color-field code').textContent = p.primary;
          toast(`${p.name} applied to the form. Save appearance to keep it.`);
        }),
    );
    form.querySelector('[data-logo-file]').onchange = safe(async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      const logo = await shrinkLogo(file);
      form.elements.logo.value = logo;
      form.querySelector('[data-logo-preview]').innerHTML = `<img src="${logo}" alt="New logo">`;
      toast('Logo ready. Save appearance to keep it.');
    });
    form.querySelector('[data-logo-remove]')?.addEventListener('click', () => {
      form.elements.logo.value = '';
      form.querySelector('[data-logo-preview]').textContent = d.name.slice(0, 1);
    });
  }
  if ($('#screen-model'))
    $('#screen-model').onchange = (e) => {
      modelId = e.target.value;
      render();
    };
  $('#screen-form')
    ?.querySelectorAll('.option-colors select')
    .forEach(
      (select) =>
        (select.onchange = () =>
          (select.previousElementSibling.className = `rt-badge c-${select.value || 'gray'}`)),
    );
  if ($('#screen-form'))
    $('#screen-form').onsubmit = safe(async (e) => {
      e.preventDefault();
      const f = new FormData(e.target);
      const pick = (key) => f.get(key) || undefined,
        [filterField, filterValue] = String(f.get('filter') || '').split('|');
      await save((n) => {
        const target = n.models.find((m) => m.id === model().id);
        target.screen = Object.fromEntries(
          Object.entries({
            layout: f.get('layout'),
            // Keeps the column order from the screen designer; newly ticked fields go last.
            visible: [
              ...target.screen.visible.filter((id) => f.getAll('visible').includes(id)),
              ...f.getAll('visible').filter((id) => !target.screen.visible.includes(id)),
            ],
            card: target.screen.card,
            table: target.screen.table,
            board: pick('board'),
            dateField: pick('dateField'),
            sort: pick('sortField')
              ? { field: f.get('sortField'), direction: f.get('sortDirection') }
              : undefined,
            filter: filterField ? { field: filterField, value: filterValue } : undefined,
            groupBy: pick('groupBy'),
            rowColor: pick('rowColor'),
            totals: f.has('totals') || undefined,
          }).filter(([, v]) => v !== undefined),
        );
        for (const field of target.fields) {
          if (!['select', 'multiselect'].includes(field.type)) continue;
          const colors = Object.fromEntries(
            field.options.map((o) => [o, f.get(`color:${field.id}:${o}`)]).filter(([, c]) => c),
          );
          if (Object.keys(colors).length) field.optionColors = colors;
          else delete field.optionColors;
        }
      });
      render();
    });
}
function openDialog(title, subtitle, fields, onSubmit, extra = '') {
  const dialog = $('#modal');
  dialog.innerHTML = `<form id="modal-form"><header><div><small>${subtitle}</small><h2>${title}</h2></div><button type="button" class="icon-button" data-close aria-label="Close">×</button></header><div class="modal-error" role="alert" hidden></div><div class="modal-fields">${fields}</div><footer>${extra}<span></span><button type="button" class="button" data-close>Cancel</button><button type="submit" class="primary">Save ${icon('check', 15)}</button></footer></form>`;
  dialog.querySelectorAll('[data-close]').forEach((b) => (b.onclick = () => dialog.close()));
  dialog.querySelector('form').onsubmit = async (e) => {
    e.preventDefault();
    const submit = e.target.querySelector('[type="submit"]');
    submit.disabled = true;
    try {
      await onSubmit(new FormData(e.target));
      dialog.close();
      render();
    } catch (error) {
      const box = dialog.querySelector('.modal-error');
      box.textContent = error.message;
      box.hidden = false;
      if (pendingMigration) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'button';
        button.textContent = 'Review as data migration';
        button.onclick = () => {
          dialog.close();
          navigate('versions');
        };
        box.append(document.createElement('br'), button);
      }
    } finally {
      submit.disabled = false;
    }
  };
  dialog.showModal();
  return dialog;
}
function modelDialog(edit = false) {
  const m = edit ? model() : null;
  const dialog = openDialog(
    m ? 'Edit form' : 'Create a form',
    'APPLICATION BUILDING BLOCK',
    `<label>Form name<input name="name" required maxlength="120" placeholder="e.g. Projects, Invoices, Customers" value="${esc(m?.name || '')}"></label><label>Description<textarea name="description" rows="3" maxlength="1000" placeholder="What will your client track here?">${esc(m?.description || '')}</textarea></label>${!m ? '<div class="info-box"><p>We’ll add a required Name field to get you started. You can add custom fields next.</p></div>' : ''}`,
    async (f) => {
      const id = m?.id || unique(f.get('name'), d.models);
      await save((n) => {
        if (m)
          Object.assign(
            n.models.find((x) => x.id === id),
            { name: f.get('name').trim(), description: f.get('description') },
          );
        else {
          n.models.push({
            id,
            name: f.get('name').trim(),
            description: f.get('description'),
            enabled: true,
            fields: [{ id: 'name', name: 'Name', type: 'text', required: true }],
            screen: { layout: 'table', visible: ['name'] },
          });
          n.roles.forEach((r) =>
            r.permissions.push({
              model: id,
              read: ['admin', 'member', 'viewer'].includes(r.id),
              create: ['admin', 'member'].includes(r.id),
              update: ['admin', 'member'].includes(r.id),
              delete: r.id === 'admin',
            }),
          );
        }
      });
      modelId = id;
      selected.add(id);
    },
    m ? '<button type="button" class="danger-text" data-remove-model>Remove model</button>' : '',
  );
  dialog.querySelector('[data-remove-model]')?.addEventListener(
    'click',
    safe(async (e) => {
      if (!confirmButton(e.target)) return;
      await save((n) => {
        n.models = n.models.filter((x) => x.id !== m.id);
        if (n.modules)
          n.modules = n.modules.map((group) => ({
            ...group,
            models: group.models.filter((id) => id !== m.id),
          }));
        n.workflows = n.workflows.filter((w) => w.model !== m.id);
        if (n.automations) n.automations = n.automations.filter((a) => a.model !== m.id);
        forgetInDocuments(n, m.id);
        n.roles.forEach((r) => (r.permissions = r.permissions.filter((p) => p.model !== m.id)));
        if (n.businessPacks)
          n.businessPacks = n.businessPacks
            .map((p) => ({
              ...p,
              models: p.models.filter((id) => id !== m.id),
              ...(p.moduleModels
                ? {
                    moduleModels: Object.fromEntries(
                      Object.entries(p.moduleModels).map(([key, ids]) => [
                        key,
                        ids.filter((id) => id !== m.id),
                      ]),
                    ),
                  }
                : {}),
            }))
            .filter((p) => p.models.length);
      });
      selected.delete(m.id);
      dialog.close();
      render();
    }),
  );
}
function confirmButton(button) {
  if (button.dataset.confirm === 'yes') return true;
  button.dataset.confirm = 'yes';
  button.textContent = 'Click again to confirm';
  return false;
}
function fieldDialog(id) {
  const m = model(),
    f = m.fields.find((f) => f.id === id);
  let readCalculation = () => undefined;
  const types = [
    'text',
    'textarea',
    'email',
    'phone',
    'number',
    'currency',
    'boolean',
    'date',
    'datetime',
    'time',
    'url',
    'select',
    'multiselect',
    'file',
    'image',
    'signature',
    'location',
    'user',
    'relation',
  ];
  const typeLabels = {
    datetime: 'Date & time',
    time: 'Time',
    url: 'Web link (URL)',
    select: 'Select (one option)',
    multiselect: 'Multi-select (several options)',
    file: 'File (document upload)',
    image: 'Image (photo upload)',
    signature: 'Signature (drawn on screen)',
    location: 'GPS location (map point)',
    user: 'Team member (assigned person)',
  };
  const dialog = openDialog(
    f ? 'Edit field' : 'Add a field',
    esc(m.name.toUpperCase()),
    `<div class="form-grid"><label>Field name<input name="name" required maxlength="120" value="${esc(f?.name || '')}" placeholder="e.g. Customer email"></label><label>Data type<select name="type">${types.map((t) => `<option value="${t}" ${f?.type === t ? 'selected' : ''}>${typeLabels[t] || t[0].toUpperCase() + t.slice(1)}</option>`).join('')}</select></label></div><label data-options>Options (one per line)<textarea name="options" rows="4" placeholder="Draft&#10;Submitted&#10;Approved">${esc(f?.options?.join('\n') || '')}</textarea></label><label data-relation>Related model<select name="relation">${d.models.map((x) => `<option value="${x.id}" ${f?.relation === x.id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label><div class="inline-checkboxes"><label><input name="required" type="checkbox" ${f?.required ? 'checked' : ''}>Required field</label><label><input name="unique" type="checkbox" ${f?.unique ? 'checked' : ''}>Unique value</label></div><div class="info-box"><p>Field identifiers stay stable. Type changes and field removal are blocked when this model contains records.</p></div>`,
    async (data) => {
      const field = {
        id: f?.id || unique(data.get('name'), m.fields),
        name: data.get('name').trim(),
        type: data.get('type'),
        required: data.has('required'),
        unique: data.has('unique'),
      };
      if (field.type === 'select' || field.type === 'multiselect')
        field.options = data
          .get('options')
          .split('\n')
          .map((s) => s.trim())
          .filter(Boolean);
      if (field.type === 'relation') field.relation = data.get('relation');
      // Keep the colours of options that still exist (and the other new field settings).
      if (f?.optionColors && field.options) {
        const kept = Object.fromEntries(
          Object.entries(f.optionColors).filter(([o]) => field.options.includes(o)),
        );
        if (Object.keys(kept).length) field.optionColors = kept;
      }
      for (const key of ['help', 'placeholder', 'defaultValue', 'width'])
        if (f && f[key] !== undefined && f.type === field.type) field[key] = f[key];
      const formula = readCalculation();
      if (formula) field.formula = formula;
      if (f?.showWhen) field.showWhen = structuredClone(f.showWhen);
      const rollup = readCalculation.rollup?.();
      if (rollup) field.rollup = rollup;
      if (['number', 'currency'].includes(field.type)) {
        if (data.get('minimum') !== '') field.minimum = Number(data.get('minimum'));
        if (data.get('maximum') !== '') field.maximum = Number(data.get('maximum'));
      }
      await save((n) => {
        const target = n.models.find((x) => x.id === m.id);
        if (f) target.fields = target.fields.map((x) => (x.id === f.id ? field : x));
        // A screen setting that pointed at this field or a removed option falls back safely.
        const sc = target.screen,
          usable = (id, types) =>
            target.fields.some((x) => x.id === id && (!types || types.includes(x.type)));
        if (sc.board && !usable(sc.board, ['select'])) delete sc.board;
        if (sc.dateField && !usable(sc.dateField, ['date', 'datetime'])) delete sc.dateField;
        if (sc.rowColor && !usable(sc.rowColor, ['select'])) delete sc.rowColor;
        if (
          sc.filter &&
          !target.fields.find((x) => x.id === sc.filter.field)?.options?.includes(sc.filter.value)
        )
          delete sc.filter;
        if ((sc.layout === 'kanban' && !sc.board) || (sc.layout === 'calendar' && !sc.dateField))
          sc.layout = 'table';
        else {
          target.fields.push(field);
          target.screen.visible.push(field.id);
          if (target.form) target.form.order.push(field.id);
        }
      });
    },
    f ? '<button type="button" class="danger-text" data-remove-field>Remove field</button>' : '',
  );
  readCalculation = mountCalculationEditor(dialog, m, f, d);
  const update = () => {
    dialog.querySelector('[data-options]').hidden = !['select', 'multiselect'].includes(
      dialog.querySelector('[name="type"]').value,
    );
    dialog.querySelector('[data-relation]').hidden =
      dialog.querySelector('[name="type"]').value !== 'relation';
  };
  dialog.querySelector('[name="type"]').onchange = update;
  update();
  dialog.querySelector('[data-remove-field]')?.addEventListener(
    'click',
    safe(async (e) => {
      if (!confirmButton(e.target)) return;
      await save((n) => {
        const target = n.models.find((x) => x.id === m.id);
        target.fields = target.fields.filter((x) => x.id !== f.id);
        target.screen.visible = target.screen.visible.filter((x) => x !== f.id);
        if (target.form) target.form.order = target.form.order.filter((id) => id !== f.id);
        for (const t of target.form?.design?.tabs || [])
          for (const s of t.sections) s.fields = s.fields.filter((x) => x.id !== f.id);
        for (const key of ['title', 'subtitle', 'badge', 'image'])
          if (target.screen.card?.[key] === f.id) delete target.screen.card[key];
        for (const key of ['board', 'dateField', 'groupBy', 'rowColor'])
          if (target.screen[key] === f.id) delete target.screen[key];
        if (target.screen.sort?.field === f.id) delete target.screen.sort;
        if (target.screen.filter?.field === f.id) delete target.screen.filter;
        if (
          ['kanban', 'calendar'].includes(target.screen.layout) &&
          !target.screen.board &&
          !target.screen.dateField
        )
          target.screen.layout = 'table';
        for (const r of n.roles)
          for (const p of r.permissions)
            if (p.model === m.id && p.fields) {
              delete p.fields[f.id];
              if (!Object.keys(p.fields).length) delete p.fields;
            }
        forgetInDocuments(n, m.id, f.id);
      });
      dialog.close();
      render();
    }),
  );
}
function workflowDialog(edit = false) {
  if (!edit)
    return workflowSetup(d, openDialog, save, (id) => {
      workflowId = id;
    });
  const w = edit ? workflow() : null,
    eligible = d.models.filter((m) => m.fields.some((f) => f.type === 'select'));
  if (!eligible.length) {
    toast('Add a select field to a data model before creating a workflow.', true);
    return;
  }
  const dialog = openDialog(
    w ? 'Edit approval flow' : 'Create a workflow',
    'BUSINESS PROCESS',
    `<label>Workflow name<input name="name" required maxlength="120" placeholder="e.g. Purchase approval" value="${esc(w?.name || '')}"></label><label>Data model<select name="model" >${eligible.map((m) => `<option value="${m.id}" ${w?.model === m.id ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}</select></label><div class="form-grid"><label>State field<select name="field" ></select></label><label>Initial state<select name="initial"></select></label></div><label class="check-label"><input type="checkbox" name="pruneTransitions">Remove incompatible transitions (all transitions when changing model)</label><div class="info-box"><p>New records start in the initial state. Review transitions and safeguards when changing the model or state field. Existing record states are preserved.</p></div>`,
    async (data) => {
      const id = w?.id || unique(data.get('name'), d.workflows);
      await save((n) => {
        if (w) {
          const target = n.workflows.find((x) => x.id === w.id);
          Object.assign(target, {
            name: data.get('name').trim(),
            model: data.get('model'),
            field: data.get('field'),
            initial: data.get('initial'),
          });
          if (data.has('pruneTransitions')) {
            const states = n.models
              .find((m) => m.id === target.model)
              .fields.find((f) => f.id === target.field).options;
            target.transitions =
              target.model !== w.model
                ? []
                : target.transitions.filter(
                    (t) => states.includes(t.from) && states.includes(t.to),
                  );
          }
        } else
          n.workflows.push({
            id,
            name: data.get('name').trim(),
            model: data.get('model'),
            field: data.get('field'),
            initial: data.get('initial'),
            enabled: true,
            transitions: [],
          });
      });
      workflowId = id;
    },
    w
      ? '<button type="button" class="danger-text" data-remove-workflow>Remove workflow</button>'
      : '',
  );
  const updateInitial = () => {
    const m = d.models.find((m) => m.id === dialog.querySelector('[name="model"]').value),
      field = m.fields.find((f) => f.id === dialog.querySelector('[name="field"]').value);
    dialog.querySelector('[name="initial"]').innerHTML = field.options
      .map((s) => `<option ${w?.initial === s ? 'selected' : ''}>${esc(s)}</option>`)
      .join('');
  };
  const updateFields = () => {
    const m = d.models.find((m) => m.id === dialog.querySelector('[name="model"]').value);
    dialog.querySelector('[name="field"]').innerHTML = m.fields
      .filter((f) => f.type === 'select')
      .map(
        (f) =>
          `<option value="${f.id}" ${w?.field === f.id ? 'selected' : ''}>${esc(f.name)}</option>`,
      )
      .join('');
    updateInitial();
  };
  dialog.querySelector('[name="model"]').onchange = updateFields;
  dialog.querySelector('[name="field"]').onchange = updateInitial;
  updateFields();
  dialog.querySelector('[data-remove-workflow]')?.addEventListener(
    'click',
    safe(async (e) => {
      if (!confirmButton(e.target)) return;
      await save((n) => (n.workflows = n.workflows.filter((x) => x.id !== w.id)));
      dialog.close();
      render();
    }),
  );
}
/** The layout designer for the app's menu, top bar, side menu and footer. */
function layoutDesigner(tab) {
  openLayoutDesigner({
    d,
    base: `/api/apps/${d.id}`,
    tab,
    onSave: async ({ layout, menu, sidebar }) => {
      await save((n) => {
        n.layout = layout;
        n.menu = menu;
        n.theme.sidebar = sidebar;
      }, 'Layout saved');
    },
  });
}
/** The workflow map of the selected workflow, wired to the move and time-limit dialogs. */
function mountWorkflowGraph(target) {
  const w = workflow(),
    m = d.models.find((x) => x.id === w.model),
    field = m.fields.find((f) => f.id === w.field);
  workflowGraph(target, {
    states: field.options,
    initial: w.initial,
    transitions: w.transitions,
    layout: w.layout,
    timers: (d.automations || []).filter(
      (a) => a.trigger === 'state_age' && a.age?.workflow === w.id,
    ),
    onEditTransition: (id) => transitionDialog(id),
    onAddTransition: (from, to) => transitionDialog(undefined, { from, to }),
    onSelectState: (state) => timeLimitDialog(state),
    onEditTimer: (id) => {
      const rule = d.automations.find((a) => a.id === id);
      timeLimitDialog(rule.age.state, rule);
    },
    onLayout: safe(async (layout) => {
      await save((n) => {
        const target = n.workflows.find((x) => x.id === w.id);
        if (layout) target.layout = layout;
        else delete target.layout;
      }, 'Workflow map saved');
    }),
  });
}
/** A time limit on a state: after a while, notify or e-mail a role, and optionally move on. */
function timeLimitDialog(state, rule) {
  const w = workflow(),
    m = d.models.find((x) => x.id === w.model),
    readers = d.roles.filter((r) => r.permissions.some((p) => p.model === m.id && p.read)),
    moves = w.transitions.filter((t) => t.from === state),
    notify = rule?.actions.find((a) => a.type === 'notify'),
    email = rule?.actions.find((a) => a.type === 'email'),
    move = rule?.actions.find((a) => a.type === 'transition'),
    minutes = rule?.age.minutes ?? 1440,
    unit = minutes % 1440 === 0 ? 'days' : minutes % 60 === 0 ? 'hours' : 'minutes',
    amount = unit === 'days' ? minutes / 1440 : unit === 'hours' ? minutes / 60 : minutes,
    title = m.fields[0];
  const roleOptions = (current) =>
    readers
      .map(
        (r) =>
          `<option value="${r.id}" ${r.id === current ? 'selected' : ''}>${esc(r.name)}</option>`,
      )
      .join('');
  const dialog = openDialog(
    rule ? 'Edit time limit' : `Time limit for ${esc(state)}`,
    esc(`${w.name} · ${state}`.toUpperCase()),
    `<p class="muted">When a ${esc(m.name.toLowerCase().replace(/s$/, ''))} stays in <b>${esc(state)}</b> longer than this, Forma acts once for that stay. The clock starts again whenever it comes back to ${esc(state)}.</p><label>Name<input name="name" required maxlength="120" value="${esc(rule?.name || `${state} for too long`)}"></label><div class="form-grid"><label>After<input name="amount" type="number" min="1" max="525600" required value="${amount}"></label><label>Unit<select name="unit">${[
      ['minutes', 'Minutes'],
      ['hours', 'Hours'],
      ['days', 'Days'],
    ]
      .map(([v, n]) => `<option value="${v}" ${v === unit ? 'selected' : ''}>${n}</option>`)
      .join(
        '',
      )}</select></label></div><div class="optional-rule"><label class="check-label"><input type="checkbox" name="doNotify" ${!rule || notify ? 'checked' : ''}>Notify in the app</label><div class="form-grid"><label>Who<select name="notifyRole">${roleOptions(notify?.role || 'admin')}</select></label></div></div><div class="optional-rule"><label class="check-label"><input type="checkbox" name="doEmail" ${email ? 'checked' : ''}>Send an e-mail</label><div class="form-grid"><label>To everyone with the role<select name="emailRole">${roleOptions(email?.to?.slice(5) || 'admin')}</select></label></div></div><div class="optional-rule"><label class="check-label"><input type="checkbox" name="doMove" ${move ? 'checked' : ''} ${moves.length ? '' : 'disabled'}>Then move it on automatically</label><div class="form-grid"><label>Using the move<select name="move" ${moves.length ? '' : 'disabled'}>${moves.map((t) => `<option value="${t.id}" ${t.id === move?.transition ? 'selected' : ''}>${esc(t.name)} → ${esc(t.to)}</option>`).join('') || '<option>No moves start from this state yet</option>'}</select></label></div></div><label class="check-label"><input type="checkbox" name="enabled" ${!rule || rule.enabled ? 'checked' : ''}>Turn this time limit on</label><p class="muted">Checked about once a minute while the app is running. Until the app is on a server, e-mails wait in the Email outbox.</p>`,
    async (f) => {
      const factor = { minutes: 1, hours: 60, days: 1440 }[f.get('unit')],
        total = Math.round(Number(f.get('amount')) * factor),
        actions = [],
        message = `{{${title.id}}} has been in ${state} for ${f.get('amount')} ${f.get('unit')}.`;
      if (f.has('doNotify'))
        actions.push({
          type: 'notify',
          role: f.get('notifyRole'),
          title: `Waiting in ${state}: {{${title.id}}}`.slice(0, 120),
          message,
        });
      if (f.has('doEmail'))
        actions.push({
          type: 'email',
          to: 'role:' + f.get('emailRole'),
          subject: `Waiting in ${state}: {{${title.id}}}`.slice(0, 200),
          message: message + '\n\nPlease follow up.',
        });
      let runAs = 'admin';
      if (f.has('doMove')) {
        const t = w.transitions.find((x) => x.id === f.get('move'));
        // The step runs as a role that may run it and edit the record.
        runAs =
          t.roles.find((id) =>
            d.roles.find((r) => r.id === id)?.permissions.some((p) => p.model === m.id && p.update),
          ) || t.roles[0];
        actions.push({ type: 'transition', workflow: w.id, transition: t.id });
      }
      if (!actions.length) throw new Error('Choose at least one thing to do.');
      const next = {
        id:
          rule?.id ||
          unique(
            /^[a-z]/i.test(state) ? 'limit ' + state : 'time limit ' + Date.now().toString(36),
            d.automations || [],
          ),
        name: f.get('name').trim(),
        model: m.id,
        enabled: f.has('enabled'),
        trigger: 'state_age',
        runAs,
        age: { workflow: w.id, state, minutes: total },
        actions,
      };
      await save((n) => {
        n.automations = n.automations || [];
        if (rule) n.automations = n.automations.map((a) => (a.id === rule.id ? next : a));
        else n.automations.push(next);
      }, 'Time limit saved');
    },
    rule
      ? '<button type="button" class="danger-text" data-remove-limit>Remove time limit</button>'
      : '',
  );
  dialog.querySelector('[data-remove-limit]')?.addEventListener(
    'click',
    safe(async (e) => {
      if (!confirmButton(e.target)) return;
      await save((n) => (n.automations = n.automations.filter((a) => a.id !== rule.id)));
      dialog.close();
      render();
    }),
  );
}
function transitionDialog(id, prefill = {}) {
  let readConditions = () => undefined;
  const w = workflow(),
    m = d.models.find((m) => m.id === w.model),
    field = m.fields.find((f) => f.id === w.field),
    t = w.transitions.find((t) => t.id === id);
  const states = (value) =>
    field.options
      .map((s) => `<option ${s === value ? 'selected' : ''}>${esc(s)}</option>`)
      .join('');
  const fieldOptions = (value, action = false) =>
    m.fields
      .filter(
        (f) =>
          !action ||
          (!f.formula &&
            !f.rollup &&
            !d.workflows.some((w) => w.enabled && w.model === m.id && w.field === f.id)),
      )
      .map(
        (f) =>
          `<option value="${f.id}" ${f.id === value ? 'selected' : ''}>${esc(f.name)} (${f.type})</option>`,
      )
      .join('');
  const dialog = openDialog(
    t ? 'Edit transition' : 'Add allowed move',
    esc(w.name.toUpperCase()),
    `<label>Distinct reviewers required<input name="approvals" type="number" min="1" max="20" value="${t?.approvals || 1}"></label><p class="muted">Two or more approvals keep the record in its current state until enough different user accounts approve. Editing the record or definition starts a new approval round.</p><label>Action label<input name="name" required maxlength="120" placeholder="e.g. Approve request" value="${esc(t?.name || '')}"></label><div class="form-grid"><label>From state<select name="from">${states(t?.from || prefill.from)}</select></label><label>To state<select name="to">${states(t?.to || prefill.to || field.options.find((s) => s !== prefill.from && !w.transitions.some((x) => x.from === prefill.from && x.to === s)) || field.options[1])}</select></label></div><fieldset class="checkbox-list inline"><legend>Who can run this action?</legend>${d.roles.map((r) => `<label><input name="roles" value="${r.id}" type="checkbox" ${(!t && r.id === 'admin') || t?.roles.includes(r.id) ? 'checked' : ''}>${esc(r.name)}</label>`).join('')}</fieldset><div class="optional-rule"><label class="check-label"><input type="checkbox" name="hasCondition" ${t?.condition ? 'checked' : ''}>Require a condition</label><div data-condition class="rule-fields"><label>Field<select name="conditionField">${fieldOptions(t?.condition?.field)}</select></label><div class="form-grid"><label>Comparison<select name="operator">${[
      ['eq', 'Equals'],
      ['neq', 'Does not equal'],
      ['gt', 'Greater than'],
      ['gte', 'At least'],
      ['lt', 'Less than'],
      ['lte', 'At most'],
      ['not_empty', 'Is not empty'],
    ]
      .map(
        ([v, s]) =>
          `<option value="${v}" ${t?.condition?.operator === v ? 'selected' : ''}>${s}</option>`,
      )
      .join(
        '',
      )}</select></label><label>Value<input name="conditionValue" value="${esc(t?.condition?.value || '')}"></label></div></div></div><div class="optional-rule"><label class="check-label"><input type="checkbox" name="hasAction" ${t?.action ? 'checked' : ''}>Set another field after this move</label><div data-set-action class="form-grid"><label>Field<select name="actionField">${fieldOptions(t?.action?.field, true)}</select></label><label>Value<input name="actionValue" placeholder="Use true/false for booleans" value="${esc(t?.action?.value || '')}"></label></div></div>`,
    async (f) => {
      const next = {
        id: t?.id || unique(f.get('name'), w.transitions),
        name: f.get('name').trim(),
        from: f.get('from'),
        to: f.get('to'),
        roles: f.getAll('roles'),
        approvals: Number(f.get('approvals')),
      };
      const conditions = readConditions();
      if (conditions) next.conditions = conditions;
      if (f.has('hasCondition'))
        next.condition = {
          field: f.get('conditionField'),
          operator: f.get('operator'),
          value: f.get('conditionValue'),
        };
      if (f.has('hasAction'))
        next.action = { field: f.get('actionField'), value: f.get('actionValue') };
      await save((n) => {
        const target = n.workflows.find((x) => x.id === w.id);
        if (t) target.transitions = target.transitions.map((x) => (x.id === t.id ? next : x));
        else target.transitions.push(next);
      });
    },
    t
      ? '<button type="button" class="danger-text" data-remove-transition>Remove transition</button>'
      : '',
  );
  readConditions = mountConditionGroup(dialog, m, t?.conditions);
  const update = () => {
    dialog.querySelector('[data-condition]').hidden =
      !dialog.querySelector('[name="hasCondition"]').checked;
    dialog.querySelector('[data-set-action]').hidden =
      !dialog.querySelector('[name="hasAction"]').checked;
  };
  dialog.querySelector('[name="hasCondition"]').onchange = update;
  dialog.querySelector('[name="hasAction"]').onchange = update;
  update();
  dialog.querySelector('[data-remove-transition]')?.addEventListener(
    'click',
    safe(async (e) => {
      if (!confirmButton(e.target)) return;
      await save(
        (n) =>
          (n.workflows.find((x) => x.id === w.id).transitions = n.workflows
            .find((x) => x.id === w.id)
            .transitions.filter((x) => x.id !== t.id)),
      );
      dialog.close();
      render();
    }),
  );
}
async function newApp() {
  const packTemplates = await request('/api/packs');
  openDialog(
    'A new client. A fresh canvas.',
    'CREATE WORKSPACE',
    `<label>Client application name<input name="name" required maxlength="120" placeholder="e.g. Brightpath CRM"></label><label>Start from<select name="template"><option value="blank">Blank canvas — build your own</option><option value="crm">CRM — leads & sales pipeline</option>${packTemplates.map((p) => `<option value="${p.id}">${esc(p.name)} — ${esc(p.description)}</option>`).join('')}<option value="operations">Operations — CRM + people</option><option value="procurement">Purchasing — calculated costs + approvals + notifications</option></select></label><div class="info-box"><p>Templates create editable models, roles and workflows. Choose Business packs to select individual modules and dependencies. New workspaces start without sample records.</p></div>`,
    async (f) => {
      const next = await request('/api/apps', {
        method: 'POST',
        body: JSON.stringify({ name: f.get('name'), template: f.get('template') }),
      });
      await refreshApps();
      tab = 'overview';
      await load(next.id);
    },
  );
}
function download(blob, name) {
  const url = URL.createObjectURL(blob),
    a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
const actions = {
  requirements: () =>
    requirementWizard(async (next) => {
      await refreshApps();
      tab = 'overview';
      await load(next.id);
    }),
  'toggle-advanced': () => {
    advancedTools = !advancedTools;
    localStorage.setItem('forma.advanced', String(advancedTools));
    render();
  },
  'return-client': async () => {
    const remembered = localStorage.getItem('forma.app'),
      id = apps.find((a) => a.id === remembered)?.id || apps[0]?.id;
    if (!id) return newApp();
    openPackSave = false;
    tab = 'packs';
    await load(id);
  },
  'save-pack-editor': () => {
    openPackSave = true;
    return navigate('packs');
  },
  safeguards: () => editRecordPolicies(d, model(), save, render),
  'new-app': newApp,
  'new-model': () => modelDialog(),
  'edit-model': () => modelDialog(true),
  'new-field': () => fieldDialog(),
  'new-workflow': () => workflowDialog(),
  'edit-workflow': () => workflowDialog(true),
  'new-transition': () => transitionDialog(),
  'new-role': () =>
    openDialog(
      'Create an access role',
      'MODEL PERMISSIONS',
      '<label>Role name<input name="name" required maxlength="120" placeholder="e.g. Sales manager"></label><div class="info-box"><p>New roles start with no model permissions. Grant only the access this team needs.</p></div>',
      async (f) => {
        await save((n) =>
          n.roles.push({
            id: unique(f.get('name'), n.roles),
            name: f.get('name').trim(),
            permissions: n.models.map((m) => ({
              model: m.id,
              read: false,
              create: false,
              update: false,
              delete: false,
            })),
          }),
        );
      },
    ),
  'refresh-activity': () => navigate('activity'),
  backup: () => {
    download(
      new Blob([JSON.stringify(d, null, 2)], { type: 'application/json' }),
      slug(d.name) + '-definition.json',
    );
    toast('Definition downloaded. This file does not include records.');
  },
  export: async (button) => {
    button.disabled = true;
    button.innerHTML = 'Generating your app…';
    try {
      const response = await authFetch(`/api/apps/${d.id}/build`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ models: [...selected], revision: d.revision }),
      });
      if (!response.ok) throw new Error((await response.json()).error);
      download(await response.blob(), slug(d.name) + '-app.zip');
      lastBuildRevision = d.revision;
      toast('Your client app is ready. Extract the ZIP and run npm start.');
    } finally {
      button.disabled = false;
      button.innerHTML = icon('download', 18) + 'Generate & download ZIP';
    }
  },
  architecture: () => {
    const dialog = openDialog(
      'A definition becomes an application.',
      'HOW FORMA WORKS',
      `<div class="architecture-steps"><p><b>01 · Define</b>Create forms, typed fields, relationships, role permissions, and screens.</p><p><b>02 · Connect</b>Define a state machine with permitted transitions, conditions, and field actions.</p><p><b>03 · Preview</b>The runtime reads your saved definition. All record writes are validated by the server.</p><p><b>04 · Compile</b>Select models. The compiler resolves related models, includes only their workflows and validators, and exports an independent source app.</p></div><div class="info-box"><p>This is a local foundation. This build includes real local accounts, client memberships, paginated queries, migration previews, backups, and releases. Calculated fields, durable automations, schedules, notifications and a WhatsApp connector are included. Hosted database adapters and internet deployment remain separate work.</p></div>`,
      async () => {},
    );
    dialog.querySelector('[type="submit"]').hidden = true;
    dialog.querySelector('footer [data-close]').textContent = 'Got it';
  },
};
try {
  await ensureAuthenticated();
  if (!currentUser.studioAdmin) {
    await mountPortal();
  } else {
    await refreshApps();
    const remembered = localStorage.getItem('forma.app');
    if (apps.length) await load(apps.some((a) => a.id === remembered) ? remembered : apps[0].id);
    else renderEmptyStudio();
  }
} catch (e) {
  $('#studio').innerHTML =
    `<div class="initial-loading"><h2>Studio could not open</h2><p>${esc(e.message)}</p><p>Start the local server with npm start, then refresh this page.</p></div>`;
}

function renderEmptyStudio() {
  localStorage.removeItem('forma.app');
  $('#studio').innerHTML =
    `<main class="empty-studio"><a class="brand" href="#"><img src="/mark.svg" alt="Forma"><span>forma<span class="brand-dot">.</span><small>ENTERPRISE STUDIO</small></span></a><section class="panel"><p class="eyebrow">YOUR STUDIO / A FRESH START</p><h1>Your next client app starts here.</h1><p>Create a blank workspace, choose a reusable template, or describe the forms your client needs. Your existing account is ready to use.</p><div class="empty-studio-actions"><button class="primary" data-empty-requirements>Start from client requirements</button><button class="button" data-empty-create>Create a workspace</button></div></section></main>`;
  sessionControls(document.querySelector('.empty-studio'));
  document.querySelector('[data-empty-create]').onclick = safe(newApp);
  document.querySelector('[data-empty-requirements]').onclick = safe(() =>
    requirementWizard(async (next) => {
      await refreshApps();
      tab = 'overview';
      await load(next.id);
    }),
  );
}

async function mountPortal() {
  await refreshApps();
  document.querySelector('#studio').innerHTML = '<div id="portal-runtime"></div>';
  const target = document.querySelector('#portal-runtime');
  if (!apps.length) {
    sessionControls(document.body);
    target.innerHTML =
      '<p class="portal-empty">No workspace access is assigned. Ask your studio owner to add you.</p>';
    return;
  }
  document.body.classList.add('rt-standalone-body');
  let dispose;
  // One client app at a time, in the same full-window shell as an exported app.
  const show = async (id) => {
    dispose?.();
    localStorage.setItem('forma.portal', id);
    const definition = await request(`/api/apps/${id}/definition`),
      base = `/api/apps/${id}`,
      role = currentUser.memberships[id],
      readable = definition.models.filter((m) =>
        definition.roles
          .find((r) => r.id === role)
          ?.permissions.some((p) => p.model === m.id && p.read),
      );
    dispose = mountRuntime(target, definition, base, {
      standalone: true,
      account: true,
      extras: [
        { id: 'inbox', name: 'Notifications', icon: 'bell', mount: (el) => mountInbox(el, base) },
        ...(readable.length
          ? [
              {
                id: 'reports',
                name: 'Reports',
                icon: 'chart',
                mount: (el, shell) => {
                  el.innerHTML =
                    '<div class="rt-title"><div><h1>Reports</h1><p>Group, chart and download your records. Click any bar or row to see the records behind it.</p></div></div><section></section>';
                  mountReports(el.lastChild, { ...definition, models: readable }, base, shell);
                },
              },
            ]
          : []),
      ],
      workspaces: {
        apps: apps.map((a) => ({ id: a.id, name: a.name })),
        current: id,
        onSwitch: safe(show),
      },
    });
  };
  const remembered = localStorage.getItem('forma.portal');
  await show(apps.some((a) => a.id === remembered) ? remembered : apps[0].id);
}
