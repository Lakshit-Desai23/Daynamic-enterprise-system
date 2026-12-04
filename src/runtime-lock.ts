import { readFile, writeFile, unlink, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { assert } from './errors.ts';
export async function acquireRuntimeLock(path: string) {
  await mkdir(dirname(path), { recursive: true });
  const token = randomUUID();
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await writeFile(path, JSON.stringify({ pid: process.pid, token }), {
        flag: 'wx',
        mode: 0o600,
      });
      return async () => {
        try {
          const current = JSON.parse(await readFile(path, 'utf8'));
          if (current.token === token) await unlink(path);
        } catch (error: any) {
          if (error.code !== 'ENOENT') throw error;
        }
      };
    } catch (error: any) {
      if (error.code !== 'EEXIST') throw error;
      let previous: any;
      try {
        previous = JSON.parse(await readFile(path, 'utf8'));
      } catch {
        throw new Error(
          'Runtime lock is unreadable. Stop the server and inspect its lock file before continuing.',
        );
      }
      assert(
        Number.isInteger(previous.pid) && previous.pid > 0,
        'Invalid runtime lock. Inspect it before continuing.',
      );
      let alive = true;
      try {
        process.kill(previous.pid, 0);
      } catch (e: any) {
        if (e.code === 'ESRCH') alive = false;
        else throw e;
      }
      assert(
        !alive,
        'This data directory is in use. Stop the server before running migrations or restoring a backup.',
        409,
      );
      await unlink(path);
    }
  }
  throw new Error('Could not acquire the data-directory lock.');
}
