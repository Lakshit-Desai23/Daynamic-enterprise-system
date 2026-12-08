import { workspaceModules } from './modules.ts';
import type {
  Definition,
  DocumentTemplate,
  Field,
  Model,
  Workflow,
  Condition,
  RecordRule,
} from './types.ts';
import { prefixDocuments } from './documents.ts';
import { validateDefinition } from './definition.ts';
import { assert } from './errors.ts';

type Module = {
  id: string;
  name: string;
  description: string;
  requires: string[];
  models: Model[];
  workflows: Workflow[];
  grants: Record<string, string[]>;
  documents?: DocumentTemplate[];
};
type Pack = { id: string; name: string; description: string; limits: string; modules: Module[] };
const field = (
  id: string,
  name: string,
  type: Field['type'] = 'text',
  extra: Partial<Field> = {},
): Field => ({ id, name, type, required: true, ...extra });
const text = (id: string, name: string, required = true) => field(id, name, 'text', { required });
const ref = (id: string, name: string, relation: string, required = true) =>
  field(id, name, 'relation', { relation, required });
const num = (id: string, name: string, minimum = 0) => field(id, name, 'number', { minimum });
const money = (id: string, name: string, minimum = 0) => field(id, name, 'currency', { minimum });
const date = (id: string, name: string, required = true) => field(id, name, 'date', { required });
const choice = (id: string, name: string, options: string[]) =>
  field(id, name, 'select', { options });
const notes = () => field('notes', 'Notes', 'textarea', { required: false });
const code = (name = 'Reference') => field('name', name, 'text', { unique: true });
const state = (...options: string[]) => choice('status', 'Status', options);
const calc = (
  id: string,
  name: string,
  operator: 'add' | 'subtract' | 'multiply' | 'percentage',
  inputs: string[],
  type: Field['type'] = 'currency',
  minimum = 0,
) =>
  field(id, name, type, {
    minimum,
    formula: {
      operator,
      operands: inputs.map((field) => ({ field })),
      decimals: type === 'currency' ? 2 : 6,
    },
  });
const sum = (
  id: string,
  name: string,
  model: string,
  relation: string,
  source: string,
  type: Field['type'] = 'currency',
  filter?: { field: string; value: string },
) =>
  field(id, name, type, {
    minimum: 0,
    rollup: { model, relation, operation: 'sum', field: source, ...(filter ? { filter } : {}) },
  });
const model = (id: string, name: string, fields: Field[], extra: Partial<Model> = {}): Model => ({
  id,
  name,
  description: `Manage ${name.toLowerCase()} with validated records and an audit history.`,
  enabled: true,
  fields,
  screen: {
    layout: 'table',
    visible: [
      ...new Set([
        ...fields.slice(0, 6).map((f) => f.id),
        ...(fields.some((f) => f.id === 'status')
          ? ['status']
          : fields.slice(6, 7).map((f) => f.id)),
      ]),
    ],
  },
  ...extra,
});
const dates = (left = 'end', rightField = 'start'): RecordRule => ({
  id: 'date_order',
  left,
  operator: 'gte',
  rightField,
  message: 'End date must be on or after the start date.',
});
const flow = (
  m: Model,
  role: string,
  steps: [string, string, string, string, Condition?][],
): Workflow => ({
  id: m.id + '_flow',
  name: m.name + ' workflow',
  model: m.id,
  field: 'status',
  initial: m.fields.find((f) => f.id === 'status')!.options![0],
  enabled: true,
  transitions: steps.map(([id, name, from, to, condition]) => ({
    id,
    name,
    from,
    to,
    roles: ['admin', role],
    ...(condition ? { condition } : {}),
  })),
});
const approval = (m: Model, role: string) =>
  flow(m, role, [
    ['submit', 'Submit for review', 'Draft', 'Submitted'],
    ['approve', 'Approve', 'Submitted', 'Approved'],
    ['reject', 'Reject', 'Submitted', 'Rejected'],
    ['revise', 'Return to draft', 'Rejected', 'Draft'],
  ]);
const locked = (...states: string[]) => ({ lockedWhen: { field: 'status', states } });
const parentLock = (relation: string, ...states: string[]) => ({
  referenceLocks: [{ relation, field: 'status', states }],
});
const mod = (
  id: string,
  name: string,
  description: string,
  requires: string[],
  models: Model[],
  workflows: Workflow[],
  grants: Record<string, string[]>,
): Module => ({ id, name, description, requires, models, workflows, grants });
const ids = (models: Model[]) => models.map((m) => m.id);

function shared() {
  const vendors = model('vendors', 'Suppliers', [
    text('name', 'Supplier name'),
    field('email', 'Contact email', 'email', { required: false }),
    field('phone', 'Contact phone', 'phone', { required: false }),
    field('whatsapp_consent', 'WhatsApp consent', 'boolean', { required: false }),
    text('supplier_code', 'Supplier code'),
    text('tax_reference', 'Tax reference', false),
    field('verified', 'Details reviewed', 'boolean'),
    state('Prospect', 'Active', 'Suspended'),
    notes(),
  ]);
  vendors.fields.find((f) => f.id === 'supplier_code')!.unique = true;
  const products = model('products', 'Products', [
    text('name', 'Product name'),
    field('sku', 'SKU', 'text', { unique: true }),
    text('unit', 'Unit of measure'),
    money('price', 'Default unit price'),
    field('active', 'Active', 'boolean'),
    notes(),
  ]);
  const vendorFlow = flow(vendors, 'supplier_manager', [
    [
      'activate',
      'Activate supplier',
      'Prospect',
      'Active',
      { field: 'verified', operator: 'eq', value: 'true' },
    ],
    ['suspend', 'Suspend supplier', 'Active', 'Suspended'],
    ['review', 'Return to review', 'Suspended', 'Prospect'],
  ]);
  return { vendors, products, vendorFlow };
}

