// Plans and usage limits for client workspaces, and the studio owner's overview of every client.
// Payment is not handled here: a plan is assigned by the studio owner.
import { randomUUID } from 'node:crypto';
import type { Store } from './store.ts';
import { assert } from './errors.ts';
import { isPackEditor } from './workspace-kind.ts';

export type Plan = {
  id: string;
  name: string;
  /** null means no limit. */
  max_users: number | null;
  max_records: number | null;
  max_storage_mb: number | null;
  max_api_keys: number | null;
  price: string;
};
export type LimitKind = 'users' | 'records' | 'storage' | 'apiKeys';

const starterPlans: Omit<Plan, 'id'>[] = [
  {
    name: 'Starter',
    max_users: 5,
    max_records: 5000,
    max_storage_mb: 500,
    max_api_keys: 2,
    price: '₹999 / month',
  },
  {
    name: 'Growth',
    max_users: 20,
    max_records: 50000,
    max_storage_mb: 5000,
    max_api_keys: 10,
    price: '₹2,999 / month',
  },
  {
    name: 'Business',
    max_users: 100,
    max_records: 500000,
    max_storage_mb: 25000,
    max_api_keys: 50,
    price: '₹9,999 / month',
  },
];
const limitText: Record<LimitKind, string> = {
  users: 'people',
  records: 'records',
  storage: 'MB of storage',
  apiKeys: 'API keys',
};

