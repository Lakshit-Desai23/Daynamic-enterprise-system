// Disposable fixture for browser verification. No main studio data is opened.
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../src/store.ts';
import { Auth } from '../src/auth.ts';
import { PackLibrary } from '../src/pack-library.ts';
import { requirementsPlan } from '../src/requirements.ts';
import { validateDefinition } from '../src/definition.ts';
const directory = await mkdtemp(join(tmpdir(), 'forma-experience-qa-')),
  store = new Store(join(directory, 'studio.sqlite')),
  library = new PackLibrary(store);
const d = requirementsPlan(library, {
  name: 'Experience QA',
  packs: [{ id: 'erp', modules: ['billing'] }],
  customForms: [{ name: 'Site visits', approval: true }],
  dashboard: true,
  attachments: true,
}).definition;
const visits = d.models.find((m) => m.id === 'site_visits')!;
visits.fields.push({
  id: 'customer',
  name: 'Customer',
  type: 'relation',
  relation: 'customers',
  required: true,
});
visits.fields.find((f) => f.id === 'notes')!.showWhen = {
  field: 'status',
  operator: 'eq',
  value: 'Submitted',
};
d.recordActions = [
  {
    id: 'create_followup',
    name: 'Create site visit',
    model: 'customers',
    roles: ['admin'],
    steps: [
      {
        type: 'create',
        model: 'site_visits',
        relation: 'customer',
        values: [
          { field: 'name', source: 'company' },
          { field: 'notes', value: 'Follow up with the client.' },
        ],
      },
    ],
  },
];
d.pages = [
  {
    id: 'overview',
    name: 'Operations overview',
    roles: ['admin'],
    layout: 'grid',
    widgets: [
      { id: 'customers', kind: 'metric', title: 'Customers', model: 'customers', metric: 'count' },
      {
        id: 'billing',
        kind: 'metric',
        title: 'Invoice total',
        model: 'invoices',
        metric: 'sum',
        field: 'total',
      },
      {
        id: 'visits',
        kind: 'chart',
        title: 'Visits by status',
        model: 'site_visits',
        metric: 'count',
        group: 'status',
      },
      { id: 'recent', kind: 'list', title: 'Recent customers', model: 'customers' },
    ],
  },
];
store.addApp(validateDefinition(d));
const customer = store.create(
    d.id,
    'customers',
    { name: 'C001', company: 'Example client' },
    'admin',
  ),
  product = store.create(
    d.id,
    'products',
    { name: 'Example product', sku: 'P001', unit: 'each', price: 100, active: true },
    'admin',
  ),
  invoice = store.create(
    d.id,
    'invoices',
    { name: 'INV001', customer: customer.id, date: '2026-10-01', due: '2026-10-31', tax_rate: 10 },
    'admin',
  );
store.create(
  d.id,
  'invoice_lines',
  { invoice: invoice.id, product: product.id, quantity: 2, unit_price: 100 },
  'admin',
);
const auth = new Auth(store),
  owner = await auth.createUser(
    { name: 'QA Owner', email: 'qa@example.test', password: 'Disposable QA password 123!' },
    true,
  );
auth.assign(d.id, owner, 'admin');
store.close();
process.env.FORMA_DATA_DIR = directory;
process.env.PORT = '4327';
await import('../src/server.ts');