function hrms(): Pack {
  const departments = model('departments', 'Departments', [
    text('name', 'Department name'),
    text('cost_center', 'Cost center', false),
  ]);
  const locations = model('locations', 'Work locations', [
    text('name', 'Location name'),
    text('timezone', 'Timezone'),
    text('address', 'Address', false),
  ]);
  const employees = model('employees', 'Employees', [
    code('Employee number'),
    text('full_name', 'Full name'),
    field('email', 'Work email', 'email', { unique: true }),
    ref('department', 'Department', 'departments'),
    ref('location', 'Location', 'locations'),
    text('job_title', 'Job title'),
    date('joined', 'Joining date'),
    date('exit_date', 'Exit date', false),
    state('Draft', 'Active', 'Exited'),
    notes(),
  ]);
  const employeeFlow = flow(employees, 'hr_manager', [
    ['activate', 'Activate employee', 'Draft', 'Active'],
    [
      'exit',
      'Mark exited',
      'Active',
      'Exited',
      { field: 'exit_date', operator: 'not_empty', value: '' },
    ],
  ]);
  const holidays = model(
    'holidays',
    'Holidays',
    [
      text('name', 'Holiday name'),
      ref('location', 'Work location', 'locations'),
      date('date', 'Holiday date'),
    ],
    { uniqueTogether: [['location', 'date']] },
  );
  const shifts = model('shifts', 'Shifts', [
    text('name', 'Shift name'),
    num('hours', 'Expected hours'),
    text('start_time', 'Local start time'),
    text('end_time', 'Local end time'),
  ]);
  shifts.fields.find((f) => f.id === 'hours')!.maximum = 24;
  const assignments = model(
    'shift_assignments',
    'Shift assignments',
    [
      ref('employee', 'Employee', 'employees'),
      ref('shift', 'Shift', 'shifts'),
      date('start', 'Start date'),
      date('end', 'End date'),
    ],
    { rules: [dates()] },
  );
  const attendance = model(
    'attendance',
    'Attendance',
    [
      ref('employee', 'Employee', 'employees'),
      date('date', 'Work date'),
      num('hours', 'Worked hours'),
      choice('presence', 'Presence', ['Present', 'Absent', 'Remote', 'Half day']),
      text('correction_reason', 'Correction reason', false),
      state('Draft', 'Submitted', 'Approved', 'Rejected'),
    ],
    { uniqueTogether: [['employee', 'date']], ...locked('Submitted', 'Approved') },
  );
  attendance.fields.find((f) => f.id === 'hours')!.maximum = 24;
  const leaveTypes = model('leave_types', 'Leave types', [
    text('name', 'Leave type'),
    num('annual_allowance', 'Default annual allowance'),
    field('paid', 'Paid leave', 'boolean'),
  ]);
  const leave = model(
    'leave_requests',
    'Leave requests',
    [
      ref('employee', 'Employee', 'employees'),
      ref('leave_type', 'Leave type', 'leave_types'),
      date('start', 'Start date'),
      date('end', 'End date'),
      num('days', 'Requested days', 0.5),
      notes(),
      state('Draft', 'Submitted', 'Approved', 'Rejected'),
    ],
    { rules: [dates()], ...locked('Submitted', 'Approved') },
  );
  const balances = model(
    'leave_balances',
    'Leave balances',
    [
      ref('employee', 'Employee', 'employees'),
      ref('leave_type', 'Leave type', 'leave_types'),
      num('year', 'Year', 2000),
      num('entitlement', 'Entitlement'),
      num('used', 'Approved days used'),
      calc('remaining', 'Remaining days', 'subtract', ['entitlement', 'used'], 'number'),
    ],
    { uniqueTogether: [['employee', 'leave_type', 'year']] },
  );
  const onboarding = model(
    'onboarding_cases',
    'Onboarding cases',
    [
      code('Case number'),
      ref('employee', 'Employee', 'employees'),
      date('due', 'Due date'),
      field('checks_complete', 'Checklist reviewed', 'boolean'),
      state('Draft', 'In progress', 'Completed'),
    ],
    locked('Completed'),
  );
  const onTasks = model(
    'onboarding_tasks',
    'Onboarding tasks',
    [
      text('name', 'Task'),
      ref('case', 'Onboarding case', 'onboarding_cases'),
      text('assignee', 'Responsible person'),
      date('due', 'Due date'),
      state('Open', 'Done'),
    ],
    parentLock('case', 'Completed'),
  );
  const expenses = model(
    'expenses',
    'Expense claims',
    [
      code('Claim reference'),
      ref('employee', 'Employee', 'employees'),
      date('date', 'Expense date'),
      choice('category', 'Category', ['Travel', 'Meals', 'Equipment', 'Other']),
      money('amount', 'Amount', 0.01),
      text('receipt_link', 'Receipt document link', false),
      notes(),
      state('Draft', 'Submitted', 'Approved', 'Rejected'),
    ],
    locked('Submitted', 'Approved'),
  );
  balances.description =
    'HR-maintained entitlement and approved days used. Approving a leave request does not automatically consume this balance.';
  const salaries = model('salary_structures', 'Salary structures', [
    code('Structure reference'),
    ref('employee', 'Employee', 'employees'),
    date('effective_from', 'Effective from'),
    money('base', 'Base earnings'),
    money('allowances', 'Allowances'),
    money('deductions', 'Configured deductions'),
    calc('gross', 'Gross earnings', 'add', ['base', 'allowances']),
    calc('net', 'Net pay', 'subtract', ['gross', 'deductions']),
  ]);
  salaries.screen.visible = ['name', 'employee', 'effective_from', 'gross', 'net'];
  salaries.description =
    'Configured earnings and deductions. Statutory tax and bank transfers are outside this module.';
  const runs = model(
    'payroll_runs',
    'Payroll runs',
    [
      code('Run reference'),
      date('start', 'Period start'),
      date('end', 'Period end'),
      sum('gross', 'Total gross', 'payroll_items', 'run', 'gross'),
      sum('net', 'Total net', 'payroll_items', 'run', 'net'),
      state('Draft', 'Submitted', 'Approved', 'Rejected', 'Paid'),
    ],
    { rules: [dates()], ...locked('Submitted', 'Approved', 'Paid') },
  );
  const payItems = model(
    'payroll_items',
    'Payroll items',
    [
      ref('run', 'Payroll run', 'payroll_runs'),
      ref('employee', 'Employee', 'employees'),
      money('base', 'Base earnings'),
      money('allowances', 'Allowances'),
      money('deductions', 'Configured deductions'),
      calc('gross', 'Gross earnings', 'add', ['base', 'allowances']),
      calc('net', 'Net pay', 'subtract', ['gross', 'deductions']),
    ],
    {
      uniqueTogether: [['run', 'employee']],
      ...parentLock('run', 'Submitted', 'Approved', 'Paid'),
    },
  );
  const exits = model(
    'exit_cases',
    'Exit clearance',
    [
      code('Exit case reference'),
      ref('employee', 'Employee', 'employees'),
      date('last_day', 'Last working day'),
      field('clearance_complete', 'Clearance reviewed', 'boolean'),
      money('settlement', 'Configured final settlement'),
      state('Draft', 'Submitted', 'Approved', 'Rejected'),
    ],
    locked('Submitted', 'Approved'),
  );
  const exitTasks = model(
    'exit_tasks',
    'Exit tasks',
    [
      text('name', 'Clearance task'),
      ref('case', 'Exit case', 'exit_cases'),
      text('assignee', 'Responsible person'),
      state('Open', 'Done'),
    ],
    parentLock('case', 'Submitted', 'Approved'),
  );
  const people = [departments, locations, employees, holidays],
    time = [shifts, assignments, attendance],
    leaves = [leaveTypes, leave, balances],
    join = [onboarding, onTasks],
    pay = [salaries, runs, payItems],
    exit = [exits, exitTasks];
  const payrollFlow = approval(runs, 'payroll_reviewer');
  payrollFlow.transitions[0].roles = ['admin', 'payroll_manager'];
  payrollFlow.transitions.find((t) => t.id === 'revise')!.roles = ['admin', 'payroll_manager'];
  payrollFlow.transitions[0].condition = { field: 'net', operator: 'gt', value: '0' };
  payrollFlow.transitions.push({
    id: 'paid',
    name: 'Record paid externally',
    from: 'Approved',
    to: 'Paid',
    roles: ['admin', 'payroll_reviewer'],
  });
  return {
    id: 'hrms',
    name: 'HRMS',
    description:
      'People, attendance, leave, onboarding, expenses, payroll preparation and exit clearance.',
    limits:
      'Staff operations only. Leave balances are maintained by HR; attendance is entered or imported. Payroll uses configured amounts and does not calculate statutory tax, make bank transfers or create employee self-service access.',
    modules: [
      mod(
        'people',
        'People & organization',
        'Employee directory, departments, work locations and holidays.',
        [],
        people,
        [employeeFlow],
        { hr_manager: ids(people) },
      ),
      mod(
        'attendance',
        'Shifts & attendance',
        'Shift assignments, daily entries and approval.',
        ['people'],
        time,
        [approval(attendance, 'hr_manager')],
        { hr_manager: ids(time) },
      ),
      mod(
        'leave',
        'Leave management',
        'Leave types, balances and approval requests.',
        ['people'],
        leaves,
        [approval(leave, 'hr_manager')],
        { hr_manager: ids(leaves) },
      ),
      mod(
        'onboarding',
        'Onboarding',
        'Cases, responsible people, due dates and completion checks.',
        ['people'],
        join,
        [
          flow(onboarding, 'hr_manager', [
            ['start', 'Start onboarding', 'Draft', 'In progress'],
            [
              'complete',
              'Complete onboarding',
              'In progress',
              'Completed',
              { field: 'checks_complete', operator: 'eq', value: 'true' },
            ],
          ]),
          flow(onTasks, 'hr_manager', [['done', 'Complete task', 'Open', 'Done']]),
        ],
        { hr_manager: ids(join) },
      ),
      mod(
        'expenses',
        'Expense claims',
        'Receipt links and reviewed expense claims.',
        ['people'],
        [expenses],
        [approval(expenses, 'hr_manager')],
        { hr_manager: ['expenses'] },
      ),
      mod(
        'payroll',
        'Payroll preparation',
        'Configured salary structures, run line items and reviewed net totals.',
        ['people'],
        pay,
        [payrollFlow],
        {
          payroll_manager: [...ids(people), ...ids(pay)],
          payroll_reviewer: [...ids(people), ...ids(pay)],
        },
      ),
      mod(
        'exit',
        'Exit clearance',
        'Clearance tasks and reviewed final settlement amounts.',
        ['people'],
        exit,
        [
          approval(exits, 'hr_manager'),
          flow(exitTasks, 'hr_manager', [['done', 'Complete task', 'Open', 'Done']]),
        ],
        { hr_manager: ids(exit) },
      ),
    ],
  };
}

