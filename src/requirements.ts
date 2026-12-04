import type { Definition } from './types.ts';
import type { PackLibrary } from './pack-library.ts';
import { preset } from './presets.ts';
import { previewPackInstall } from './business-packs.ts';
import { validateDefinition } from './definition.ts';
import { assert } from './errors.ts';
const identifier = (value: string) =>
  value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^[^a-z]+/, '')
    .replace(/_+$/, '')
    .slice(0, 40) || 'records';
export function requirementsPlan(library: PackLibrary, input: any) {
  assert(
    input &&
      typeof input.name === 'string' &&
      input.name.trim().length > 0 &&
      input.name.length <= 120,
    'Enter a client project name.',
  );
  assert(
    (input.dashboard === undefined || typeof input.dashboard === 'boolean') &&
      (input.attachments === undefined || typeof input.attachments === 'boolean'),
    'Choose valid dashboard and attachment settings.',
  );
  assert(
    Array.isArray(input.packs) && input.packs.length <= 10,
    'Choose up to ten business packs.',
  );
  let d = preset('blank', input.name.trim());
  const selected: string[] = [];
  for (const selection of input.packs) {
    assert(selection && typeof selection.id === 'string', 'Invalid pack selection.');
    const source = library.instantiate(
        selection.id,
        d.name,
        selection.modules,
        selection.namespace || '',
      ),
      preview = previewPackInstall(d, { pack: selection.id }, source);
    assert(
      !preview.conflicts.length,
      'Selected packs conflict: ' +
        preview.conflicts.join('; ') +
        '. Use a namespace for separate models.',
    );
    d = preview.definition!;
    selected.push(library.get(selection.id).definition.name);
  }
  assert(
    Array.isArray(input.customForms || []) && (input.customForms || []).length <= 20,
    'Choose up to twenty custom forms.',
  );
  for (const form of input.customForms || []) {
    assert(
      form &&
        typeof form.name === 'string' &&
        form.name.trim().length > 0 &&
        form.name.length <= 120 &&
        typeof form.approval === 'boolean',
      'Enter a custom form name and approval setting.',
    );
    let id = identifier(form.name),
      i = 2;
    while (d.models.some((m) => m.id === id)) id = identifier(form.name) + '_' + i++;
    const fields: any[] = [
      { id: 'name', name: 'Name', type: 'text', required: true },
      { id: 'notes', name: 'Notes', type: 'textarea', required: false },
    ];
    if (form.approval)
      fields.push({
        id: 'status',
        name: 'Status',
        type: 'select',
        required: true,
        options: ['Draft', 'Submitted', 'Approved', 'Rejected'],
      });
    d.models.push({
      id,
      name: form.name.trim(),
      description: 'Custom records for ' + d.name + '.',
      enabled: true,
      fields,
      screen: { layout: 'table', visible: fields.map((f) => f.id) },
      attachments: !!input.attachments,
    });
    d.roles
      .find((r) => r.id === 'admin')!
      .permissions.push({ model: id, read: true, create: true, update: true, delete: true });
    d.modules ??= [];
    d.modules.push({
      id: 'custom_' + id,
      name: form.name.trim(),
      description: 'Client-specific records.',
      models: [id],
      requires: [],
    });
    if (form.approval) {
      const reviewer = 'request_reviewer';
      if (!d.roles.some((r) => r.id === reviewer))
        d.roles.push({ id: reviewer, name: 'Request reviewer', permissions: [] });
      d.roles
        .find((r) => r.id === reviewer)!
        .permissions.push({ model: id, read: true, create: false, update: true, delete: false });
      d.workflows.push({
        id: id + '_flow',
        name: (form.name.trim() + ' approval').slice(0, 120),
        model: id,
        field: 'status',
        initial: 'Draft',
        enabled: true,
        transitions: [
          { id: 'submit', name: 'Submit', from: 'Draft', to: 'Submitted', roles: ['admin'] },
          {
            id: 'approve',
            name: 'Approve',
            from: 'Submitted',
            to: 'Approved',
            roles: ['admin', reviewer],
          },
          {
            id: 'reject',
            name: 'Reject',
            from: 'Submitted',
            to: 'Rejected',
            roles: ['admin', reviewer],
          },
          { id: 'revise', name: 'Revise', from: 'Rejected', to: 'Draft', roles: ['admin'] },
        ],
      });
    }
  }
  assert(d.models.length > 0, 'Select at least one pack module or add a custom form.');
  if (input.attachments) for (const m of d.models) m.attachments = true;
  if (input.dashboard) {
    d.pages = [
      {
        id: 'overview',
        name: 'Overview',
        roles: ['admin'],
        layout: 'grid',
        widgets: d.models.slice(0, 6).map((m) => ({
          id: 'count_' + m.id,
          title: m.name,
          kind: 'metric',
          model: m.id,
          metric: 'count',
        })),
      },
    ];
  }
  d.onboarding = {
    title: ('Welcome to ' + d.name).slice(0, 120),
    steps: [
      {
        id: 'company_profile',
        title: 'Add your company details',
        description: 'Open Company setup and enter your company name, currency and time zone.',
      },
      {
        id: 'review_access',
        title: 'Review team access',
        description:
          'An administrator should review permissions and assign each person to the correct role.',
      },
      ...d.models.slice(0, 8).map((m) => ({
        id: 'setup_' + m.id,
        title: ('Set up ' + m.name).slice(0, 120),
        description: 'Add or import your initial records, then test the workflow.',
        model: m.id,
      })),
    ],
  };
  const definition = validateDefinition(d);
  return {
    definition,
    summary: {
      packs: selected,
      models: d.models.map((m) => ({ id: m.id, name: m.name, fields: m.fields.length })),
      workflows: d.workflows.map((w) => w.name),
      roles: d.roles.map((r) => r.name),
      pages: d.pages?.length || 0,
      attachments: !!input.attachments,
    },
  };
}
