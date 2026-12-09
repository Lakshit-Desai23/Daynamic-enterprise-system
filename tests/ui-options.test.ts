import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store, applyDefaults } from '../src/store.ts';
import type { Principal } from '../src/auth.ts';
import { preset } from '../src/presets.ts';
import { validateDefinition } from '../src/definition.ts';
import { queryRecords } from '../src/data-tools.ts';
import { pruneExperience } from '../src/experience-schema.ts';
import { compile } from '../src/compiler.ts';
import type { Definition } from '../src/types.ts';

const png =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

function app(): Definition {
  const d = preset('blank', 'Visits');
  d.models = [
    {
      id: 'visits',
      name: 'Visits',
      description: 'Site visits.',
      enabled: true,
      fields: [
        { id: 'name', name: 'Visitor', type: 'text', required: true },
        {
          id: 'stage',
          name: 'Stage',
          type: 'select',
          required: false,
          options: ['New', 'Done'],
        },
        { id: 'day', name: 'Day', type: 'date', required: false },
        { id: 'amount', name: 'Amount', type: 'currency', required: false },
        { id: 'cost', name: 'Cost', type: 'currency', required: false },
        { id: 'host', name: 'Host', type: 'user', required: false },
      ],
      screen: { layout: 'table', visible: ['name', 'stage', 'day', 'amount'] },
    },
  ];
  d.roles = d.roles.map((r) => ({
    ...r,
    permissions: [
      {
        model: 'visits',
        read: true,
        create: true,
        update: true,
        delete: r.id === 'admin',
        ...(r.id === 'member' ? { fields: { cost: 'hidden' as const } } : {}),
      },
    ],
  }));
  return d;
}
const refuses = (change: (d: Definition) => void, message: RegExp) => {
  const d = app();
  change(d);
  assert.throws(() => validateDefinition(d), message);
};