function erp(): Pack {
  const { vendors, products, vendorFlow } = shared();
  const customers = model('customers', 'Customers', [
    code('Customer code'),
    text('company', 'Company name'),
    field('email', 'Email', 'email', { required: false }),
    field('phone', 'Phone', 'phone', { required: false }),
    text('billing_address', 'Billing address', false),
    text('tax_reference', 'Tax reference', false),
  ]);
  const warehouses = model('warehouses', 'Warehouses', [
    code('Warehouse code'),
    text('address', 'Address'),
  ]);
  const balances = model(
    'inventory_balances',
    'Inventory balances',
    [
      ref('product', 'Product', 'products'),
      ref('warehouse', 'Warehouse', 'warehouses'),
      num('opening', 'Opening quantity'),
      sum('movement', 'Posted movement', 'stock_movements', 'balance', 'quantity', 'number', {
        field: 'status',
        value: 'Posted',
      }),
      calc('available', 'Available quantity', 'add', ['opening', 'movement'], 'number'),
    ],
    { uniqueTogether: [['product', 'warehouse']] },
  );
  // Signed movement totals may be negative; the final available quantity may not.
  delete balances.fields.find((f) => f.id === 'movement')!.minimum;
  const moves = model(
    'stock_movements',
    'Stock movements',
    [
      code('Movement reference'),
      ref('balance', 'Product / warehouse balance', 'inventory_balances'),
      field('quantity', 'Signed quantity', 'number'),
      date('date', 'Movement date'),
      choice('reason', 'Reason', [
        'Receipt',
        'Dispatch',
        'Adjustment',
        'Transfer in',
        'Transfer out',
      ]),
      notes(),
      state('Draft', 'Posted', 'Voided'),
    ],
    {
      rules: [
        {
          id: 'nonzero',
          left: 'quantity',
          operator: 'neq',
          value: 0,
          message: 'Stock movement quantity cannot be zero.',
        },
      ],
      ...locked('Posted', 'Voided'),
    },
  );
  for (const reason of ['Receipt', 'Transfer in', 'Dispatch', 'Transfer out']) {
    moves.rules!.push({
      id: reason.toLowerCase().replaceAll(' ', '_'),
      left: 'quantity',
      operator: ['Receipt', 'Transfer in'].includes(reason) ? 'gt' : 'lt',
      value: 0,
      when: { field: 'reason', value: reason },
      message:
        'Receipt/inbound quantities must be positive; dispatch/outbound quantities must be negative.',
    });
  }
  const po = model(
    'purchase_orders',
    'Purchase orders',
    [
      code('Purchase order number'),
      ref('vendor', 'Supplier', 'vendors'),
      date('date', 'Order date'),
      date('expected', 'Expected delivery', false),
      sum('total', 'Order total', 'purchase_lines', 'order', 'total'),
      state('Draft', 'Submitted', 'Approved', 'Rejected', 'Closed'),
    ],
    locked('Submitted', 'Approved', 'Closed'),
  );
  const poLines = model(
    'purchase_lines',
    'Purchase order lines',
    [
      ref('order', 'Purchase order', 'purchase_orders'),
      ref('product', 'Product', 'products'),
      num('quantity', 'Quantity', 0.000001),
      money('unit_price', 'Unit price'),
      calc('total', 'Line total', 'multiply', ['quantity', 'unit_price']),
    ],
    parentLock('order', 'Submitted', 'Approved', 'Closed'),
  );
  const receipts = model(
    'goods_receipts',
    'Goods receipts',
    [
      code('Receipt number'),
      ref('order', 'Purchase order', 'purchase_orders'),
      ref('warehouse', 'Warehouse', 'warehouses'),
      date('date', 'Receipt date'),
      text('delivery_reference', 'Delivery reference', false),
      state('Draft', 'Received'),
    ],
    locked('Received'),
  );
  receipts.description =
    'Record goods receipt documents. Post accepted quantities separately through stock movements to update inventory.';
  const receiptLines = model(
    'receipt_lines',
    'Receipt lines',
    [
      ref('receipt', 'Goods receipt', 'goods_receipts'),
      ref('product', 'Product', 'products'),
      num('quantity', 'Received quantity', 0.000001),
      num('accepted', 'Accepted quantity'),
      num('rejected', 'Rejected quantity'),
      calc('checked', 'Checked quantity', 'add', ['accepted', 'rejected'], 'number'),
    ],
    {
      rules: [
        {
          id: 'checked_quantity',
          left: 'checked',
          operator: 'lte',
          rightField: 'quantity',
          message: 'Accepted and rejected quantities cannot exceed received quantity.',
        },
      ],
      ...parentLock('receipt', 'Received'),
    },
  );
  const orders = model(
    'sales_orders',
    'Sales orders',
    [
      code('Sales order number'),
      ref('customer', 'Customer', 'customers'),
      date('date', 'Order date'),
      sum('total', 'Order total', 'sales_lines', 'order', 'total'),
      state('Draft', 'Confirmed', 'Fulfilled', 'Cancelled'),
    ],
    locked('Confirmed', 'Fulfilled', 'Cancelled'),
  );
  const salesLines = model(
    'sales_lines',
    'Sales order lines',
    [
      ref('order', 'Sales order', 'sales_orders'),
      ref('product', 'Product', 'products'),
      num('quantity', 'Quantity', 0.000001),
      money('unit_price', 'Unit price'),
      calc('total', 'Line total', 'multiply', ['quantity', 'unit_price']),
    ],
    parentLock('order', 'Confirmed', 'Fulfilled', 'Cancelled'),
  );
  const deliveries = model(
    'deliveries',
    'Deliveries',
    [
      code('Delivery number'),
      ref('order', 'Sales order', 'sales_orders'),
      ref('warehouse', 'Warehouse', 'warehouses'),
      date('date', 'Dispatch date'),
      text('tracking', 'Tracking reference', false),
      state('Draft', 'Dispatched', 'Delivered'),
    ],
    locked('Dispatched', 'Delivered'),
  );
  deliveries.description =
    'Track dispatch and delivery documents. Post dispatched quantities separately through stock movements.';
  const deliveryLines = model(
    'delivery_lines',
    'Delivery lines',
    [
      ref('delivery', 'Delivery', 'deliveries'),
      ref('product', 'Product', 'products'),
      num('quantity', 'Dispatched quantity', 0.000001),
    ],
    parentLock('delivery', 'Dispatched', 'Delivered'),
  );
  const invoices = model(
    'invoices',
    'Sales invoices',
    [
      code('Invoice number'),
      ref('customer', 'Customer', 'customers'),
      date('date', 'Invoice date'),
      date('due', 'Due date'),
      sum('subtotal', 'Subtotal', 'invoice_lines', 'invoice', 'total'),
      num('tax_rate', 'Configured tax rate'),
      calc('tax', 'Tax amount', 'percentage', ['subtotal', 'tax_rate']),
      calc('total', 'Invoice total', 'add', ['subtotal', 'tax']),
      sum('paid', 'Posted payments', 'payments', 'invoice', 'amount', 'currency', {
        field: 'status',
        value: 'Posted',
      }),
      calc('balance', 'Outstanding balance', 'subtract', ['total', 'paid']),
      state('Draft', 'Issued', 'Paid', 'Cancelled'),
    ],
    { rules: [dates('due', 'date')], ...locked('Issued', 'Paid', 'Cancelled') },
  );
  invoices.fields.find((f) => f.id === 'tax_rate')!.maximum = 100;
  invoices.screen.visible = ['name', 'customer', 'date', 'total', 'paid', 'balance', 'status'];
  const lines = model(
    'invoice_lines',
    'Invoice lines',
    [
      ref('invoice', 'Invoice', 'invoices'),
      ref('product', 'Product', 'products'),
      num('quantity', 'Quantity', 0.000001),
      money('unit_price', 'Unit price'),
      calc('total', 'Line total', 'multiply', ['quantity', 'unit_price']),
    ],
    parentLock('invoice', 'Issued', 'Paid', 'Cancelled'),
  );
  const payments = model(
    'payments',
    'Payments',
    [
      code('Payment reference'),
      ref('invoice', 'Invoice', 'invoices'),
      date('date', 'Payment date'),
      money('amount', 'Amount', 0.01),
      choice('method', 'Method', ['Bank transfer', 'Cash', 'Card', 'Other']),
      state('Draft', 'Posted', 'Voided'),
    ],
    { ...locked('Posted', 'Voided'), ...parentLock('invoice', 'Draft', 'Paid', 'Cancelled') },
  );
  const buyingFlow = approval(po, 'purchasing_manager');
  buyingFlow.transitions[0].condition = { field: 'total', operator: 'gt', value: '0' };
  buyingFlow.transitions.push({
    id: 'close',
    name: 'Close purchase order',
    from: 'Approved',
    to: 'Closed',
    roles: ['admin', 'purchasing_manager'],
  });
  const masters = [vendors, products, customers, warehouses],
    stock = [balances, moves],
    buy = [po, poLines, receipts, receiptLines],
    sales = [orders, salesLines, deliveries, deliveryLines],
    billing = [invoices, lines, payments];
  return {
    id: 'erp',
    name: 'ERP',
    description:
      'Sales, purchasing, goods receipt, warehouse stock, invoicing and recorded payments.',
    limits:
      'Operational ERP, not a double-entry accounting system. Receipt/dispatch documents do not automatically post stock: enter linked stock movements separately. Tax rates and opening balances are configured manually; no tax filing, bank processing or automatic cost valuation.',
    modules: [
      mod(
        'masters',
        'Business masters',
        'Suppliers, product catalogue, customers and warehouses.',
        [],
        masters,
        [vendorFlow],
        {
          supplier_manager: ['vendors'],
          purchasing_manager: ['vendors', 'products', 'warehouses'],
          sales_manager: ['products', 'customers', 'warehouses'],
          inventory_manager: ['products', 'warehouses'],
          accountant: ['products', 'customers'],
        },
      ),
      mod(
        'inventory',
        'Warehouse inventory',
        'Signed, posted stock movements with negative-stock protection.',
        ['masters'],
        stock,
        [
          flow(moves, 'inventory_manager', [
            ['post', 'Post movement', 'Draft', 'Posted'],
            ['void', 'Void movement', 'Posted', 'Voided'],
          ]),
        ],
        { inventory_manager: ids(stock) },
      ),
      mod(
        'purchasing',
        'Purchase & receipt',
        'Order lines, review and goods receipt quantity checks.',
        ['masters'],
        buy,
        [
          buyingFlow,
          flow(receipts, 'purchasing_manager', [
            ['receive', 'Confirm received', 'Draft', 'Received'],
          ]),
        ],
        { purchasing_manager: ids(buy) },
      ),
      mod(
        'sales',
        'Sales & delivery',
        'Customer orders, line totals and dispatch tracking.',
        ['masters'],
        sales,
        [
          flow(orders, 'sales_manager', [
            [
              'confirm',
              'Confirm order',
              'Draft',
              'Confirmed',
              { field: 'total', operator: 'gt', value: '0' },
            ],
            ['fulfil', 'Mark fulfilled', 'Confirmed', 'Fulfilled'],
            ['cancel', 'Cancel order', 'Confirmed', 'Cancelled'],
          ]),
          flow(deliveries, 'sales_manager', [
            ['dispatch', 'Confirm dispatch', 'Draft', 'Dispatched'],
            ['deliver', 'Mark delivered', 'Dispatched', 'Delivered'],
          ]),
        ],
        { sales_manager: ids(sales) },
      ),
      mod(
        'billing',
        'Invoices & payments',
        'Locked issued invoices, calculated tax and posted payment balances.',
        ['masters'],
        billing,
        [
          flow(invoices, 'accountant', [
            [
              'issue',
              'Issue invoice',
              'Draft',
              'Issued',
              { field: 'total', operator: 'gt', value: '0' },
            ],
            [
              'paid',
              'Mark fully paid',
              'Issued',
              'Paid',
              { field: 'balance', operator: 'eq', value: '0' },
            ],
            ['reopen', 'Reopen payment reconciliation', 'Paid', 'Issued'],
            [
              'cancel',
              'Cancel unpaid invoice',
              'Issued',
              'Cancelled',
              { field: 'paid', operator: 'eq', value: '0' },
            ],
          ]),
          flow(payments, 'accountant', [
            ['post', 'Post payment', 'Draft', 'Posted'],
            ['void', 'Void payment', 'Posted', 'Voided'],
          ]),
        ],
        { accountant: ids(billing) },
      ),
    ],
  };
}

