import { DatabaseSync, backup } from 'node:sqlite';
import { mkdir, copyFile, rename } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tenantFileName } from './tenancy.ts';
import { mergeToSharedFile, tenantTables } from './tenant-files.ts';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { acquireRuntimeLock } from './runtime-lock.ts';
import { assert } from './errors.ts';

// Children precede their parents so foreign-key enforcement stays enabled throughout reset.
const resetTables = [
  'attachments',
  'webhook_deliveries',
  'webhooks',
  'api_keys',
  'report_runs',
  'saved_reports',
  'email_outbox',
  'studio_settings',
  'workspace_plans',
  'workflow_votes',
  'record_origins',
  'memberships',
  'sessions',
  'login_attempts',
  'notifications',
  'jobs',
  'automation_schedules',
  'local_action_runs',
  'onboarding_progress',
  'app_profiles',
  'connectors',
  'releases',
  'definition_versions',
  'audit',
  'records',
  'apps',
  'tenants',
  'business_pack_library',
] as const;

export async function resetStudioData(directory: string, keepUser?: string) {
  const unlock = await acquireRuntimeLock(join(directory, 'runtime.lock'));
  let db: DatabaseSync | undefined;
  const tenants: { id: string; db: DatabaseSync }[] = [];
  try {
    db = new DatabaseSync(join(directory, 'studio.sqlite'));
    db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;');
    assert(
      db.prepare('PRAGMA integrity_check').get()!.integrity_check === 'ok',
      'Database integrity check failed.',
    );
    const owners = db.prepare('SELECT * FROM users WHERE studio_admin=1 AND enabled=1').all();
    const owner = keepUser
      ? owners.find((user) => user.id === keepUser)
      : owners.length === 1
        ? owners[0]
        : undefined;
    assert(owner, 'Choose exactly one enabled studio owner with --keep-user USER_ID.');
    const names = db
      .prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%'")
      .all()
      .map((row) => String(row.name));
    // A split studio keeps each application in tenants/; reset moves those files into the backup.
    const separate =
      names.includes('meta') &&
      db.prepare("SELECT value FROM meta WHERE key='tenancy'").get()?.value === 'separate';
    if (separate)
      for (const row of db.prepare('SELECT id FROM tenants ORDER BY rowid').all()) {
        const id = String(row.id),
          path = join(directory, 'tenants', tenantFileName(id));
        assert(existsSync(path), `Application database for ${id} is missing.`);
        const tenant = new DatabaseSync(path);
        tenants.push({ id, db: tenant });
        assert(
          tenant.prepare('PRAGMA integrity_check').get()!.integrity_check === 'ok',
          `Application database for ${id} failed its integrity check.`,
        );
      }
    const known = new Set<string>(['users', 'user_mfa', 'plans', 'meta', ...resetTables]);
    assert(
      names.every((name) => known.has(name)),
      'Unknown database tables exist. Review them before resetting.',
    );
    const before = Object.fromEntries(
      names.map((name) => [
        name,
        Number(db!.prepare(`SELECT COUNT(*) AS n FROM "${name}"`).get()!.n),
      ]),
    );
    const backupDirectory = join(directory, 'backups');
    await mkdir(backupDirectory, { recursive: true });
    const filename = 'before-reset-' + Date.now() + '-' + randomUUID().slice(0, 8) + '.sqlite';
    const backupPath = join(backupDirectory, filename);
    for (const tenant of tenants)
      for (const table of tenantTables) {
        const exists = tenant.db
          .prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?")
          .get(table);
        if (!exists) continue;
        before[table] =
          (before[table] ?? 0) +
          Number(tenant.db.prepare(`SELECT COUNT(*) AS n FROM "${table}"`).get()!.n);
      }
    if (separate) await mergeToSharedFile(db, tenants, backupPath);
    else await backup(db, backupPath);
    try {
      await copyFile(join(directory, 'connector-vault.key'), backupPath + '.connector-vault.key');
    } catch (error: any) {
      if (error.code !== 'ENOENT') throw error;
    }
    const check = new DatabaseSync(backupPath, { readOnly: true });
    try {
      assert(
        check.prepare('PRAGMA integrity_check').get()!.integrity_check === 'ok',
        'Backup verification failed.',
      );
    } finally {
      check.close();
    }
    db.exec('BEGIN IMMEDIATE');
    try {
      for (const table of resetTables) if (names.includes(table)) db.exec(`DELETE FROM "${table}"`);
      // The kept owner keeps two-step sign-in; everyone else's goes with their account.
      if (names.includes('user_mfa'))
        db.prepare('DELETE FROM user_mfa WHERE user != ?').run(owner.id);
      db.prepare('DELETE FROM users WHERE id != ?').run(owner.id);
      assert(
        db.prepare('PRAGMA foreign_key_check').all().length === 0,
        'Reset broke a database relationship.',
      );
      assert(
        JSON.stringify(db.prepare('SELECT * FROM users WHERE id=?').get(owner.id)) ===
          JSON.stringify(owner),
        'The retained account changed.',
      );
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    let tenantFiles: string | null = null;
    if (separate) {
      for (const tenant of tenants.splice(0)) tenant.db.close();
      tenantFiles = backupPath + '.tenants';
      await rename(join(directory, 'tenants'), tenantFiles);
    }
    return {
      backup: backupPath,
      tenantFiles,
      before,
      keptUsers: 1,
      apps: 0,
      records: 0,
      sessionsRevoked: true,
    };
  } finally {
    for (const tenant of tenants) tenant.db.close();
    db?.close();
    await unlock();
  }
}
