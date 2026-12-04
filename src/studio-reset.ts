import { DatabaseSync, backup } from 'node:sqlite';
import { mkdir, copyFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { acquireRuntimeLock } from './runtime-lock.ts';
import { assert } from './errors.ts';

// Children precede their parents so foreign-key enforcement stays enabled throughout reset.
const resetTables = [
  'attachments',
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
    const known = new Set<string>(['users', ...resetTables]);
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
    await backup(db, backupPath);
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
    return { backup: backupPath, before, keptUsers: 1, apps: 0, records: 0, sessionsRevoked: true };
  } finally {
    db?.close();
    await unlock();
  }
}