function srm(): Pack {
  const { vendors, products, vendorFlow } = shared();
  const contacts = model('supplier_contacts', 'Supplier contacts', [
    text('name', 'Contact name'),
    ref('vendor', 'Supplier', 'vendors'),
    text('position', 'Position', false),
    field('email', 'Email', 'email'),
    field('phone', 'Phone', 'phone', { required: false }),
  ]);
  const onboarding = model(
    'supplier_onboarding',
    'Supplier onboarding',
    [
      code('Review reference'),
      ref('vendor', 'Supplier', 'vendors'),
      field('identity_reviewed', 'Identity reviewed', 'boolean'),
      field('payment_reviewed', 'Payment details reviewed', 'boolean'),
      field('documents_reviewed', 'Documents reviewed', 'boolean'),
      text('document_link', 'Document folder link', false),
      notes(),
      state('Draft', 'Submitted', 'Approved', 'Rejected'),
    ],
    locked('Submitted', 'Approved'),
  );
  onboarding.rules = ['identity_reviewed', 'payment_reviewed', 'documents_reviewed'].map(
    (left) => ({
      id: left,
      left,
      operator: 'eq',
      value: true,
      when: { field: 'status', value: 'Approved' },
      message: 'Complete all supplier review checks before approval.',
    }),
  );
  const rfqs = model(
    'rfqs',
    'Requests for quotation',
    [
      code('RFQ number'),
      date('deadline', 'Response deadline'),
      notes(),
      state('Draft', 'Open', 'Closed'),
    ],
    locked('Open', 'Closed'),
  );
  const rfqLines = model(
    'rfq_lines',
    'RFQ lines',
    [
      ref('rfq', 'RFQ', 'rfqs'),
      ref('product', 'Product', 'products'),
      num('quantity', 'Required quantity', 0.000001),
      text('specification', 'Specification', false),
    ],
    parentLock('rfq', 'Open', 'Closed'),
  );
  const quotes = model(
    'supplier_quotes',
    'Supplier quotations',
    [
      code('Quotation reference'),
      ref('rfq', 'RFQ', 'rfqs'),
      ref('vendor', 'Supplier', 'vendors'),
      date('valid_until', 'Valid until'),
      num('lead_days', 'Lead time in days'),
      sum('total', 'Quoted total', 'quote_lines', 'quote', 'total'),
      state('Draft', 'Submitted', 'Accepted', 'Rejected'),
    ],
    locked('Submitted', 'Accepted', 'Rejected'),
  );
  const quoteLines = model(
    'quote_lines',
    'Quotation lines',
    [
      ref('quote', 'Quotation', 'supplier_quotes'),
      ref('product', 'Product', 'products'),
      num('quantity', 'Quantity', 0.000001),
      money('unit_price', 'Unit price'),
      calc('total', 'Line total', 'multiply', ['quantity', 'unit_price']),
    ],
    parentLock('quote', 'Submitted', 'Accepted', 'Rejected'),
  );
  const contracts = model(
    'supplier_contracts',
    'Supplier contracts',
    [
      code('Contract reference'),
      ref('vendor', 'Supplier', 'vendors'),
      date('start', 'Start date'),
      date('end', 'End date'),
      money('ceiling', 'Agreed ceiling'),
      text('document_link', 'Contract document link'),
      field('reviewed', 'Terms reviewed', 'boolean'),
      state('Draft', 'Active', 'Expired', 'Terminated'),
    ],
    { rules: [dates()], ...locked('Active', 'Expired', 'Terminated') },
  );
  const deliveries = model('supplier_deliveries', 'Supplier deliveries', [
    code('Delivery reference'),
    ref('vendor', 'Supplier', 'vendors'),
    ref('contract', 'Contract', 'supplier_contracts', false),
    date('expected', 'Expected date'),
    date('received', 'Received date', false),
    state('Expected', 'Received', 'Inspected'),
  ]);
  const inspections = model(
    'supplier_inspections',
    'Quality inspections',
    [
      code('Inspection reference'),
      ref('delivery', 'Supplier delivery', 'supplier_deliveries'),
      date('date', 'Inspection date'),
      num('sample', 'Sample quantity', 1),
      num('rejected', 'Rejected quantity'),
      text('findings', 'Findings', false),
      state('Draft', 'Passed', 'Failed'),
    ],
    {
      rules: [
        {
          id: 'rejected_sample',
          left: 'rejected',
          operator: 'lte',
          rightField: 'sample',
          message: 'Rejected quantity cannot exceed the inspected sample.',
        },
      ],
      ...locked('Passed', 'Failed'),
    },
  );
  const evaluations = model(
    'supplier_evaluations',
    'Supplier evaluations',
    [
      code('Evaluation reference'),
      ref('vendor', 'Supplier', 'vendors'),
      date('date', 'Review date'),
      num('quality', 'Quality score (0–100)'),
      num('delivery', 'Delivery score (0–100)'),
      num('service', 'Service score (0–100)'),
      calc('score_total', 'Combined score', 'add', ['quality', 'delivery', 'service'], 'number'),
      notes(),
      state('Draft', 'Published'),
    ],
    locked('Published'),
  );
  for (const f of evaluations.fields)
    if (['quality', 'delivery', 'service'].includes(f.id)) f.maximum = 100;
  evaluations.screen.visible = ['name', 'vendor', 'date', 'score_total', 'status'];
  const issues = model(
    'supplier_issues',
    'Supplier issues',
    [
      code('Issue reference'),
      ref('vendor', 'Supplier', 'vendors'),
      choice('priority', 'Priority', ['Low', 'Medium', 'High', 'Critical']),
      text('description', 'Issue description'),
      date('due', 'Resolution due'),
      text('resolution', 'Resolution', false),
      state('Open', 'In progress', 'Resolved', 'Closed'),
    ],
    locked('Closed'),
  );
  const masters = [vendors, products, contacts],
    source = [rfqs, rfqLines, quotes, quoteLines],
    quality = [deliveries, inspections, evaluations, issues];
  return {
    id: 'srm',
    name: 'SRM',
    description:
      'Supplier onboarding, sourcing, quotations, contracts, delivery quality and performance.',
    limits:
      'Internal supplier management. Document links and review flags are recorded manually; verification is not automated. No supplier portal, document upload, electronic signature or automatic tender award.',
    modules: [
      mod(
        'suppliers',
        'Supplier directory',
        'Supplier contacts, catalogue and reviewed activation.',
        [],
        masters,
        [vendorFlow],
        { supplier_manager: ids(masters) },
      ),
      mod(
        'onboarding',
        'Supplier onboarding',
        'Identity, payment and document review checklist.',
        ['suppliers'],
        [onboarding],
        [approval(onboarding, 'supplier_manager')],
        { supplier_manager: ['supplier_onboarding'] },
      ),
      mod(
        'sourcing',
        'RFQs & quotations',
        'Sourcing requests, supplier offers and calculated line totals.',
        ['suppliers'],
        source,
        [
          flow(rfqs, 'supplier_manager', [
            ['open', 'Open RFQ', 'Draft', 'Open'],
            ['close', 'Close RFQ', 'Open', 'Closed'],
          ]),
          flow(quotes, 'supplier_manager', [
            [
              'submit',
              'Submit quotation',
              'Draft',
              'Submitted',
              { field: 'total', operator: 'gt', value: '0' },
            ],
            ['accept', 'Accept quotation', 'Submitted', 'Accepted'],
            ['reject', 'Reject quotation', 'Submitted', 'Rejected'],
          ]),
        ],
        { supplier_manager: ids(source) },
      ),
      mod(
        'contracts',
        'Supplier contracts',
        'Reviewed terms, dates, document links and contract status.',
        ['suppliers'],
        [contracts],
        [
          flow(contracts, 'supplier_manager', [
            [
              'activate',
              'Activate contract',
              'Draft',
              'Active',
              { field: 'reviewed', operator: 'eq', value: 'true' },
            ],
            ['expire', 'Mark expired', 'Active', 'Expired'],
            ['terminate', 'Terminate contract', 'Active', 'Terminated'],
          ]),
        ],
        { supplier_manager: ['supplier_contracts'] },
      ),
      mod(
        'performance',
        'Delivery & performance',
        'Inspections, evaluations and issue resolution.',
        ['contracts'],
        quality,
        [
          flow(deliveries, 'supplier_manager', [
            [
              'receive',
              'Record received',
              'Expected',
              'Received',
              { field: 'received', operator: 'not_empty', value: '' },
            ],
            ['inspect', 'Record inspected', 'Received', 'Inspected'],
          ]),
          flow(inspections, 'supplier_manager', [
            ['pass', 'Pass inspection', 'Draft', 'Passed'],
            ['fail', 'Fail inspection', 'Draft', 'Failed'],
          ]),
          flow(evaluations, 'supplier_manager', [
            ['publish', 'Publish evaluation', 'Draft', 'Published'],
          ]),
          flow(issues, 'supplier_manager', [
            ['start', 'Start resolution', 'Open', 'In progress'],
            [
              'resolve',
              'Resolve issue',
              'In progress',
              'Resolved',
              { field: 'resolution', operator: 'not_empty', value: '' },
            ],
            ['close', 'Close issue', 'Resolved', 'Closed'],
            ['reopen', 'Reopen issue', 'Resolved', 'In progress'],
          ]),
        ],
        { supplier_manager: ids(quality) },
      ),
    ],
  };
}

