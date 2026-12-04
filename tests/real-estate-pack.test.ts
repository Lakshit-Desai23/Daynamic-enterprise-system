import { test } from 'node:test';
import assert from 'node:assert/strict';
import { businessPack, packCatalog } from '../src/business-packs.ts';
import { Store } from '../src/store.ts';
import { transition } from '../src/workflow.ts';

function fixture(modules?: string[]) {
  const d = businessPack('real_estate', 'Skyline Realty', modules),
    s = new Store();
  s.addApp(d);
  const create = (m: string, v: any, role = 'admin') => s.create(d.id, m, v, role),
    get = (m: string, id: string) => s.get(d.id, m, id),
    move = (m: string, id: string, step: string, role = 'admin') =>
      transition(s, d.id, m, id, m + '_flow', step, get(m, id).revision, role);
  return { d, s, create, get, move };
}
type Fixture = ReturnType<typeof fixture>;
function unit(f: Fixture, name = 'A-101') {
  const project =
    f.s.rawList(f.d.id, 're_projects')[0] ??
    f.create('re_projects', {
      name: 'SKY',
      title: 'Skyline Heights',
      location: 'Ahmedabad',
      launch: '2026-01-01',
      possession: '2028-12-31',
    });
  return f.create('properties', {
    name,
    project: project.id,
    kind: 'Apartment',
    configuration: '3 BHK',
    area: 1450,
    floor: 1,
    facing: 'East',
    base_price: 5000000,
  });
}
function lead(f: Fixture, name = 'Asha Patel') {
  return f.create('leads', {
    name,
    phone: '+919800000001',
    source: 'Walk-in',
    configuration: '3 BHK',
    budget: 5500000,
  });
}
function booking(f: Fixture, property: string, name = 'BK-001', extra: any = {}) {
  return f.create('bookings', {
    name,
    lead: lead(f, 'Buyer ' + name).id,
    property,
    date: '2026-12-10',
    agreement_value: 5000000,
    discount: 100000,
    brokerage_rate: 2,
    ...extra,
  });
}
function schedule(f: Fixture, id: string, amounts: number[]) {
  amounts.forEach((amount, i) =>
    f.create('payment_schedule', {
      booking: id,
      milestone: 'Milestone ' + (i + 1),
      due: `2027-0${i + 1}-15`,
      amount,
    }),
  );
}

test('the real estate pack is in the catalogue and resolves module dependencies', () => {
  const pack = packCatalog().find((p) => p.id === 'real_estate')!;
  assert.equal(pack.name, 'Real Estate CRM');
  assert.deepEqual(
    pack.modules.map((m) => m.id),
    ['inventory', 'partners', 'leads', 'visits', 'bookings'],
  );
  const visitsOnly = businessPack('real_estate', 'Visits', ['visits']);
  assert.deepEqual(visitsOnly.businessPacks![0].modules.sort(), [
    'inventory',
    'leads',
    'partners',
    'visits',
  ]);
  assert(!visitsOnly.models.some((m) => m.id === 'bookings'));
  const full = businessPack('real_estate', 'Full');
  assert.equal(full.models.length, 9);
  assert.equal(full.workflows.length, 6);
  assert.deepEqual(
    full.roles.map((r) => r.id),
    ['admin', 'member', 'viewer', 'sales_manager', 'sales_executive', 'accounts'],
  );
});

test('leads move through the pipeline and visits record feedback with validation', (t) => {
  const f = fixture();
  t.after(() => f.s.close());
  const u = unit(f),
    partner = f.create('brokers', {
      name: 'Prime Estates',
      phone: '+919800000099',
      commission_rate: 2,
      status: 'Active',
    }),
    l = f.create('leads', {
      name: 'Ravi Shah',
      phone: '+919800000002',
      source: 'Channel partner',
      broker: partner.id,
      project: u.values.project,
      configuration: '3 BHK',
    });
  assert.equal(l.values.status, 'New');
  f.move('leads', l.id, 'contact', 'sales_executive');
  f.create(
    'follow_ups',
    {
      lead: l.id,
      date: '2026-12-05',
      mode: 'Call',
      outcome: 'Wants a weekend visit',
      next_date: '2026-12-07',
    },
    'sales_executive',
  );
  assert.throws(
    () =>
      f.create('follow_ups', {
        lead: l.id,
        date: '2026-12-05',
        mode: 'Call',
        outcome: 'Wrong date',
        next_date: '2026-12-01',
      }),
    /on or after this one/,
  );
  f.move('leads', l.id, 'visit', 'sales_executive');
  const visit = f.create(
    'site_visits',
    { lead: l.id, project: u.values.project, property: u.id, date: '2026-12-07', rating: 4 },
    'sales_executive',
  );
  assert.throws(
    () =>
      f.create('site_visits', {
        lead: l.id,
        project: u.values.project,
        date: '2026-12-08',
        rating: 6,
      }),
    /at most 5/,
  );
  f.move('site_visits', visit.id, 'complete', 'sales_executive');
  assert.throws(
    () =>
      f.s.update(
        f.d.id,
        'site_visits',
        visit.id,
        { rating: 2 },
        f.get('site_visits', visit.id).revision,
        'admin',
      ),
    /lock|Completed/i,
  );
  f.move('leads', l.id, 'negotiate', 'sales_executive');
  f.move('leads', l.id, 'lose_negotiation', 'sales_executive');
  f.move('leads', l.id, 'reopen', 'sales_executive');
  assert.equal(f.get('leads', l.id).values.status, 'Contacted');
  assert.throws(() => f.move('leads', l.id, 'win', 'sales_executive'));
});

