import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { validateDefinition } from '../src/definition.ts';
import { preset } from '../src/presets.ts';
import { validators } from '../src/validators.ts';
import { Store } from '../src/store.ts';
import { setupExperience } from '../src/experience-api.ts';
import { documentData } from '../src/documents.ts';
import { documentHtml, formatValue } from '../public/documents.js';

const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

function visits() {
  const d = preset('blank', 'Field visits');
  d.models = [
    {
      id: 'visits',
      name: 'Site visits',
      description: 'Visits with a position and a signature.',
      enabled: true,
      fields: [
        { id: 'name', name: 'Visit', type: 'text', required: true },
        { id: 'position', name: 'Visit location', type: 'location', required: false },
        { id: 'signed', name: 'Customer signature', type: 'signature', required: false },
      ],
      screen: { layout: 'table', visible: ['name', 'position', 'signed'] },
    },
  ];
  d.roles = d.roles.map((r) => ({
    ...r,
    permissions: [{ model: 'visits', read: true, create: true, update: true, delete: true }],
  }));
  d.documents = [
    {
      id: 'visit_slip',
      name: 'Visit slip',
      model: 'visits',
      roles: ['admin'],
      title: 'SITE VISIT',
      number: 'name',
      details: ['position', 'signed'],
      totals: [],
    },
  ];
  return d;
}

test('locations are latitude,longitude in range', () => {
  for (const ok of ['21.170240,72.831061', '-33.8688,151.2093', '0,0', '90,-180'])
    assert.ok(validators.location(ok), ok);
  for (const bad of ['21.17, 72.83', '91,10', '10,181', 'Surat', '1.123456789,2', 21.1])
    assert.ok(!validators.location(bad), String(bad));
});

test('signatures cannot be required or unique, like other files', () => {
  const d = visits();
  validateDefinition(structuredClone(d));
  d.models[0].fields[2].required = true;
  assert.throws(() => validateDefinition(d), /cannot be required/);
});

test('a signature must be a PNG attached to the same record, and prints embedded', () => {
  const d = visits(),
    s = new Store();
  setupExperience(s);
  s.addApp(d);
  assert.throws(
    () => s.create(d.id, 'visits', { name: 'V-1', position: 'Surat' }, 'admin'),
    /valid location/,
  );
  const row = s.create(d.id, 'visits', { name: 'V-1', position: '21.170240,72.831061' }, 'admin');
  const attach = (mime: string, content: Buffer) => {
    const id = randomUUID();
    s.tenant(d.id)
      .prepare('INSERT INTO attachments VALUES (?,?,?,?,?,?,?,?,?,?,?)')
      .run(id, d.id, 'visits', row.id, id + '.bin', mime, content.length, id, content, 'admin', '');
    return id;
  };
  const jpeg = attach('image/jpeg', Buffer.from([0xff, 0xd8, 0xff, 0xe0]));
  assert.throws(
    () => s.update(d.id, 'visits', row.id, { signed: jpeg }, row.revision, 'admin'),
    /must be a PNG/,
  );
  assert.throws(
    () => s.update(d.id, 'visits', row.id, { signed: randomUUID() }, row.revision, 'admin'),
    /attach the file/,
  );
  const signed = attach('image/png', png);
  s.update(d.id, 'visits', row.id, { signed }, row.revision, 'admin');

  const data = documentData(s, d, 'admin', 'visits', row.id, 'visit_slip');
  assert.equal(data.record.values.signed, 'data:image/png;base64,' + png.toString('base64'));
  const html = documentHtml(d, data);
  assert.match(
    html,
    /<img class="signature" alt="Customer signature" src="data:image\/png;base64,/,
  );
  assert.match(html, /21\.170240, 72\.831061/);
});

test('only an embedded PNG prints as a signature image', () => {
  const field = { id: 'signed', name: 'Sign', type: 'signature' },
    money = new Intl.NumberFormat('en-IN');
  assert.equal(formatValue(field, 'javascript:alert(1)', money), 'Signed');
  assert.equal(formatValue(field, 'data:image/png;base64,AAA" onerror="x', money), 'Signed');
  assert.match(formatValue(field, 'data:image/png;base64,iVBORw0=', money), /^<img /);
});
