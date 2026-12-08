// Adds demo client workspaces with realistic sample records for testing:
//   Demo – Skyline Realty (Real Estate CRM), Demo – Acme Trading (ERP) and
//   Demo – Sunrise Textiles (HRMS).
// Existing workspaces are never changed. Re-running skips demos that already exist.
// Stop the server first: the command takes the data-directory lock.
//   npm run seed-demo
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Store } from '../src/store.ts';
import { Auth } from '../src/auth.ts';
import { businessPack } from '../src/business-packs.ts';
import { setupExperience } from '../src/experience-api.ts';
import { transition } from '../src/workflow.ts';
import { validateDefinition } from '../src/definition.ts';
import { acquireRuntimeLock } from '../src/runtime-lock.ts';
import type { Definition, RecordRow } from '../src/types.ts';

export const demoPassword = 'Demo password 2026!';

type Seeded = { workspace: string; created: boolean; records: number; people: string[] };

function helpers(store: Store, d: Definition) {
  let records = 0;
  const create = (model: string, values: Record<string, unknown>): RecordRow => {
    records++;
    return store.create(d.id, model, values, 'admin');
  };
  const move = (model: string, row: RecordRow, ...steps: string[]) => {
    for (const step of steps)
      transition(
        store,
        d.id,
        model,
        row.id,
        model + '_flow',
        step,
        store.get(d.id, model, row.id).revision,
        'admin',
      );
    return store.get(d.id, model, row.id);
  };
  const profile = (values: Record<string, string>) =>
    store
      .tenant(d.id)
      .prepare(
        'INSERT INTO app_profiles VALUES (?,?) ON CONFLICT(app) DO UPDATE SET profile=excluded.profile',
      )
      .run(d.id, JSON.stringify(values));
  return { create, move, profile, count: () => records };
}

async function person(
  auth: Auth,
  app: string,
  name: string,
  email: string,
  role: string,
  branch?: string,
) {
  const existing = auth.store.control().prepare('SELECT id FROM users WHERE email=?').get(email);
  const id = existing
    ? String(existing.id)
    : await auth.createUser({ name, email, password: demoPassword }, false);
  auth.assign(app, id, role, branch ?? null);
  return id;
}

