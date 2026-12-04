const slug = (value) =>
  String(value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^[^a-z]+/, '')
    .replace(/_+$/, '')
    .slice(0, 40) || 'item';
const unique = (name, items) => {
  const base = slug(name);
  let id = base,
    i = 2;
  while (items.some((item) => item.id === id)) id = base + '_' + i++;
  return id;
};
const requireValue = (ok, message) => {
  if (!ok) throw new Error(message);
};
export const availableStateFields = (d, model) =>
  model.fields.filter(
    (f) =>
      f.type === 'select' &&
      !f.formula &&
      !f.rollup &&
      (f.options?.length || 0) >= 2 &&
      !d.workflows.some((w) => w.enabled && w.model === model.id && w.field === f.id),
  );
export function prepareWorkflow(definition, input) {
  const d = structuredClone(definition),
    name = String(input.name || '').trim();
  requireValue(name && name.length <= 120, 'Enter a workflow name of up to 120 characters.');
  let model = d.models.find((m) => m.id === input.model),
    createdModel = false,
    createdField = false;
  if (input.model === '__new') {
    const modelName = String(input.modelName || '').trim();
    requireValue(modelName && modelName.length <= 120, 'Enter a model name.');
    const id = unique(modelName, d.models);
    model = {
      id,
      name: modelName,
      description: 'Records managed by ' + name + '.',
      enabled: true,
      fields: [{ id: 'name', name: 'Name', type: 'text', required: true }],
      screen: { layout: 'table', visible: ['name'] },
    };
    d.models.push(model);
    d.roles
      .find((r) => r.id === 'admin')
      .permissions.push({ model: id, read: true, create: true, update: true, delete: true });
    createdModel = true;
  }
  requireValue(model, 'Choose a valid data model.');
  let field = model.fields.find((f) => f.id === input.field);
  if (input.field === '__new') {
    const states = String(input.states || '')
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
    requireValue(
      states.length >= 2 &&
        states.length <= 100 &&
        new Set(states).size === states.length &&
        states.every((s) => s.length <= 100),
      'Enter 2–100 different states, one per line, each up to 100 characters.',
    );
    const fieldName = String(input.fieldName || 'Status').trim();
    requireValue(fieldName && fieldName.length <= 120, 'Enter a state field name.');
    field = {
      id: unique(fieldName, model.fields),
      name: fieldName,
      type: 'select',
      required: true,
      options: states,
    };
    model.fields.push(field);
    model.screen.visible.push(field.id);
    if (model.form) model.form.order.push(field.id);
    createdField = true;
  } else
    requireValue(
      availableStateFields(d, model).some((f) => f.id === field?.id),
      'Choose an available select field, or create a new Status field. A field can have only one active workflow.',
    );
  requireValue(
    field.options.includes(input.initial),
    'Choose an initial state from the configured states.',
  );
  const workflow = {
    id: unique(name, d.workflows),
    name,
    model: model.id,
    field: field.id,
    initial: input.initial,
    enabled: true,
    transitions: input.sequential
      ? field.options.slice(0, -1).map((from, i) => ({
          id: 'step_' + (i + 1),
          name: 'Move to ' + field.options[i + 1],
          from,
          to: field.options[i + 1],
          roles: ['admin'],
        }))
      : [],
  };
  d.workflows.push(workflow);
  return { definition: d, workflow, createdModel, createdField };
}
export function workflowSetup(d, openDialog, save, done) {
  let dialog;
  dialog = openDialog(
    'Create an approval flow',
    'GUIDED FLOW SETUP',
    `<label>Flow name<input name="name" required maxlength="120" placeholder="e.g. Purchase approval"></label><label>Form to manage<select name="model">${d.models.map((m) => `<option value="${m.id}">${escapeHTML(m.name)}</option>`).join('')}<option value="__new">+ Create a new form</option></select></label><label data-new-model>New form name<input name="modelName" maxlength="120" placeholder="e.g. Requests"></label><label>Status field<select name="field"></select></label><div data-new-state><label>New state field name<input name="fieldName" maxlength="120" value="Status"></label><label>Statuses (one per line)<textarea name="states" rows="5">Draft\nSubmitted\nApproved\nRejected</textarea></label></div><label>Initial state<select name="initial"></select></label><label class="check-label"><input name="sequential" type="checkbox">Add a transition between each pair of consecutive states</label><div class="info-box"><p>The model, state field and workflow save together. New transitions start with Administrator access; edit their roles, conditions and destinations afterward. Existing records that need a new state use the reviewed migration flow.</p></div>`,
    async (form) => {
      const result = prepareWorkflow(d, {
        name: form.get('name'),
        model: form.get('model'),
        modelName: form.get('modelName'),
        field: form.get('field'),
        fieldName: form.get('fieldName'),
        states: form.get('states'),
        initial: form.get('initial'),
        sequential: form.has('sequential'),
      });
      await save((next) => Object.assign(next, result.definition));
      done(result.workflow.id);
    },
  );
  const get = (name) => dialog.querySelector(`[name="${name}"]`);
  const updateInitial = () => {
    const value = get('initial').value,
      model = d.models.find((m) => m.id === get('model').value),
      field = model?.fields.find((f) => f.id === get('field').value),
      creating = get('field').value === '__new',
      states = creating
        ? get('states')
            .value.split('\n')
            .map((s) => s.trim())
            .filter(Boolean)
        : field?.options || [];
    dialog.querySelector('[data-new-state]').hidden = !creating;
    get('states').disabled = !creating;
    get('fieldName').disabled = !creating;
    get('initial').innerHTML = [...new Set(states)]
      .map((s) => `<option ${s === value ? 'selected' : ''}>${escapeHTML(s)}</option>`)
      .join('');
  };
  const updateModel = () => {
    const model = d.models.find((m) => m.id === get('model').value),
      creating = get('model').value === '__new';
    dialog.querySelector('[data-new-model]').hidden = !creating;
    get('modelName').disabled = !creating;
    get('modelName').required = creating;
    get('field').innerHTML =
      (model ? availableStateFields(d, model) : [])
        .map((f) => `<option value="${f.id}">${escapeHTML(f.name)}</option>`)
        .join('') + '<option value="__new">+ Create a new Status field</option>';
    updateInitial();
  };
  get('model').onchange = updateModel;
  get('field').onchange = updateInitial;
  get('states').oninput = updateInitial;
  updateModel();
  return dialog;
}
function escapeHTML(value) {
  return String(value).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
}
