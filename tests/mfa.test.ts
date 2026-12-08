import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { Store } from '../src/store.ts';
import { preset } from '../src/presets.ts';
import { base32, stepAt, totp, verifyTotp } from '../src/mfa.ts';
import { AuditRetention } from '../src/audit-retention.ts';
import { qrMatrix } from '../public/qr.js';

test('codes match RFC 6238 and are accepted once, with one step of clock drift', () => {
  const secret = base32(Buffer.from('12345678901234567890'));
  assert.equal(secret, 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
  assert.equal(totp(secret, stepAt(59_000)), '287082');
  assert.equal(totp(secret, stepAt(1_111_111_109_000)), '081804');
  const now = 1_700_000_000_000,
    step = stepAt(now);
  assert.equal(verifyTotp(secret, totp(secret, step), now), step);
  assert.equal(verifyTotp(secret, totp(secret, step - 1), now), step - 1);
  assert.equal(verifyTotp(secret, totp(secret, step - 2), now), null, 'too old');
  assert.equal(verifyTotp(secret, totp(secret, step), now, step), null, 'already used');
  assert.equal(verifyTotp(secret, '12345', now), null);
});

test('the QR encoder draws the three finder patterns at the right size', () => {
  const m = qrMatrix('otpauth://totp/Forma%20Studio:a%40b.c?secret=JBSWY3DPEHPK3PXP&issuer=Forma');
  assert.equal(m.length % 4, 1, 'size is 17 + 4 × version');
  for (const [x, y] of [
    [0, 0],
    [m.length - 7, 0],
    [0, m.length - 7],
  ]) {
    assert.ok(m[y][x] && m[y + 6][x + 6] && !m[y + 1][x + 1] && m[y + 3][x + 3]);
  }
});

test('activity older than the chosen period is removed from every database', () => {
  let now = Date.parse('2026-12-08T10:00:00Z');
  const store = new Store(),
    d = preset();
  store.addApp(d);
  const retention = new AuditRetention(store, () => now);
  assert.equal(retention.days, 0);
  const old = (db: any) =>
    db
      .prepare('INSERT INTO audit (app,actor,event,model,record,detail,at) VALUES (?,?,?,?,?,?,?)')
      .run(d.id, 'x', 'record.updated', null, null, '{}', '2025-01-01T00:00:00Z');
  old(store.tenant(d.id));
  store.audit(d.id, 'admin', 'record.created', null, null, {});
  assert.equal(retention.prune(), 0, 'nothing is removed while everything is kept');
  assert.throws(() => retention.set(12, 'owner'), /offered periods/);
  assert.equal(retention.set(365, 'owner'), 1);
  const left = store.activity(d.id).map((a) => a.event);
  assert.ok(left.includes('record.created') && !left.includes('record.updated'));
  now += 2 * 365 * 86_400_000;
  assert.ok(retention.prune() >= 1);
});

test('two-step sign-in over HTTP: setup, code at sign-in, recovery codes, turning off', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'forma mfa '));
  let errors = '';
  const child = spawn(process.execPath, ['src/server.ts'], {
    env: { ...process.env, PORT: '0', FORMA_DATA_DIR: dir, FORMA_AUTO_BACKUP: 'off' },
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
    return { status: r.status, body: await r.json() };
  };
  const password = 'A strong test password 123',
    email = 'owner@example.com';
  await call('/api/auth/setup', 'POST', { name: 'Owner', email, password });
  csrf = (await call('/api/auth/state')).body.csrf;
  const setup = await call('/api/auth/mfa/setup', 'POST', {});
  assert.match(setup.body.uri, /^otpauth:\/\/totp\/Forma%20Studio:owner%40example\.com\?secret=/);
  const secret = setup.body.secret,
    step = stepAt(Date.now());
  assert.equal(
    (
      await call('/api/auth/mfa/enable', 'POST', {
        code: totp(secret, step),
        password: 'wrong password!!',
      })
    ).status,
    403,
  );
  assert.equal(
    (await call('/api/auth/mfa/enable', 'POST', { code: '000000', password })).status,
    400,
  );
  const enabled = await call('/api/auth/mfa/enable', 'POST', {
    code: totp(secret, step),
    password,
  });
  assert.equal(enabled.body.recoveryCodes.length, 10);
  assert.equal((await call('/api/auth/state')).body.user.mfa, true);

  await call('/api/auth/logout', 'POST', {});
  cookie = '';
  csrf = '';
  const first = await call('/api/auth/login', 'POST', { email, password });
  assert.deepEqual(first.body, { mfaRequired: true });
  assert.equal(cookie, '', 'no session before the code');
  assert.equal(
    (await call('/api/auth/login', 'POST', { email, password, code: totp(secret, step) })).status,
    401,
    'the code used to turn it on cannot be used again',
  );
  const recovery = enabled.body.recoveryCodes[0];
  assert.equal(
    (await call('/api/auth/login', 'POST', { email, password, code: recovery })).status,
    200,
  );
  assert.notEqual(cookie, '');
  cookie = '';
  assert.equal(
    (await call('/api/auth/login', 'POST', { email, password, code: recovery })).status,
    401,
    'a recovery code works once',
  );
  const signedIn = await call('/api/auth/login', 'POST', {
    email,
    password,
    code: totp(secret, step + 1),
  });
  assert.equal(signedIn.status, 200);
  csrf = (await call('/api/auth/state')).body.csrf;
  const off = await call('/api/auth/mfa/disable', 'POST', {
    password,
    code: enabled.body.recoveryCodes[1],
  });
  assert.equal(off.status, 200);
  assert.equal((await call('/api/auth/state')).body.user.mfa, false);
});