function realEstate(): Pack {
  const projects = model('re_projects', 'Projects', [
    code('Project code'),
    text('title', 'Project name'),
    text('location', 'Location'),
    text('rera_number', 'RERA registration number', false),
    date('launch', 'Launch date', false),
    date('possession', 'Expected possession', false),
    state('Planned', 'Launched', 'Completed'),
    notes(),
  ]);
  projects.rules = [
    { ...dates('possession', 'launch'), message: 'Possession date must be on or after launch.' },
  ];
  const units = model(
    'properties',
    'Property units',
    [
      text('name', 'Unit number'),
      ref('project', 'Project', 're_projects'),
      choice('kind', 'Property type', ['Apartment', 'Villa', 'Plot', 'Shop', 'Office']),
      choice('configuration', 'Configuration', [
        '1 BHK',
        '2 BHK',
        '3 BHK',
        '4 BHK',
        '5+ BHK',
        'Not applicable',
      ]),
      num('area', 'Carpet area (sq ft)', 1),
      field('floor', 'Floor', 'number', { required: false }),
      choice('facing', 'Facing', ['East', 'West', 'North', 'South', 'Other']),
      money('base_price', 'Base price'),
      state('Available', 'On hold', 'Booked', 'Sold', 'Blocked'),
      notes(),
    ],
    { uniqueTogether: [['project', 'name']] },
  );
  units.screen.visible = [
    'name',
    'project',
    'kind',
    'configuration',
    'area',
    'base_price',
    'status',
  ];
  const brokers = model('brokers', 'Channel partners', [
    text('name', 'Partner name'),
    text('firm', 'Firm name', false),
    field('phone', 'Phone', 'phone'),
    field('email', 'Email', 'email', { required: false }),
    text('rera_number', 'Agent RERA number', false),
    num('commission_rate', 'Default commission %'),
    choice('status', 'Status', ['Active', 'Inactive']),
    notes(),
  ]);
  brokers.fields.find((f) => f.id === 'commission_rate')!.maximum = 100;
  const leads = model('leads', 'Leads', [
    text('name', 'Lead name'),
    field('phone', 'Phone', 'phone'),
    field('email', 'Email', 'email', { required: false }),
    field('whatsapp_consent', 'WhatsApp consent', 'boolean', { required: false }),
    choice('source', 'Source', [
      'Website',
      'Walk-in',
      'Channel partner',
      'Referral',
      'Property portal',
      'Social media',
      'Other',
    ]),
    ref('broker', 'Channel partner', 'brokers', false),
    ref('project', 'Interested project', 're_projects', false),
    choice('configuration', 'Preferred configuration', [
      '1 BHK',
      '2 BHK',
      '3 BHK',
      '4 BHK',
      '5+ BHK',
      'Plot / commercial',
      'Not decided',
    ]),
    field('budget', 'Budget', 'currency', { required: false, minimum: 0 }),
    field('owner', 'Assigned to', 'user', { required: false }),
    date('next_follow_up', 'Next follow-up', false),
    text('lost_reason', 'Reason lost', false),
    state('New', 'Contacted', 'Site visit', 'Negotiation', 'Won', 'Lost'),
    notes(),
  ]);
  leads.fields.find((f) => f.id === 'broker')!.showWhen = {
    field: 'source',
    operator: 'eq',
    value: 'Channel partner',
  };
  leads.fields.find((f) => f.id === 'lost_reason')!.showWhen = {
    field: 'status',
    operator: 'eq',
    value: 'Lost',
  };
  leads.form = {
    order: leads.fields.map((f) => f.id),
    help: 'Record every enquiry once. Follow-ups and site visits are linked to the lead.',
    related: [{ model: 'follow_ups', relation: 'lead', title: 'Follow-ups' }],
  };
  leads.screen.visible = [
    'name',
    'phone',
    'source',
    'project',
    'budget',
    'next_follow_up',
    'status',
  ];
  const followUps = model('follow_ups', 'Follow-ups', [
    ref('lead', 'Lead', 'leads'),
    date('date', 'Follow-up date'),
    choice('mode', 'Mode', ['Call', 'WhatsApp', 'Email', 'Meeting']),
    field('outcome', 'Outcome', 'textarea'),
    date('next_date', 'Next follow-up date', false),
  ]);
  followUps.rules = [
    { ...dates('next_date', 'date'), message: 'The next follow-up must be on or after this one.' },
  ];
  const visits = model(
    'site_visits',
    'Site visits',
    [
      ref('lead', 'Lead', 'leads'),
      ref('project', 'Project', 're_projects'),
      ref('property', 'Unit shown', 'properties', false),
      date('date', 'Visit date'),
      text('host', 'Hosted by', false),
      field('rating', 'Interest (1-5)', 'number', { required: false, minimum: 1, maximum: 5 }),
      field('feedback', 'Feedback', 'textarea', { required: false }),
      state('Scheduled', 'Completed', 'No-show', 'Cancelled'),
    ],
    locked('Completed', 'Cancelled'),
  );
  const bookings = model(
    'bookings',
    'Bookings',
    [
      code('Booking number'),
      ref('lead', 'Customer (lead)', 'leads'),
      ref('property', 'Unit', 'properties'),
      date('date', 'Booking date'),
      money('agreement_value', 'Agreement value', 0.01),
      money('discount', 'Discount'),
      calc('net_value', 'Net sale value', 'subtract', ['agreement_value', 'discount']),
      sum('scheduled', 'Scheduled payments', 'payment_schedule', 'booking', 'amount'),
      calc('unscheduled', 'Not yet scheduled', 'subtract', ['net_value', 'scheduled']),
      sum('received', 'Received payments', 'booking_receipts', 'booking', 'amount', 'currency', {
        field: 'status',
        value: 'Posted',
      }),
      calc('balance', 'Outstanding balance', 'subtract', ['net_value', 'received']),
      ref('broker', 'Channel partner', 'brokers', false),
      num('brokerage_rate', 'Brokerage %'),
      calc('brokerage', 'Brokerage amount', 'percentage', ['net_value', 'brokerage_rate']),
      text('allocation', 'Unit allocation', false),
      state('Draft', 'Confirmed', 'Registered', 'Cancelled'),
      notes(),
    ],
    {
      // Confirming sets allocation to Active and cancelling clears it, so a unit can hold only one
      // active booking (empty keys are not compared).
      uniqueTogether: [['property', 'allocation']],
      rules: [
        {
          id: 'discount_limit',
          left: 'discount',
          operator: 'lte',
          rightField: 'agreement_value',
          message: 'Discount cannot exceed the agreement value.',
        },
      ],
      ...locked('Confirmed', 'Registered', 'Cancelled'),
    },
  );
  bookings.fields.find((f) => f.id === 'brokerage_rate')!.maximum = 100;
  bookings.form = {
    order: bookings.fields.map((f) => f.id),
    help: 'Add the payment schedule until nothing is left unscheduled, then confirm the booking.',
    related: [
      { model: 'payment_schedule', relation: 'booking', title: 'Payment schedule' },
      { model: 'booking_receipts', relation: 'booking', title: 'Receipts' },
    ],
  };
  bookings.screen.visible = [
    'name',
    'lead',
    'property',
    'net_value',
    'received',
    'balance',
    'status',
  ];
  bookings.fields.find((f) => f.id === 'allocation')!.showWhen = {
    field: 'status',
    operator: 'neq',
    value: 'Draft',
  };
  const schedule = model(
    'payment_schedule',
    'Payment schedule',
    [
      ref('booking', 'Booking', 'bookings'),
      text('milestone', 'Milestone'),
      date('due', 'Due date'),
      money('amount', 'Amount', 0.01),
    ],
    parentLock('booking', 'Confirmed', 'Registered', 'Cancelled'),
  );
  const receipts = model(
    'booking_receipts',
    'Receipts',
    [
      code('Receipt number'),
      ref('booking', 'Booking', 'bookings'),
      date('date', 'Receipt date'),
      money('amount', 'Amount', 0.01),
      choice('mode', 'Mode', ['Bank transfer', 'Cheque', 'UPI', 'Cash', 'Other']),
      text('reference', 'Bank / cheque reference', false),
      state('Draft', 'Posted', 'Voided'),
    ],
    { ...locked('Posted', 'Voided'), ...parentLock('booking', 'Draft', 'Cancelled') },
  );
  const inventory = [projects, units],
    pipeline = [leads, followUps],
    sales = [bookings, schedule, receipts];
  const bookingFlow = flow(bookings, 'sales_manager', [
    [
      'confirm',
      'Confirm booking',
      'Draft',
      'Confirmed',
      { field: 'unscheduled', operator: 'eq', value: '0' },
    ],
    ['register', 'Mark registered', 'Confirmed', 'Registered'],
    [
      'cancel',
      'Cancel booking',
      'Confirmed',
      'Cancelled',
      { field: 'received', operator: 'eq', value: '0' },
    ],
    ['discard', 'Discard draft', 'Draft', 'Cancelled'],
  ]);
  bookingFlow.transitions[0].action = { field: 'allocation', value: 'Active' };
  bookingFlow.transitions[2].action = { field: 'allocation', value: '' };
  return {
    id: 'real_estate',
    name: 'Real Estate CRM',
    description:
      'Projects and unit inventory, channel partners, leads and follow-ups, site visits, bookings, payment schedules and receipts.',
    limits:
      'Sales CRM, not an accounting or registration system. The sales team updates unit status; booking rules prevent a second active booking on a unit. Receipts record money handled elsewhere. Refunds, GST and stamp-duty calculation, home loans and agreement documents are not included.',
    modules: [
      mod(
        'inventory',
        'Projects & inventory',
        'Projects, units, configurations, pricing and availability.',
        [],
        inventory,
        [
          flow(projects, 'sales_manager', [
            ['launch', 'Launch project', 'Planned', 'Launched'],
            ['complete', 'Mark completed', 'Launched', 'Completed'],
          ]),
          flow(units, 'sales_manager', [
            ['hold', 'Put on hold', 'Available', 'On hold'],
            ['release', 'Release hold', 'On hold', 'Available'],
            ['book', 'Mark booked', 'On hold', 'Booked'],
            ['book_direct', 'Mark booked', 'Available', 'Booked'],
            ['unbook', 'Return to available', 'Booked', 'Available'],
            ['sell', 'Mark sold', 'Booked', 'Sold'],
            ['block', 'Block unit', 'Available', 'Blocked'],
            ['unblock', 'Unblock unit', 'Blocked', 'Available'],
          ]),
        ],
        { sales_manager: ids(inventory), sales_executive: ids(inventory) },
      ),
      mod(
        'partners',
        'Channel partners',
        'Brokers and agencies with their default commission.',
        [],
        [brokers],
        [],
        { sales_manager: ['brokers'], sales_executive: ['brokers'] },
      ),
      mod(
        'leads',
        'Leads & follow-ups',
        'Enquiries, sources, assignments and follow-up history.',
        ['inventory', 'partners'],
        pipeline,
        [
          flow(leads, 'sales_executive', [
            ['contact', 'Mark contacted', 'New', 'Contacted'],
            ['visit', 'Site visit planned', 'Contacted', 'Site visit'],
            ['negotiate', 'Start negotiation', 'Site visit', 'Negotiation'],
            ['win', 'Mark won', 'Negotiation', 'Won'],
            ['lose_contacted', 'Mark lost', 'Contacted', 'Lost'],
            ['lose_visit', 'Mark lost', 'Site visit', 'Lost'],
            ['lose_negotiation', 'Mark lost', 'Negotiation', 'Lost'],
            ['reopen', 'Reopen lead', 'Lost', 'Contacted'],
          ]),
        ],
        { sales_manager: ids(pipeline), sales_executive: ids(pipeline) },
      ),
      mod(
        'visits',
        'Site visits',
        'Scheduled visits, units shown, attendance and feedback.',
        ['leads'],
        [visits],
        [
          flow(visits, 'sales_executive', [
            ['complete', 'Mark completed', 'Scheduled', 'Completed'],
            ['no_show', 'Mark no-show', 'Scheduled', 'No-show'],
            ['cancel', 'Cancel visit', 'Scheduled', 'Cancelled'],
            ['reschedule', 'Reschedule', 'No-show', 'Scheduled'],
          ]),
        ],
        { sales_manager: ['site_visits'], sales_executive: ['site_visits'] },
      ),
      mod(
        'bookings',
        'Bookings & payments',
        'Bookings, discounts, brokerage, payment schedules and posted receipts.',
        ['leads'],
        sales,
        [
          bookingFlow,

          flow(receipts, 'accounts', [
            ['post', 'Post receipt', 'Draft', 'Posted'],
            ['void', 'Void receipt', 'Posted', 'Voided'],
          ]),
        ],
        { sales_manager: ['bookings', 'payment_schedule'], accounts: ids(sales) },
      ),
    ],
  };
}

