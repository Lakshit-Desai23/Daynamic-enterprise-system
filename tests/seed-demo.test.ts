import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/store.ts';
import { Auth } from '../src/auth.ts';
import type { Principal } from '../src/auth.ts';
import { setupExperience } from '../src/experience-api.ts';
import { documentData } from '../src/documents.ts';
import { seedErp, seedHrms, seedRealEstate } from '../scripts/seed-demo.ts';
import { documentHtml } from '../public/documents.js';

test('demo data fills a Real Estate and an ERP workspace and can run twice safely', async (t) => {
  const store = new Store();
  t.after(() => store.close());
  setupExperience(store);
  const auth = new Auth(store);
  const realty = await seedRealEstate(store, auth),
    erp = await seedErp(store, auth);
  assert(realty.created && erp.created && realty.records > 60 && erp.records > 30);
  assert.deepEqual(
    [(await seedRealEstate(store, auth)).created, (await seedErp(store, auth)).created],
    [false, false],
  );
  const r = store.apps().find((a) => a.name === 'Demo – Skyline Realty')!,
    e = store.apps().find((a) => a.name === 'Demo – Acme Trading')!;
  const row = (app: string, model: string, field: string, value: string) =>
    store.rawList(app, model).find((x) => x.values[field] === value)!;
  const b1 = row(r.id, 'bookings', 'name', 'BK-2026-001');
  assert.equal(b1.values.status, 'Confirmed');
  assert.equal(b1.values.received, 1530000);
  assert.equal(b1.values.balance, 3570000);
  assert.equal(row(r.id, 'bookings', 'name', 'BK-2026-004').values.status, 'Cancelled');
  assert.equal(row(r.id, 'properties', 'name', 'V-02').values.status, 'Sold');
  const asha: Principal = {
    role: 'sales_executive',
    userId: String(
      store.control().prepare('SELECT id FROM users WHERE email=?').get('asha@skyline.example')!.id,
    ),
  };
  const mine = store.list(r.id, 'leads', asha);
  assert(mine.length > 3 && mine.length < store.rawList(r.id, 'leads').length);
  assert(mine.every((l) => l.values.owner === asha.userId));
  const receipt = documentData(
    store,
    r,
    'accounts',
    'booking_receipts',
    row(r.id, 'booking_receipts', 'name', 'RC-2026-002').id,
    'payment_receipt',
  );
  assert.equal(receipt.party!.values.lead, 'Nisha Joshi');
  assert.equal(row(e.id, 'invoices', 'name', 'INV-2026-0035').values.status, 'Paid');
  const invoice = documentData(
    store,
    e,
    'accountant',
    'invoices',
    row(e.id, 'invoices', 'name', 'INV-2026-0042').id,
    'tax_invoice',
  );
  assert.equal(invoice.lines!.length, 2);
  assert.equal(invoice.company.company, 'Acme Trading Co.');
  assert.equal(
    store
      .control()
      .prepare(
        "SELECT branch FROM memberships m JOIN users u ON u.id=m.user WHERE u.email='ravi@skyline.example'",
      )
      .get()!.branch,
    'Vapi',
  );
});

test('the HRMS demo prints salary slips and an offer letter', async () => {
  const store = new Store();
  setupExperience(store);
  const auth = new Auth(store);
  const result = await seedHrms(store, auth);
  assert.ok(result.created && result.records > 20);
  assert.equal((await seedHrms(store, auth)).created, false);
  const d = store.apps().find((a) => a.name === 'Demo – Sunrise Textiles')!;
  const item = store.rawList(d.id, 'payroll_items').find((r) => r.values.net === 37600)!;
  const slip = documentData(store, d, 'admin', 'payroll_items', item.id, 'salary_slip');
  assert.equal(slip.party?.values.full_name, 'Rakesh Patel');
  assert.match(String(slip.reference?.values.name), /^PAY-2026-1[01]$/);
  const slipHtml = documentHtml(d, slip);
  assert.match(slipHtml, /Pay period/);
  assert.ok(!slipHtml.includes('}</section>'), 'no stray template characters');
  assert.match(slipHtml, /37,600/);
  const offer = store
    .rawList(d.id, 'salary_structures')
    .find((r) => r.values.name === 'SAL-EMP-005')!;
  const letter = documentHtml(
    d,
    documentData(store, d, 'admin', 'salary_structures', offer.id, 'offer_letter'),
  );
  assert.match(letter, /Dear Dhruv Trivedi,/);
  assert.match(letter, /position of Junior designer at Sunrise Textiles Pvt\. Ltd\./);
  assert.match(letter, /with effect from 4 Jan 2027/);
  assert.ok(!/\{[a-z_.]+\}/.test(letter), 'every placeholder is filled');
});
