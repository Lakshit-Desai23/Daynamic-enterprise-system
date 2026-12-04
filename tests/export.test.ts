import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { compile } from '../src/compiler.ts';
import { preset } from '../src/presets.ts';
import { businessPack } from '../src/business-packs.ts';

test('generated standalone app runs from a folder with spaces and enforces permissions and workflow rules', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'forma export '));
  const output = await compile(preset(), ['leads']);
  for (const [path, content] of Object.entries(output.files)) {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await writeFile(join(dir, path), content);
  }
  let child: any;
  t.after(async () => {
    if (child && !child.killed) {
      child.kill();
      await once(child, 'exit').catch(() => {});
    }
    await rm(dir, { recursive: true, force: true });
  });
  async function start() {
    child = spawn(process.execPath, ['server.ts'], {
      cwd: dir,
      env: { ...process.env, PORT: '0' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let errors = '';
    child.stderr.on('data', (b: Buffer) => (errors += b.toString()));
    return new Promise<string>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Server timeout: ' + errors)), 15000);
      child.once('exit', (code: number | null) => {
        clearTimeout(timer);
        reject(new Error('Server exited ' + code + ': ' + errors));
      });
      let output = '';
      child.stdout.on('data', (b: Buffer) => {
        output += b.toString();
        const match = output.match(/http:\/\/(?:localhost|127\.0\.0\.1):(\d+)/);
        if (match) {
          clearTimeout(timer);
          resolve('http://127.0.0.1:' + match[1]);
        }
      });
    });
  }
  let base = await start();
  let cookie = '',
    csrf = '';
  const call = async (path: string, method = 'GET', payload?: unknown, role = 'admin') => {
    const r = await fetch(base + path, {
      method,
      headers: {
        'Content-Type': 'application/json',
        'X-Demo-Role': role,
        ...(cookie ? { Cookie: cookie } : {}),
        ...(csrf ? { 'X-CSRF-Token': csrf } : {}),
      },
      body: payload ? JSON.stringify(payload) : undefined,
    });
    const set = r.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0];
    return { status: r.status, data: await r.json() };
  };
  assert.equal((await call('/api/records/leads')).status, 401);
  assert.equal(
    (
      await call('/api/auth/setup', 'POST', {
        name: 'Owner',
        email: 'owner@example.com',
        password: 'Owner sample pass 123',
      })
    ).status,
    201,
  );
  csrf = (await call('/api/auth/state')).data.csrf;
  assert.equal(
    (
      await call('/api/auth/setup', 'POST', {
        name: 'Other',
        email: 'other@example.com',
        password: 'Other sample pass 123',
      })
    ).status,
    409,
  );
  const ownerCookie = cookie,
    ownerCsrf = csrf;
  assert.equal(
    (
      await call('/api/members', 'POST', {
        name: 'Viewer',
        email: 'viewer@example.com',
        password: 'Viewer sample pass 123',
        role: 'viewer',
      })
    ).status,
    201,
  );
  await call('/api/auth/login', 'POST', {
    email: 'viewer@example.com',
    password: 'Viewer sample pass 123',
  });
  csrf = (await call('/api/auth/state')).data.csrf;
  assert.equal(
    (await call('/api/records/leads', 'POST', { values: { name: 'Denied' } }, 'admin')).status,
    403,
  );
  cookie = ownerCookie;
  csrf = ownerCsrf;
  const html = await fetch(base);
  assert.equal(html.status, 200);
  assert((await html.text()).includes('runtime.css'));
  assert.equal((await fetch(base + '/studio.js')).status, 404);
  const noCsrf = await fetch(base + '/api/records/leads', {
    method: 'POST',
    headers: { Cookie: cookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ values: { name: 'Denied' } }),
  });
  assert.equal(noCsrf.status, 403);
  assert.equal((await call('/api/records/employees')).status, 404);
  const created = await call('/api/records/leads', 'POST', {
    values: { name: 'Generated client', value: 10 },
  });
  assert.equal(created.status, 201);
  const id = created.data.id;
  assert.equal(
    (await call('/api/records/leads/' + id, 'PATCH', { values: { stage: 'Won' }, revision: 1 }))
      .status,
    400,
  );
  const moved = await call(
    `/api/records/leads/${id}/transition`,
    'POST',
    { workflow: 'sales_pipeline', transition: 'qualify', revision: 1 },
    'member',
  );
  assert.equal(moved.status, 200);
  assert.equal(moved.data.values.stage, 'Qualified');
  const cross = await fetch(base + '/api/records/leads', {
    headers: { Origin: 'https://evil.example' },
  });
  assert.equal(cross.status, 403);
  child.kill();
  await once(child, 'exit');
  base = await start();
  const saved = await call('/api/records/leads');
  assert.equal(saved.data.length, 1);
  assert.equal(saved.data[0].values.stage, 'Qualified');
});

