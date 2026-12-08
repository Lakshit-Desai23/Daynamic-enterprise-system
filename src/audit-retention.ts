// How long the activity (audit) log is kept. The default keeps everything; a chosen period removes
// older entries from the studio log and every client workspace once an hour.
import type { DatabaseSync } from 'node:sqlite';
import type { Store } from './store.ts';
import { assert } from './errors.ts';

export const retentionChoices = [0, 90, 180, 365, 730, 1825, 2555];

export class AuditRetention {
  private store: Store;
  private timer?: ReturnType<typeof setInterval>;
  now: () => number;
  constructor(store: Store, now = () => Date.now()) {
    this.store = store;
    this.now = now;
    store.addControlSchema(
      'CREATE TABLE IF NOT EXISTS studio_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);',
    );
  }
  /** Days to keep, or 0 to keep everything. */
  get days() {
    const row = this.store
      .control()
      .prepare("SELECT value FROM studio_settings WHERE key='audit_retention_days'")
      .get();
    return row ? Number(row.value) : 0;
  }
  set(days: number, actor: string) {
    assert(retentionChoices.includes(days), 'Choose one of the offered periods.');
    this.store
      .control()
      .prepare(
        "INSERT INTO studio_settings VALUES ('audit_retention_days',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
      )
      .run(String(days));
    this.store.audit('system', actor, 'audit.retention_changed', null, null, { days });
    return this.prune();
  }
  /** Removes entries older than the period; returns how many were removed. */
  prune() {
    const days = this.days;
    if (!days) return 0;
    const cutoff = new Date(this.now() - days * 86_400_000).toISOString(),
      databases = new Set<DatabaseSync>([this.store.control()]);
    for (const d of this.store.apps()) databases.add(this.store.tenant(d.id));
    let removed = 0;
    for (const db of databases)
      removed += Number(db.prepare('DELETE FROM audit WHERE at<?').run(cutoff).changes);
    return removed;
  }
  start(interval = 3_600_000) {
    this.timer = setInterval(() => {
      try {
        this.prune();
      } catch {
        // A busy database is tried again next hour.
      }
    }, interval);
    this.timer.unref?.();
  }
  stop() {
    clearInterval(this.timer);
  }
}
