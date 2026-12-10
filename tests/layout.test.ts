import { test } from 'node:test';
import assert from 'node:assert/strict';
import { preset } from '../src/presets.ts';
import { validateDefinition } from '../src/definition.ts';
import { pruneExperience } from '../src/experience-schema.ts';

const valid = (change: (d: any) => void) => {
  const d: any = preset();
  change(d);
  validateDefinition(d);
  return d;
};

test('a designed top bar, side menu and footer are checked', () => {
  valid((d) => {
    d.layout = {
      header: {
        style: 'brand',
        items: ['title', 'search', 'links', 'bell'],
        title: 'Support 98765 43210',
        links: [{ label: 'Help', url: 'https://help.example.com' }],
      },
      sidebar: { width: 'wide', labels: false, account: false, note: 'support@example.com' },
      footer: {
        show: true,
        text: '© {year} {app}',
        align: 'split',
        links: [{ label: 'Call us', url: 'tel:+919876543210' }],
      },
    };
  });
  assert.throws(
    () => valid((d) => (d.layout = { header: { items: ['search', 'search'] } })),
    /top bar/,
  );
  assert.throws(() => valid((d) => (d.layout = { header: { style: 'neon' } })), /top bar/);
  assert.throws(
    () =>
      valid(
        (d) => (d.layout = { footer: { links: [{ label: 'x', url: 'javascript:alert(1)' }] } }),
      ),
    /web, e-mail/,
  );
  assert.throws(() => valid((d) => (d.layout = { sidebar: { width: 'huge' } })), /side menu/);
});

test('menu groups list each form or page once, and drop what is not in a build', () => {
  const d = valid((d) => {
    d.pages = [
      {
        id: 'board',
        name: 'Board',
        roles: ['admin'],
        layout: 'grid',
        widgets: [{ id: 't', kind: 'text', title: 'T', text: 'hi' }],
      },
    ];
    d.menu = {
      groups: [
        { name: 'Sales', items: ['page:board', 'model:leads'] },
        { name: '', items: ['model:employees'] },
      ],
    };
  });
  assert.throws(
    () =>
      valid((x) => (x.menu = { groups: [{ name: 'A', items: ['model:leads', 'model:leads'] }] })),
    /listed once/,
  );
  assert.throws(
    () => valid((x) => (x.menu = { groups: [{ name: 'A', items: ['page:nope'] }] })),
    /listed once/,
  );
  pruneExperience(d, new Set(['leads']));
  assert.deepEqual(
    d.menu.groups.map((g: any) => g.items),
    [['page:board', 'model:leads'], []],
  );
});