test('exported billing pack runs related totals, document locks and payment rollback without the builder', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'forma billing export ')),
    built = await compile(businessPack('erp', 'Billing client'), ['invoices']);
  for (const [path, content] of Object.entries(built.files)) {
    await mkdir(dirname(join(dir, path)), { recursive: true });
    await writeFile(join(dir, path), content);
  }
  const child = spawn(process.execPath, ['server.ts'], {
    cwd: dir,
    env: { ...process.env, PORT: '0' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let errors = '';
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
  const call = async (path: string, method = 'GET', payload?: any) => {
    const r = await fetch(base + path, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(cookie ? { Cookie: cookie } : {}),
        ...(csrf ? { 'X-CSRF-Token': csrf } : {}),
      },
      body: payload ? JSON.stringify(payload) : undefined,
    });
    if (r.headers.get('set-cookie')) cookie = r.headers.get('set-cookie')!.split(';')[0];
    return { status: r.status, data: await r.json() };
  };
  assert.equal(
    (
      await call('/api/auth/setup', 'POST', {
        name: 'QA Owner',
        email: 'owner@example.test',
        password: 'Example QA password 123!',
      })
    ).status,
    201,
  );
  csrf = (await call('/api/auth/state')).data.csrf;
  const create = async (model: string, values: any) => {
    const result = await call('/api/records/' + model, 'POST', { values });
    assert.equal(result.status, 201, JSON.stringify(result.data));
    return result.data;
  };
  const product = await create('products', {
      name: 'Widget',
      sku: 'W1',
      unit: 'each',
      price: 10,
      active: true,
    }),
    customer = await create('customers', { name: 'C1', company: 'Example customer' }),
    invoice = await create('invoices', {
      name: 'INV1',
      customer: customer.id,
      date: '2026-10-01',
      due: '2026-10-31',
      tax_rate: 10,
    });
  const line = await create('invoice_lines', {
    invoice: invoice.id,
    product: product.id,
    quantity: 2,
    unit_price: 10,
  });
  let current = (await call('/api/records/invoices')).data[0];
  assert.equal(current.values.total, 22);
  const issue = await call('/api/records/invoices/' + invoice.id + '/transition', 'POST', {
    workflow: 'invoices_flow',
    transition: 'issue',
    revision: current.revision,
  });
  assert.equal(issue.status, 200);
  assert.equal(
    (
      await call('/api/records/invoice_lines/' + line.id, 'PATCH', {
        values: { quantity: 3 },
        revision: 1,
      })
    ).status,
    409,
  );
  const payment = await create('payments', {
    name: 'PAY1',
    invoice: invoice.id,
    date: '2026-10-02',
    amount: 23,
    method: 'Cash',
  });
  const post = await call('/api/records/payments/' + payment.id + '/transition', 'POST', {
    workflow: 'payments_flow',
    transition: 'post',
    revision: 1,
  });
  assert.equal(post.status, 400);
  assert.match(post.data.error, /Outstanding balance/);
  current = (await call('/api/records/invoices')).data[0];
  assert.equal(current.values.balance, 22);
  assert.equal((await call('/api/records/payments')).data[0].values.status, 'Draft');
  assert.equal((await fetch(base + '/business-packs.js')).status, 404);
  assert.equal((await call('/api/records/warehouses')).status, 404);
});
