import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { assert } from './errors.ts';

export const tenantIdPattern = /^[\w-]{1,100}$/;

export type Layout = 'shared' | 'separate';

/** Control-plane table recording the layout, so a split database is never opened as one file. */
export const metaSchema =
  'CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);';

/**
 * Layout recorded in a database file: its meta row, 'shared' for a database created before
 * tenancy, or null for a missing or empty file.
 */
export function recordedLayout(path: string): Layout | null {
  if (path === ':memory:' || !existsSync(path)) return null;
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    const tables = new Set(
      db
        .prepare("SELECT name FROM sqlite_master WHERE type='table'")
        .all()
        .map((row) => row.name),
    );
    if (tables.has('meta')) {
      const row = db.prepare("SELECT value FROM meta WHERE key='tenancy'").get();
      if (row) return row.value === 'separate' ? 'separate' : 'shared';
    }
    return tables.size ? 'shared' : null;
  } finally {
    db.close();
  }
}

/** File name for a tenant database. Lowercase ID plus a hash of the exact ID, so IDs that differ
 * only in letter case never share a file on case-insensitive file systems. */
export function tenantFileName(app: string): string {
  assert(typeof app === 'string' && tenantIdPattern.test(app), 'Invalid application ID.');
  const digest = createHash('sha256').update(app).digest('hex').slice(0, 12);
  return `${app.toLowerCase()}-${digest}.sqlite`;
}

export type RouterOptions = {
  /** Path of the control database, or ':memory:'. */
  control: string;
  /** Directory for tenant files. null keeps every tenant in memory (tests). */
  tenantDirectory: string | null;
  controlSchema: string;
  tenantSchema: string;
  /** Most tenant connections kept open; idle ones are closed first. Default 200. */
  maxOpen?: number;
  /**
   * Keep every tenant in the control database (the single-file layout used before tenancy).
   * Transactions then begin immediately, exactly like the original Store.
   */
  shared?: boolean;
};

const pragmas = 'PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;';

/**
 * Owns the control connection and one connection per tenant. A connection joins the current
 * transaction the first time it is requested inside `transaction()`. See docs/TENANCY.md.
 */
export class DatabaseRouter {
  readonly control: DatabaseSync;
  private readonly options: RouterOptions;
  private readonly tenants = new Map<string, DatabaseSync>();
  /** Connection → transaction depth at which it joined (1 = outermost). */
  private readonly enlisted = new Map<DatabaseSync, number>();
  private readonly names: string[] = [];
  private readonly tenantSchemas: string[] = [];
  private counter = 0;

  constructor(options: RouterOptions) {
    this.options = options;
    if (options.tenantDirectory) mkdirSync(options.tenantDirectory, { recursive: true });
    this.control = new DatabaseSync(options.control);
    this.control.exec(pragmas + options.controlSchema);
    if (options.tenantSchema) this.addTenantSchema(options.tenantSchema);
  }

  get shared() {
    return this.options.shared === true;
  }

  /** Creates control-plane tables (idempotent SQL). */
  addControlSchema(sql: string) {
    this.control.exec(sql);
  }

  /** Registers tenant tables (idempotent SQL): applied to open tenants and every tenant opened later. */
  addTenantSchema(sql: string) {
    if (this.shared) return this.control.exec(sql);
    this.tenantSchemas.push(sql);
    for (const db of this.tenants.values()) db.exec(sql);
  }

  get depth() {
    return this.names.length;
  }

  /** The control database, joined to the current transaction if one is open. */
  controlDb(): DatabaseSync {
    return this.join(this.control);
  }

  /**
   * The database of one tenant. An unknown tenant is refused (404) unless `create` is set, so a
   * mistyped or forged ID never creates an empty database file.
   */
  tenant(app: string, create = false): DatabaseSync {
    if (this.shared) {
      tenantFileName(app);
      return this.controlDb();
    }
    let db = this.tenants.get(app);
    if (db) {
      // Refresh recency for eviction.
      this.tenants.delete(app);
      this.tenants.set(app, db);
    } else {
      const file = tenantFileName(app),
        path = this.options.tenantDirectory ? join(this.options.tenantDirectory, file) : null;
      assert(create || (path !== null && existsSync(path)), 'Application not found.', 404);
      this.evictIdle();
      db = new DatabaseSync(path ?? ':memory:');
      db.exec(pragmas);
      for (const sql of this.tenantSchemas) db.exec(sql);
      this.tenants.set(app, db);
    }
    return this.join(db);
  }

  /** Tenants with an open connection (not the full registry). */
  openTenants(): string[] {
    return [...this.tenants.keys()];
  }

  transaction<T>(fn: () => T): T {
    const name = 'tx_' + ++this.counter;
    for (const db of this.enlisted.keys()) db.exec('SAVEPOINT ' + name);
    this.names.push(name);
    if (this.shared) {
      try {
        this.join(this.control);
      } catch (error) {
        this.names.pop();
        throw error;
      }
    }
    let result: T;
    try {
      result = fn();
    } catch (error) {
      this.finish(false);
      throw error;
    }
    this.finish(true);
    return result;
  }

  close() {
    assert(this.depth === 0, 'Cannot close databases inside a transaction.');
    for (const db of this.tenants.values()) db.close();
    this.tenants.clear();
    this.control.close();
  }

  private join(db: DatabaseSync): DatabaseSync {
    if (this.depth > 0 && !this.enlisted.has(db)) {
      db.exec('BEGIN IMMEDIATE');
      this.enlisted.set(db, this.depth);
    }
    return db;
  }

  /** Ends the innermost level. Always pops the level, even when SQLite reports an error. */
  private finish(success: boolean) {
    const level = this.depth,
      name = this.names[level - 1];
    try {
      if (level === 1) return success ? this.commitAll() : this.rollbackAll();
      for (const [db, joined] of [...this.enlisted]) {
        if (joined < level) {
          if (!success) db.exec('ROLLBACK TO SAVEPOINT ' + name);
          db.exec('RELEASE SAVEPOINT ' + name);
        } else if (success) {
          this.enlisted.set(db, level - 1);
        } else {
          db.exec('ROLLBACK');
          this.enlisted.delete(db);
        }
      }
    } finally {
      this.names.pop();
    }
  }

  private commitAll() {
    const order = [...this.enlisted.keys()].sort(
      (a, b) => Number(a === this.control) - Number(b === this.control),
    );
    try {
      for (const db of order) {
        db.exec('COMMIT');
        this.enlisted.delete(db);
      }
    } catch (error) {
      this.rollbackAll();
      throw error;
    }
  }

  private rollbackAll() {
    for (const db of this.enlisted.keys()) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // Already ended by SQLite (for example after a constraint abort); nothing left to undo.
      }
    }
    this.enlisted.clear();
  }

  private evictIdle() {
    // In-memory tenants live only in their connection; closing one would lose its data.
    if (!this.options.tenantDirectory) return;
    const limit = this.options.maxOpen ?? 200;
    for (const [app, db] of this.tenants) {
      if (this.tenants.size < limit) break;
      if (this.enlisted.has(db)) continue;
      db.close();
      this.tenants.delete(app);
    }
  }
}