export async function seedRealEstate(store: Store, auth: Auth): Promise<Seeded> {
  const name = 'Demo – Skyline Realty';
  if (store.apps().some((a) => a.name === name))
    return { workspace: name, created: false, records: 0, people: [] };
  const d = businessPack('real_estate', name);
  d.pages = [
    {
      id: 'sales_dashboard',
      name: 'Sales dashboard',
      layout: 'grid',
      roles: ['admin', 'sales_manager'],
      widgets: [
        { id: 'leads_total', kind: 'metric', title: 'Leads', model: 'leads', metric: 'count' },
        {
          id: 'open_leads',
          kind: 'metric',
          title: 'In negotiation',
          model: 'leads',
          metric: 'count',
          filter: { field: 'status', operator: 'eq', value: 'Negotiation' },
        },
        {
          id: 'booked_value',
          kind: 'metric',
          title: 'Net booking value',
          model: 'bookings',
          metric: 'sum',
          field: 'net_value',
        },
        {
          id: 'collected',
          kind: 'metric',
          title: 'Collected',
          model: 'bookings',
          metric: 'sum',
          field: 'received',
        },
        {
          id: 'by_status',
          kind: 'chart',
          title: 'Leads by stage',
          model: 'leads',
          metric: 'count',
          group: 'status',
        },
        {
          id: 'by_source',
          kind: 'chart',
          title: 'Leads by source',
          model: 'leads',
          metric: 'count',
          group: 'source',
        },
        { id: 'recent', kind: 'list', title: 'Latest leads', model: 'leads' },
      ],
    },
  ];
  validateDefinition(d);
  store.addApp(d);
  const { create, move, profile, count } = helpers(store, d);
  profile({
    company: 'Skyline Realty LLP',
    address: '3rd Floor, Shivalik Plaza, Ring Road\nSurat 395002, Gujarat',
    email: 'sales@skyline.example',
    currency: 'INR',
    timezone: 'Asia/Kolkata',
  });
  const manager = await person(
      auth,
      d.id,
      'Meera Shah',
      'meera@skyline.example',
      'sales_manager',
      'Surat',
    ),
    asha = await person(
      auth,
      d.id,
      'Asha Patel',
      'asha@skyline.example',
      'sales_executive',
      'Surat',
    ),
    ravi = await person(
      auth,
      d.id,
      'Ravi Desai',
      'ravi@skyline.example',
      'sales_executive',
      'Vapi',
    ),
    kiran = await person(auth, d.id, 'Kiran Mehta', 'kiran@skyline.example', 'accounts', 'Surat');

  const heights = move(
      're_projects',
      create('re_projects', {
        name: 'SKY-HTS',
        title: 'Skyline Heights',
        location: 'Vesu, Surat',
        rera_number: 'PR/GJ/SURAT/SURAT CITY/SUDA/RAA01234/2025',
        launch: '2025-06-01',
        possession: '2028-03-31',
      }),
      'launch',
    ),
    villas = move(
      're_projects',
      create('re_projects', {
        name: 'SKY-GDN',
        title: 'Green Garden Villas',
        location: 'Chala, Vapi',
        rera_number: 'PR/GJ/VALSAD/VAPI/VUDA/RAA05678/2025',
        launch: '2025-09-15',
        possession: '2027-12-31',
      }),
      'launch',
    ),
    hub = create('re_projects', {
      name: 'SKY-BIZ',
      title: 'Skyline Business Hub',
      location: 'Adajan, Surat',
      launch: '2027-02-01',
      possession: '2029-06-30',
    });

  const unit = (
    project: RecordRow,
    name: string,
    kind: string,
    configuration: string,
    area: number,
    floor: number,
    facing: string,
    price: number,
  ) =>
    create('properties', {
      name,
      project: project.id,
      kind,
      configuration,
      area,
      floor,
      facing,
      base_price: price,
    });
  const units: Record<string, RecordRow> = {};
  for (const [n, c, a, f, face, p] of [
    ['A-101', '2 BHK', 1080, 1, 'East', 5200000],
    ['A-102', '2 BHK', 1080, 1, 'West', 5100000],
    ['A-103', '3 BHK', 1450, 1, 'North', 6900000],
    ['A-104', '3 BHK', 1450, 1, 'East', 7050000],
    ['B-201', '2 BHK', 1120, 2, 'East', 5450000],
    ['B-202', '3 BHK', 1480, 2, 'South', 7200000],
    ['B-203', '3 BHK', 1480, 2, 'East', 7300000],
    ['B-204', '4 BHK', 1890, 2, 'North', 9400000],
  ] as const)
    units[n] = unit(heights, n, 'Apartment', c, a, f, face, p);
  for (const [n, a, face, p] of [
    ['V-01', 2400, 'East', 9600000],
    ['V-02', 2400, 'North', 9800000],
    ['V-03', 2650, 'East', 10500000],
    ['V-04', 2650, 'West', 10200000],
  ] as const)
    units[n] = unit(villas, n, 'Villa', '4 BHK', a, 0, face, p);
  for (const [n, a, p] of [
    ['S-01', 420, 4800000],
    ['S-02', 380, 4300000],
    ['S-03', 610, 6900000],
  ] as const)
    units[n] = unit(hub, n, 'Shop', 'Not applicable', a, 0, 'South', p);
  move('properties', units['S-03'], 'block');

  const prime = create('brokers', {
      name: 'Prime Estates',
      firm: 'Prime Estates LLP',
      phone: '+91 98250 11111',
      email: 'deals@prime.example',
      commission_rate: 2,
      status: 'Active',
    }),
    homekey = create('brokers', {
      name: 'HomeKey Realtors',
      phone: '+91 98250 22222',
      commission_rate: 1.5,
      status: 'Active',
    });
  create('brokers', {
    name: 'Sai Properties',
    phone: '+91 98250 33333',
    commission_rate: 2,
    status: 'Inactive',
  });

  const lead = (
    name: string,
    phone: string,
    source: string,
    owner: string,
    extra: Record<string, unknown> = {},
  ) => create('leads', { name, phone, source, owner, configuration: '3 BHK', ...extra });
  const L = {
    nisha: lead('Nisha Joshi', '+91 98980 10001', 'Website', asha, {
      project: heights.id,
      budget: 5500000,
      configuration: '2 BHK',
      email: 'nisha@example.com',
      whatsapp_consent: true,
    }),
    vikram: lead('Vikram Rana', '+91 98980 10002', 'Channel partner', ravi, {
      broker: prime.id,
      project: villas.id,
      budget: 10000000,
      configuration: '4 BHK',
    }),
    pooja: lead('Pooja Trivedi', '+91 98980 10003', 'Walk-in', asha, {
      project: heights.id,
      budget: 7000000,
    }),
    harsh: lead('Harsh Vora', '+91 98980 10004', 'Property portal', asha, {
      project: heights.id,
      budget: 7500000,
    }),
    sneha: lead('Sneha Kapadia', '+91 98980 10005', 'Referral', manager, {
      project: heights.id,
      budget: 9500000,
      configuration: '4 BHK',
    }),
    imran: lead('Imran Shaikh', '+91 98980 10006', 'Channel partner', ravi, {
      broker: homekey.id,
      project: villas.id,
      budget: 9800000,
      configuration: '4 BHK',
    }),
    dhruv: lead('Dhruv Parikh', '+91 98980 10007', 'Social media', asha, {
      budget: 4500000,
      configuration: '2 BHK',
    }),
    komal: lead('Komal Bhatt', '+91 98980 10008', 'Website', ravi, {
      project: villas.id,
      budget: 11000000,
      configuration: '4 BHK',
    }),
    rakesh: lead('Rakesh Modi', '+91 98980 10009', 'Walk-in', manager, {
      project: hub.id,
      budget: 5000000,
      configuration: 'Plot / commercial',
    }),
    tanvi: lead('Tanvi Shah', '+91 98980 10010', 'Property portal', asha, {
      project: heights.id,
      budget: 5300000,
      configuration: '2 BHK',
    }),
    yash: lead('Yash Agarwal', '+91 98980 10011', 'Referral', ravi, {
      project: villas.id,
      budget: 9000000,
      configuration: '4 BHK',
    }),
    farhan: lead('Farhan Ansari', '+91 98980 10012', 'Website', asha, { budget: 6000000 }),
    mitali: lead('Mitali Desai', '+91 98980 10013', 'Walk-in', ravi, {
      project: villas.id,
      budget: 10500000,
      configuration: '4 BHK',
    }),
    jignesh: lead('Jignesh Patel', '+91 98980 10014', 'Channel partner', asha, {
      broker: prime.id,
      project: heights.id,
      budget: 7200000,
    }),
  };
  move('leads', L.nisha, 'contact', 'visit', 'negotiate', 'win');
  move('leads', L.vikram, 'contact', 'visit', 'negotiate', 'win');
  move('leads', L.pooja, 'contact', 'visit', 'negotiate', 'win');
  move('leads', L.sneha, 'contact', 'visit', 'negotiate');
  move('leads', L.harsh, 'contact', 'visit', 'negotiate');
  move('leads', L.imran, 'contact', 'visit', 'negotiate', 'win');
  move('leads', L.komal, 'contact', 'visit');
  move('leads', L.tanvi, 'contact', 'visit');
  move('leads', L.rakesh, 'contact');
  move('leads', L.yash, 'contact', 'lose_contacted');
  store.update(
    d.id,
    'leads',
    L.yash.id,
    { lost_reason: 'Bought a resale villa elsewhere' },
    store.get(d.id, 'leads', L.yash.id).revision,
    'admin',
  );
  move('leads', L.farhan, 'contact');
  move('leads', L.jignesh, 'contact', 'visit');
  for (const [l, date, mode, outcome, next] of [
    [
      L.nisha,
      '2026-11-02',
      'Call',
      'Interested in east-facing 2 BHK; asked for cost sheet.',
      '2026-11-05',
    ],
    [L.nisha, '2026-11-05', 'WhatsApp', 'Shared floor plan and payment plan.', '2026-11-08'],
    [L.harsh, '2026-11-20', 'Meeting', 'Negotiating on floor-rise charges.', '2026-12-08'],
    [
      L.sneha,
      '2026-11-25',
      'Call',
      'Wants a 4 BHK on a higher floor; checking B-204.',
      '2026-12-06',
    ],
    [L.komal, '2026-11-28', 'Email', 'Sent villa brochure and site-visit slots.', '2026-12-07'],
    [
      L.rakesh,
      '2026-12-01',
      'Call',
      'Looking for a corner shop; Hub launches in February.',
      '2027-01-15',
    ],
    [L.farhan, '2026-12-02', 'Call', 'Budget fits 2 BHK; will visit on Sunday.', '2026-12-06'],
    [L.dhruv, '2026-12-03', 'WhatsApp', 'No response yet.', '2026-12-09'],
  ] as const)
    create('follow_ups', { lead: l.id, date, mode, outcome, next_date: next });
  const visit = (
    l: RecordRow,
    project: RecordRow,
    u: RecordRow | null,
    date: string,
    host: string,
    rating: number | null,
    feedback: string,
    step?: string,
  ) => {
    const v = create('site_visits', {
      lead: l.id,
      project: project.id,
      ...(u ? { property: u.id } : {}),
      date,
      host,
      ...(rating ? { rating } : {}),
      feedback,
    });
    return step ? move('site_visits', v, step) : v;
  };
  visit(
    L.nisha,
    heights,
    units['A-101'],
    '2026-11-07',
    'Asha Patel',
    5,
    'Loved the east light; ready to book.',
    'complete',
  );
  visit(
    L.vikram,
    villas,
    units['V-02'],
    '2026-11-10',
    'Ravi Desai',
    4,
    'Liked the garden; asked for a small discount.',
    'complete',
  );
  visit(
    L.pooja,
    heights,
    units['A-103'],
    '2026-11-12',
    'Asha Patel',
    4,
    'Family visit; parents liked the park view.',
    'complete',
  );
  visit(
    L.harsh,
    heights,
    units['A-104'],
    '2026-11-18',
    'Asha Patel',
    3,
    'Compared with another project nearby.',
    'complete',
  );
  visit(
    L.sneha,
    heights,
    units['B-204'],
    '2026-11-22',
    'Meera Shah',
    5,
    'Top-floor 4 BHK fits; negotiating.',
    'complete',
  );
  visit(
    L.imran,
    villas,
    units['V-03'],
    '2026-11-24',
    'Ravi Desai',
    5,
    'Wants corner villa.',
    'complete',
  );
  visit(L.komal, villas, null, '2026-12-07', 'Ravi Desai', null, '');
  visit(
    L.tanvi,
    heights,
    units['A-102'],
    '2026-11-30',
    'Asha Patel',
    null,
    'Did not arrive; call to reschedule.',
    'no_show',
  );
  visit(L.jignesh, heights, units['B-203'], '2026-12-08', 'Asha Patel', null, '');

  const booking = (
    no: string,
    l: RecordRow,
    u: RecordRow,
    date: string,
    value: number,
    discount: number,
    broker: RecordRow | null,
    rate: number,
  ) =>
    create('bookings', {
      name: no,
      lead: l.id,
      property: u.id,
      date,
      agreement_value: value,
      discount,
      ...(broker ? { broker: broker.id } : {}),
      brokerage_rate: rate,
    });
  const schedule = (b: RecordRow, rows: [string, string, number][]) => {
    for (const [milestone, due, amount] of rows)
      create('payment_schedule', { booking: b.id, milestone, due, amount });
  };
  const receipt = (
    no: string,
    b: RecordRow,
    date: string,
    amount: number,
    mode: string,
    reference: string,
  ) =>
    move(
      'booking_receipts',
      create('booking_receipts', { name: no, booking: b.id, date, amount, mode, reference }),
      'post',
    );

  const b1 = booking(
    'BK-2026-001',
    L.nisha,
    units['A-101'],
    '2026-11-09',
    5200000,
    100000,
    null,
    0,
  );
  schedule(b1, [
    ['Booking amount (10%)', '2026-11-09', 510000],
    ['On agreement (20%)', '2026-12-09', 1020000],
    ['On slab completion (40%)', '2027-04-30', 2040000],
    ['On possession (30%)', '2028-03-31', 1530000],
  ]);
  move('bookings', b1, 'confirm');
  receipt('RC-2026-001', b1, '2026-11-09', 510000, 'Cheque', 'HDFC 004512');
  receipt('RC-2026-002', b1, '2026-12-02', 1020000, 'Bank transfer', 'UTR HDFCN52026120212');
  move('properties', units['A-101'], 'book_direct');

  const b2 = booking(
    'BK-2026-002',
    L.vikram,
    units['V-02'],
    '2026-11-12',
    9800000,
    200000,
    prime,
    2,
  );
  schedule(b2, [
    ['Booking amount (10%)', '2026-11-12', 960000],
    ['Within 45 days (90%)', '2026-12-27', 8640000],
  ]);
  move('bookings', b2, 'confirm', 'register');
  receipt('RC-2026-003', b2, '2026-11-12', 960000, 'UPI', 'UPI 6012345678');
  move('properties', units['V-02'], 'book_direct', 'sell');

  const b3 = booking('BK-2026-003', L.pooja, units['A-103'], '2026-11-14', 6900000, 0, null, 0);
  schedule(b3, [['Booking amount (10%)', '2026-11-14', 690000]]);
  move('properties', units['A-103'], 'hold');

  const b4 = booking(
    'BK-2026-004',
    L.imran,
    units['V-03'],
    '2026-11-26',
    10500000,
    150000,
    homekey,
    1.5,
  );
  schedule(b4, [
    ['Booking amount (10%)', '2026-11-26', 1035000],
    ['Balance (90%)', '2027-01-25', 9315000],
  ]);
  move('bookings', b4, 'confirm', 'cancel');

  return {
    workspace: name,
    created: true,
    records: count(),
    people: ['meera', 'asha', 'ravi', 'kiran'].map((n) => n + '@skyline.example'),
  };
}

