import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { validateDefinition } from '../src/definition.ts';
import { preset } from '../src/presets.ts';
import { sniffImage } from '../src/experience-api.ts';

const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);
const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');

test('images are recognised by their bytes and SVG never counts as an image', () => {
  assert.equal(sniffImage(png), 'image/png');
  assert.equal(sniffImage(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2])), 'image/jpeg');
  assert.equal(sniffImage(Buffer.from('GIF89a....')), 'image/gif');
  assert.equal(sniffImage(Buffer.from('RIFF\0\0\0\0WEBPVP8 ')), 'image/webp');
  assert.equal(sniffImage(svg), 'application/octet-stream');
  assert.equal(sniffImage(Buffer.from('%PDF-1.7')), 'application/octet-stream');
});

test('file fields cannot be required, unique or compared by record rules', () => {
  const d = preset('blank', 'Files');
  d.models = [
    {
      id: 'documents',
      name: 'Documents',
      description: 'Files.',
      enabled: true,
      fields: [
        { id: 'name', name: 'Name', type: 'text', required: true },
        { id: 'scan', name: 'Scan', type: 'file', required: false },
      ],
      screen: { layout: 'table', visible: ['name', 'scan'] },
    },
  ];
  d.roles = d.roles.map((r) => ({ ...r, permissions: [] }));
  validateDefinition(structuredClone(d));
  const required = structuredClone(d);
  required.models[0].fields[1].required = true;
  assert.throws(() => validateDefinition(required), /cannot be required/);
  const ruled = structuredClone(d);
  ruled.models[0].rules = [{ id: 'r', left: 'scan', operator: 'neq', value: 'x', message: 'No.' }];
  assert.throws(() => validateDefinition(ruled), /multi-select or file/);
});

test('file and image fields attach uploads to the saved record over HTTP', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'forma files '));
  let errors = '';
  const child = spawn(process.execPath, ['src/server.ts'], {
    env: { ...process.env, PORT: '0', FORMA_DATA_DIR: dir },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stderr.on('data', (b) => (errors += b.toString()));
  t.after(async () => {
    if (!child.killed) {
      child.kill();
      await once(child, 'exit');
    }
    await rm(dir, { recursive: true, force: true });
  });
  const base = await new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(errors || 'Server timeout')), 10000);
    child.once('exit', () => {
      clearTimeout(timer);
      reject(new Error(errors));
    });
    child.stdout.on('data', (b) => {
      const match = b.toString().match(/http:\/\/127\.0\.0\.1:(\d+)/);
      if (match) {
        clearTimeout(timer);
        resolve('http://127.0.0.1:' + match[1]);
      }
    });
  });
  let cookie = '',
    csrf = '';
  const call = async (path: string, method = 'GET', data?: unknown) => {
    const r = await fetch(base + path, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(cookie ? { Cookie: cookie } : {}),
        ...(csrf ? { 'X-CSRF-Token': csrf } : {}),
      },
      body: data === undefined ? undefined : JSON.stringify(data),
    });
    const set = r.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    return r;
  };
  const json = async (path: string, method = 'GET', data?: unknown, status = 200) => {
    const r = await call(path, method, data);
    const body = await r.json();
    assert.equal(r.status, status, JSON.stringify(body));
    return body;
  };
  await json(
    '/api/auth/setup',
    'POST',
    { name: 'Owner', email: 'owner@example.com', password: 'A strong test password 123' },
    201,
  );
  csrf = (await json('/api/auth/state')).csrf;
  const created = await json('/api/apps', 'POST', { name: 'Files client', template: 'blank' }, 201),
    app = created.id;
  const d = await json(`/api/apps/${app}/definition`);
  d.models = [
    {
      id: 'properties',
      name: 'Properties',
      description: 'Units with a brochure and a photo.',
      enabled: true,
      fields: [
        { id: 'name', name: 'Unit', type: 'text', required: true },
        { id: 'brochure', name: 'Brochure', type: 'file', required: false },
        { id: 'photo', name: 'Photo', type: 'image', required: false },
      ],
      screen: { layout: 'table', visible: ['name', 'brochure', 'photo'] },
    },
  ];
  d.roles = d.roles.map((r: any) => ({
    ...r,
    permissions: [{ model: 'properties', read: true, create: true, update: true, delete: true }],
  }));
  await json(`/api/apps/${app}/definition`, 'PUT', { definition: d, revision: d.revision });
  const records = `/api/apps/${app}/records/properties`,
    files = (id: string) => `/api/apps/${app}/files/properties/${id}`;
  const fake = '00000000-0000-4000-8000-000000000000';
  const refused = await json(records, 'POST', { values: { name: 'A-1', photo: fake } }, 400);
  assert.match(refused.error, /attach the file to this saved record first/);
  let row = await json(records, 'POST', { values: { name: 'A-1' } }, 201);
  const brochure = await json(
    files(row.id),
    'POST',
    {
      name: 'brochure.pdf',
      content: Buffer.from('%PDF-1.7 brochure').toString('base64'),
    },
    201,
  );
  const photo = await json(
    files(row.id),
    'POST',
    {
      name: 'a1.png',
      content: png.toString('base64'),
    },
    201,
  );
  const fakeImage = await json(
    files(row.id),
    'POST',
    {
      name: 'trick.svg',
      content: svg.toString('base64'),
    },
    201,
  );
  const notImage = await json(
    `${records}/${row.id}`,
    'PATCH',
    { values: { photo: fakeImage.id }, revision: row.revision },
    400,
  );
  assert.match(notImage.error, /PNG, JPEG, GIF or WebP/);
  row = await json(`${records}/${row.id}`, 'PATCH', {
    values: { brochure: brochure.id, photo: photo.id },
    revision: row.revision,
  });
  assert.equal(row.values.photo, photo.id);
  const inline = await call(`${files(row.id)}?download=${photo.id}&inline=1`);
  assert.equal(inline.headers.get('content-type'), 'image/png');
  assert.match(inline.headers.get('content-security-policy') || '', /sandbox/);
  assert.deepEqual(Buffer.from(await inline.arrayBuffer()), png);
  const svgInline = await call(`${files(row.id)}?download=${fakeImage.id}&inline=1`);
  assert.equal(svgInline.headers.get('content-type'), 'application/octet-stream');
  assert.match(svgInline.headers.get('content-disposition') || '', /^attachment/);
  const inUse = await json(files(row.id), 'DELETE', { file: photo.id }, 409);
  assert.match(inUse.error, /used in the Photo field/);
  const other = await json(records, 'POST', { values: { name: 'B-2' } }, 201);
  const crossRecord = await json(
    `${records}/${other.id}`,
    'PATCH',
    { values: { brochure: brochure.id }, revision: other.revision },
    400,
  );
  assert.match(crossRecord.error, /attach the file to this saved record first/);
  row = await json(`${records}/${row.id}`, 'PATCH', {
    values: { photo: null },
    revision: row.revision,
  });
  await json(files(row.id), 'DELETE', { file: photo.id });
});
