import { request, esc } from './runtime.js';
import { mountJobs, mountEmailOutbox, showRunDialog } from './automation-runtime.js';
const freshAction = (type, m, d) => {
  if (type === 'transition') {
    const w = d.workflows.find((w) => w.model === m.id && w.transitions.length);
    return { type, workflow: w?.id || '', transition: w?.transitions[0]?.id || '' };
  }
  return freshOther(type, m, d);
};
const freshOther = (type, m, d) =>
  type === 'update'
    ? {
        type,
        field:
          m.fields.find(
            (f) =>
              !f.formula &&
              !f.rollup &&
              !d.workflows.some((w) => w.enabled && w.model === m.id && w.field === f.id),
          )?.id || '',
        value: '',
      }
    : type === 'email'
      ? {
          type,
          to: m.fields.some((f) => f.type === 'email')
            ? 'field:' + m.fields.find((f) => f.type === 'email').id
            : 'role:admin',
          subject: m.name + ': {{' + m.fields[0].id + '}}',
          message: 'Hello,\n\nThis is about {{' + m.fields[0].id + '}} in ' + m.name + '.',
        }
      : type === 'whatsapp'
        ? {
            type,
            phoneField: m.fields.find((f) => ['phone', 'text'].includes(f.type))?.id || '',
            consentField: m.fields.find((f) => f.type === 'boolean')?.id || '',
            template: '',
            language: 'en_US',
            parameters: [],
          }
        : {
            type: 'notify',
            role: 'admin',
            title: 'Record update',
            message: 'A record needs attention.',
          };
