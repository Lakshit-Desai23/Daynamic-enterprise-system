import { createHash, randomUUID } from 'node:crypto';
import { mergeToSharedFile } from './tenant-files.ts';
import { DatabaseSync, backup } from 'node:sqlite';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Store } from './store.ts';
import type { Definition } from './types.ts';
import { assert } from './errors.ts';
import { calculateRecord, rollupOrder } from './rollups.ts';
import { validateDefinition } from './definition.ts';
const digest = (data: unknown) => createHash('sha256').update(JSON.stringify(data)).digest('hex');
export type MigrationInput = {
  definition: Definition;
  revision: number;
  defaults: Record<string, Record<string, unknown>>;
  allowRemoval: boolean;
  token?: string;
};
function prepare(store: Store, app: string, input: MigrationInput) {
  assert(input && typeof input === 'object', 'Migration input is required.');
  const old = store.definition(app),
    next = validateDefinition(input.definition);
  assert(
    next.id === app && old.revision === input.revision && next.revision === input.revision,
    'Definition changed. Reload the migration.',
    409,
  );
  const defaults = input.defaults || {};
  assert(typeof defaults === 'object' && !Array.isArray(defaults), 'Invalid defaults.');
  const changes: string[] = [],
    removals: string[] = [];
  for (const m of old.models) {
    const target = next.models.find((x) => x.id === m.id);
    if (!target) {
      removals.push(`Remove model ${m.name} and its records`);
      continue;
    }
    for (const f of m.fields) {
      const nf = target.fields.find((x) => x.id === f.id);
      if (!nf) removals.push(`Remove ${m.name}.${f.name}`);
      else
        assert(
          nf.type === f.type && nf.relation === f.relation,
          'Changing field types or relationship targets requires an explicit conversion migration; this wizard supports additions, defaults, and reviewed removals.',
        );
    }
  }
  for (const m of next.models) {
    const before = old.models.find((x) => x.id === m.id);
    if (!before) changes.push(`Add model ${m.name}`);
    for (const f of m.fields) {
      if (!before?.fields.some((x) => x.id === f.id)) changes.push(`Add ${m.name}.${f.name}`);
      if (defaults[m.id] && Object.hasOwn(defaults[m.id], f.id))
        changes.push(`Fill empty ${m.name}.${f.name}`);
    }
  }
  for (const [mid, values] of Object.entries(defaults)) {
    assert(
      next.models.some((m) => m.id === mid) &&
        values &&
        typeof values === 'object' &&
        !Array.isArray(values),
      'Defaults refer to an unknown model.',
    );
    assert(
      Object.keys(values).every((fid) =>
        next.models.find((m) => m.id === mid)!.fields.some((f) => f.id === fid),
      ),
      'Defaults refer to an unknown field.',
    );
  }
  assert(
    !removals.length || input.allowRemoval === true,
    'This migration removes data. Review the removal list and explicitly enable removals.',
  );
  const records = old.models.flatMap((m) => store.rawList(app, m.id));
  const token = digest({
    next,
    revision: input.revision,
    defaults,
    allowRemoval: !!input.allowRemoval,
    records: records.map((r) => [r.model, r.id, r.revision]),
  });
  return { old, next, defaults, changes, removals, records, token };
}
function transform(store: Store, p: ReturnType<typeof prepare>) {
  let updated = 0,
    removed = 0;
  const order = rollupOrder(p.next);
  for (const row of p.records.toSorted((a, b) => order.indexOf(a.model) - order.indexOf(b.model))) {
    const m = p.next.models.find((m) => m.id === row.model);
    if (!m) {
      store
        .tenant(p.old.id)
        .prepare('DELETE FROM records WHERE app=? AND model=? AND id=?')
        .run(p.old.id, row.model, row.id);
      removed++;
      continue;
    }
    let values = Object.fromEntries(
      Object.entries(row.values).filter(([key]) => m.fields.some((f) => f.id === key)),
    );
    for (const [field, value] of Object.entries(p.defaults[m.id] || {}))
      if (values[field] === undefined || values[field] === null || values[field] === '')
        values[field] = value;
    values = calculateRecord(store, p.next, m, values, row.id);
    if (JSON.stringify(values) !== JSON.stringify(row.values)) {
      store
        .tenant(p.old.id)
        .prepare(
          'UPDATE records SET payload=?,revision=revision+1,updated=? WHERE app=? AND model=? AND id=?',
        )
        .run(JSON.stringify(values), new Date().toISOString(), p.old.id, row.model, row.id);
      updated++;
    }
  }
  // Validate the complete projected dataset, including uniqueness and references, in its transaction.
  for (const m of p.next.models)
    for (const row of store.rawList(p.old.id, m.id)) store.validate(p.next, m, row.values, row.id);
  return { updated, removed };
}
export function previewMigration(store: Store, app: string, input: MigrationInput) {
  const p = prepare(store, app, input),
    db = store.tenant(app);
  // A rollback-only transaction: the projection is computed and then discarded.
  db.exec('BEGIN IMMEDIATE');
  try {
    const counts = transform(store, p);
    return {
      token: p.token,
      baseRevision: p.old.revision,
      nextRevision: p.old.revision + 1,
      changes: p.changes,
      removals: p.removals,
      ...counts,
    };
  } finally {
    db.exec('ROLLBACK');
  }
}
/**
 * Backs up one application's database, or the whole studio when no application is given. A split
 * studio is merged into one portable file, so a backup is always a single file.
 */
