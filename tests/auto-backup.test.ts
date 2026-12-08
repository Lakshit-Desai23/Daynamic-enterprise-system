import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Store } from '../src/store.ts';
import { preset } from '../src/presets.ts';
import { AutoBackup, localDay } from '../src/auto-backup.ts';

test('one verified backup a day, the newest kept, the oldest removed', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'forma backups '));
  const store = new Store(join(dir, 'studio.sqlite'));
  t.after(async () => {
    store.close();
    await rm(dir, { recursive: true, force: true });
  });
  const d = preset('blank', 'Backed up');
  store.addApp(d);
  let now = new Date(2026, 11, 8, 23, 30);
  const backups = new AutoBackup(store, dir, 2, () => now);

  assert.equal(await backups.runIfDue(), 'forma-daily-2026-12-08.sqlite');
  assert.equal(await backups.runIfDue(), null, 'nothing more is due the same day');
  now = new Date(2026, 11, 9, 0, 10);
  assert.equal(await backups.runIfDue(), 'forma-daily-2026-12-09.sqlite');
  now = new Date(2026, 11, 11, 9, 0);
  await backups.runIfDue();
  // A file the person put in the folder is never touched.
  await writeFile(join(backups.directory, 'notes.txt'), 'keep me');

  const names = (await readdir(backups.directory)).sort();
  assert.deepEqual(names, [
    'forma-daily-2026-12-09.sqlite',
    'forma-daily-2026-12-11.sqlite',
    'notes.txt',
  ]);
  const copy = new DatabaseSync(join(backups.directory, 'forma-daily-2026-12-11.sqlite'), {
    readOnly: true,
  });
  assert.equal(copy.prepare('SELECT COUNT(*) AS n FROM apps').get()?.n, 1);
  copy.close();

  const status = await backups.status();
  assert.equal(status.enabled, false, 'not scheduled until start()');
  assert.deepEqual(
    status.files.map((f) => f.day),
    ['2026-12-11', '2026-12-09'],
  );
  assert.equal(status.lastError, null);
  assert.ok(store.activity('system').some((a: any) => a.event === 'backup.daily'));
  assert.equal(localDay(new Date(2026, 0, 5, 1, 0)), '2026-01-05');
});