export async function seedErp(store: Store, auth: Auth): Promise<Seeded> {
  const name = 'Demo – Acme Trading';
  if (store.apps().some((a) => a.name === name))
    return { workspace: name, created: false, records: 0, people: [] };
  const d = businessPack('erp', name);
  store.addApp(d);
  const { create, move, profile, count } = helpers(store, d);
  profile({
    company: 'Acme Trading Co.',
    address: '12 Ring Road, Udhna\nSurat 395002, Gujarat',
    email: 'accounts@acme.example',
    currency: 'INR',
    timezone: 'Asia/Kolkata',
  });
  await person(auth, d.id, 'Anil Kumar', 'anil@acme.example', 'accountant', 'Surat');
  await person(auth, d.id, 'Priya Nair', 'priya@acme.example', 'sales_manager', 'Surat');
  await person(auth, d.id, 'Suresh Iyer', 'suresh@acme.example', 'purchasing_manager', 'Surat');

  const vendor = (n: string, code: string, email: string) =>
    move(
      'vendors',
      create('vendors', {
        name: n,
        email,
        phone: '+91 261 400 0000',
        supplier_code: code,
        tax_reference: '24AAACS' + code + '1Z5',
        verified: true,
      }),
      'activate',
    );
  const tata = vendor('Steel Mart Distributors', 'SMD01', 'sales@steelmart.example');
  vendor('Gujarat Fittings', 'GJF02', 'orders@gjfittings.example');
  const product = (n: string, sku: string, unit: string, price: number) =>
    create('products', { name: n, sku, unit, price, active: true });
  const pipe = product('MS steel pipe 2 in', 'SP-2', 'm', 450),
    pipe3 = product('MS steel pipe 3 in', 'SP-3', 'm', 690),
    flange = product('Flange 2 in', 'FL-2', 'pc', 320),
    elbow = product('Elbow 90° 2 in', 'EL-2', 'pc', 140),
    valve = product('Gate valve 2 in', 'GV-2', 'pc', 1850);
  product('Teflon tape', 'TT-1', 'roll', 35);
  const customer = (
    code: string,
    company: string,
    address: string,
    gst: string,
    email: string,
    phone: string,
  ) =>
    create('customers', {
      name: code,
      company,
      billing_address: address,
      tax_reference: gst,
      email,
      phone,
    });
  const patel = customer(
      'C-001',
      'Patel Industries Pvt Ltd',
      'Plot 44, GIDC, Vapi 396195',
      '24ABCDE1234F1Z5',
      'accounts@patel.example',
      '+91 98250 00001',
    ),
    shree = customer(
      'C-002',
      'Shree Infra Projects',
      'B-12, Citylight Road, Surat 395007',
      '24AAKFS5678G1Z2',
      'purchase@shreeinfra.example',
      '+91 98250 00002',
    ),
    om = customer(
      'C-003',
      'Om Plumbing Works',
      'Shop 5, Station Road, Navsari 396445',
      '24BBBPO9012H1Z8',
      'om.plumbing@example.com',
      '+91 98250 00003',
    );
  const main = create('warehouses', { name: 'WH-SURAT', address: 'Udhna GIDC, Surat' });
  create('warehouses', { name: 'WH-VAPI', address: 'Phase 2, GIDC, Vapi' });
  for (const [p, opening] of [
    [pipe, 1200],
    [pipe3, 600],
    [flange, 400],
    [elbow, 900],
    [valve, 60],
  ] as const) {
    const balance = create('inventory_balances', { product: p.id, warehouse: main.id, opening });
    move(
      'stock_movements',
      create('stock_movements', {
        name: 'MV-' + String(p.values.sku),
        balance: balance.id,
        quantity: -Math.round(opening / 10),
        date: '2026-12-01',
        reason: 'Dispatch',
        notes: 'Demo dispatch',
      }),
      'post',
    );
  }
  const po = create('purchase_orders', {
    name: 'PO-2026-0007',
    vendor: tata.id,
    date: '2026-11-28',
    expected: '2026-12-10',
  });
  create('purchase_lines', { order: po.id, product: pipe.id, quantity: 500, unit_price: 405 });
  create('purchase_lines', { order: po.id, product: pipe3.id, quantity: 200, unit_price: 620 });
  move('purchase_orders', po, 'submit', 'approve');

  const quote = create('sales_orders', {
    name: 'SO-2026-0031',
    customer: shree.id,
    date: '2026-12-03',
  });
  create('sales_lines', { order: quote.id, product: pipe3.id, quantity: 150, unit_price: 690 });
  create('sales_lines', { order: quote.id, product: valve.id, quantity: 12, unit_price: 1850 });
  const confirmed = create('sales_orders', {
    name: 'SO-2026-0029',
    customer: patel.id,
    date: '2026-11-25',
  });
  create('sales_lines', { order: confirmed.id, product: pipe.id, quantity: 120, unit_price: 450 });
  move('sales_orders', confirmed, 'confirm');

  const invoice = (
    no: string,
    c: RecordRow,
    date: string,
    due: string,
    lines: [RecordRow, number, number][],
  ) => {
    const inv = create('invoices', { name: no, customer: c.id, date, due, tax_rate: 18 });
    for (const [p, quantity, unit_price] of lines)
      create('invoice_lines', { invoice: inv.id, product: p.id, quantity, unit_price });
    return inv;
  };
  const i1 = invoice('INV-2026-0042', patel, '2026-12-04', '2026-12-19', [
    [pipe, 120, 450],
    [flange, 24, 320],
  ]);
  move('invoices', i1, 'issue');
  const i2 = invoice('INV-2026-0038', om, '2026-11-20', '2026-12-05', [
    [elbow, 80, 140],
    [valve, 4, 1850],
  ]);
  move('invoices', i2, 'issue');
  move(
    'payments',
    create('payments', {
      name: 'PAY-2026-0101',
      invoice: i2.id,
      date: '2026-11-30',
      amount: 10000,
      method: 'Bank transfer',
    }),
    'post',
  );
  const i3 = invoice('INV-2026-0035', shree, '2026-11-10', '2026-11-25', [[pipe3, 50, 690]]);
  move('invoices', i3, 'issue');
  const due = Number(store.get(d.id, 'invoices', i3.id).values.total);
  move(
    'payments',
    create('payments', {
      name: 'PAY-2026-0095',
      invoice: i3.id,
      date: '2026-11-24',
      amount: due,
      method: 'Bank transfer',
    }),
    'post',
  );
  move('invoices', i3, 'paid');
  invoice('INV-2026-0043', shree, '2026-12-04', '2026-12-19', [[elbow, 40, 140]]);
  return {
    workspace: name,
    created: true,
    records: count(),
    people: ['anil', 'priya', 'suresh'].map((n) => n + '@acme.example'),
  };
}