export async function databaseBackup(store: Store, directory: string, app?: string) {
  await mkdir(directory, { recursive: true });
  const filename = `forma-${app ? app + '-' : ''}${Date.now()}-${randomUUID().slice(0, 8)}.sqlite`;
  const target = join(directory, filename);
  if (app) await backup(store.tenant(app), target);
  else if (store.layout === 'separate')
    await mergeToSharedFile(
      store.control(),
      store.apps().map((d) => ({ id: d.id, db: store.tenant(d.id) })),
      target,
    );
  else await backup(store.db, target);
  // The copy can come out in WAL mode with its newest pages in a -wal file beside it. Fold them in
  // and switch to a plain journal, so the single .sqlite file is the whole backup.
  const copy = new DatabaseSync(target);
  try {
    copy.exec('PRAGMA journal_mode=DELETE');
  } finally {
    copy.close();
  }
  return { filename, target };
}
export async function applyMigration(
  store: Store,
  app: string,
  input: MigrationInput,
  actor: string,
  directory: string,
) {
  const planned = previewMigration(store, app, input);
  assert(
    input.token === planned.token,
    'Migration preview expired. Preview again before applying.',
    409,
  );
  const saved = await databaseBackup(store, directory, app);
  return store.transaction(() => {
    const p = prepare(store, app, input);
    assert(
      input.token === p.token,
      'Data changed while the backup ran. Preview the migration again.',
      409,
    );
    const counts = transform(store, p);
    p.next.revision = p.old.revision + 1;
    store
      .tenant(app)
      .prepare('UPDATE apps SET definition=? WHERE id=?')
      .run(JSON.stringify(p.next), app);
    store.version(p.next, actor);
    store.audit(app, actor, 'migration.applied', null, null, {
      revision: p.next.revision,
      backup: saved.filename,
      changes: p.changes,
      removals: p.removals,
      ...counts,
    });
    return { definition: p.next, backup: saved.filename, ...counts };
  });
}
export function saveRelease(
  store: Store,
  app: string,
  revision: number,
  models: string[],
  archive: Buffer,
  actor: string,
) {
  const id = randomUUID(),
    hash = createHash('sha256').update(archive).digest('hex'),
    at = new Date().toISOString();
  store
    .tenant(app)
    .prepare('INSERT INTO releases VALUES (?,?,?,?,?,?,?,?)')
    .run(id, app, revision, JSON.stringify(models), hash, archive, actor, at);
  return { id, revision, models, hash, at };
}
export function releases(store: Store, app: string) {
  return store
    .tenant(app)
    .prepare(
      'SELECT id,revision,models,hash,actor,at FROM releases WHERE app=? ORDER BY at DESC LIMIT 50',
    )
    .all(app)
    .map((r) => ({ ...(r as ReleaseRow), models: JSON.parse(r.models as string) as string[] }));
}

export type ReleaseRow = {
  id: string;
  revision: number;
  models: string;
  hash: string;
  actor: string;
  at: string;
};
