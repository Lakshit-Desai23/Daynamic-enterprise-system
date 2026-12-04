import { PackLibrary } from '../src/pack-library.ts';
// Disposable browser-test workspace only. Never reads or modifies the studio database.
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../src/store.ts';
import { Auth } from '../src/auth.ts';
import { preset, starterRecords } from '../src/presets.ts';
const directory = await mkdtemp(join(tmpdir(), 'forma-browser-qa-'));
const store = new Store(join(directory, 'studio.sqlite')),
  d = preset('procurement', 'Purchasing QA - disposable');
store.addApp(d);
const vendor = store.create(
  d.id,
  'vendors',
  { name: 'Example Supplier', email: 'supplier@example.test' },
  'admin',
);
store.create(
  d.id,
  'purchase_requests',
  {
    name: 'Team laptops',
    vendor: vendor.id,
    quantity: 3,
    unit_price: 45000,
    notes: 'Example request',
  },
  'admin',
);
const auth = new Auth(store),
  id = await auth.createUser(
    {
      name: 'Disposable QA Owner',
      email: 'qa@example.test',
      password: 'Disposable QA password 123!',
    },
    true,
  );
auth.assign(d.id, id, 'admin');
if (process.env.FORMA_QA_PACK_DRAFTS === '1') {
  const library = new PackLibrary(store);
  for (let i = 0; i < 2; i++) {
    const draft = library.edit('erp');
    draft.id = crypto.randomUUID();
    delete draft.workspaceKind;
    store.addApp(draft);
    auth.assign(draft.id, id, 'admin');
  }
  const client = preset('crm', 'Projects QA');
  store.addApp(client);
  auth.assign(client.id, id, 'admin');
}
store.close();
process.env.FORMA_DATA_DIR = directory;
process.env.PORT = '4327';
await import('../src/server.ts');