test('branding options are validated, and a logo must really be an image', () => {
  const d = app();
  Object.assign(d.theme, {
    font: 'indic',
    mode: 'auto',
    sidebar: 'brand',
    logo: png,
    tagline: 'Quality fabrics since 1998',
    loginMessage: 'Sign in with your work email.',
  });
  validateDefinition(d);
  refuses((d) => (d.theme.logo = 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4='), /logo/);
  refuses((d) => (d.theme.logo = 'data:image/png;base64,' + btoa('not really a png')), /logo/);
  refuses((d) => ((d.theme as any).mode = 'neon'), /Invalid theme/);
  refuses((d) => ((d.theme as any).font = 'comic'), /Invalid theme/);
});

test('list screens: kanban, calendar, default order and filter, colours', () => {
  const d = app();
  Object.assign(d.models[0].screen, {
    layout: 'kanban',
    board: 'stage',
    dateField: 'day',
    sort: { field: 'day', direction: 'desc' },
    filter: { field: 'stage', value: 'New' },
    groupBy: 'stage',
    totals: true,
    rowColor: 'stage',
  });
  d.models[0].fields[1].optionColors = { New: 'blue', Done: 'green' };
  validateDefinition(d);
  refuses((d) => Object.assign(d.models[0].screen, { layout: 'kanban' }), /column field/);
  refuses((d) => Object.assign(d.models[0].screen, { layout: 'calendar' }), /date field/);
  refuses(
    (d) => Object.assign(d.models[0].screen, { filter: { field: 'stage', value: 'Lost' } }),
    /default filter/,
  );
  refuses((d) => (d.models[0].fields[1].optionColors = { Lost: 'red' } as any), /option colours/);
  refuses((d) => (d.models[0].fields[1].optionColors = { New: 'gold' } as any), /option colours/);
});

test('calendar ranges and totals come from the server, without hidden fields', () => {
  const d = app(),
    s = new Store();
  validateDefinition(d);
  s.addApp(d);
  for (const [day, amount] of [
    ['2026-12-01', 100],
    ['2026-12-31', 250.5],
    ['2027-01-01', 999],
  ] as const)
    s.create(d.id, 'visits', { name: 'V ' + day, day, amount, cost: 40 }, 'admin');
  const query = (actor: string | Principal, p: Record<string, string>) =>
    queryRecords(s, d.id, 'visits', actor, new URLSearchParams({ page: '1', ...p }));
  const december = query('admin', {
    rangeField: 'day',
    rangeFrom: '2026-12-01',
    rangeTo: '2027-01-01',
    totals: '1',
  });
  assert.equal(december.total, 2);
  assert.deepEqual(december.totals, { amount: 350.5, cost: 80 });
  const member: Principal = { role: 'member', userId: 'm1' };
  assert.deepEqual(query(member, { totals: '1' }).totals, { amount: 1349.5 });
  assert.throws(
    () => query('admin', { rangeField: 'name', rangeFrom: '2026-12-01', rangeTo: '2027-01-01' }),
    /Invalid date range/,
  );
  assert.throws(
    () => query(member, { rangeField: 'day', rangeFrom: "2026-12-01' OR 1=1", rangeTo: 'x' }),
    /Invalid date range/,
  );
});

test('default values fill new records: fixed, today and the person creating it', () => {
  const d = app();
  d.models[0].fields[1].defaultValue = 'New';
  d.models[0].fields[2].defaultValue = '$today';
  d.models[0].fields[5].defaultValue = '$me';
  d.models[0].fields[0].help = 'Full name as on the ID card.';
  d.models[0].fields[0].placeholder = 'e.g. Asha Patel';
  d.models[0].fields[0].width = 'full';
  d.models[0].form = {
    order: d.models[0].fields.map((f) => f.id),
    columns: 3,
    sections: [{ title: 'Money', start: 'amount' }],
  };
  validateDefinition(d);
  const values: Record<string, unknown> = { name: 'Asha', stage: '' };
  applyDefaults(
    d.models[0],
    values,
    { role: 'member', userId: 'u-7' },
    new Date(2026, 11, 8, 9, 5),
  );
  assert.deepEqual(values, { name: 'Asha', stage: 'New', day: '2026-12-08', host: 'u-7' });
  const given = { name: 'Ravi', stage: 'Done' };
  applyDefaults(d.models[0], given, 'admin');
  assert.equal(given.stage, 'Done', 'a value that was given is kept');
  assert.equal((given as any).host, undefined, 'internal callers are not a person');

  refuses((d) => (d.models[0].fields[1].defaultValue = 'Lost'), /default value/);
  refuses((d) => (d.models[0].fields[3].defaultValue = 'lots'), /default value/);
  refuses((d) => (d.models[0].fields[0].defaultValue = '$today'), /default value/);
  refuses(
    (d) =>
      (d.models[0].form = {
        order: d.models[0].fields.map((f) => f.id),
        sections: [{ title: '', start: 'name' }],
      }),
    /form heading/,
  );
});

test('menu order, icons, hidden forms and the home screen', async () => {
  const d = app();
  d.models.push({
    ...structuredClone(d.models[0]),
    id: 'notes',
    name: 'Notes',
    fields: [{ id: 'name', name: 'Note', type: 'text', required: true }],
    screen: { layout: 'table', visible: ['name'] },
  });
  for (const r of d.roles)
    r.permissions.push({ model: 'notes', read: true, create: true, update: true, delete: true });
  d.menu = {
    order: ['notes', 'visits'],
    hidden: ['notes'],
    icons: { visits: 'calendar' },
    home: 'model:visits',
  };
  validateDefinition(d);
  refuses((d) => (d.menu = { icons: { visits: 'rocket' } }), /menu/);
  refuses((d) => (d.menu = { order: ['ghost'] }), /menu/);
  refuses((d) => (d.menu = { home: 'page:nope' }), /home screen/);

  const copy = structuredClone(d);
  copy.menu!.home = 'model:notes';
  copy.menu!.hidden = [];
  copy.models = copy.models.filter((m) => m.id === 'visits');
  pruneExperience(copy, new Set(['visits']));
  assert.deepEqual(copy.menu, { order: ['visits'], hidden: [], icons: { visits: 'calendar' } });

  d.theme.logo = png;
  d.theme.tagline = 'Visits </script> made easy';
  const built = await compile(d, ['visits', 'notes']);
  assert.match(built.files['public/index.html'], /<link rel="icon" href="data:image\/png;base64,/);
  assert.match(built.files['public/client.js'], /ensureAuthenticated\(\{"name":"Visits"/);
  assert.ok(!built.files['public/client.js'].includes('</script>'));
  // One full-window shell: team and reports are side-menu pages, not sections under the app.
  assert.match(built.files['public/client.js'], /\{extras,account:true,standalone:true\}/);
  assert.match(built.files['public/client.js'], /id:'team',name:'Team'/);
  assert.ok(!built.files['public/client.js'].includes('document.body.append'));
  // Installable: manifest, icon and a service worker that never caches API calls.
  const manifest = JSON.parse(built.files['public/manifest.webmanifest']);
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.theme_color, d.theme.primary);
  assert.match(built.files['public/icon.svg'], /<image href="data:image\/png;base64,/);
  assert.match(
    built.files['public/index.html'],
    /<link rel="manifest" href="\/manifest.webmanifest">/,
  );
  assert.match(built.files['public/sw.js'], /startsWith\('\/api\/'\)\) return;/);
  assert.match(built.files['public/sw.js'], /"\/client.js"/);
  assert.match(built.files['public/client.js'], /serviceWorker\.register\('\/sw\.js'\)/);
});
