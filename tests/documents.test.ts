import { test } from 'node:test';
import assert from 'node:assert/strict';
import { businessPack } from '../src/business-packs.ts';
import { Store } from '../src/store.ts';
import { transition } from '../src/workflow.ts';
import { validateDefinition } from '../src/definition.ts';
import { documentData, pruneDocuments } from '../src/documents.ts';
import { compile } from '../src/compiler.ts';
import { setupExperience } from '../src/experience-api.ts';
import { documentHtml, formatValue } from '../public/documents.js';

function billing() {
  const d = businessPack('erp', 'Acme Trading', ['billing']),
    s = new Store();
  setupExperience(s);
  s.addApp(d);
  s.tenant(d.id)
    .prepare('INSERT INTO app_profiles VALUES (?,?)')
    .run(
      d.id,
      JSON.stringify({ company: 'Acme Trading Co.', address: 'Ring Road, Surat', currency: 'INR' }),
    );
  const create = (m: string, v: any, role = 'admin') => s.create(d.id, m, v, role);
  const customer = create('customers', {
      name: 'C-001',
      company: 'Patel Industries',
      billing_address: 'GIDC, Vapi',
      email: 'accounts@patel.example',
    }),
    product = create('products', {
      name: 'Steel pipe 2in',
      sku: 'SP-2',
      unit: 'm',
      price: 450,
      active: true,
    }),
    invoice = create('invoices', {
      name: 'INV-0001',
      customer: customer.id,
      date: '2026-12-04',
      due: '2026-12-19',
      tax_rate: 18,
    });
  create('invoice_lines', {
    invoice: invoice.id,
    product: product.id,
    quantity: 10,
    unit_price: 450,
  });
  create('invoice_lines', {
    invoice: invoice.id,
    product: product.id,
    quantity: 2,
    unit_price: 500,
  });
  return { d, s, invoice, customer };
}

test('document templates are validated against models, fields, relationships and roles', () => {
  const { d, s } = billing();
  s.close();
  const base = d.documents![0];
  const broken = (change: (t: typeof base) => void, message: RegExp) => {
    const copy = structuredClone(d);
    change(copy.documents![0]);
    assert.throws(() => validateDefinition(copy), message);
  };
  broken((t) => (t.details = ['missing_field']), /invalid detail fields/);
  broken((t) => (t.date = 'name'), /must be a date field/);
  broken((t) => (t.roles = ['nobody']), /choose roles/);
  broken((t) => (t.lines!.relation = 'product'), /line items need a child model/);
  broken((t) => (t.party!.fields = ['nope']), /other party/);
  broken((t) => (t.terms = 'x'.repeat(2001)), /at most 2000/);
  broken((t) => (t.id = 'Bad ID'), /identifier/);
  assert.equal(base.id, 'tax_invoice');
});

test('an issued invoice prints with customer, named line items, totals and company profile', (t) => {
  const { d, s, invoice } = billing();
  t.after(() => s.close());
  assert.throws(
    () => documentData(s, d, 'admin', 'invoices', invoice.id, 'tax_invoice'),
    /current state/,
  );
  transition(
    s,
    d.id,
    'invoices',
    invoice.id,
    'invoices_flow',
    'issue',
    s.get(d.id, 'invoices', invoice.id).revision,
    'accountant',
  );
  const data = documentData(s, d, 'accountant', 'invoices', invoice.id, 'tax_invoice');
  assert.equal(data.party!.values.company, 'Patel Industries');
  assert.deepEqual(
    data.lines!.map((l) => [l.product, l.quantity, l.total]),
    [
      ['Steel pipe 2in', 10, 4500],
      ['Steel pipe 2in', 2, 1000],
    ],
  );
  assert.equal(data.record.values.total, 6490);
  assert.equal(data.company.company, 'Acme Trading Co.');
  assert.equal(s.activity(d.id)[0].event, 'document.printed');
  const html = documentHtml(d, data);
  for (const expected of [
    'TAX INVOICE',
    'INV-0001',
    'Acme Trading Co.',
    'Patel Industries',
    'Steel pipe 2in',
    '4 Dec 2026',
  ])
    assert(html.includes(expected), expected);
  assert.match(html, /₹\s?6,490\.00/);
  assert.throws(
    () => documentData(s, d, 'viewer', 'invoices', invoice.id, 'tax_invoice'),
    /not available to your role/,
  );
  assert.throws(() => documentData(s, d, 'admin', 'invoices', invoice.id, 'nope'), /not available/);
});