export async function seedHrms(store: Store, auth: Auth): Promise<Seeded> {
  const name = 'Demo – Sunrise Textiles';
  if (store.apps().some((a) => a.name === name))
    return { workspace: name, created: false, records: 0, people: [] };
  const d = businessPack('hrms', name);
  store.addApp(d);
  const { create, move, profile, count } = helpers(store, d);
  profile({
    company: 'Sunrise Textiles Pvt. Ltd.',
    address: 'Plot 42, GIDC Pandesara\nSurat 394221, Gujarat',
    email: 'hr@sunrise.example',
    currency: 'INR',
    timezone: 'Asia/Kolkata',
  });
  await person(auth, d.id, 'Neha Desai', 'neha@sunrise.example', 'hr_manager', 'Surat');
  await person(auth, d.id, 'Vikram Shah', 'vikram@sunrise.example', 'payroll_manager', 'Surat');
  await person(auth, d.id, 'Farida Khan', 'farida@sunrise.example', 'payroll_reviewer', 'Surat');

  const production = create('departments', { name: 'Production', cost_center: 'CC-100' }),
    accounts = create('departments', { name: 'Accounts', cost_center: 'CC-200' }),
    sales = create('departments', { name: 'Sales', cost_center: 'CC-300' });
  const surat = create('locations', {
    name: 'Surat factory',
    timezone: 'Asia/Kolkata',
    address: 'Plot 42, GIDC Pandesara, Surat',
  });
  create('holidays', { name: 'Republic Day', location: surat.id, date: '2027-01-26' });
  const employee = (
    code: string,
    full: string,
    email: string,
    title: string,
    department: RecordRow,
    joined: string,
    active = true,
  ) => {
    const row = create('employees', {
      name: code,
      full_name: full,
      email,
      department: department.id,
      location: surat.id,
      job_title: title,
      joined,
    });
    return active ? move('employees', row, 'activate') : row;
  };
  const team = [
    employee(
      'EMP-001',
      'Rakesh Patel',
      'rakesh@sunrise.example',
      'Production supervisor',
      production,
      '2021-04-01',
    ),
    employee(
      'EMP-002',
      'Sonal Mehta',
      'sonal@sunrise.example',
      'Accounts executive',
      accounts,
      '2022-07-11',
    ),
    employee(
      'EMP-003',
      'Imran Shaikh',
      'imran@sunrise.example',
      'Sales officer',
      sales,
      '2023-01-02',
    ),
    employee(
      'EMP-004',
      'Kavya Joshi',
      'kavya@sunrise.example',
      'Quality inspector',
      production,
      '2024-06-17',
    ),
  ];
  // A candidate who has been offered a job: still in Draft, with a salary structure.
  const candidate = employee(
    'EMP-005',
    'Dhruv Trivedi',
    'dhruv@sunrise.example',
    'Junior designer',
    production,
    '2027-01-04',
    false,
  );
  const pay: [number, number, number][] = [
    [32000, 8000, 2400],
    [28000, 6000, 2100],
    [26000, 9000, 1950],
    [22000, 5000, 1650],
  ];
  team.forEach((e, i) =>
    create('salary_structures', {
      name: 'SAL-' + e.values.name,
      employee: e.id,
      effective_from: '2026-04-01',
      base: pay[i][0],
      allowances: pay[i][1],
      deductions: pay[i][2],
    }),
  );
  create('salary_structures', {
    name: 'SAL-EMP-005',
    employee: candidate.id,
    effective_from: '2027-01-04',
    base: 24000,
    allowances: 4000,
    deductions: 1800,
  });
  const run = (code: string, start: string, end: string, steps: string[]) => {
    const r = create('payroll_runs', { name: code, start, end });
    team.forEach((e, i) =>
      create('payroll_items', {
        run: r.id,
        employee: e.id,
        base: pay[i][0],
        allowances: pay[i][1],
        deductions: pay[i][2],
      }),
    );
    return move('payroll_runs', r, ...steps);
  };
  run('PAY-2026-10', '2026-10-01', '2026-10-31', ['submit', 'approve', 'paid']);
  run('PAY-2026-11', '2026-11-01', '2026-11-30', ['submit', 'approve']);
  create('leave_types', { name: 'Casual leave', annual_allowance: 8, paid: true });
  return {
    workspace: name,
    created: true,
    records: count(),
    people: ['neha', 'vikram', 'farida'].map((n) => n + '@sunrise.example'),
  };
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('seed-demo.ts')) {
  const directory = resolve(
    process.env.FORMA_DATA_DIR || fileURLToPath(new URL('../data/', import.meta.url)),
  );
  const unlock = await acquireRuntimeLock(join(directory, 'runtime.lock'));
  const store = new Store(join(directory, 'studio.sqlite'));
  try {
    setupExperience(store);
    const auth = new Auth(store);
    const results = [
      await seedRealEstate(store, auth),
      await seedErp(store, auth),
      await seedHrms(store, auth),
    ];
    console.log(
      JSON.stringify(
        {
          results,
          password: demoPassword,
          note: 'Demo accounts share this password. Remove the demo workspaces before real use.',
        },
        null,
        2,
      ),
    );
  } finally {
    store.close();
    await unlock();
  }
}