/** Attaches printable document templates to pack modules. */
function withDocuments(pack: Pack, documents: Record<string, DocumentTemplate[]>): Pack {
  for (const m of pack.modules) if (documents[m.id]) m.documents = documents[m.id];
  return pack;
}
const erpDocuments: Record<string, DocumentTemplate[]> = {
  billing: [
    {
      id: 'tax_invoice',
      name: 'Tax invoice',
      model: 'invoices',
      roles: ['admin', 'accountant'],
      title: 'TAX INVOICE',
      number: 'name',
      date: 'date',
      party: {
        relation: 'customer',
        title: 'Bill to',
        fields: ['company', 'billing_address', 'tax_reference', 'email', 'phone'],
      },
      details: ['due'],
      lines: {
        model: 'invoice_lines',
        relation: 'invoice',
        columns: ['product', 'quantity', 'unit_price', 'total'],
      },
      totals: ['subtotal', 'tax_rate', 'tax', 'total', 'paid', 'balance'],
      terms:
        'Please pay by the due date and quote the invoice number with your payment.\nThis is a computer-generated invoice.',
      condition: { field: 'status', operator: 'neq', value: 'Draft' },
    },
  ],
  sales: [
    {
      id: 'quotation',
      name: 'Quotation',
      model: 'sales_orders',
      roles: ['admin', 'sales_manager'],
      title: 'QUOTATION',
      number: 'name',
      date: 'date',
      party: {
        relation: 'customer',
        title: 'Prepared for',
        fields: ['company', 'billing_address', 'email', 'phone'],
      },
      details: [],
      lines: {
        model: 'sales_lines',
        relation: 'order',
        columns: ['product', 'quantity', 'unit_price', 'total'],
      },
      totals: ['total'],
      terms:
        'Prices are valid for 15 days from the date of this quotation. Taxes are charged as applicable.',
      condition: { field: 'status', operator: 'eq', value: 'Draft' },
    },
  ],
  purchasing: [
    {
      id: 'purchase_order',
      name: 'Purchase order',
      model: 'purchase_orders',
      roles: ['admin', 'purchasing_manager'],
      title: 'PURCHASE ORDER',
      number: 'name',
      date: 'date',
      party: {
        relation: 'vendor',
        title: 'Supplier',
        fields: ['name', 'supplier_code', 'tax_reference', 'email', 'phone'],
      },
      details: ['expected'],
      lines: {
        model: 'purchase_lines',
        relation: 'order',
        columns: ['product', 'quantity', 'unit_price', 'total'],
      },
      totals: ['total'],
      terms: 'Please quote this purchase order number on your delivery note and invoice.',
      condition: { field: 'status', operator: 'eq', value: 'Approved' },
    },
  ],
};
const hrmsDocuments: Record<string, DocumentTemplate[]> = {
  payroll: [
    {
      id: 'salary_slip',
      name: 'Salary slip',
      model: 'payroll_items',
      roles: ['admin', 'payroll_manager', 'payroll_reviewer'],
      title: 'SALARY SLIP',
      party: {
        relation: 'employee',
        title: 'Employee',
        fields: ['name', 'full_name', 'job_title', 'department', 'location'],
      },
      reference: { relation: 'run', title: 'Pay period', fields: ['name', 'start', 'end'] },
      details: [],
      totals: ['base', 'allowances', 'gross', 'deductions', 'net'],
      terms:
        'Net pay is gross earnings less the configured deductions. This is a computer-generated salary slip and needs no signature.',
    },
    {
      id: 'offer_letter',
      name: 'Offer letter',
      model: 'salary_structures',
      roles: ['admin', 'payroll_manager'],
      title: 'OFFER LETTER',
      number: 'name',
      party: {
        relation: 'employee',
        title: 'To',
        fields: ['full_name', 'job_title', 'department', 'location'],
      },
      details: ['effective_from'],
      totals: ['base', 'allowances', 'gross', 'deductions', 'net'],
      terms:
        'Dear {party.full_name},\n\nWe are pleased to offer you the position of {party.job_title} at {company}, with effect from {effective_from}. Your monthly compensation is set out above. Statutory deductions apply as per law.\n\nPlease sign and return a copy of this letter to accept the offer.\n\nFor {company}\nAuthorised signatory',
    },
  ],
};
const realEstateDocuments: Record<string, DocumentTemplate[]> = {
  bookings: [
    {
      id: 'cost_sheet',
      name: 'Cost sheet',
      model: 'bookings',
      roles: ['admin', 'sales_manager', 'accounts'],
      title: 'BOOKING COST SHEET',
      number: 'name',
      date: 'date',
      party: { relation: 'lead', title: 'Customer', fields: ['name', 'phone', 'email'] },
      details: ['property', 'broker'],
      lines: {
        model: 'payment_schedule',
        relation: 'booking',
        columns: ['milestone', 'due', 'amount'],
      },
      totals: ['agreement_value', 'discount', 'net_value', 'received', 'balance'],
      terms:
        'Payments are due on the dates in the schedule above. Government charges such as stamp duty and registration are extra unless stated.',
    },
    {
      id: 'payment_receipt',
      name: 'Payment receipt',
      model: 'booking_receipts',
      roles: ['admin', 'accounts'],
      title: 'PAYMENT RECEIPT',
      number: 'name',
      date: 'date',
      party: {
        relation: 'booking',
        title: 'Booking',
        fields: ['name', 'lead', 'property', 'net_value', 'balance'],
      },
      details: ['mode', 'reference'],
      totals: ['amount'],
      terms: 'This receipt is valid subject to realisation of the cheque or bank transfer.',
      condition: { field: 'status', operator: 'eq', value: 'Posted' },
    },
  ],
};
const packs = [
  withDocuments(hrms(), hrmsDocuments),
  withDocuments(erp(), erpDocuments),
  srm(),
  withDocuments(realEstate(), realEstateDocuments),
];
export function packCatalog() {
  return packs.map((p) => ({
    id: p.id,
    name: p.name,
    description: p.description,
    limits: p.limits,
    version: '1.0.0',
    modules: p.modules.map((m) => ({
      id: m.id,
      name: m.name,
      description: m.description,
      requires: m.requires,
      models: m.models.map((m) => ({ id: m.id, name: m.name })),
      workflows: m.workflows.length,
    })),
  }));
}
function modulesFor(p: Pack, selected?: string[]) {
  assert(
    selected === undefined ||
      (Array.isArray(selected) &&
        selected.length > 0 &&
        selected.every((id) => p.modules.some((m) => m.id === id))),
    'Select valid business modules.',
  );
  const chosen = new Set<string>();
  const add = (id: string) => {
    if (chosen.has(id)) return;
    chosen.add(id);
    p.modules.find((m) => m.id === id)!.requires.forEach(add);
  };
  (selected || p.modules.map((m) => m.id)).forEach(add);
  return p.modules.filter((m) => chosen.has(m.id));
}
export function businessPack(
  id: string,
  name: string,
  selected?: string[],
  namespace = '',
): Definition {
  const p = packs.find((p) => p.id === id);
  assert(p, 'Unknown business pack.');
  assert(
    typeof namespace === 'string' && (!namespace || /^[a-z][a-z0-9_]{0,11}$/.test(namespace)),
    'Namespace must start with a letter and contain at most 12 lowercase letters, digits or underscores.',
  );
  const modules = modulesFor(p, selected),
    models = structuredClone(modules.flatMap((m) => m.models)),
    workflows = structuredClone(modules.flatMap((m) => m.workflows)),
    documents = structuredClone(modules.flatMap((m) => m.documents ?? [])).map((t) => {
      // Line items from a module that is not installed are left out of the printed document.
      if (t.lines && !models.some((m) => m.id === t.lines!.model)) delete t.lines;
      return t;
    });
  const grants: Record<string, Set<string>> = {};
  for (const m of modules)
    for (const [role, models] of Object.entries(m.grants))
      for (const model of models) (grants[role] ??= new Set()).add(model);
  const roles: Definition['roles'] = [
    {
      id: 'admin',
      name: 'Administrator',
      permissions: models.map((m) => ({
        model: m.id,
        read: true,
        create: true,
        update: true,
        delete: true,
      })),
    },
    { id: 'member', name: 'Team member', permissions: [] },
    { id: 'viewer', name: 'Viewer', permissions: [] },
  ];
  for (const [id, allowed] of Object.entries(grants))
    roles.push({
      id,
      name: id
        .split('_')
        .map((s) => s[0].toUpperCase() + s.slice(1))
        .join(' '),
      permissions: [...allowed].map((model) => ({
        model,
        read: true,
        create: !(id === 'payroll_reviewer'),
        update: true,
        delete: false,
      })),
    });
  if (id === 'hrms') {
    const manager = roles.find((r) => r.id === 'payroll_manager'),
      reviewer = roles.find((r) => r.id === 'payroll_reviewer');
    if (manager)
      for (const p of manager.permissions)
        if (!['salary_structures', 'payroll_runs', 'payroll_items'].includes(p.model)) {
          p.create = false;
          p.update = false;
        }
    if (reviewer)
      for (const p of reviewer.permissions) {
        p.create = false;
        p.update = p.model === 'payroll_runs';
      }
  }
  if (id === 'real_estate') {
    // Accounts prints receipts and cost sheets, which name the buyer and the unit: read-only access.
    const accounts = roles.find((r) => r.id === 'accounts');
    if (accounts)
      for (const model of ['leads', 'properties'])
        if (
          models.some((m) => m.id === model) &&
          !accounts.permissions.some((p) => p.model === model)
        )
          accounts.permissions.push({
            model,
            read: true,
            create: false,
            update: false,
            delete: false,
          });
    // Sales executives work their own leads: those assigned to them (new leads are the creator's).
    const leads = roles
      .find((r) => r.id === 'sales_executive')
      ?.permissions.find((p) => p.model === 'leads');
    if (leads) leads.scope = { field: 'owner', match: 'user' };
  }
  const prefix = (id: string) => (namespace ? namespace + '_' + id : id);
  if (namespace) {
    for (const m of models) {
      m.id = prefix(m.id);
      for (const f of m.fields) {
        if (f.relation) f.relation = prefix(f.relation);
        if (f.rollup) f.rollup.model = prefix(f.rollup.model);
      }
      for (const related of m.form?.related ?? []) related.model = prefix(related.model);
    }
    for (const w of workflows) {
      w.id = prefix(w.id);
      w.model = prefix(w.model);
      for (const t of w.transitions) t.roles = t.roles.map((r) => (r === 'admin' ? r : prefix(r)));
    }
    for (const r of roles) {
      if (!['admin', 'member', 'viewer'].includes(r.id)) r.id = prefix(r.id);
      for (const grant of r.permissions) grant.model = prefix(grant.model);
    }
    prefixDocuments(documents, prefix);
  }
  return validateDefinition({
    version: 1,
    id: crypto.randomUUID(),
    name,
    description: p.description,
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
    ...(documents.length ? { documents } : {}),
    businessPacks: [
      {
        id,
        version: '1.0.0',
        namespace,
        modules: modules.map((m) => m.id),
        models: models.map((m) => m.id),
        moduleModels: Object.fromEntries(
          modules.map((m) => [m.id, m.models.map((model) => prefix(model.id))]),
        ),
      },
    ],
  });
}
const stable = (value: unknown): string =>
  JSON.stringify(value, (_key, v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, v[k]]),
        )
      : v,
  );
