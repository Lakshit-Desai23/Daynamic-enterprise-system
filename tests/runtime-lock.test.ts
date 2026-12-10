import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir, hostname } from 'node:os';
import { join } from 'node:path';
import { acquireRuntimeLock } from '../src/runtime-lock.ts';

async function folder(t: any) {
  const dir = await mkdtemp(join(tmpdir(), 'forma-lock-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return join(dir, 'runtime.lock');
}
const lock = (data: object) => JSON.stringify({ token: 'x', ...data });

test('a lock left by this process id (a restarted container) is taken over', async (t) => {
  const path = await folder(t);
  await writeFile(path, lock({ pid: process.pid, host: hostname(), beat: Date.now() }));
  const release = await acquireRuntimeLock(path);
  assert.equal(JSON.parse(await readFile(path, 'utf8')).pid, process.pid);
  await release();
});

test('a lock from another container counts while it is refreshed', async (t) => {
  const path = await folder(t);
  await writeFile(path, lock({ pid: 1, host: 'old-container', beat: Date.now() }));
  await assert.rejects(acquireRuntimeLock(path), /in use/);
  // Waiting: the old container releases its lock while the new one waits.
  setTimeout(() => rm(path), 150);
  const release = await acquireRuntimeLock(path, { wait: 3000 });
  assert.equal(JSON.parse(await readFile(path, 'utf8')).host, hostname());
  await release();
});

test('a lock from another container that stopped refreshing is stale', async (t) => {
  const path = await folder(t);
  await writeFile(path, lock({ pid: 1, host: 'crashed-container', beat: Date.now() - 60000 }));
  const release = await acquireRuntimeLock(path);
  await release();
  await assert.rejects(readFile(path), { code: 'ENOENT' });
});
