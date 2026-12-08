import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/store.ts';
import type { Principal } from '../src/auth.ts';
import { preset } from '../src/presets.ts';
import { validateDefinition } from '../src/definition.ts';
import { exportCsv, queryRecords, report } from '../src/data-tools.ts';
import { globalSearch, pageData, setupExperience } from '../src/experience-api.ts';
import { documentData } from '../src/documents.ts';

function staff() {
  const d = preset('blank', 'People');
  d.models = [
    {
      id: 'employees',
      name: 'Employees',
      description: 'Staff records.',
      enabled: true,
      fields: [
        { id: 'name', name: 'Name', type: 'text', required: true },
        { id: 'salary', name: 'Monthly salary', type: 'currency', required: false },
        { id: 'bank', name: 'Bank account', type: 'text', required: false },
        { id: 'grade', name: 'Grade', type: 'select', required: false, options: ['A', 'B'] },
      ],
      screen: { layout: 'table', visible: ['name', 'salary', 'bank', 'grade'] },
    },
  ];
  d.roles = d.roles.map((r) => ({
    ...r,
    permissions: [
      {
        model: 'employees',
        read: true,
        create: r.id !== 'viewer',
        update: r.id !== 'viewer',
        delete: r.id === 'admin',
        ...(r.id === 'member'
          ? { fields: { salary: 'hidden' as const, bank: 'readonly' as const } }
          : {}),
      },
    ],
  }));
  d.pages = [
    {
      id: 'pay',
      name: 'Payroll',
      layout: 'grid',
      roles: ['admin', 'member'],
      widgets: [
        { id: 'count', kind: 'metric', title: 'People', model: 'employees', metric: 'count' },
        {
          id: 'total',
          kind: 'metric',
          title: 'Salary bill',
          model: 'employees',
          metric: 'sum',
          field: 'salary',
        },
      ],
    },
  ];
  d.documents = [
    {
      id: 'card',
      name: 'Staff card',
      model: 'employees',
      roles: ['admin', 'member'],
      title: 'STAFF CARD',
      number: 'name',
      details: ['grade', 'bank'],
      totals: ['salary'],
    },
  ];
  validateDefinition(d);
  const s = new Store();
  setupExperience(s);
  s.addApp(d);
  const member: Principal = { role: 'member', userId: 'u-member' };
  const asha = s.create(
    d.id,
    'employees',
    { name: 'Asha', salary: 91234, bank: 'HDFC 001', grade: 'A' },
    'admin',
  );
  return { d, s, member, asha };
}

test('field access is validated with the definition', () => {
  const { d } = staff();
  const bad = (change: (p: any) => void, message: RegExp) => {
    const copy = structuredClone(d);
    change(copy);
    assert.throws(() => validateDefinition(copy), message);
  };
  bad((c) => (c.roles[1].permissions[0].fields = { nope: 'hidden' }), /invalid field access/);
  bad((c) => (c.roles[1].permissions[0].fields = { salary: 'secret' }), /invalid field access/);
  bad((c) => (c.roles[0].permissions[0].fields = { salary: 'hidden' }), /Administrators/);
  bad(
    (c) => (c.roles[1].permissions[0].fields = { name: 'readonly' }),
    /required field Name cannot be hidden/,
  );
});

test('hidden fields never leave the server for that role', () => {
  const { d, s, member, asha } = staff();
  assert.equal(s.read(d.id, 'employees', asha.id, member).values.salary, undefined);
  assert.equal(s.read(d.id, 'employees', asha.id, member).values.bank, 'HDFC 001');
  assert.ok(s.list(d.id, 'employees', member).every((r) => !('salary' in r.values)));
  assert.equal(s.read(d.id, 'employees', asha.id, 'admin').values.salary, 91234);

  const query = (p: Record<string, string>) =>
    queryRecords(s, d.id, 'employees', member, new URLSearchParams({ page: '1', ...p }));
  assert.equal(query({ search: '91234' }).total, 0, 'search must skip hidden values');
  assert.equal(query({ search: 'HDFC' }).total, 1);
  assert.ok(!('salary' in query({}).rows[0].values));
  assert.throws(() => query({ sort: 'salary' }), /Unknown sort field/);
  assert.throws(() => query({ filterField: 'salary', filterValue: '91234' }), /Invalid filter/);
  assert.equal(globalSearch(s, d, member, '91234').total, 0);
  const rep = (p: Record<string, string>) =>
    report(s, d.id, 'employees', member, new URLSearchParams(p));
  assert.throws(() => rep({ metric: 'sum', field: 'salary' }), /numeric metric/);
  assert.throws(() => rep({ group: 'salary' }), /grouping field/);
  assert.equal(rep({ group: 'grade' })[0].records, 1);

  const csv = exportCsv(s, d.id, 'employees', member);
  assert.ok(!csv.includes('salary') && !csv.includes('91234') && csv.includes('HDFC 001'));
  assert.ok(exportCsv(s, d.id, 'employees', 'admin').includes('91234'));

  const page = pageData(s, d, member, 'pay');
  assert.deepEqual(
    page.widgets.map((w: any) => w.id),
    ['count'],
    'a widget on a hidden field is left out',
  );
  assert.equal(pageData(s, d, 'admin', 'pay').widgets.length, 2);

  const doc = documentData(s, d, member, 'employees', asha.id, 'card');
  assert.equal(doc.record.values.salary, undefined);
  assert.equal(doc.record.values.bank, 'HDFC 001');
});

test('hidden and read-only fields cannot be changed, and are kept on update', () => {
  const { d, s, member, asha } = staff();
  assert.throws(
    () => s.update(d.id, 'employees', asha.id, { salary: 1 }, asha.revision, member),
    /cannot change Monthly salary/,
  );
  assert.throws(
    () => s.update(d.id, 'employees', asha.id, { bank: 'SBI 9' }, asha.revision, member),
    /cannot change Bank account/,
  );
  assert.throws(
    () => s.create(d.id, 'employees', { name: 'Ravi', salary: 5 }, member),
    /cannot change Monthly salary/,
  );
  // Sending the value unchanged, or leaving it out, is fine.
  const saved = s.update(
    d.id,
    'employees',
    asha.id,
    { grade: 'B', bank: 'HDFC 001' },
    asha.revision,
    member,
  );
  assert.equal(saved.values.salary, undefined, 'the response is redacted too');
  assert.equal(s.get(d.id, 'employees', asha.id).values.salary, 91234, 'stored value kept');
  const ravi = s.create(d.id, 'employees', { name: 'Ravi', bank: '' }, member);
  assert.equal(ravi.values.name, 'Ravi');
  // Automations and internal callers are not limited.
  s.update(d.id, 'employees', asha.id, { salary: 95000 }, saved.revision, {
    ...member,
    automation: true,
  });
});
