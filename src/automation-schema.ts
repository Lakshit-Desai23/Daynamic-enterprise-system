import type { Definition } from './types.ts';
import { assert } from './errors.ts';
import { validators } from './validators.ts';
const id = /^[a-z][a-z0-9_]{0,47}$/;
export function validateAutomations(d: Definition) {
  if (d.automations === undefined) return;
  assert(
    Array.isArray(d.automations) && d.automations.length <= 100,
    'Maximum 100 automations per app.',
  );
  const ids = new Set<string>();
  for (const a of d.automations) {
    assert(
      a &&
        id.test(a.id) &&
        !['constructor', 'prototype', '__proto__'].includes(a.id) &&
        !ids.has(a.id),
      'Invalid or duplicate automation identifier.',
    );
    ids.add(a.id);
    const m = d.models.find((m) => m.id === a.model),
      role = d.roles.find((r) => r.id === a.runAs);
    assert(
      m &&
        role &&
        typeof a.name === 'string' &&
        a.name.trim().length > 0 &&
        a.name.length <= 120 &&
        typeof a.enabled === 'boolean' &&
        ['created', 'updated', 'transition', 'schedule', 'state_age'].includes(a.trigger),
      'Invalid automation.',
    );
    assert(
      role.permissions.some((p) => p.model === m.id && p.read),
      'Automation role needs read access to its model.',
    );
    if (a.trigger === 'schedule')
      assert(
        a.schedule &&
          Number.isInteger(a.schedule.minutes) &&
          a.schedule.minutes >= 1 &&
          a.schedule.minutes <= 525600 &&
          typeof a.schedule.startsAt === 'string' &&
          /^\d{4}-\d{2}-\d{2}T/.test(a.schedule.startsAt) &&
          Number.isFinite(Date.parse(a.schedule.startsAt)),
        'Choose a valid start time and interval of 1–525600 minutes.',
      );
    if (a.trigger === 'state_age') {
      const w = d.workflows.find((w) => w.id === a.age?.workflow && w.model === m.id),
        state = w && m.fields.find((f) => f.id === w.field);
      assert(
        w && state?.options?.includes(a.age!.state),
        'Choose a workflow state for the time limit.',
      );
      assert(
        Number.isInteger(a.age!.minutes) && a.age!.minutes >= 5 && a.age!.minutes <= 525600,
        'Choose a time limit from 5 minutes to one year.',
      );
    }
    if (a.condition) {
      const f = m.fields.find((f) => f.id === a.condition!.field);
      assert(
        f &&
          ['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'not_empty'].includes(a.condition.operator) &&
          typeof a.condition.value === 'string' &&
          a.condition.value.length <= 1000,
        'Invalid automation condition.',
      );
      if (['gt', 'gte', 'lt', 'lte'].includes(a.condition.operator))
        assert(
          ['number', 'currency'].includes(f.type) &&
            a.condition.value.trim() !== '' &&
            Number.isFinite(Number(a.condition.value)),
          'Numeric conditions need a numeric field and value.',
        );
    }
    assert(
      Array.isArray(a.actions) && a.actions.length >= 1 && a.actions.length <= 10,
      'Add 1–10 automation actions.',
    );
    for (const action of a.actions) {
      assert(
        action && ['update', 'notify', 'email', 'whatsapp', 'transition'].includes(action.type),
        'Unknown automation action.',
      );
      if (action.type === 'update') {
        const f = m.fields.find((f) => f.id === action.field);
        assert(
          f &&
            !f.formula &&
            !f.rollup &&
            !d.workflows.some((w) => w.enabled && w.model === m.id && w.field === f.id),
          'Choose a writable field outside workflow state.',
        );
        assert(
          role.permissions.some((p) => p.model === m.id && p.update),
          'Update automations require model update permission.',
        );
        assert(
          typeof action.value === 'string' && action.value.length <= 10000,
          'Invalid action value.',
        );
        if (action.source) {
          const source = m.fields.find((f) => f.id === action.source);
          assert(source && source.type === f.type, 'A copied field must have the same type.');
        } else {
          const value = ['number', 'currency'].includes(f.type)
            ? action.value.trim() === ''
              ? NaN
              : Number(action.value)
            : f.type === 'boolean'
              ? action.value === 'true'
                ? true
                : action.value === 'false'
                  ? false
                  : undefined
              : action.value;
          assert(validators[f.type](value, f), `Invalid automation value for ${f.name}.`);
        }
      }
      if (action.type === 'transition') {
        const w = d.workflows.find((w) => w.id === action.workflow && w.model === m.id),
          t = w?.transitions.find((t) => t.id === action.transition);
        assert(w && t, 'Choose a workflow step to run.');
        assert(
          t.roles.includes(role.id) && role.permissions.some((p) => p.model === m.id && p.update),
          `The role ${role.name} must be allowed to run “${t.name}” and to edit ${m.name}.`,
        );
        assert(
          a.trigger !== 'state_age' || t.from === a.age!.state,
          'After a time limit, choose a step that starts from that state.',
        );
      }
      if (action.type === 'notify') {
        assert(
          d.roles.some(
            (r) => r.id === action.role && r.permissions.some((p) => p.model === m.id && p.read),
          ),
          'Notification recipients need read access to this model.',
        );
        assert(
          typeof action.title === 'string' &&
            action.title.trim().length > 0 &&
            action.title.length <= 120 &&
            typeof action.message === 'string' &&
            action.message.length <= 2000,
          'Enter a notification title and message.',
        );
        for (const text of [action.title, action.message]) {
          const matches = [...text.matchAll(/\{\{([^{}]+)\}\}/g)];
          assert(
            matches.every((match) => m.fields.some((f) => f.id === match[1])),
            'Notification templates reference an unknown field.',
          );
        }
      }
      if (action.type === 'email') {
        const [kind, target] = typeof action.to === 'string' ? action.to.split(':') : [];
        assert(
          (kind === 'role' &&
            d.roles.some(
              (r) => r.id === target && r.permissions.some((p) => p.model === m.id && p.read),
            )) ||
            (kind === 'field' && m.fields.some((f) => f.id === target && f.type === 'email')),
          'Email recipients are a role with read access to this model, or an email field.',
        );
        assert(
          typeof action.subject === 'string' &&
            action.subject.trim().length > 0 &&
            action.subject.length <= 200 &&
            !/[\r\n]/.test(action.subject) &&
            typeof action.message === 'string' &&
            action.message.trim().length > 0 &&
            action.message.length <= 5000,
          'Enter an email subject (one line) and message.',
        );
        for (const text of [action.subject, action.message])
          assert(
            [...text.matchAll(/\{\{([^{}]+)\}\}/g)].every((match) =>
              m.fields.some((f) => f.id === match[1]),
            ),
            'Email templates reference an unknown field.',
          );
      }
      if (action.type === 'whatsapp') {
        assert(
          m.fields.some((f) => f.id === action.phoneField && ['phone', 'text'].includes(f.type)) &&
            m.fields.some((f) => f.id === action.consentField && f.type === 'boolean'),
          'WhatsApp requires a phone field and a boolean consent field.',
        );
        assert(
          typeof action.template === 'string' &&
            /^[a-z0-9_]{1,100}$/.test(action.template) &&
            typeof action.language === 'string' &&
            /^[a-z]{2,3}(?:_[A-Z]{2})?$/.test(action.language),
          'Choose an approved WhatsApp template name and language code.',
        );
        assert(
          Array.isArray(action.parameters) &&
            action.parameters.length <= 10 &&
            action.parameters.every((id) => m.fields.some((f) => f.id === id)),
          'Choose valid WhatsApp body parameter fields.',
        );
      }
    }
  }
}