test('people who cannot read the customer or lines get a document without them', (t) => {
  const { d, s, invoice } = billing();
  t.after(() => s.close());
  const limited = structuredClone(d);
  limited.roles.push({
    id: 'clerk',
    name: 'Clerk',
    permissions: [{ model: 'invoices', read: true, create: false, update: false, delete: false }],
  });
  limited.documents![0].roles.push('clerk');
  limited.documents![0].condition = undefined;
  validateDefinition(limited);
  const data = documentData(s, limited, 'clerk', 'invoices', invoice.id, 'tax_invoice');
  assert.equal(data.party, null);
  assert.equal(data.lines, null);
  assert.notEqual(data.record.values.customer, 'Patel Industries');
  assert(!documentHtml(limited, data).includes('Patel Industries'));
});

test('printed values escape markup and format each field type', () => {
  const money = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });
  assert.equal(
    formatValue({ type: 'text' }, '<script>x</script>', money),
    '&lt;script&gt;x&lt;/script&gt;',
  );
  assert.equal(formatValue({ type: 'multiselect' }, ['Gym', 'Pool'], money), 'Gym, Pool');
  assert.equal(formatValue({ type: 'boolean' }, false, money), 'No');
  assert.equal(formatValue({ type: 'number', name: 'Tax rate', maximum: 100 }, 18, money), '18%');
  assert.equal(formatValue({ type: 'number', name: 'Quantity' }, 1200, money), '1,200');
  assert.equal(formatValue({ type: 'date' }, '2027-01-05', money), '5 Jan 2027');
  assert.equal(formatValue({ type: 'text' }, '', money), '—');
});

test('real estate receipts print the booking and exported apps ship documents without missing lines', async (t) => {
  const d = businessPack('real_estate', 'Skyline Realty'),
    s = new Store();
  t.after(() => s.close());
  setupExperience(s);
  s.addApp(d);
  const c = (m: string, v: any) => s.create(d.id, m, v, 'admin'),
    move = (m: string, id: string, step: string) =>
      transition(s, d.id, m, id, m + '_flow', step, s.get(d.id, m, id).revision, 'admin');
  const project = c('re_projects', { name: 'SKY', title: 'Skyline', location: 'Ahmedabad' }),
    unit = c('properties', {
      name: 'A-101',
      project: project.id,
      kind: 'Apartment',
      configuration: '3 BHK',
      area: 1450,
      facing: 'East',
      base_price: 5000000,
    }),
    lead = c('leads', {
      name: 'Asha Patel',
      phone: '+919800000001',
      source: 'Walk-in',
      configuration: '3 BHK',
    }),
    booking = c('bookings', {
      name: 'BK-1',
      lead: lead.id,
      property: unit.id,
      date: '2026-12-10',
      agreement_value: 5000000,
      discount: 0,
      brokerage_rate: 0,
    });
  c('payment_schedule', {
    booking: booking.id,
    milestone: 'On booking',
    due: '2026-12-10',
    amount: 5000000,
  });
  move('bookings', booking.id, 'confirm');
  const receipt = c('booking_receipts', {
    name: 'RC-1',
    booking: booking.id,
    date: '2026-12-11',
    amount: 500000,
    mode: 'UPI',
  });
  move('booking_receipts', receipt.id, 'post');
  const data = documentData(s, d, 'accounts', 'booking_receipts', receipt.id, 'payment_receipt');
  assert.equal(data.party!.values.lead, 'Asha Patel');
  assert.equal(data.party!.values.property, 'A-101');
  assert.equal(data.party!.values.balance, 4500000);
  const sheet = documentData(s, d, 'sales_manager', 'bookings', booking.id, 'cost_sheet');
  assert.deepEqual(
    sheet.lines!.map((l) => l.milestone),
    ['On booking'],
  );
  const built = await compile(d, ['booking_receipts']);
  assert(built.files['src/documents.ts'] && built.files['public/documents.js']);
  const exported = JSON.parse(built.files['app.json']);
  // Booking totals are rolled up from the schedule, so the schedule is exported and kept as lines.
  assert(exported.documents.find((t: any) => t.id === 'cost_sheet').lines);
  const trimmed = structuredClone(d);
  pruneDocuments(trimmed, new Set(['bookings', 'leads', 'properties', 're_projects', 'brokers']));
  assert.deepEqual(
    trimmed.documents!.map((t) => [t.id, !!t.lines]),
    [['cost_sheet', false]],
  );
});
