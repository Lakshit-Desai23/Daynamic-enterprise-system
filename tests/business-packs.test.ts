import { test } from 'node:test';
import assert from 'node:assert/strict';
import { businessPack, packCatalog, previewPackInstall } from '../src/business-packs.ts';
import { Store } from '../src/store.ts';
import { transition } from '../src/workflow.ts';
import { validateDefinition } from '../src/definition.ts';
import { compile, plan } from '../src/compiler.ts';
import { previewMigration } from '../src/lifecycle.ts';
import { preset } from '../src/presets.ts';
const fail = (fn: () => unknown, message: RegExp) => assert.throws(fn, message);
function fixture(pack = 'erp', modules?: string[]) {
  const d = businessPack(pack, 'Disposable ' + pack, modules),
    s = new Store();
  s.addApp(d);
  const create = (m: string, v: any, role = 'admin') => s.create(d.id, m, v, role),
    move = (m: string, id: string, step: string, role = 'admin') =>
      transition(s, d.id, m, id, m + '_flow', step, s.get(d.id, m, id).revision, role);
  return { d, s, create, move };
}
function product(f: ReturnType<typeof fixture>) {
  return f.create('products', {
    name: 'Widget',
    sku: 'W01',
    unit: 'each',
    price: 100,
    active: true,
  });
}
function customer(f: ReturnType<typeof fixture>) {
  return f.create('customers', { name: 'C01', company: 'Example customer' });
}
test('packs validate, resolve selected module dependencies and keep payroll access separate', (t) => {
  assert.deepEqual(
    packCatalog().map((p) => p.id),
    ['hrms', 'erp', 'srm', 'real_estate'],
  );
  const realty = businessPack('real_estate', 'Realty', undefined, 'branch');
  assert(realty.models.every((m) => m.id.startsWith('branch_')));
  assert(realty.workflows.every((w) => w.model.startsWith('branch_')));
  validateDefinition(realty);
  for (const id of ['hrms', 'erp', 'srm']) {
    const full = businessPack(id, id);
    assert(full.models.length > 10);
    validateDefinition(full);
    const namespaced = businessPack(id, id, undefined, 'branch');
    assert(namespaced.models.every((m) => m.id.startsWith('branch_')));
    validateDefinition(namespaced);
  }
  const hr = businessPack('hrms', 'HR', ['payroll']);
  assert.deepEqual(hr.businessPacks![0].modules, ['people', 'payroll']);
  assert(!hr.models.some((m) => m.id === 'attendance'));
  assert(
    !hr.roles
      .find((r) => r.id === 'hr_manager')!
      .permissions.some((p) => p.model === 'salary_structures'),
  );
  assert(
    !hr.roles
      .find((r) => r.id === 'payroll_reviewer')!
      .permissions.some((p) => p.model === 'payroll_items' && p.update),
  );
  assert(
    !hr.roles
      .find((r) => r.id === 'payroll_manager')!
      .permissions.find((p) => p.model === 'employees')!.update,
  );
  fail(() => businessPack('hrms', 'HR', []), /valid business modules/);
  fail(() => businessPack('erp', 'ERP', ['missing']), /valid business modules/);
});
test('installation preview preserves customized definitions and permissions, reports conflicts and supports namespaces', () => {
  const original = businessPack('erp', 'ERP', ['masters']);
  original.roles[0].permissions.find((p) => p.model === 'products')!.delete = false;
  const preview = previewPackInstall(original, { pack: 'erp', modules: ['billing'] });
  assert.equal(preview.conflicts.length, 0);
  assert(preview.definition!.models.some((m) => m.id === 'payments'));
  assert.equal(original.models.length, 4);
  assert.equal(
    preview.definition!.roles[0].permissions.find((p) => p.model === 'products')!.delete,
    false,
  );
  assert.equal(
    previewPackInstall(preview.definition!, { pack: 'erp', modules: ['billing'] }).changes.length,
    0,
  );
  original.models.find((m) => m.id === 'products')!.fields.find((f) => f.id === 'price')!.minimum =
    5;
  const conflict = previewPackInstall(original, { pack: 'erp', modules: ['billing'] });
  assert(conflict.conflicts.length);
  assert.equal(conflict.definition, null);
  const separate = previewPackInstall(original, {
    pack: 'erp',
    modules: ['billing'],
    namespace: 'other',
  });
  assert.equal(separate.conflicts.length, 0);
  assert(separate.definition!.models.some((m) => m.id === 'other_invoices'));
  assert.equal(original.models.length, 4);
  const combined = previewPackInstall(businessPack('erp', 'ERP'), { pack: 'srm' });
  assert.equal(combined.conflicts.length, 0);
  assert.equal(combined.definition!.models.filter((m) => m.id === 'vendors').length, 1);
});
test('pack additions with existing required-field gaps go through the migration preview', () => {
  const d = businessPack('erp', 'Legacy', ['masters']),
    s = new Store();
  d.models.find((m) => m.id === 'products')!.fields = d.models
    .find((m) => m.id === 'products')!
    .fields.filter((f) => !['unit', 'active'].includes(f.id));
  d.models.find((m) => m.id === 'products')!.screen.visible = d.models
    .find((m) => m.id === 'products')!
    .screen.visible.filter((id) => !['unit', 'active'].includes(id));
  try {
    s.addApp(d);
    s.create(d.id, 'products', { name: 'Legacy', sku: 'L01', price: 20 }, 'admin');
    const next = previewPackInstall(d, { pack: 'erp', modules: ['masters'] });
    assert(next.definition);
    fail(() => s.saveDefinition(next.definition!, 1), /Unit of measure is required/);
    assert.equal(s.definition(d.id).revision, 1);
    const result = previewMigration(s, d.id, {
      definition: next.definition!,
      revision: 1,
      allowRemoval: false,
      defaults: { products: { unit: 'each', active: true } },
    });
    assert.equal(result.updated, 1);
    assert.equal(s.get(d.id, 'products', s.rawList(d.id, 'products')[0].id).values.unit, undefined);
  } finally {
    s.close();
  }
});
test('posted stock changes recalculate balances atomically, prevent negative stock and retain locked history', (t) => {
  const f = fixture('erp', ['inventory']);
  t.after(() => f.s.close());
  const { d, s, create, move } = f,
    p = product(f),
    w = create('warehouses', { name: 'WH01', address: 'Example warehouse' }),
    b = create('inventory_balances', { product: p.id, warehouse: w.id, opening: 0 });
  fail(
    () => create('inventory_balances', { product: p.id, warehouse: w.id, opening: 1 }),
    /must be unique/,
  );
  const incoming = create('stock_movements', {
    name: 'IN01',
    balance: b.id,
    quantity: 10,
    date: '2026-10-01',
    reason: 'Receipt',
  });
  move('stock_movements', incoming.id, 'post', 'inventory_manager');
  assert.equal(s.get(d.id, 'inventory_balances', b.id).values.available, 10);
  const outgoing = create('stock_movements', {
    name: 'OUT01',
    balance: b.id,
    quantity: -7,
    date: '2026-10-02',
    reason: 'Dispatch',
  });
  move('stock_movements', outgoing.id, 'post');
  assert.equal(s.get(d.id, 'inventory_balances', b.id).values.available, 3);
  fail(() => move('stock_movements', incoming.id, 'void'), /Available quantity must be at least 0/);
  assert.equal(s.get(d.id, 'stock_movements', incoming.id).values.status, 'Posted');
  fail(
    () =>
      create('stock_movements', {
        name: 'BAD',
        balance: b.id,
        quantity: 1,
        date: '2026-10-01',
        reason: 'Dispatch',
      }),
    /must be positive/,
  );
  const tooMuch = create('stock_movements', {
      name: 'OUT02',
      balance: b.id,
      quantity: -4,
      date: '2026-10-02',
      reason: 'Dispatch',
    }),
    audit = s.activity(d.id).length;
  fail(() => move('stock_movements', tooMuch.id, 'post'), /Available quantity must be at least 0/);
  assert.equal(s.get(d.id, 'stock_movements', tooMuch.id).values.status, 'Draft');
  assert.equal(s.activity(d.id).length, audit);
  assert.equal(s.get(d.id, 'inventory_balances', b.id).values.available, 3);
  fail(
    () => s.update(d.id, 'stock_movements', incoming.id, { quantity: 20 }, 2, 'admin'),
    /is locked/,
  );
  move('stock_movements', outgoing.id, 'void');
  assert.equal(s.get(d.id, 'inventory_balances', b.id).values.available, 10);
});
test('invoice line changes, tax, payments, overpayment rollback and parent locks work together', (t) => {
  const f = fixture('erp', ['billing']);
  t.after(() => f.s.close());
  const { d, s, create, move } = f,
    p = product(f),
    c = customer(f),
    invoice = create('invoices', {
      name: 'INV01',
      customer: c.id,
      date: '2026-10-01',
      due: '2026-10-30',
      tax_rate: 10,
    });
  const line = create(
    'invoice_lines',
    { invoice: invoice.id, product: p.id, quantity: 2, unit_price: 100 },
    'accountant',
  );
  assert.equal(s.get(d.id, 'invoices', invoice.id).values.total, 220);
  fail(
    () =>
      create('payments', {
        name: 'EARLY',
        invoice: invoice.id,
        date: '2026-10-02',
        amount: 10,
        method: 'Cash',
      }),
    /related record is Draft/,
  );
  fail(() => s.update(d.id, 'invoices', invoice.id, { total: 1 }, 2, 'admin'), /read-only/);
  move('invoices', invoice.id, 'issue', 'accountant');
  fail(
    () => s.update(d.id, 'invoice_lines', line.id, { quantity: 3 }, 1, 'accountant'),
    /related record is Issued/,
  );
  fail(() => s.delete(d.id, 'invoice_lines', line.id, 1, 'admin'), /related record is Issued/);
  const pay = create('payments', {
    name: 'PAY01',
    invoice: invoice.id,
    date: '2026-10-03',
    amount: 200,
    method: 'Cash',
  });
  move('payments', pay.id, 'post', 'accountant');
  assert.equal(s.get(d.id, 'invoices', invoice.id).values.balance, 20);
  const over = create('payments', {
    name: 'OVER',
    invoice: invoice.id,
    date: '2026-10-03',
    amount: 21,
    method: 'Cash',
  });
  fail(() => move('payments', over.id, 'post'), /Outstanding balance must be at least 0/);
  assert.equal(s.get(d.id, 'payments', over.id).values.status, 'Draft');
  assert.equal(s.get(d.id, 'invoices', invoice.id).values.balance, 20);
  fail(() => move('invoices', invoice.id, 'paid'), /condition was not met/);
  s.update(d.id, 'payments', over.id, { amount: 20 }, 1, 'admin');
  move('payments', over.id, 'post');
  move('invoices', invoice.id, 'paid');
  assert.equal(s.get(d.id, 'invoices', invoice.id).values.balance, 0);
  move('invoices', invoice.id, 'reopen');
  move('payments', over.id, 'void');
  assert.equal(s.get(d.id, 'invoices', invoice.id).values.balance, 20);
});
test('rollups track moved/deleted child rows, counts, schema recalculation and failed schema rollback', (t) => {
  const f = fixture('erp', ['billing']);
  t.after(() => f.s.close());
  const { d, s, create } = f,
    p = product(f),
    c = customer(f),
    a = create('invoices', {
      name: 'A',
      customer: c.id,
      date: '2026-10-01',
      due: '2026-10-30',
      tax_rate: 0,
    }),
    b = create('invoices', {
      name: 'B',
      customer: c.id,
      date: '2026-10-01',
      due: '2026-10-30',
      tax_rate: 0,
    });
  const line = create('invoice_lines', {
    invoice: a.id,
    product: p.id,
    quantity: 1,
    unit_price: 50,
  });
  s.update(d.id, 'invoice_lines', line.id, { invoice: b.id }, 1, 'admin');
  assert.equal(s.get(d.id, 'invoices', a.id).values.total, 0);
  assert.equal(s.get(d.id, 'invoices', b.id).values.total, 50);
  let next = structuredClone(d);
  next.models
    .find((m) => m.id === 'invoices')!
    .fields.push({
      id: 'line_count',
      name: 'Line count',
      type: 'number',
      required: true,
      rollup: { model: 'invoice_lines', relation: 'invoice', operation: 'count' },
    });
  next = s.saveDefinition(validateDefinition(next), 1);
  assert.equal(s.get(d.id, 'invoices', b.id).values.line_count, 1);
  const bad = structuredClone(next);
  bad.models.find((m) => m.id === 'invoices')!.fields.find((f) => f.id === 'total')!.maximum = 1;
  fail(() => s.saveDefinition(validateDefinition(bad), 2), /must be at most/);
  assert.equal(s.definition(d.id).revision, 2);
  assert.equal(s.get(d.id, 'invoices', b.id).values.total, 50);
  s.delete(d.id, 'invoice_lines', line.id, 2, 'admin');
  assert.equal(s.get(d.id, 'invoices', b.id).values.total, 0);
  assert.equal(s.get(d.id, 'invoices', b.id).values.line_count, 0);
});
test('HR payroll totals, unique employee runs, date rules and salary permissions are enforced', (t) => {
  const { d, s, create, move } = fixture('hrms', ['payroll', 'leave']);
  t.after(() => s.close());
  const dep = create('departments', { name: 'Operations' }),
    loc = create('locations', { name: 'HQ', timezone: 'Asia/Kolkata' }),
    emp = create('employees', {
      name: 'E01',
      full_name: 'Example person',
      email: 'employee@example.test',
      department: dep.id,
      location: loc.id,
      job_title: 'Analyst',
      joined: '2026-01-01',
    });
  fail(() => s.list(d.id, 'salary_structures', 'hr_manager'), /permission/);
  fail(
    () => create('payroll_runs', { name: 'RUN-X', start: '2026-10-30', end: '2026-10-01' }),
    /End date/,
  );
  const run = create(
      'payroll_runs',
      { name: 'RUN01', start: '2026-10-01', end: '2026-10-31' },
      'payroll_manager',
    ),
    item = create(
      'payroll_items',
      { run: run.id, employee: emp.id, base: 50000, allowances: 5000, deductions: 3000 },
      'payroll_manager',
    );
  assert.equal(s.get(d.id, 'payroll_runs', run.id).values.net, 52000);
  fail(
    () =>
      create('payroll_items', {
        run: run.id,
        employee: emp.id,
        base: 1,
        allowances: 0,
        deductions: 0,
      }),
    /must be unique/,
  );
  fail(
    () => s.update(d.id, 'payroll_items', item.id, { base: 1 }, 1, 'payroll_reviewer'),
    /permission/,
  );
  move('payroll_runs', run.id, 'submit', 'payroll_manager');
  move('payroll_runs', run.id, 'approve', 'payroll_reviewer');
  fail(
    () => s.update(d.id, 'payroll_items', item.id, { base: 1 }, 1, 'payroll_manager'),
    /related record is Approved/,
  );
  move('payroll_runs', run.id, 'paid', 'payroll_reviewer');
});
test('SRM review checks, quotation totals and inspection limits are enforced', (t) => {
  const { d, s, create, move } = fixture('srm');
  t.after(() => s.close());
  const vendor = create('vendors', {
    name: 'Example supplier',
    supplier_code: 'S01',
    verified: false,
  });
  fail(() => move('vendors', vendor.id, 'activate', 'supplier_manager'), /condition was not met/);
  const onboard = create('supplier_onboarding', {
    name: 'REVIEW01',
    vendor: vendor.id,
    identity_reviewed: false,
    payment_reviewed: true,
    documents_reviewed: true,
  });
  move('supplier_onboarding', onboard.id, 'submit');
  fail(() => move('supplier_onboarding', onboard.id, 'approve'), /Complete all supplier/);
  assert.equal(s.get(d.id, 'supplier_onboarding', onboard.id).values.status, 'Submitted');
  const p = product({ d, s, create, move }),
    rfq = create('rfqs', { name: 'RFQ01', deadline: '2026-11-10' }),
    quote = create('supplier_quotes', {
      name: 'Q01',
      rfq: rfq.id,
      vendor: vendor.id,
      valid_until: '2026-11-20',
      lead_days: 5,
    });
  create('quote_lines', { quote: quote.id, product: p.id, quantity: 4, unit_price: 250 });
  assert.equal(s.get(d.id, 'supplier_quotes', quote.id).values.total, 1000);
  move('supplier_quotes', quote.id, 'submit');
  move('supplier_quotes', quote.id, 'accept', 'supplier_manager');
  const delivery = create('supplier_deliveries', {
    name: 'D01',
    vendor: vendor.id,
    expected: '2026-11-05',
  });
  fail(
    () =>
      create('supplier_inspections', {
        name: 'I01',
        delivery: delivery.id,
        date: '2026-11-05',
        sample: 10,
        rejected: 11,
      }),
    /cannot exceed/,
  );
});
test('selective exports keep related calculations and locks, omit business library and unrelated modules', async () => {
  const d = businessPack('erp', 'ERP'),
    p = plan(d, ['invoices']);
  assert.deepEqual(
    new Set(p.definition.models.map((m) => m.id)),
    new Set(['invoices', 'invoice_lines', 'payments', 'customers', 'products']),
  );
  validateDefinition(p.definition);
  assert.deepEqual(p.definition.businessPacks![0].modules, ['masters', 'billing']);
  const out = await compile(d, ['invoices']);
  assert(out.files['src/rollups.ts'].includes('SUM(json_extract'));
  assert(out.files['src/record-policies.ts']);
  assert(!out.files['app.json'].includes('warehouses'));
  assert(!Object.keys(out.files).some((p) => p.includes('business-packs') || p.includes('studio')));
  assert.equal(JSON.parse(out.files['build-manifest.json']).features.rollups, true);
  const simple = await compile(preset('crm'), ['leads']);
  assert(!simple.files['src/rollups.ts'].includes('SUM(json_extract'));
});
