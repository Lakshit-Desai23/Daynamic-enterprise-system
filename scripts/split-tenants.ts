import { DatabaseSync } from 'node:sqlite';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rename, rm, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { acquireRuntimeLock } from '../src/runtime-lock.ts';
import { assert } from '../src/errors.ts';
import { recordedLayout } from '../src/tenancy.ts';
import { splitSharedFile } from '../src/tenant-files.ts';

// Splits the studio into a control database plus one database per application.
// Without --apply it only previews the split in a temporary folder and changes nothing.
const apply = process.argv.includes('--apply');
const directory = resolve(
  process.env.FORMA_DATA_DIR || fileURLToPath(new URL('../data/', import.meta.url)),
);
const target = join(directory, 'studio.sqlite'),
  tenants = join(directory, 'tenants');
const unlock = await acquireRuntimeLock(join(directory, 'runtime.lock'));
try {
  assert(existsSync(target), 'No studio database found at ' + target);
  assert(recordedLayout(target) === 'shared', 'This studio is already split.');
  assert(!existsSync(tenants), 'A tenants folder already exists. Move it away before splitting.');
  const db = new DatabaseSync(target);
  const checkpoint = db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get();
  db.close();
  assert(!checkpoint?.busy, 'Another database connection is active. Stop the server first.');
  if (!apply) {
    const preview = await mkdtemp(join(tmpdir(), 'forma-split-preview-'));
    try {
      const report = await splitSharedFile(target, join(preview, 'out'));
      console.log(
        JSON.stringify(
          { preview: true, changed: false, ...report, next: 'npm run split-tenants -- --apply' },
          null,
          2,
        ),
      );
    } finally {
      await rm(preview, { recursive: true, force: true });
    }
  } else {
    const stamp = Date.now(),
      staging = join(directory, 'split-staging-' + stamp),
      backups = join(directory, 'backups'),
      previous = join(backups, 'studio-before-split-' + stamp + '.sqlite');
    await mkdir(backups, { recursive: true });
    const report = await splitSharedFile(target, staging);
    // The original file is kept, unchanged, as the backup of this step.
    await rename(target, previous);
    for (const suffix of ['-wal', '-shm'])
      if (existsSync(target + suffix)) await rename(target + suffix, previous + suffix);
    try {
      await rename(join(staging, 'studio.sqlite'), target);
      await rename(join(staging, 'tenants'), tenants);
      await rmdir(staging);
    } catch (error) {
      if (existsSync(tenants)) await rename(tenants, join(staging, 'tenants'));
      if (existsSync(target)) await rename(target, join(staging, 'studio.sqlite'));
      await rename(previous, target);
      throw error;
    }
    console.log(
      JSON.stringify(
        {
          split: true,
          applications: report.tenants.length,
          ...report,
          previousDatabase: previous,
          note: 'The previous single-file database is kept in backups. Keep connector-vault.key.',
        },
        null,
        2,
      ),
    );
  }
} finally {
  await unlock();
}
