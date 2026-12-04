// Disposable browser-test workspace for the multi-select, date-time, time and URL field types.
// Never reads or modifies the studio database.
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../src/store.ts';
import { Auth } from '../src/auth.ts';
import { preset } from '../src/presets.ts';
import { validateDefinition } from '../src/definition.ts';

const directory = await mkdtemp(join(tmpdir(), 'forma-field-types-qa-'));
const store = new Store(join(directory, 'studio.sqlite')),
  d = preset('blank', 'Field types QA - disposable');
d.models = [
  {
    id: 'listings',
    name: 'Listings',
    description: 'Every new field type.',
    enabled: true,
    fields: [
      { id: 'name', name: 'Name', type: 'text', required: true },
      {
        id: 'amenities',
        name: 'Amenities',
        type: 'multiselect',
        required: true,
        options: ['Parking', 'Gym', 'Pool', 'Garden'],
      },
      { id: 'opens', name: 'Open house', type: 'datetime', required: false },
      { id: 'daily', name: 'Daily visit time', type: 'time', required: false },
      { id: 'website', name: 'Website', type: 'url', required: false },
      {
        id: 'pool_notes',
        name: 'Pool notes',
        type: 'text',
        required: false,
        showWhen: { field: 'amenities', operator: 'eq', value: 'Pool' },
      },
    ],
    screen: { layout: 'table', visible: ['name', 'amenities', 'opens', 'daily', 'website'] },
  },
];
d.roles = d.roles.map((r) => ({
  ...r,
  permissions: [{ model: 'listings', read: true, create: true, update: true, delete: true }],
}));
store.addApp(validateDefinition(d));
store.create(
  d.id,
  'listings',
  {
    name: 'Existing listing',
    amenities: ['Parking', 'Gym'],
    opens: '2026-12-06T11:30',
    website: 'https://example.com',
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
store.close();
process.env.FORMA_DATA_DIR = directory;
process.env.PORT = process.env.PORT || '4328';
await import('../src/server.ts');
