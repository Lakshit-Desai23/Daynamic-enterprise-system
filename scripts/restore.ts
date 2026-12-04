import { DatabaseSync, backup } from 'node:sqlite';
import { readFile, rename, mkdir, unlink, rmdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { recordedLayout } from '../src/tenancy.ts';
import { splitSharedFile } from '../src/tenant-files.ts';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { acquireRuntimeLock } from '../src/runtime-lock.ts';
import { assert } from '../src/errors.ts';
const input = process.argv[2];
assert(input, 'Usage: npm run restore -- path/to/backup.sqlite --apply');
assert(
  process.argv.includes('--apply'),
  'Restoring replaces the local database. Add --apply only after stopping the server and reviewing the backup.',
);
const directory = resolve(
  process.env.FORMA_DATA_DIR || fileURLToPath(new URL('../data/', import.meta.url)),
);
await mkdir(directory, { recursive: true });
const unlock = await acquireRuntimeLock(join(directory, 'runtime.lock'));
let source: DatabaseSync | undefined;
try {
  const sourcePath = resolve(input),
    target = join(directory, 'studio.sqlite');
  assert(sourcePath !== target, 'Choose a separate backup file.');
  assert(
    (await readFile(sourcePath)).subarray(0, 16).toString() === 'SQLite format 3\u0000',
    'This is not a SQLite backup.',
  );
  source = new DatabaseSync(sourcePath, { readOnly: true });
  assert(
    source.prepare('PRAGMA integrity_check').get()!.integrity_check === 'ok',
    'Backup integrity check failed.',
  );
  assert(
    source
      .prepare(
        "SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table' AND name IN ('apps','records')",
      )
      .get()!.n === 2,
    'Backup does not contain a Forma application database.',
  );
  assert(
    recordedLayout(sourcePath) !== 'separate',
    'This file is only the control database of a split studio. Restore a full backup instead.',
  );
  // A split studio stays split: the single-file backup is split again before it is put in place.
  const separate = recordedLayout(target) === 'separate',
    tenantsTarget = join(directory, 'tenants');
  const temp = join(directory, 'restore-staging-' + Date.now() + '.sqlite');
  await backup(source, temp);
  source.close();
  source = undefined;
  const staged = new DatabaseSync(temp);
  if (staged.prepare("SELECT 1 FROM sqlite_master WHERE name='sessions'").get())
    staged.exec('DELETE FROM sessions');
  if (staged.prepare("SELECT 1 FROM sqlite_master WHERE name='login_attempts'").get())
    staged.exec('DELETE FROM login_attempts');
  staged.close();
  const stamp = Date.now();
  let splitDirectory: string | null = null;
  if (separate) {
    splitDirectory = join(directory, 'restore-split-' + stamp);
    await splitSharedFile(temp, splitDirectory);
    await unlink(temp);
  }
  let previous: string | null = null,
    previousTenants: string | null = null;
  try {
    const current = new DatabaseSync(target, { readOnly: false });
    const checkpoint = current.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get();
    current.close();
    assert(!checkpoint?.busy, 'Another database connection is active. Close it before restoring.');
    previous = join(directory, 'before-restore-' + stamp + '.sqlite');
    await rename(target, previous);
    if (separate && existsSync(tenantsTarget)) {
      previousTenants = previous + '.tenants';
      await rename(tenantsTarget, previousTenants);
    }
  } catch (error: any) {
    if (error.code !== 'ENOENT' && error.code !== 'ERR_SQLITE_CANTOPEN') throw error;
  }
  try {
    if (splitDirectory) {
      await rename(join(splitDirectory, 'studio.sqlite'), target);
      await rename(join(splitDirectory, 'tenants'), tenantsTarget);
      await rmdir(splitDirectory);
    } else await rename(temp, target);
  } catch (error) {
    // Put the previous studio back exactly as it was.
    if (previous) {
      if (existsSync(target))
        await rename(target, join(directory, 'failed-restore-' + stamp + '.sqlite'));
      await rename(previous, target);
    }
    if (previousTenants) {
      if (existsSync(tenantsTarget))
        await rename(tenantsTarget, join(directory, 'failed-restore-' + stamp + '.tenants'));
      await rename(previousTenants, tenantsTarget);
    }
    throw error;
  }
  for (const suffix of ['-wal', '-shm'])
    try {
      await unlink(target + suffix);
    } catch (error: any) {
      if (error.code !== 'ENOENT') throw error;
    }
  console.log(
    JSON.stringify(
      {
        restored: true,
        previousDatabase: previous,
        previousApplicationFiles: previousTenants,
        layout: separate ? 'separate' : 'shared',
        sessionsRevoked: true,
        note: 'Keep the matching connector-vault.key file to decrypt connector credentials.',
      },
      null,
      2,
    ),
  );
} finally {
  source?.close();
  await unlock();
}