export function previewPackInstall(
  current: Definition,
  input: { pack: string; modules?: string[]; namespace?: string },
  provided?: Definition,
) {
  assert(input && typeof input === 'object', 'Business pack selection is required.');
  const source =
      provided || businessPack(input.pack, current.name, input.modules, input.namespace || ''),
    next = structuredClone(current),
    changes: string[] = [],
    conflicts: string[] = [];
  for (const incoming of source.models) {
    const existing = next.models.find((m) => m.id === incoming.id);
    if (!existing) {
      next.models.push(incoming);
      changes.push(`Add model: ${incoming.name}`);
      continue;
    }
    for (const f of incoming.fields) {
      const old = existing.fields.find((old) => old.id === f.id);
      if (!old) {
        existing.fields.push(f);
        if (existing.form) existing.form.order.push(f.id);
        changes.push(`Add field: ${existing.name}.${f.name}`);
      } else {
        const shape = (f: Field) => {
          const { name, ...rest } = f;
          return { ...rest, unique: !!f.unique };
        };
        if (stable(shape(old)) !== stable(shape(f)))
          conflicts.push(`${existing.name}.${f.name}: existing field rules differ`);
      }
    }
    for (const key of [
      'rules',
      'lockedWhen',
      'referenceLocks',
      'uniqueTogether',
      'form',
      'attachments',
    ] as const) {
      if (incoming[key] && !existing[key]) {
        (existing as any)[key] = incoming[key];
        changes.push(`Add ${key}: ${existing.name}`);
      } else if (incoming[key] && stable(existing[key]) !== stable(incoming[key]))
        conflicts.push(`${existing.name}: existing ${key} differ`);
    }
  }
  for (const w of source.workflows) {
    const old = next.workflows.find(
      (old) => old.id === w.id || (old.model === w.model && old.field === w.field && old.enabled),
    );
    if (!old) {
      next.workflows.push(w);
      changes.push(`Add workflow: ${w.name}`);
    } else if (stable(old) !== stable(w)) conflicts.push(`${w.name}: existing workflow differs`);
  }
  for (const role of source.roles) {
    const existing = next.roles.find((r) => r.id === role.id);
    if (!existing) {
      next.roles.push(role);
      changes.push(`Add role: ${role.name}`);
    } else
      for (const p of role.permissions)
        if (!existing.permissions.some((old) => old.model === p.model)) {
          existing.permissions.push(p);
          changes.push(`Grant ${role.name} access: ${p.model}`);
        }
  }
  if (source.modules) {
    next.modules = workspaceModules(next);
    for (const m of source.modules) {
      const old = next.modules.find((old) => old.id === m.id);
      if (!old) {
        next.modules.push(structuredClone(m));
        changes.push('Add module: ' + m.name);
      } else if (stable(old) !== stable(m)) conflicts.push(m.name + ': existing module differs');
    }
  }
  for (const key of ['pages', 'recordActions', 'documents'] as const)
    if (source[key]) {
      (next as any)[key] ??= [];
      for (const incoming of source[key]!) {
        const old = (next[key] as any[]).find((old) => old.id === incoming.id);
        if (!old) {
          (next[key] as any[]).push(structuredClone(incoming));
          changes.push('Add ' + key + ': ' + incoming.name);
        } else if (stable(old) !== stable(incoming))
          conflicts.push(incoming.name + ': existing ' + key + ' differs');
      }
    }
  if (source.onboarding && !next.onboarding) {
    next.onboarding = structuredClone(source.onboarding);
    changes.push('Add client onboarding checklist');
  }
  const metadata = source.businessPacks![0];
  next.businessPacks ??= [];
  const old = next.businessPacks.find(
    (p) => p.id === metadata.id && p.namespace === metadata.namespace,
  );
  if (old) {
    old.modules = [...new Set([...old.modules, ...metadata.modules])];
    old.models = [...new Set([...old.models, ...metadata.models])];
    old.moduleModels = { ...old.moduleModels, ...metadata.moduleModels };
  } else next.businessPacks.push(metadata);
  return {
    pack: input.pack,
    modules: metadata.modules,
    changes,
    conflicts,
    definition: conflicts.length ? null : validateDefinition(next),
  };
}