export class Plans {
  private store: Store;
  constructor(store: Store) {
    this.store = store;
    store.addControlSchema(`CREATE TABLE IF NOT EXISTS plans (id TEXT PRIMARY KEY,name TEXT NOT NULL UNIQUE,max_users INTEGER,max_records INTEGER,max_storage_mb INTEGER,max_api_keys INTEGER,price TEXT NOT NULL DEFAULT '',created_at TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS workspace_plans (app TEXT PRIMARY KEY,plan TEXT REFERENCES plans(id),status TEXT NOT NULL DEFAULT 'active',notes TEXT NOT NULL DEFAULT '',updated_at TEXT NOT NULL);`);
    if (!store.control().prepare('SELECT 1 FROM plans LIMIT 1').get())
      for (const p of starterPlans) this.savePlan(p);
    store.checkLimit = (app, kind, adding) => this.check(app, kind, adding);
    store.checkActive = (app) => this.assertActive(app);
  }
  plans(): Plan[] {
    return this.store
      .control()
      .prepare(
        'SELECT id,name,max_users,max_records,max_storage_mb,max_api_keys,price FROM plans ORDER BY COALESCE(max_users,1e9),name',
      )
      .all() as Plan[];
  }
  savePlan(input: Partial<Plan>, id?: string) {
    const limit = (v: unknown) => {
      if (v === null || v === undefined || v === '') return null;
      const n = Number(v);
      assert(
        Number.isInteger(n) && n >= 0 && n <= 1e9,
        'Limits are whole numbers, or empty for no limit.',
      );
      return n;
    };
    assert(
      typeof input.name === 'string' && input.name.trim().length > 0 && input.name.length <= 60,
      'Name the plan.',
    );
    assert(
      input.price === undefined || (typeof input.price === 'string' && input.price.length <= 80),
      'Price note is too long.',
    );
    const values = [
      input.name.trim(),
      limit(input.max_users),
      limit(input.max_records),
      limit(input.max_storage_mb),
      limit(input.max_api_keys),
      (input.price || '').trim(),
    ];
    const clash = this.store
      .control()
      .prepare('SELECT id FROM plans WHERE name=? AND id!=?')
      .get(values[0], id ?? '');
    assert(!clash, 'Another plan has this name.', 409);
    if (id) {
      const r = this.store
        .control()
        .prepare(
          'UPDATE plans SET name=?,max_users=?,max_records=?,max_storage_mb=?,max_api_keys=?,price=? WHERE id=?',
        )
        .run(...values, id);
      assert(Number(r.changes) > 0, 'Plan not found.', 404);
      return id;
    }
    const newId = randomUUID();
    this.store
      .control()
      .prepare('INSERT INTO plans VALUES (?,?,?,?,?,?,?,?)')
      .run(newId, ...values, new Date().toISOString());
    return newId;
  }
  removePlan(id: string) {
    const used = this.store
      .control()
      .prepare('SELECT COUNT(*) AS n FROM workspace_plans WHERE plan=?')
      .get(id)!;
    assert(Number(used.n) === 0, 'Move the clients on this plan to another plan first.', 409);
    const r = this.store.control().prepare('DELETE FROM plans WHERE id=?').run(id);
    assert(Number(r.changes) > 0, 'Plan not found.', 404);
  }
  setting(app: string) {
    return this.store.control().prepare('SELECT * FROM workspace_plans WHERE app=?').get(app) as
      { plan: string | null; status: string; notes: string } | undefined;
  }
  assign(
    app: string,
    input: { plan?: string | null; status?: string; notes?: string },
    actor: string,
  ) {
    this.store.definition(app);
    const current = this.setting(app),
      plan = input.plan === undefined ? (current?.plan ?? null) : input.plan || null,
      status = input.status ?? current?.status ?? 'active',
      notes = input.notes ?? current?.notes ?? '';
    assert(plan === null || this.plans().some((p) => p.id === plan), 'Choose a plan.');
    assert(['active', 'paused'].includes(status), 'Status is active or paused.');
    assert(typeof notes === 'string' && notes.length <= 1000, 'Notes are too long.');
    this.store
      .control()
      .prepare(
        'INSERT INTO workspace_plans VALUES (?,?,?,?,?) ON CONFLICT(app) DO UPDATE SET plan=excluded.plan,status=excluded.status,notes=excluded.notes,updated_at=excluded.updated_at',
      )
      .run(app, plan, status, notes, new Date().toISOString());
    this.store.audit(app, actor, 'workspace.plan_changed', null, null, { plan, status });
  }
  planOf(app: string) {
    const id = this.setting(app)?.plan;
    return id ? this.plans().find((p) => p.id === id) : undefined;
  }
  /** Current use: people with access, records, stored bytes (record data and files), keys. */
  usage(app: string) {
    const db = this.store.tenant(app),
      count = (sql: string, ...args: string[]) => {
        try {
          return Number(db.prepare(sql).get(...args)?.n ?? 0);
        } catch {
          return 0; // A table that does not exist yet holds nothing.
        }
      };
    const control = (sql: string) => {
      try {
        return Number(this.store.control().prepare(sql).get(app)?.n ?? 0);
      } catch {
        return 0;
      }
    };
    return {
      users: control(
        'SELECT COUNT(*) AS n FROM memberships m JOIN users u ON u.id=m.user WHERE m.app=? AND u.studio_admin=0 AND u.enabled=1',
      ),
      records: count('SELECT COUNT(*) AS n FROM records WHERE app=?', app),
      storageBytes:
        count('SELECT COALESCE(SUM(length(payload)),0) AS n FROM records WHERE app=?', app) +
        count('SELECT COALESCE(SUM(size),0) AS n FROM attachments WHERE app=?', app),
      apiKeys: control('SELECT COUNT(*) AS n FROM api_keys WHERE app=? AND revoked_at IS NULL'),
      lastActivity:
        (db.prepare('SELECT MAX(at) AS at FROM audit WHERE app=?').get(app)?.at as string) || null,
    };
  }
  /** Refuses a change that would go over the workspace's plan. */
  check(app: string, kind: LimitKind, adding = 1) {
    const plan = this.planOf(app);
    if (!plan) return;
    const max = {
      users: plan.max_users,
      records: plan.max_records,
      storage: plan.max_storage_mb,
      apiKeys: plan.max_api_keys,
    }[kind];
    if (max === null || max === undefined) return;
    const use = this.usage(app),
      current =
        kind === 'storage'
          ? use.storageBytes / 1_000_000
          : kind === 'apiKeys'
            ? use.apiKeys
            : use[kind];
    assert(
      current + (kind === 'storage' ? adding / 1_000_000 : adding) <= max,
      `The ${plan.name} plan allows ${max.toLocaleString('en-IN')} ${limitText[kind]}. Ask your provider to change the plan.`,
      402,
    );
  }
  assertActive(app: string) {
    assert(
      this.setting(app)?.status !== 'paused',
      'This workspace is paused. Please contact your software provider.',
      423,
    );
  }
  /** The studio owner's view of every client workspace. */
  overview() {
    const plans = this.plans();
    const workspaces = this.store
      .apps()
      .filter((d) => !isPackEditor(d))
      .map((d) => {
        const s = this.setting(d.id);
        return {
          id: d.id,
          name: d.name,
          models: d.models.length,
          plan: s?.plan ?? null,
          status: s?.status ?? 'active',
          notes: s?.notes ?? '',
          usage: this.usage(d.id),
        };
      });
    return { plans, workspaces };
  }
}