test('a booking needs a full payment schedule, then locks it and computes brokerage', (t) => {
  const f = fixture();
  t.after(() => f.s.close());
  const u = unit(f),
    b = booking(f, u.id);
  assert.equal(b.values.net_value, 4900000);
  assert.equal(b.values.brokerage, 98000);
  assert.equal(b.values.unscheduled, 4900000);
  assert.throws(() => booking(f, u.id, 'BK-BAD', { discount: 6000000 }), /Discount cannot exceed/);
  schedule(f, b.id, [490000, 2000000]);
  assert.equal(f.get('bookings', b.id).values.unscheduled, 2410000);
  assert.throws(() => f.move('bookings', b.id, 'confirm', 'sales_manager'));
  assert.throws(() => schedule(f, b.id, [3000000]), /at least 0|minimum|Not yet scheduled/i);
  schedule(f, b.id, [2410000]);
  assert.equal(f.get('bookings', b.id).values.unscheduled, 0);
  f.move('bookings', b.id, 'confirm', 'sales_manager');
  assert.throws(() => schedule(f, b.id, [1]), /related record is Confirmed/);
  assert.equal(f.get('bookings', b.id).values.allocation, 'Active');
  f.move('properties', u.id, 'book_direct', 'sales_manager');
  assert.equal(f.get('properties', u.id).values.status, 'Booked');
});

test('a unit cannot carry a second active booking, and cancelling frees it', (t) => {
  const f = fixture();
  t.after(() => f.s.close());
  const u = unit(f),
    first = booking(f, u.id, 'BK-001'),
    second = booking(f, u.id, 'BK-002');
  schedule(f, first.id, [4900000]);
  schedule(f, second.id, [4900000]);
  f.move('bookings', first.id, 'confirm', 'sales_manager');
  assert.throws(
    () => f.move('bookings', second.id, 'confirm', 'sales_manager'),
    /Unit \+ Unit allocation must be unique/,
  );
  assert.equal(f.get('bookings', second.id).values.status, 'Draft');
  f.move('bookings', first.id, 'cancel', 'sales_manager');
  assert.equal(f.get('bookings', first.id).values.allocation, '');
  f.move('bookings', second.id, 'confirm', 'sales_manager');
  f.move('bookings', second.id, 'register', 'sales_manager');
  const third = booking(f, u.id, 'BK-003');
  schedule(f, third.id, [4900000]);
  assert.throws(() => f.move('bookings', third.id, 'confirm', 'sales_manager'), /must be unique/);
  const other = unit(f, 'A-102'),
    elsewhere = booking(f, other.id, 'BK-004');
  schedule(f, elsewhere.id, [4900000]);
  f.move('bookings', elsewhere.id, 'confirm', 'sales_manager');
});

test('posted receipts reduce the balance, overpayment is refused and paid bookings cannot be cancelled', (t) => {
  const f = fixture();
  t.after(() => f.s.close());
  const u = unit(f),
    b = booking(f, u.id);
  schedule(f, b.id, [4900000]);
  assert.throws(
    () =>
      f.create('booking_receipts', {
        name: 'RC-0',
        booking: b.id,
        date: '2026-12-10',
        amount: 1,
        mode: 'UPI',
      }),
    /related record is Draft/,
  );
  f.move('bookings', b.id, 'confirm', 'sales_manager');
  const r = f.create(
    'booking_receipts',
    {
      name: 'RC-1',
      booking: b.id,
      date: '2026-12-11',
      amount: 490000,
      mode: 'Cheque',
      reference: '000123',
    },
    'accounts',
  );
  assert.equal(f.get('bookings', b.id).values.received, 0);
  f.move('booking_receipts', r.id, 'post', 'accounts');
  assert.equal(f.get('bookings', b.id).values.received, 490000);
  assert.equal(f.get('bookings', b.id).values.balance, 4410000);
  const big = f.create(
    'booking_receipts',
    { name: 'RC-2', booking: b.id, date: '2026-12-12', amount: 5000000, mode: 'Bank transfer' },
    'accounts',
  );
  assert.throws(() => f.move('booking_receipts', big.id, 'post', 'accounts'), /at least 0/);
  assert.equal(f.get('bookings', b.id).values.received, 490000);
  assert.throws(() => f.move('bookings', b.id, 'cancel', 'sales_manager'));
  f.move('booking_receipts', r.id, 'void', 'accounts');
  assert.equal(f.get('bookings', b.id).values.balance, 4900000);
  f.move('bookings', b.id, 'cancel', 'sales_manager');
  assert.equal(f.get('bookings', b.id).values.status, 'Cancelled');
});

test('sales executives cannot see bookings and accounts cannot confirm them', (t) => {
  const f = fixture();
  t.after(() => f.s.close());
  assert.throws(
    () => f.s.list(f.d.id, 'bookings', 'sales_executive'),
    /permission|access|not allowed/i,
  );
  const u = unit(f),
    b = booking(f, u.id);
  schedule(f, b.id, [4900000]);
  assert.throws(() => f.move('bookings', b.id, 'confirm', 'accounts'));
  f.move('bookings', b.id, 'confirm', 'sales_manager');
});
