import { DatabaseSync, backup } from 'node:sqlite';
import { existsSync } from 'node:fs';
import { mkdir, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { assert } from './errors.ts';
import { tenantFileName } from './tenancy.ts';

/** Tables that hold one application's data; every row carries an `app` column (`id` for apps). */
export const tenantTables = [
  'apps',
  'records',
  'record_origins',
  'workflow_votes',
  'audit',
  'definition_versions',
  'releases',
  'jobs',
  'automation_schedules',
  'notifications',
  'connectors',
  'local_action_runs',
  'onboarding_progress',
  'app_profiles',
  'attachments',
] as const;

/** Children before parents, for deleting while foreign keys are enforced. */
const dropOrder = [
  'attachments',
  'workflow_votes',
  'record_origins',
  'notifications',
  'jobs',
  'automation_schedules',
  'local_action_runs',
  'onboarding_progress',
  'app_profiles',
  'connectors',
  'releases',
  'definition_versions',
  'records',
  'apps',
] as const;

const tableNames = (db: DatabaseSync, schema = 'main') =>
  new Set(
    db
      .prepare(`SELECT name FROM ${schema}.sqlite_master WHERE type='table'`)
      .all()
      .map((row) => String(row.name)),
  );
const count = (db: DatabaseSync, sql: string, ...args: string[]) =>
  Number(db.prepare(sql).get(...args)!.n);
const scope = (table: string) => (table === 'apps' ? 'id' : 'app');
const quote = (name: string) => '"' + name.replaceAll('"', '""') + '"';
/** CREATE statements for a table and its indexes, made idempotent. */
const definitionOf = (db: DatabaseSync, table: string, schema = 'main') =>
  db
    .prepare(
      `SELECT sql FROM ${schema}.sqlite_master WHERE tbl_name=? AND sql IS NOT NULL ORDER BY type='index'`,
    )
    .all(table)
    .map((row) =>
      String(row.sql).replace(
        /^CREATE (UNIQUE )?(TABLE|INDEX) (?!IF NOT EXISTS)/i,
        (m) => m + 'IF NOT EXISTS ',
      ),
    );
function checked(db: DatabaseSync, label: string) {
  assert(
    db.prepare('PRAGMA integrity_check').get()!.integrity_check === 'ok',
    `${label}: integrity check failed.`,
  );
  assert(
    db.prepare('PRAGMA foreign_key_check').all().length === 0,
    `${label}: broken relationship.`,
  );
}

export type SplitReport = {
  control: Record<string, number>;
  tenants: { id: string; file: string; rows: Record<string, number> }[];
};

/**
 * Splits a single-file (shared) database into `<out>/studio.sqlite` (control plane) and
 * `<out>/tenants/<file>` (one per application). The source is only read. Every application's row
 * count is compared table by table; any difference stops the split.
 */
export async function splitSharedFile(source: string, out: string): Promise<SplitReport> {
  assert(!existsSync(join(out, 'studio.sqlite')), 'The split target already has a database.');
  const tenantsDir = join(out, 'tenants');
  assert(!existsSync(tenantsDir), 'The split target already has a tenants folder.');
  await mkdir(tenantsDir, { recursive: true });
  const src = new DatabaseSync(source, { readOnly: true });
  const report: SplitReport = { control: {}, tenants: [] };
  try {
    checked(src, 'Source database');
    const layout = tableNames(src).has('meta')
      ? src.prepare("SELECT value FROM meta WHERE key='tenancy'").get()?.value
      : 'shared';
    assert(layout !== 'separate', 'This database is already split.');
    const present = tableNames(src);
    assert(present.has('apps') && present.has('records'), 'Not a Forma studio database.');
    const apps = src
      .prepare('SELECT id FROM apps ORDER BY rowid')
      .all()
      .map((row) => String(row.id));
    const tables = tenantTables.filter((t) => present.has(t));
    for (const id of apps) {
      const file = tenantFileName(id),
        path = join(tenantsDir, file),
        db = new DatabaseSync(path);
      try {
        db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=OFF;');
        for (const table of tables) for (const sql of definitionOf(src, table)) db.exec(sql);
        db.prepare('ATTACH DATABASE ? AS src').run(source);
        db.exec('BEGIN');
        const rows: Record<string, number> = {};
        for (const table of tables) {
          const key = scope(table);
          db.prepare(
            `INSERT INTO main.${quote(table)} SELECT * FROM src.${quote(table)} WHERE ${key}=?`,
          ).run(id);
          rows[table] = count(db, `SELECT COUNT(*) AS n FROM main.${quote(table)}`);
          assert(
            rows[table] ===
              count(src, `SELECT COUNT(*) AS n FROM ${quote(table)} WHERE ${key}=?`, id),
            `${id}: ${table} row count differs after copying.`,
          );
        }
        db.exec('COMMIT');
        db.exec('DETACH DATABASE src; PRAGMA foreign_keys=ON;');
        checked(db, id);
        report.tenants.push({ id, file, rows });
      } finally {
        db.close();
      }
    }
    // Control plane: a snapshot of the source without application data.
    const controlPath = join(out, 'studio.sqlite');
    await backup(src, controlPath);
    const control = new DatabaseSync(controlPath);
    try {
      control.exec('PRAGMA foreign_keys=OFF; BEGIN;');
      control.exec(
        'CREATE TABLE IF NOT EXISTS tenants (id TEXT PRIMARY KEY, created TEXT NOT NULL);' +
          'CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);',
      );
      control.exec(
        "INSERT OR IGNORE INTO tenants SELECT id,strftime('%Y-%m-%dT%H:%M:%fZ','now') FROM apps ORDER BY rowid",
      );
      if (present.has('audit')) control.exec("DELETE FROM audit WHERE app != 'system'");
      if (present.has('memberships')) {
        const sql = String(
          control
            .prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='memberships'")
            .get()!.sql,
        );
        control.exec('ALTER TABLE memberships RENAME TO memberships_split_old');
        control.exec(sql.replace(/REFERENCES\s+"?apps"?\s*\(id\)/i, 'REFERENCES tenants(id)'));
        control.exec('INSERT INTO memberships SELECT * FROM memberships_split_old');
        control.exec('DROP TABLE memberships_split_old');
      }
      for (const table of dropOrder)
        if (present.has(table)) control.exec(`DROP TABLE ${quote(table)}`);
      control.exec(
        "INSERT INTO meta (key, value) VALUES ('tenancy','separate') ON CONFLICT(key) DO UPDATE SET value='separate'",
      );
      control.exec('COMMIT; PRAGMA foreign_keys=ON;');
      checked(control, 'Control database');
      assert(
        count(control, 'SELECT COUNT(*) AS n FROM tenants') === apps.length &&
          apps.every((id) => control.prepare('SELECT 1 FROM tenants WHERE id=?').get(id)),
        'Application registry does not match the source.',
      );
      for (const table of tableNames(control)) {
        if (table === 'meta' || table === 'tenants' || table.startsWith('sqlite_')) continue;
        report.control[table] = count(control, `SELECT COUNT(*) AS n FROM ${quote(table)}`);
        const expected =
          table === 'audit'
            ? count(src, "SELECT COUNT(*) AS n FROM audit WHERE app = 'system'")
            : count(src, `SELECT COUNT(*) AS n FROM ${quote(table)}`);
        assert(report.control[table] === expected, `Control ${table} row count differs.`);
      }
      control.exec('VACUUM');
    } finally {
      control.close();
    }
    return report;
  } finally {
    src.close();
  }
}

/**
 * Writes one portable single-file (shared layout) copy of a split studio: the control database and
 * every application. Used for backups and downloads; restore splits it again when needed.
 * Each database is copied with SQLite's online backup, so the studio can keep running.
 */
export async function mergeToSharedFile(
  control: DatabaseSync,
  tenants: { id: string; db: DatabaseSync }[],
  target: string,
) {
  assert(!existsSync(target), 'The backup file already exists.');
  await backup(control, target);
  const out = new DatabaseSync(target);
  try {
    out.exec('PRAGMA foreign_keys=OFF;');
    for (const [index, tenant] of tenants.entries()) {
      const part = `${target}.part-${index}`;
      await backup(tenant.db, part);
      try {
        out.prepare('ATTACH DATABASE ? AS t').run(part);
        out.exec('BEGIN');
        const present = tableNames(out),
          tables = tenantTables.filter((t) => tableNames(out, 't').has(t));
        for (const table of tables) {
          if (!present.has(table)) for (const sql of definitionOf(out, table, 't')) out.exec(sql);
          // Audit row IDs restart in every database; let the combined file number them again.
          if (table === 'audit')
            out.exec(
              'INSERT INTO main.audit (app,actor,event,model,record,detail,at) SELECT app,actor,event,model,record,detail,at FROM t.audit ORDER BY id',
            );
          else out.exec(`INSERT INTO main.${quote(table)} SELECT * FROM t.${quote(table)}`);
        }
        out.exec('COMMIT');
        out.exec('DETACH DATABASE t');
      } catch (error) {
        if (out.isTransaction) out.exec('ROLLBACK');
        throw error;
      } finally {
        await unlink(part);
      }
      assert(
        count(out, 'SELECT COUNT(*) AS n FROM apps WHERE id=?', tenant.id) === 1,
        `${tenant.id}: application missing from the backup.`,
      );
    }
    out.exec(
      "CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL); INSERT INTO meta (key, value) VALUES ('tenancy','shared') ON CONFLICT(key) DO UPDATE SET value='shared'; PRAGMA foreign_keys=ON;",
    );
    checked(out, 'Backup');
  } finally {
    out.close();
  }
}
