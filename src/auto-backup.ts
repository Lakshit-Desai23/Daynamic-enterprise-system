import { DatabaseSync } from 'node:sqlite';
import { mkdir, readdir, rename, stat, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import type { Store } from './store.ts';
import { databaseBackup } from './lifecycle.ts';

const daily = /^forma-daily-(\d{4}-\d{2}-\d{2})\.sqlite$/;

/** Local calendar date (YYYY-MM-DD) of a moment, in the computer's own time zone. */
export function localDay(at: Date) {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
}

export type BackupStatus = {
  enabled: boolean;
  keep: number;
  directory: string;
  running: boolean;
  lastError: { at: string; message: string } | null;
  files: { name: string; day: string; bytes: number; at: string }[];
};

/**
 * Keeps one verified backup of the whole studio per day in backups/daily, and the newest `keep`
 * of them. A backup is taken soon after the server starts and then whenever the date changes, so a
 * computer that is off at night still gets its backup when it is next used. The studio keeps
 * running while SQLite copies the databases.
 */
export class AutoBackup {
  readonly directory: string;
  private timer: ReturnType<typeof setInterval> | undefined;
  private startTimer: ReturnType<typeof setTimeout> | undefined;
  private current: Promise<unknown> | null = null;
  private lastError: BackupStatus['lastError'] = null;
  private started = false;
  private store: Store;
  readonly keep: number;
  private now: () => Date;
  constructor(store: Store, dataDirectory: string, keep = 14, now = () => new Date()) {
    this.store = store;
    this.keep = keep;
    this.now = now;
    this.directory = join(dataDirectory, 'backups', 'daily');
  }

  /** Checks once a minute after start, then every hour. */
  start(firstDelay = 60_000, interval = 3_600_000) {
    this.started = true;
    this.startTimer = setTimeout(() => void this.runIfDue().catch(() => {}), firstDelay);
    this.timer = setInterval(() => void this.runIfDue().catch(() => {}), interval);
    this.startTimer.unref?.();
    this.timer.unref?.();
  }
  async stop() {
    clearTimeout(this.startTimer);
    clearInterval(this.timer);
    await this.current?.catch(() => {});
  }

  async files() {
    await mkdir(this.directory, { recursive: true });
    const names = (await readdir(this.directory)).filter((n) => daily.test(n)).sort();
    return Promise.all(
      names.map(async (name) => {
        const info = await stat(join(this.directory, name));
        return {
          name,
          day: daily.exec(name)![1],
          bytes: info.size,
          at: info.mtime.toISOString(),
        };
      }),
    );
  }

  async status(): Promise<BackupStatus> {
    return {
      enabled: this.started,
      keep: this.keep,
      directory: this.directory,
      running: !!this.current,
      lastError: this.lastError,
      files: (await this.files()).reverse(),
    };
  }

  /** Takes today's backup unless it exists. Returns the file name, or null when nothing was due. */
  async runIfDue() {
    const today = localDay(this.now());
    if ((await this.files()).some((f) => f.day === today)) return null;
    return this.run();
  }

  /** Takes (or replaces) today's backup now, verifies it and removes the oldest beyond `keep`. */
  async run(actor = 'automatic') {
    if (this.current) return this.current as Promise<string>;
    const task = (async () => {
      const name = `forma-daily-${localDay(this.now())}.sqlite`;
      try {
        await mkdir(this.directory, { recursive: true });
        // Copy to a temporary name, check it, then put it in place: a half-written file is never
        // left under a backup name.
        const saved = await databaseBackup(this.store, this.directory);
        const check = new DatabaseSync(saved.target, { readOnly: true });
        let result = '';
        try {
          result = String(check.prepare('PRAGMA quick_check').get()?.quick_check);
        } finally {
          check.close();
        }
        if (result !== 'ok') {
          await unlink(saved.target).catch(() => {});
          throw new Error('The backup copy failed its integrity check.');
        }
        await rename(saved.target, join(this.directory, name));
        const kept = await this.files();
        for (const old of kept.slice(0, Math.max(0, kept.length - this.keep)))
          await unlink(join(this.directory, old.name));
        this.lastError = null;
        this.store.audit('system', actor, 'backup.daily', null, null, { file: name });
        return name;
      } catch (error) {
        this.lastError = { at: this.now().toISOString(), message: (error as Error).message };
        console.error('Daily backup failed:', (error as Error).message);
        throw error;
      }
    })();
    this.current = task;
    try {
      return await task;
    } finally {
      this.current = null;
    }
  }
}
