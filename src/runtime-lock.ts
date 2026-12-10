import { readFile, writeFile, unlink, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { hostname } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';
import { assert } from './errors.ts';

/** How often a holder marks its lock as alive, and when a silent lock from elsewhere is stale. */
const BEAT = 15000,
  STALE = 45000;
/** Locks this process holds now; any other lock with our process id is left from a past run. */
const held = new Set<string>();

/**
 * One process at a time per data directory (the server, a migration, a restore). The lock
 * file names its process and computer. On the same computer a lock is stale once its process is
 * gone; from another computer or container (a server redeploy) once it has stopped refreshing.
 * With wait, a lock held elsewhere is waited for, so a new container can start while the old
 * one shuts down.
 */
export async function acquireRuntimeLock(
  path: string,
  options: { wait?: number; now?: () => number } = {},
) {
  const now = options.now ?? Date.now,
    host = hostname(),
    token = randomUUID(),
    deadline = now() + (options.wait ?? 0);
  await mkdir(dirname(path), { recursive: true });
  const content = () => JSON.stringify({ pid: process.pid, host, token, beat: now() });
  for (;;) {
    try {
      await writeFile(path, content(), { flag: 'wx', mode: 0o600 });
      held.add(token);
      // Keep the lock fresh so another container can tell it is still in use.
      const timer = setInterval(async () => {
        try {
          const current = JSON.parse(await readFile(path, 'utf8'));
          if (current.token === token) await writeFile(path, content(), { mode: 0o600 });
        } catch {
          // A missing or replaced lock is no longer ours to refresh.
        }
      }, BEAT);
      timer.unref();
      return async () => {
        clearInterval(timer);
        held.delete(token);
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
      } catch (e: any) {
        if (e.code === 'ENOENT') continue;
        throw new Error(
          'Runtime lock is unreadable. Stop the server and inspect its lock file before continuing.',
        );
      }
      assert(
        Number.isInteger(previous.pid) && previous.pid > 0,
        'Invalid runtime lock. Inspect it before continuing.',
      );
      let alive: boolean;
      if (!previous.host || previous.host === host) {
        // This computer: the process tells. Our own process id without a lock we hold now is
        // left by an earlier run (a container restarts with the same process id).
        alive = previous.pid !== process.pid || held.has(previous.token);
        if (alive && previous.pid !== process.pid)
          try {
            process.kill(previous.pid, 0);
          } catch (e: any) {
            if (e.code === 'ESRCH') alive = false;
            else throw e;
          }
      } else alive = Number.isFinite(previous.beat) && now() - previous.beat < STALE;
      if (!alive) {
        await unlink(path).catch((e) => {
          if (e.code !== 'ENOENT') throw e;
        });
        continue;
      }
      assert(
        now() < deadline,
        'This data directory is in use. Stop the server before running migrations or restoring a backup.',
        409,
      );
      await sleep(Math.min(2000, Math.max(50, deadline - now())));
    }
  }
}
