import { test } from 'node:test';
import assert from 'node:assert/strict';
import { preset } from '../src/presets.ts';
import { validateDefinition } from '../src/definition.ts';

const valid = (change: (d: any) => void) => {
  const d: any = preset();
  change(d);
  validateDefinition(d);
  return d;
};
const leads = (d: any) => d.models.find((m: any) => m.id === 'leads');
const order = ['name', 'contact', 'email', 'value', 'stage'];

test('a designed form with tabs, sections, columns and widths is accepted', () => {
  valid((d) => {
    leads(d).form = {
      order,
      design: {
        tabs: [
          {
            title: 'Lead',
            sections: [
              { title: 'Who', columns: 3, fields: [{ id: 'name', span: 2 }, { id: 'contact' }] },
              { columns: 1, fields: [{ id: 'email' }] },
            ],
          },
          { title: 'Deal', sections: [{ columns: 4, fields: [{ id: 'value', span: 4 }] }] },
        ],
      },
    };
  });
});

test('a designed form rejects repeated fields, unknown fields and fields wider than the section', () => {
  const design = (sections: any[]) => (d: any) =>
    (leads(d).form = { order, design: { tabs: [{ title: 'A', sections }] } });
  assert.throws(
    () => valid(design([{ columns: 2, fields: [{ id: 'name' }, { id: 'name' }] }])),
    /appears once/,
  );
  assert.throws(() => valid(design([{ columns: 2, fields: [{ id: 'ghost' }] }])), /appears once/);
  assert.throws(
    () => valid(design([{ columns: 2, fields: [{ id: 'name', span: 3 }] }])),
    /no wider/,
  );
  assert.throws(() => valid(design([{ columns: 5, fields: [] }])), /section/);
  assert.throws(
    () => valid((d) => (leads(d).form = { order, design: { tabs: [] } })),
    /1 to 10 tabs/,
  );
});

test('a list screen keeps its card and table design', () => {
  const d = valid((d) => {
    leads(d).screen = {
      layout: 'cards',
      visible: ['stage', 'name', 'value'],
      card: { title: 'name', subtitle: 'contact', badge: 'stage', size: 'large', labels: false },
      table: { density: 'compact', striped: true, wrap: true },
    };
  });
  assert.deepEqual(leads(d).screen.visible, ['stage', 'name', 'value']);
});

test('card and table designs only take fields that fit', () => {
  const screen = (extra: any) => (d: any) =>
    (leads(d).screen = { layout: 'cards', visible: ['name'], ...extra });
  assert.throws(() => valid(screen({ card: { title: 'ghost' } })), /card title/);
  assert.throws(() => valid(screen({ card: { badge: 'value' } })), /badge/);
  assert.throws(() => valid(screen({ card: { image: 'name' } })), /picture/);
  assert.throws(() => valid(screen({ card: { size: 'huge' } })), /card size/);
  assert.throws(() => valid(screen({ table: { density: 'tiny' } })), /row height/);
  assert.throws(() => valid(screen({ table: { striped: 'yes' } })), /stripes/);
});
