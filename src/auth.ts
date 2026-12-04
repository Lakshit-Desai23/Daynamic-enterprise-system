import { randomBytes, randomUUID, scrypt, timingSafeEqual, createHash } from 'node:crypto';
import type { ScryptOptions } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Store } from './store.ts';
import { assert } from './errors.ts';
import { body, json } from './http.ts';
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
  constructor(store: Store, studio = true) {
    this.store = store;
    this.studio = studio;
    this.cookieName = studio
      ? 'forma_studio_session'
      : 'forma_app_' + hash(store.apps()[0]?.id || 'client').slice(0, 16);
    store.addControlSchema(`CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE, password TEXT NOT NULL, studio_admin INTEGER NOT NULL DEFAULT 0, enabled INTEGER NOT NULL DEFAULT 1);
      CREATE TABLE IF NOT EXISTS memberships (app TEXT NOT NULL REFERENCES ${store.registryTable}(id), user TEXT NOT NULL REFERENCES users(id), role TEXT NOT NULL, PRIMARY KEY(app,user));
      CREATE TABLE IF NOT EXISTS sessions (hash TEXT PRIMARY KEY, user TEXT NOT NULL REFERENCES users(id), csrf TEXT NOT NULL, expires INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS login_attempts (key TEXT PRIMARY KEY, attempts INTEGER NOT NULL, reset INTEGER NOT NULL);`);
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
    if (!identity) return { setupRequired: this.setupRequired(), user: null };
    return {
      setupRequired: false,
      user: {
        id: identity.id,
        name: identity.name,
        email: identity.email,
        studioAdmin: identity.studioAdmin,
        canPreview: this.studio && identity.studioAdmin,
        memberships: identity.memberships,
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
      `${this.cookieName}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=43200`,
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
      const key = hash(
          (req.socket.remoteAddress || 'local') + '|' + data.email.trim().toLowerCase(),
        ),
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
        `${this.cookieName}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`,
      );
      json(res, { ok: true });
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
        `${this.cookieName}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`,
      );
      json(res, { ok: true });
      return true;
    }
    assert(false, 'Endpoint not found.', 404);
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
