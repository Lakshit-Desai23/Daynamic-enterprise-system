import type { Definition, Model, Field } from './types.ts';
import { businessPack } from './business-packs.ts';
const f = (
  id: string,
  name: string,
  type: Field['type'] = 'text',
  extra: Partial<Field> = {},
): Field => ({ id, name, type, required: false, ...extra });
const m = (id: string, name: string, description: string, fields: Field[]): Model => ({
  id,
  name,
  description,
  enabled: true,
  fields,
  screen: { layout: 'table', visible: fields.map((f) => f.id) },
});
export function preset(kind = 'operations', name = 'Acme Operations'): Definition {
  if (['hrms', 'erp', 'srm'].includes(kind)) return businessPack(kind, name);
  if (kind === 'hrms_starter') kind = 'hrms';
  if (kind === 'erp_starter') kind = 'erp';
  const leads = m('leads', 'Leads', 'Track opportunities from first contact to a closed deal.', [
    f('name', 'Company', 'text', { required: true }),
    f('contact', 'Contact name'),
    f('email', 'Email', 'email'),
    f('value', 'Deal value', 'currency'),
    f('stage', 'Stage', 'select', {
      required: true,
      options: ['New', 'Qualified', 'Proposal', 'Won', 'Lost'],
    }),
  ]);
  const employees = m('employees', 'Employees', 'A central directory for your people.', [
    f('name', 'Full name', 'text', { required: true }),
    f('email', 'Work email', 'email', { required: true, unique: true }),
    f('department', 'Department', 'select', {
      options: ['Engineering', 'Sales', 'Operations', 'People'],
    }),
    f('joined', 'Start date', 'date'),
    f('active', 'Active', 'boolean'),
  ]);
  const leave = m(
    'leave_requests',
    'Leave requests',
    'Request time off and route it for approval.',
    [
      f('employee', 'Employee', 'relation', { required: true, relation: 'employees' }),
      f('start', 'Start date', 'date', { required: true }),
      f('days', 'Days', 'number', { required: true }),
      f('reason', 'Reason', 'textarea'),
      f('status', 'Status', 'select', {
        required: true,
        options: ['Draft', 'Submitted', 'Approved', 'Rejected'],
      }),
    ],
  );
  const products = m('products', 'Products', 'Maintain your inventory catalogue.', [
    f('name', 'Product name', 'text', { required: true }),
    f('sku', 'SKU', 'text', { required: true, unique: true }),
    f('stock', 'Stock', 'number'),
    f('price', 'Unit price', 'currency'),
  ]);
  const orders = m('orders', 'Orders', 'Capture orders and track fulfilment.', [
    f('name', 'Order reference', 'text', { required: true, unique: true }),
    f('product', 'Product', 'relation', { required: true, relation: 'products' }),
    f('quantity', 'Quantity', 'number', { required: true }),
    f('status', 'Status', 'select', { required: true, options: ['Draft', 'Confirmed', 'Shipped'] }),
  ]);
  const vendors = m('vendors', 'Vendors', 'Approved suppliers and their contact details.', [
    f('name', 'Vendor name', 'text', { required: true }),
    f('email', 'Contact email', 'email'),
    f('phone', 'Contact phone', 'phone'),
    f('whatsapp_consent', 'WhatsApp consent', 'boolean'),
  ]);
  const requests = m(
    'purchase_requests',
    'Purchase requests',
    'Request a purchase, review the cost, and record approval.',
    [
      f('name', 'Request title', 'text', { required: true }),
      f('vendor', 'Vendor', 'relation', { required: true, relation: 'vendors' }),
      f('quantity', 'Quantity', 'number', { required: true, minimum: 1 }),
      f('unit_price', 'Unit price', 'currency', { required: true, minimum: 0 }),
      f('total', 'Total cost', 'currency', {
        required: true,
        formula: {
          operator: 'multiply',
          operands: [{ field: 'quantity' }, { field: 'unit_price' }],
          decimals: 2,
        },
      }),
      f('needed_by', 'Needed by', 'date'),
      f('notes', 'Notes', 'textarea'),
      f('status', 'Status', 'select', {
        required: true,
        options: ['Draft', 'Submitted', 'Approved', 'Rejected', 'Ordered'],
      }),
    ],
  );
  const models =
    kind === 'blank'
      ? []
      : kind === 'crm'
        ? [leads]
        : kind === 'hrms'
          ? [employees, leave]
          : kind === 'erp'
            ? [products, orders]
            : kind === 'procurement'
              ? [vendors, requests]
              : [leads, employees, leave];
  const workflows: Definition['workflows'] = [];
  if (models.some((m) => m.id === 'leads'))
    workflows.push({
      id: 'sales_pipeline',
      name: 'Sales pipeline',
      model: 'leads',
      field: 'stage',
      initial: 'New',
      enabled: true,
      transitions: [
        {
          id: 'qualify',
          name: 'Qualify lead',
          from: 'New',
          to: 'Qualified',
          roles: ['admin', 'member'],
        },
        {
          id: 'propose',
          name: 'Send proposal',
          from: 'Qualified',
          to: 'Proposal',
          roles: ['admin', 'member'],
        },
        {
          id: 'win',
          name: 'Mark as won',
          from: 'Proposal',
          to: 'Won',
          roles: ['admin', 'member'],
          condition: { field: 'value', operator: 'gt', value: '0' },
        },
        {
          id: 'lose',
          name: 'Mark as lost',
          from: 'Proposal',
          to: 'Lost',
          roles: ['admin', 'member'],
        },
      ],
    });
  if (models.some((m) => m.id === 'leave_requests'))
    workflows.push({
      id: 'leave_approval',
      name: 'Leave approval',
      model: 'leave_requests',
      field: 'status',
      initial: 'Draft',
      enabled: true,
      transitions: [
        {
          id: 'submit',
          name: 'Submit request',
          from: 'Draft',
          to: 'Submitted',
          roles: ['admin', 'member'],
          condition: { field: 'days', operator: 'gt', value: '0' },
        },
        {
          id: 'approve',
          name: 'Approve leave',
          from: 'Submitted',
          to: 'Approved',
          roles: ['admin'],
        },
        { id: 'reject', name: 'Reject leave', from: 'Submitted', to: 'Rejected', roles: ['admin'] },
      ],
    });
  if (models.some((m) => m.id === 'orders'))
    workflows.push({
      id: 'fulfilment',
      name: 'Order fulfilment',
      model: 'orders',
      field: 'status',
      initial: 'Draft',
      enabled: true,
      transitions: [
        {
          id: 'confirm',
          name: 'Confirm order',
          from: 'Draft',
          to: 'Confirmed',
          roles: ['admin', 'member'],
          condition: { field: 'quantity', operator: 'gt', value: '0' },
        },
        {
          id: 'ship',
          name: 'Mark as shipped',
          from: 'Confirmed',
          to: 'Shipped',
          roles: ['admin', 'member'],
        },
      ],
    });
  if (kind === 'procurement')
    workflows.push({
      id: 'purchase_approval',
      name: 'Purchase approval',
      model: 'purchase_requests',
      field: 'status',
      initial: 'Draft',
      enabled: true,
      transitions: [
        {
          id: 'submit',
          name: 'Submit for approval',
          from: 'Draft',
          to: 'Submitted',
          roles: ['admin', 'member'],
          condition: { field: 'total', operator: 'gt', value: '0' },
        },
        {
          id: 'approve',
          name: 'Approve purchase',
          from: 'Submitted',
          to: 'Approved',
          roles: ['admin', 'approver'],
        },
        {
          id: 'reject',
          name: 'Reject request',
          from: 'Submitted',
          to: 'Rejected',
          roles: ['admin', 'approver'],
        },
        {
          id: 'order',
          name: 'Mark ordered',
          from: 'Approved',
          to: 'Ordered',
          roles: ['admin', 'member'],
        },
      ],
    });
  const roles: Definition['roles'] = ['admin', 'member', 'viewer'].map((id) => ({
    id,
    name: id === 'admin' ? 'Administrator' : id === 'member' ? 'Team member' : 'Viewer',
    permissions: models.map((m) => ({
      model: m.id,
      read: true,
      create: id !== 'viewer',
      update: id !== 'viewer',
      delete: id === 'admin',
    })),
  }));
  if (kind === 'procurement')
    roles.push({
      id: 'approver',
      name: 'Purchase approver',
      permissions: models.map((m) => ({
        model: m.id,
        read: true,
        create: false,
        update: m.id === 'purchase_requests',
        delete: false,
      })),
    });
  return {
    version: 1,
    id: crypto.randomUUID(),
    name,
    description: 'Your business. Your process. Your software.',
    revision: 1,
    theme: {
      primary: '#176b52',
      radius: 10,
      density: 'comfortable',
      font: 'sans',
      navigation: 'sidebar',
    },
    models,
    workflows,
    roles,
    ...(kind === 'procurement'
      ? {
          automations: [
            {
              id: 'purchase_review_notice',
              name: 'Notify purchase approvers',
              model: 'purchase_requests',
              enabled: true,
              trigger: 'transition' as const,
              runAs: 'admin',
              condition: { field: 'status', operator: 'eq' as const, value: 'Submitted' },
              actions: [
                {
                  type: 'notify' as const,
                  role: 'approver',
                  title: 'Purchase review requested',
                  message: '{{name}} needs review. Total: {{total}}.',
                },
              ],
            },
          ],
        }
      : {}),
  };
}
export const starterRecords: Record<string, Record<string, unknown>[]> = {
  leads: [
    {
      name: 'Meridian Industries',
      contact: 'Aarav Shah',
      email: 'aarav@example.com',
      value: 125000,
      stage: 'New',
    },
    {
      name: 'Northstar Logistics',
      contact: 'Maya Patel',
      email: 'maya@example.com',
      value: 84000,
      stage: 'Qualified',
    },
    {
      name: 'Bloom Retail',
      contact: 'Riya Mehta',
      email: 'riya@example.com',
      value: 56000,
      stage: 'Proposal',
    },
  ],
  employees: [
    {
      name: 'Aarav Shah',
      email: 'aarav@example.com',
      department: 'Engineering',
      joined: '2026-01-12',
      active: true,
    },
    {
      name: 'Maya Patel',
      email: 'maya@example.com',
      department: 'Operations',
      joined: '2026-03-02',
      active: true,
    },
  ],
};
