import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import {
  deployment,
  configureDeployment,
  localRequest,
  clientAddress,
  cookieSecurity,
} from '../src/http.ts';
import { Store } from '../src/store.ts';
import { Auth } from '../src/auth.ts';

const request = (headers: Record<string, string>, remote = '10.0.0.5') =>
  ({ headers, socket: { remoteAddress: remote } }) as any;

test('local by default; a public address opens the app on a server', (t) => {
  t.after(() => configureDeployment({}));
  assert.deepEqual(deployment({}), {
    origins: [],
    published: false,
    host: '127.0.0.1',
    trustProxy: false,
    secure: false,
  });
  const site = deployment({
    FORMA_PUBLIC_URL: 'https://App.Example.com/, https://crm.example.com',
  });
  assert.deepEqual(site.origins, ['https://app.example.com', 'https://crm.example.com']);
  assert.equal(site.host, '0.0.0.0');
  assert.equal(site.trustProxy, true);
  assert.equal(site.secure, true);
  assert.throws(() => deployment({ FORMA_PUBLIC_URL: 'app.example.com' }), /invalid address/);
  assert.throws(() => deployment({ FORMA_PUBLIC_URL: 'https://example.com/app' }), /must be like/);
  assert.equal(
    deployment({ FORMA_PUBLIC_URL: 'https://a.example.com', HOST: '127.0.0.1' }).host,
    '127.0.0.1',
  );
});

test('requests must come to a known address, from the same origin', (t) => {
  t.after(() => configureDeployment({}));
  configureDeployment({});
  assert.throws(
    () => localRequest(request({ host: 'app.example.com' })),
    /localhost requests only/,
  );
  localRequest(request({ host: 'localhost:4317', origin: 'http://localhost:4317' }));
  configureDeployment({ FORMA_PUBLIC_URL: 'https://app.example.com' });
  localRequest(request({ host: 'app.example.com', origin: 'https://app.example.com' }));
  // The health check from inside the container still works.
  localRequest(request({ host: '127.0.0.1:4317' }));
  assert.throws(() => localRequest(request({ host: 'evil.example.com' })), /not set up/);
  assert.throws(
    () => localRequest(request({ host: 'app.example.com', origin: 'http://app.example.com' })),
    /Cross-origin/,
  );
  assert.throws(
    () =>
      localRequest(
        request({
          host: 'app.example.com',
          origin: 'https://app.example.com',
          'sec-fetch-site': 'cross-site',
        }),
      ),
    /Cross-site/,
  );
  assert.equal(cookieSecurity(), '; Secure');
  assert.equal(
    clientAddress(request({ 'x-forwarded-for': '203.0.113.9, 10.0.0.1' })),
    '203.0.113.9',
  );
  configureDeployment({ FORMA_PUBLIC_URL: 'https://app.example.com', FORMA_TRUST_PROXY: '0' });
  assert.equal(clientAddress(request({ 'x-forwarded-for': '203.0.113.9' })), '10.0.0.5');
});

test('a new installation on a server needs the setup code for its first account', async (t) => {
  const store = new Store(),
    auth = new Auth(store);
  t.after(() => store.close());
  const code = auth.requireSetupCode();
  assert.match(code, /^[0-9A-F]{12}$/);
  assert.equal((auth.public(null) as any).setupCode, true);
  const setup = async (data: object) => {
    const req = Readable.from([Buffer.from(JSON.stringify(data))]) as any;
    req.method = 'POST';
    req.headers = {};
    req.socket = { remoteAddress: '1.2.3.4' };
    let status = 0;
    const res: any = {
      setHeader() {},
      writeHead(s: number) {
        status = s;
      },
      end() {},
    };
    await auth.handle('/api/auth/setup', req, res);
    return status;
  };
  const owner = { name: 'Owner', email: 'owner@example.test', password: 'Long enough password 1!' };
  await assert.rejects(setup({ ...owner, setupCode: 'WRONG' }), /setup code/);
  await assert.rejects(setup(owner), /setup code/);
  assert.equal(await setup({ ...owner, setupCode: code.toLowerCase() }), 201);
  assert.equal(auth.setupRequired(), false);
  // Once an account exists, no code is made again.
  assert.equal(auth.requireSetupCode(), '');
});