export async function mountAutomationStudio(root, d, base, save, onChange) {
  root.classList.add('feature-panel');
  const rules = d.automations || [];
  root.innerHTML = `<div class="feature-heading"><div><h2>Rules that move work forward</h2><p>React to record changes, schedule a process, and connect ordered actions.</p></div><button data-new-rule class="primary" ${!d.models.length ? 'disabled' : ''}>+ New automation</button></div><div class="automation-rule-grid">${rules.map((r) => `<article><div><span class="job-status ${r.enabled ? 'succeeded' : 'cancelled'}">${r.enabled ? 'Enabled' : 'Disabled'}</span><small>${esc(r.trigger)}</small></div><h3>${esc(r.name)}</h3><p>${esc(d.models.find((m) => m.id === r.model)?.name || r.model)} · ${r.actions.length} action${r.actions.length === 1 ? '' : 's'}${r.trigger === 'schedule' ? ' · every ' + r.schedule.minutes + ' minutes' : ''}${r.trigger === 'state_age' ? ' · after ' + r.age.minutes + ' minutes in ' + esc(r.age.state) : ''}</p><ol>${r.actions.map((a) => `<li>${a.type === 'update' ? 'Set ' + esc(a.field) : a.type === 'notify' ? 'Notify ' + esc(a.role) : a.type === 'email' ? 'Email ' + esc(a.to.replace(':', ' ')) : a.type === 'transition' ? 'Run step ' + esc(a.transition) : 'WhatsApp template ' + esc(a.template)}</li>`).join('')}</ol><footer><button data-edit-rule="${r.id}">Edit rule</button><button data-test-rule="${r.id}">Preview / run</button></footer></article>`).join('') || '<div class="feature-empty"><h3>Start with one useful rule.</h3><p>For example, notify an approver when a request is submitted.</p></div>'}</div><div data-jobs></div><div data-outbox></div>`;
  const refreshJobs = () => {
    mountEmailOutbox(root.querySelector('[data-outbox]'), d, base).catch(() => {});
    return mountJobs(root.querySelector('[data-jobs]'), d, base);
  };
  await refreshJobs();
  root.querySelector('[data-new-rule]').onclick = () => editAutomation(d, null, save, onChange);
  root.querySelectorAll('[data-edit-rule]').forEach(
    (b) =>
      (b.onclick = () =>
        editAutomation(
          d,
          rules.find((r) => r.id === b.dataset.editRule),
          save,
          onChange,
        )),
  );
  root.querySelectorAll('[data-test-rule]').forEach(
    (b) =>
      (b.onclick = () =>
        showRunDialog(
          d,
          rules.find((r) => r.id === b.dataset.testRule),
          base,
          refreshJobs,
        )),
  );
}
function editAutomation(d, rule, save, onChange) {
  const first = d.models[0];
  let draft = structuredClone(
    rule || {
      id: '',
      name: '',
      model: first.id,
      enabled: false,
      trigger: 'created',
      runAs: 'admin',
      actions: [freshAction('notify', first, d)],
      schedule: { minutes: 60, startsAt: new Date().toISOString() },
    },
  );
  const dialog = document.createElement('dialog');
  dialog.className = 'account-dialog automation-rule-dialog';
  document.body.append(dialog);
  dialog.onclose = () => dialog.remove();
  const option = (value, label, current) =>
    `<option value="${esc(value)}" ${value === current ? 'selected' : ''}>${esc(label)}</option>`;
  function collect() {
    const form = dialog.querySelector('form');
    if (!form) return;
    const f = new FormData(form);
    draft.name = f.get('name');
    draft.model = f.get('model');
    draft.enabled = f.has('enabled');
    draft.trigger = f.get('trigger');
    draft.runAs = f.get('runAs');
    const field = f.get('conditionField');
    draft.condition = field
      ? { field, operator: f.get('conditionOperator'), value: f.get('conditionValue') }
      : undefined;
    if (draft.trigger === 'state_age') {
      const value = String(f.get('ageState') || ''),
        cut = value.indexOf('|'),
        [workflow, state] = [value.slice(0, cut), value.slice(cut + 1)];
      draft.age = { workflow, state, minutes: Number(f.get('ageMinutes')) };
    }
    if (draft.trigger === 'schedule') {
      const raw = f.get('startsAt');
      draft.schedule = {
        minutes: Number(f.get('minutes')),
        startsAt:
          raw && Number.isFinite(new Date(raw).getTime()) ? new Date(raw).toISOString() : '',
      };
    }
    draft.actions = [...form.querySelectorAll('[data-action-card]')].map((card) => {
      const kind = card.dataset.kind,
        get = (name) => card.querySelector(`[data-prop="${name}"]`)?.value || '';
      if (kind === 'update')
        return {
          type: kind,
          field: get('field'),
          value: get('value'),
          ...(get('source') ? { source: get('source') } : {}),
        };
      if (kind === 'notify')
        return { type: kind, role: get('role'), title: get('title'), message: get('message') };
      if (kind === 'email')
        return { type: kind, to: get('to'), subject: get('subject'), message: get('message') };
      if (kind === 'transition') {
        const [workflow, transition] = get('step').split('|');
        return { type: kind, workflow, transition };
      }
      return {
        type: kind,
        phoneField: get('phoneField'),
        consentField: get('consentField'),
        template: get('template'),
        language: get('language'),
        parameters: [...card.querySelectorAll('[data-parameter]')]
          .map((s) => s.value)
          .filter(Boolean),
      };
    });
  }
  function render() {
    const m = d.models.find((m) => m.id === draft.model),
      fieldOptions = (current, filter = () => true) =>
        m.fields
          .filter(filter)
          .map((f) => option(f.id, f.name, current))
          .join('');
    const flowsOf = d.workflows.filter((w) => w.model === m.id),
      stateField = (w) => m.fields.find((f) => f.id === w.field);
    const localStart = draft.schedule?.startsAt ? new Date(draft.schedule.startsAt) : new Date();
    const local = Number.isFinite(localStart.getTime())
      ? new Date(localStart.getTime() - localStart.getTimezoneOffset() * 60000)
          .toISOString()
          .slice(0, 16)
      : '';
    dialog.innerHTML = `<form><header><small>NO-CODE AUTOMATION</small><h2>${rule ? 'Edit automation' : 'Create an automation'}</h2></header><div class="feature-form-grid"><label>Name<input name="name" required maxlength="120" value="${esc(draft.name)}" placeholder="e.g. Notify purchase approver"></label><label>Data model<select name="model">${d.models.map((m) => option(m.id, m.name, draft.model)).join('')}</select></label><label>Trigger<select name="trigger">${[
      ['created', 'Record created'],
      ['updated', 'Record updated'],
      ['transition', 'Workflow state changed'],
      ['schedule', 'Scheduled interval'],
      ...(flowsOf.length ? [['state_age', 'Stays in a state too long']] : []),
    ]
      .map(([v, n]) => option(v, n, draft.trigger))
      .join(
        '',
      )}</select></label><label>Run with role<select name="runAs">${d.roles.map((r) => option(r.id, r.name, draft.runAs)).join('')}</select></label></div><label class="feature-check"><input name="enabled" type="checkbox" ${draft.enabled ? 'checked' : ''}>Enable this automation</label>${draft.trigger === 'schedule' ? `<div class="feature-form-grid"><label>Every (minutes)<input name="minutes" type="number" min="1" max="525600" required value="${draft.schedule?.minutes || 60}"></label><label>Start time (your local timezone)<input name="startsAt" type="datetime-local" required value="${local}"></label></div><p class="feature-muted">Intervals run while the server is open. Missed intervals are coalesced into one scan after restart.</p>` : ''}${draft.trigger === 'state_age' ? `<div class="feature-form-grid"><label>State<select name="ageState">${flowsOf.flatMap((w) => (stateField(w)?.options || []).map((s) => option(w.id + '|' + s, (flowsOf.length > 1 ? w.name + ': ' : '') + s, (draft.age?.workflow || '') + '|' + (draft.age?.state || '')))).join('')}</select></label><label>After (minutes)<input name="ageMinutes" type="number" min="5" max="525600" required value="${draft.age?.minutes || 1440}"></label></div><p class="feature-muted">Runs once each time a record has stayed in this state for this long. 1440 minutes is one day.</p>` : ''}<section class="automation-condition"><h3>Only when (optional)</h3><div class="feature-form-grid"><label>Field<select name="conditionField"><option value="">Always</option>${fieldOptions(draft.condition?.field)}</select></label><label>Comparison<select name="conditionOperator">${[
      ['eq', 'Equals'],
      ['neq', 'Does not equal'],
      ['gt', 'Greater than'],
      ['gte', 'At least'],
      ['lt', 'Less than'],
      ['lte', 'At most'],
      ['not_empty', 'Not empty'],
    ]
      .map(([v, n]) => option(v, n, draft.condition?.operator))
      .join(
        '',
      )}</select></label><label>Value<input name="conditionValue" value="${esc(draft.condition?.value || '')}"></label></div></section><div class="automation-actions"><h3>Ordered actions</h3>${draft.actions
      .map(
        (a, index) =>
          `<section class="automation-action-card" data-action-card data-kind="${a.type}"><header><span>STEP ${index + 1}</span><select data-type="${index}">${[
            ['notify', 'In-app notification'],
            ['email', 'Send an email'],
            ['update', 'Update a field'],
            ['whatsapp', 'WhatsApp template'],
            ...(d.workflows.some((w) => w.model === m.id && w.transitions.length)
              ? [['transition', 'Run a workflow step']]
              : []),
          ]
            .map(([v, n]) => option(v, n, a.type))
            .join(
              '',
            )}</select><button type="button" data-move-action="${index}" ${index === 0 ? 'disabled' : ''} aria-label="Move step ${index + 1} up">↑</button><button type="button" data-remove-action="${index}" aria-label="Remove step ${index + 1}">×</button></header>${
            a.type === 'update'
              ? `<div class="feature-form-grid"><label>Target field<select data-prop="field">${fieldOptions(a.field, (f) => !f.formula && !f.rollup && !d.workflows.some((w) => w.enabled && w.model === m.id && w.field === f.id))}</select></label><label>Copy from (optional)<select data-prop="source"><option value="">Use fixed value</option>${fieldOptions(a.source)}</select></label><label>Fixed value<input data-prop="value" value="${esc(a.value)}" placeholder="true / false for booleans"></label></div>`
              : a.type === 'notify'
                ? `<label>Recipient role<select data-prop="role">${d.roles.map((r) => option(r.id, r.name, a.role)).join('')}</select></label><label>Title<input data-prop="title" maxlength="120" required value="${esc(a.title)}"></label><label>Message<textarea data-prop="message" maxlength="2000" rows="3">${esc(a.message)}</textarea></label><div class="template-field-buttons"><small>Insert a field into the message:</small>${m.fields.map((f) => `<button type="button" data-insert-field="${f.id}">${esc(f.name)}</button>`).join('')}</div>`
                : a.type === 'transition'
                  ? `<label>Workflow step<select data-prop="step">${flowsOf
                      .flatMap((w) =>
                        w.transitions.map((t) =>
                          option(
                            w.id + '|' + t.id,
                            `${t.name} (${t.from} → ${t.to})`,
                            a.workflow + '|' + a.transition,
                          ),
                        ),
                      )
                      .join(
                        '',
                      )}</select></label><p class="feature-muted">Runs as the role chosen above, which must be allowed to run this step.</p>`
                  : a.type === 'email'
                    ? `<label>Send to<select data-prop="to">${[
                        ...m.fields
                          .filter((f) => f.type === 'email')
                          .map((f) => ['field:' + f.id, 'The address in ' + f.name]),
                        ...d.roles.map((r) => ['role:' + r.id, 'Everyone with the role ' + r.name]),
                      ]
                        .map(([v, n]) => option(v, n, a.to))
                        .join(
                          '',
                        )}</select></label><label>Subject<input data-prop="subject" maxlength="200" required value="${esc(a.subject)}"></label><label>Message<textarea data-prop="message" maxlength="5000" rows="5">${esc(a.message)}</textarea></label><div class="template-field-buttons"><small>Insert a field into the message:</small>${m.fields.map((f) => `<button type="button" data-insert-field="${f.id}">${esc(f.name)}</button>`).join('')}</div><p class="feature-muted">Test mode: emails are kept in the Email outbox below and are not sent yet. People only see fields their role can see.</p>`
                    : `<div class="feature-form-grid"><label>Recipient phone field<select data-prop="phoneField">${fieldOptions(a.phoneField, (f) => ['text', 'phone'].includes(f.type))}</select></label><label>Consent field<select data-prop="consentField">${fieldOptions(a.consentField, (f) => f.type === 'boolean')}</select></label><label>Approved template name<input data-prop="template" value="${esc(a.template)}" placeholder="order_update" required></label><label>Template language<input data-prop="language" value="${esc(a.language || 'en_US')}" required></label></div><label>Body parameters, in template order</label>${(a.parameters || []).map((p, n) => `<div class="template-parameter"><span>${n + 1}</span><select data-parameter><option value="">Remove parameter</option>${fieldOptions(p)}</select></div>`).join('')}<button type="button" data-add-parameter="${index}" class="button small">+ Add body parameter</button><p class="feature-muted">This sends through this client's connector. Consent must be true on the chosen record. Start in test mode.</p>`
          }</section>`,
      )
      .join(
        '',
      )}<button type="button" class="button" data-add-action>+ Add action</button></div><p class="feature-error" role="alert"></p><footer>${rule ? '<button type="button" data-delete-rule>Delete rule</button>' : ''}<span></span><button type="button" data-close>Cancel</button><button type="submit">Save automation</button></footer></form>`;
    dialog.querySelector('[name="model"]').onchange = (e) => {
      collect();
      draft.actions = [
        freshAction(
          'notify',
          d.models.find((m) => m.id === e.target.value),
          d,
        ),
      ];
      draft.condition = undefined;
      render();
    };
    dialog.querySelector('[name="trigger"]').onchange = () => {
      collect();
      if (!draft.schedule) draft.schedule = { minutes: 60, startsAt: new Date().toISOString() };
      render();
    };
    dialog.querySelector('[data-close]').onclick = () => dialog.close();
    dialog.querySelector('[data-add-action]').onclick = () => {
      collect();
      if (draft.actions.length >= 10) return;
      draft.actions.push(freshAction('notify', m, d));
      render();
    };
    dialog.querySelectorAll('[data-type]').forEach(
      (el) =>
        (el.onchange = () => {
          const type = el.value,
            index = Number(el.dataset.type);
          collect();
          draft.actions[index] = freshAction(type, m, d);
          render();
        }),
    );
    dialog.querySelectorAll('[data-remove-action]').forEach(
      (b) =>
        (b.onclick = () => {
          collect();
          draft.actions.splice(Number(b.dataset.removeAction), 1);
          render();
        }),
    );
    dialog.querySelectorAll('[data-move-action]').forEach(
      (b) =>
        (b.onclick = () => {
          collect();
          const i = Number(b.dataset.moveAction);
          [draft.actions[i - 1], draft.actions[i]] = [draft.actions[i], draft.actions[i - 1]];
          render();
        }),
    );
    dialog.querySelectorAll('[data-add-parameter]').forEach(
      (b) =>
        (b.onclick = () => {
          collect();
          const action = draft.actions[Number(b.dataset.addParameter)];
          if (action.parameters.length >= 10) return;
          action.parameters.push(m.fields[0].id);
          render();
        }),
    );
    dialog.querySelectorAll('[data-insert-field]').forEach(
      (b) =>
        (b.onclick = () => {
          const target = b.closest('[data-action-card]').querySelector('[data-prop="message"]');
          target.value += '{{' + b.dataset.insertField + '}}';
          target.focus();
        }),
    );
    dialog.querySelector('[data-delete-rule]')?.addEventListener('click', async (e) => {
      const b = e.target;
      if (b.dataset.confirm !== 'yes') {
        b.dataset.confirm = 'yes';
        b.textContent = 'Confirm rule deletion';
        return;
      }
      try {
        await save(
          (next) => (next.automations = (next.automations || []).filter((a) => a.id !== rule.id)),
        );
        dialog.close();
        onChange();
      } catch (err) {
        dialog.querySelector('[role="alert"]').textContent = err.message;
      }
    });
    dialog.querySelector('form').onsubmit = async (e) => {
      e.preventDefault();
      collect();
      try {
        if (!draft.id) {
          const base = (
            draft.name
              .toLowerCase()
              .replace(/[^a-z0-9]+/g, '_')
              .replace(/^_+|_+$/g, '')
              .replace(/^[^a-z]+/, '') || 'automation'
          ).slice(0, 40);
          draft.id = base;
          let i = 2;
          while ((d.automations || []).some((r) => r.id === draft.id)) draft.id = base + '_' + i++;
        }
        await save((next) => {
          next.automations ??= [];
          const i = next.automations.findIndex((a) => a.id === draft.id);
          if (i < 0) next.automations.push(draft);
          else next.automations[i] = draft;
        });
        dialog.close();
        onChange();
      } catch (error) {
        dialog.querySelector('[role="alert"]').textContent = error.message;
      }
    };
  }
  render();
  dialog.showModal();
}
