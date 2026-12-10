import { randomBytes, randomUUID, scrypt, timingSafeEqual, createHash } from 'node:crypto';
import type { ScryptOptions } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Store } from './store.ts';
import { assert } from './errors.ts';
import { body, json, cookieSecurity, clientAddress } from './http.ts';
import { newSecret, otpauthUri, recoveryCodes, recoveryHash, verifyTotp } from './mfa.ts';
export type Principal = {
  role: string;
  userId: string;
  branch?: string;
  automation?: boolean;
  origin?: string;
};
export type Identity = {
  id: string;
  name: string;
  email: string;
  studioAdmin: boolean;
  csrf: string;
  session: string;
  memberships: Record<string, string>;
};
export const roleOf = (actor: string | Principal) =>
  typeof actor === 'string' ? actor : actor.role;
export const actorId = (actor: string | Principal) =>
  typeof actor === 'string' ? actor : actor.userId;
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const scryptAsync = (password: string, salt: string, keylen: number, options: ScryptOptions) =>
  new Promise<Buffer>((resolve, reject) =>
    scrypt(password, salt, keylen, options, (error, key) => (error ? reject(error) : resolve(key))),
  );
export async function passwordHash(password: unknown): Promise<string> {
  assert(
    typeof password === 'string' && password.length >= 12 && password.length <= 128,
    'Use a password of 12–128 characters.',
  );
  const salt = randomBytes(16).toString('hex');
  const key = (await scryptAsync(password, salt, 64, {
    N: 32768,
    r: 8,
    p: 3,
    maxmem: 64 * 1024 * 1024,
  })) as Buffer;
  return `scrypt$32768$8$3$${salt}$${key.toString('hex')}`;
}
export async function verifyPassword(password: unknown, encoded: string) {
  if (typeof password !== 'string' || password.length > 128) return false;
  const [, n, r, p, salt, expected] = encoded.split('$');
  const actual = (await scryptAsync(password, salt, 64, {
    N: Number(n),
    r: Number(r),
    p: Number(p),
    maxmem: 64 * 1024 * 1024,
  })) as Buffer;
  const target = Buffer.from(expected, 'hex');
  return actual.length === target.length && timingSafeEqual(actual, target);
}
export class Auth {
  store: Store;
  studio: boolean;
  cookieName: string;
  /** The name an authenticator app shows for this account. */
  issuer: string;
  constructor(store: Store, studio = true) {
    this.store = store;
    this.studio = studio;
    this.issuer = studio ? 'Forma Studio' : store.apps()[0]?.name || 'Forma app';
    this.cookieName = studio
      ? 'forma_studio_session'
      : 'forma_app_' + hash(store.apps()[0]?.id || 'client').slice(0, 16);
    store.addControlSchema(`CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE, password TEXT NOT NULL, studio_admin INTEGER NOT NULL DEFAULT 0, enabled INTEGER NOT NULL DEFAULT 1);
      CREATE TABLE IF NOT EXISTS memberships (app TEXT NOT NULL REFERENCES ${store.registryTable}(id), user TEXT NOT NULL REFERENCES users(id), role TEXT NOT NULL, PRIMARY KEY(app,user));
      CREATE TABLE IF NOT EXISTS sessions (hash TEXT PRIMARY KEY, user TEXT NOT NULL REFERENCES users(id), csrf TEXT NOT NULL, expires INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS login_attempts (key TEXT PRIMARY KEY, attempts INTEGER NOT NULL, reset INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS user_mfa (user TEXT PRIMARY KEY REFERENCES users(id), secret TEXT, pending TEXT, enabled_at TEXT, last_step INTEGER NOT NULL DEFAULT 0, recovery TEXT NOT NULL DEFAULT '[]');`);
    this.migrateMemberships();
  }
  /** Adds the branch column to memberships created before branch access existed. */
  private migrateMemberships() {
    const columns = this.store
      .control()
      .prepare('PRAGMA table_info(memberships)')
      .all()
      .map((c) => c.name);
    if (!columns.includes('branch'))
      this.store.control().exec('ALTER TABLE memberships ADD COLUMN branch TEXT');
  }
  /**
   * On a public server the first account needs this code, printed in the server log, so that
   * nobody else can claim a new installation before its owner does.
   */
  setupCode = '';
  /** Makes a setup code when the app is published and has no accounts yet; returns it. */
  requireSetupCode(code?: string) {
    if (!this.setupRequired()) return '';
    this.setupCode = (code || randomBytes(6).toString('hex').toUpperCase()).trim();
    return this.setupCode;
  }
  setupRequired() {
    return Number(this.store.control().prepare('SELECT COUNT(*) AS n FROM users').get()!.n) === 0;
  }
  async createUser(data: any, admin = false) {
    assert(
      data &&
        typeof data.name === 'string' &&
        data.name.trim().length > 0 &&
        data.name.length <= 120 &&
        typeof data.email === 'string' &&
        data.email.length <= 320 &&
        /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email),
      'Enter a valid name and email.',
    );
    const password = await passwordHash(data.password),
      email = data.email.trim().toLowerCase();
    assert(
      !this.store.control().prepare('SELECT 1 FROM users WHERE email = ?').get(email),
      'A user with that email already exists.',
      409,
    );
    const id = randomUUID();
    this.store
      .control()
      .prepare('INSERT INTO users VALUES (?,?,?,?,?,1)')
      .run(id, data.name.trim(), email, password, Number(admin));
    return id;
  }
  assign(app: string, user: string, role: string, branch?: string | null) {
    assert(
      branch === undefined ||
        branch === null ||
        (typeof branch === 'string' && branch.trim().length <= 120),
      'Enter a branch name of at most 120 characters.',
    );
    const d = this.store.definition(app);
    assert(
      d.roles.some((r) => r.id === role),
      'Unknown role.',
    );
    assert(
      this.store.control().prepare('SELECT 1 FROM users WHERE id=? AND enabled=1').get(user),
      'User not found.',
      404,
    );
    this.store
      .control()
      .prepare(
        'INSERT INTO memberships (app,user,role,branch) VALUES (?,?,?,?) ON CONFLICT(app,user) DO UPDATE SET role=excluded.role,branch=CASE WHEN ? THEN excluded.branch ELSE memberships.branch END',
      )
      .run(app, user, role, branch?.trim() || null, branch === undefined ? 0 : 1);
  }
  resolve(req: IncomingMessage): Identity | null {
    const prefix = this.cookieName + '=';
    const token = req.headers.cookie
      ?.split(';')
      .map((s) => s.trim())
      .find((s) => s.startsWith(prefix))
      ?.slice(prefix.length);
    if (!token || !/^[a-f0-9]{64}$/.test(token)) return null;
    const digest = hash(token),
      row = this.store
        .control()
        .prepare(
          'SELECT u.*,s.csrf,s.hash FROM sessions s JOIN users u ON u.id=s.user WHERE s.hash=? AND s.expires>? AND u.enabled=1',
        )
        .get(digest, Date.now());
    if (!row) return null;
    const memberships = Object.fromEntries(
      this.store
        .control()
        .prepare('SELECT app,role FROM memberships WHERE user=?')
        .all(row.id)
        .map((m) => [m.app, m.role]),
    );
    return {
      id: row.id as string,
      name: row.name as string,
      email: row.email as string,
      studioAdmin: !!row.studio_admin,
      csrf: row.csrf as string,
      session: digest,
      memberships,
    };
  }
  require(req: IncomingMessage): Identity {
    const identity = this.resolve(req);
    assert(identity, 'Please sign in.', 401);
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method!))
      assert(
        req.headers['x-csrf-token'] === identity.csrf,
        'Session verification failed. Refresh and try again.',
        403,
      );
    return identity;
  }
  branchOf(app: string, user: string) {
    const row = this.store
      .control()
      .prepare('SELECT branch FROM memberships WHERE app=? AND user=?')
      .get(app, user);
    return typeof row?.branch === 'string' && row.branch ? row.branch : undefined;
  }
  principal(identity: Identity, app: string, req?: IncomingMessage): Principal {
    let role = identity.studioAdmin ? 'admin' : identity.memberships[app];
    assert(role, 'Application not found.', 404);
    const preview = req?.headers['x-preview-role'];
    if (identity.studioAdmin && this.studio && typeof preview === 'string') role = preview;
    assert(
      this.store.definition(app).roles.some((r) => r.id === role),
      'The assigned role is unavailable.',
      403,
    );
    const branch = this.branchOf(app, identity.id);
    return { role, userId: identity.id, ...(branch ? { branch } : {}) };
  }
  public(identity: Identity | null) {
    if (!identity) {
      const setupRequired = this.setupRequired();
      return { setupRequired, setupCode: setupRequired && !!this.setupCode, user: null };
    }
    return {
      setupRequired: false,
      user: {
        id: identity.id,
        name: identity.name,
        email: identity.email,
        studioAdmin: identity.studioAdmin,
        canPreview: this.studio && identity.studioAdmin,
        memberships: identity.memberships,
        mfa: !!this.mfaRow(identity.id)?.enabled_at,
      },
      csrf: identity.csrf,
    };
  }
  startSession(user: string, res: ServerResponse) {
    const token = randomBytes(32).toString('hex'),
      csrf = randomBytes(32).toString('hex'),
      expires = Date.now() + 12 * 60 * 60 * 1000;
    this.store.control().prepare('DELETE FROM sessions WHERE expires<=?').run(Date.now());
    this.store
      .control()
      .prepare('INSERT INTO sessions VALUES (?,?,?,?)')
      .run(hash(token), user, csrf, expires);
    res.setHeader(
      'Set-Cookie',
      `${this.cookieName}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=43200${cookieSecurity()}`,
    );
    return csrf;
  }
  async handle(path: string, req: IncomingMessage, res: ServerResponse): Promise<boolean> {
    if (!path.startsWith('/api/auth/')) return false;
    if (path === '/api/auth/state' && req.method === 'GET') {
      json(res, this.public(this.resolve(req)));
      return true;
    }
    assert(req.method === 'POST', 'Method not allowed.', 405);
    if (path === '/api/auth/setup') {
      assert(this.setupRequired(), 'Initial setup is already complete.', 409);
      const data = await body(req);
      if (this.setupCode) {
        const given = Buffer.from(
            String(data?.setupCode ?? '')
              .trim()
              .toUpperCase(),
          ),
          expected = Buffer.from(this.setupCode.toUpperCase());
        assert(
          given.length === expected.length && timingSafeEqual(given, expected),
          'Enter the setup code from the server log.',
          403,
        );
      }
      // Hash before entering a synchronous transaction; recheck first-owner exclusivity inside it.
      const password = await passwordHash(data?.password);
      assert(
        data &&
          typeof data.name === 'string' &&
          data.name.trim().length > 0 &&
          data.name.length <= 120 &&
          typeof data.email === 'string' &&
          data.email.length <= 320 &&
          /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email),
        'Enter a valid name and email.',
      );
      let id = '';
      this.store.transaction(() => {
        assert(this.setupRequired(), 'Initial setup is already complete.', 409);
        id = randomUUID();
        this.store
          .control()
          .prepare('INSERT INTO users VALUES (?,?,?,?,?,1)')
          .run(
            id,
            data.name.trim(),
            data.email.trim().toLowerCase(),
            password,
            Number(this.studio),
          );
        for (const app of this.store.apps()) this.assign(app.id, id, 'admin');
      });
      this.startSession(id, res);
      json(res, { ok: true }, 201);
      return true;
    }
    if (path === '/api/auth/login') {
      const data = await body(req);
      assert(
        typeof data?.email === 'string' && data.email.length <= 320,
        'Enter your email and password.',
      );
      const key = hash(clientAddress(req) + '|' + data.email.trim().toLowerCase()),
        now = Date.now();
      this.store.control().prepare('DELETE FROM login_attempts WHERE reset<?').run(now);
      const count = this.store
        .control()
        .prepare('SELECT * FROM login_attempts WHERE key=?')
        .get(key);
      assert(
        !count || Number(count.attempts) < 8,
        'Too many attempts. Try again in 15 minutes.',
        429,
      );
      this.store
        .control()
        .prepare(
          'INSERT INTO login_attempts VALUES (?,1,?) ON CONFLICT(key) DO UPDATE SET attempts=attempts+1',
        )
        .run(key, now + 900000);
      const user = this.store
        .control()
        .prepare('SELECT * FROM users WHERE email=?')
        .get(data.email.trim().toLowerCase());
      const fallback = 'scrypt$32768$8$3$00000000000000000000000000000000$' + '00'.repeat(64);
      const valid = await verifyPassword(data.password, (user?.password as string) || fallback);
      assert(user && user.enabled && valid, 'Email or password is incorrect.', 401);
      // With two-step sign-in, the password alone only asks for the code; failed codes count as
      // failed attempts toward the same limit.
      if (this.mfaRow(user.id as string)?.enabled_at) {
        if (data.code === undefined || data.code === null || data.code === '') {
          json(res, { mfaRequired: true });
          return true;
        }
        assert(
          this.secondFactor(user.id as string, data.code),
          'That code is not correct. Check the time on your phone, or use a recovery code.',
          401,
        );
      }
      this.store.control().prepare('DELETE FROM login_attempts WHERE key=?').run(key);
      this.startSession(user.id as string, res);
      json(res, { ok: true });
      return true;
    }
    const identity = this.require(req);
    if (path === '/api/auth/logout') {
      this.store.control().prepare('DELETE FROM sessions WHERE hash=?').run(identity.session);
      res.setHeader(
        'Set-Cookie',
        `${this.cookieName}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${cookieSecurity()}`,
      );
      json(res, { ok: true });
      return true;
    }
    if (path.startsWith('/api/auth/mfa/')) {
      const data = await body(req),
        action = path.slice('/api/auth/mfa/'.length),
        user = this.store
          .control()
          .prepare('SELECT password FROM users WHERE id=?')
          .get(identity.id)!,
        row = this.mfaRow(identity.id);
      const checkPassword = async () =>
        assert(
          await verifyPassword(data.password, user.password as string),
          'Your password is incorrect.',
          403,
        );
      if (action === 'setup') {
        assert(!row?.enabled_at, 'Two-step sign-in is already on.', 409);
        const secret = newSecret();
        this.store
          .control()
          .prepare(
            'INSERT INTO user_mfa (user,pending) VALUES (?,?) ON CONFLICT(user) DO UPDATE SET pending=excluded.pending',
          )
          .run(identity.id, secret);
        json(res, { secret, uri: otpauthUri(secret, identity.email, this.issuer) });
        return true;
      }
      if (action === 'enable') {
        await checkPassword();
        assert(row?.pending && !row.enabled_at, 'Start the setup again.', 409);
        const step = verifyTotp(String(row.pending), data.code);
        assert(step !== null, 'That code is not correct. Check the time on your phone.', 400);
        const recovery = recoveryCodes();
        this.store
          .control()
          .prepare(
            'UPDATE user_mfa SET secret=pending,pending=NULL,enabled_at=?,last_step=?,recovery=? WHERE user=?',
          )
          .run(new Date().toISOString(), step, JSON.stringify(recovery.hashes), identity.id);
        this.note(identity.id, 'mfa.enabled');
        json(res, { recoveryCodes: recovery.codes });
        return true;
      }
      assert(row?.enabled_at, 'Two-step sign-in is off.', 409);
      await checkPassword();
      assert(this.secondFactor(identity.id, data.code), 'That code is not correct.', 400);
      if (action === 'disable') {
        this.store.control().prepare('DELETE FROM user_mfa WHERE user=?').run(identity.id);
        this.note(identity.id, 'mfa.disabled');
        json(res, { ok: true });
        return true;
      }
      assert(action === 'recovery', 'Endpoint not found.', 404);
      const recovery = recoveryCodes();
      this.store
        .control()
        .prepare('UPDATE user_mfa SET recovery=? WHERE user=?')
        .run(JSON.stringify(recovery.hashes), identity.id);
      this.note(identity.id, 'mfa.recovery_codes_renewed');
      json(res, { recoveryCodes: recovery.codes });
      return true;
    }
    if (path === '/api/auth/password') {
      const data = await body(req),
        user = this.store
          .control()
          .prepare('SELECT password FROM users WHERE id=?')
          .get(identity.id)!;
      assert(
        await verifyPassword(data.current, user.password as string),
        'Current password is incorrect.',
        403,
      );
      const password = await passwordHash(data.password);
      this.store.transaction(() => {
        this.store
          .control()
          .prepare('UPDATE users SET password=? WHERE id=?')
          .run(password, identity.id);
        this.store.control().prepare('DELETE FROM sessions WHERE user=?').run(identity.id);
      });
      res.setHeader(
        'Set-Cookie',
        `${this.cookieName}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${cookieSecurity()}`,
      );
      json(res, { ok: true });
      return true;
    }
    assert(false, 'Endpoint not found.', 404);
  }
  mfaRow(user: string) {
    return this.store.control().prepare('SELECT * FROM user_mfa WHERE user=?').get(user) as
      | {
          secret: string | null;
          pending: string | null;
          enabled_at: string | null;
          last_step: number;
          recovery: string;
        }
      | undefined;
  }
  /** Checks an authenticator code (never the same one twice) or uses up a recovery code. */
  secondFactor(user: string, code: unknown) {
    const row = this.mfaRow(user);
    if (!row?.secret || typeof code !== 'string') return false;
    const step = verifyTotp(row.secret, code, Date.now(), Number(row.last_step));
    if (step !== null) {
      this.store.control().prepare('UPDATE user_mfa SET last_step=? WHERE user=?').run(step, user);
      return true;
    }
    const hashes: string[] = JSON.parse(row.recovery),
      used = recoveryHash(code);
    if (
      !/^[A-Za-z2-7]{4}-?[A-Za-z2-7]{4}-?[A-Za-z2-7]{4}$/.test(code.trim()) ||
      !hashes.includes(used)
    )
      return false;
    this.store
      .control()
      .prepare('UPDATE user_mfa SET recovery=? WHERE user=?')
      .run(JSON.stringify(hashes.filter((h) => h !== used)), user);
    this.note(user, 'mfa.recovery_code_used');
    return true;
  }
  /** Account events go to the studio activity log when there is one. */
  private note(user: string, event: string) {
    try {
      this.store.audit('system', user, event, null, null, {});
    } catch {
      // An exported app keeps no studio-level log.
    }
  }
  members(app: string) {
    return this.store
      .control()
      .prepare(
        'SELECT u.id,u.name,u.email,u.enabled,m.role,m.branch FROM users u JOIN memberships m ON m.user=u.id WHERE m.app=? ORDER BY u.name',
      )
      .all(app);
  }
}
