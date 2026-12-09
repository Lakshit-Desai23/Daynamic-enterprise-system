import { randomUUID, createHash } from 'node:crypto';
import type { Store } from './store.ts';
import type { Definition, Condition, ValueMapping } from './types.ts';
import type { Principal } from './auth.ts';
import { actorId, roleOf } from './auth.ts';
import { assert } from './errors.ts';
import { matches } from './predicates.ts';
import { body, json } from './http.ts';
import { queryRecords, rangeDates, groupLabel } from './data-tools.ts';
import { documentData } from './documents.ts';
import type { IncomingMessage, ServerResponse } from 'node:http';
const imageTypes = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
/** Recognises raster images by their first bytes; SVG and everything else stay plain files. */
export function sniffImage(content: Buffer) {
  const starts = (...bytes: number[]) => bytes.every((b, i) => content[i] === b);
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'image/png';
  if (starts(0xff, 0xd8, 0xff)) return 'image/jpeg';
  if (starts(0x47, 0x49, 0x46, 0x38)) return 'image/gif';
  if (starts(0x52, 0x49, 0x46, 0x46) && content.subarray(8, 12).toString('latin1') === 'WEBP')
    return 'image/webp';
  return 'application/octet-stream';
}
export function setupExperience(store: Store) {
  store.addTenantSchema(`
  CREATE TABLE IF NOT EXISTS local_action_runs(app TEXT NOT NULL,actor TEXT NOT NULL,key TEXT NOT NULL,fingerprint TEXT NOT NULL,result TEXT NOT NULL,PRIMARY KEY(app,actor,key));
  CREATE TABLE IF NOT EXISTS onboarding_progress(app TEXT NOT NULL,user TEXT NOT NULL,step TEXT NOT NULL,done INTEGER NOT NULL,PRIMARY KEY(app,user,step));
  CREATE TABLE IF NOT EXISTS app_profiles(app TEXT PRIMARY KEY,profile TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS attachments(id TEXT PRIMARY KEY,app TEXT NOT NULL,model TEXT NOT NULL,record TEXT NOT NULL,name TEXT NOT NULL,mime TEXT NOT NULL,size INTEGER NOT NULL,hash TEXT NOT NULL,content BLOB NOT NULL,actor TEXT NOT NULL,at TEXT NOT NULL,UNIQUE(app,model,record,name,hash),FOREIGN KEY(app,model,record) REFERENCES records(app,model,id) ON DELETE CASCADE);`);
}
function readable(d: Definition, actor: string | Principal, id: string) {
  return !!d.roles
    .find((r) => r.id === roleOf(actor))
    ?.permissions.some((p) => p.model === id && p.read);
}
export function globalSearch(store: Store, d: Definition, actor: string | Principal, q: string) {
  assert(
    typeof q === 'string' && q.trim().length >= 2 && q.length <= 100,
    'Search needs 2–100 characters.',
  );
  const results: any[] = [];
  let total = 0;
  for (const m of d.models.filter((m) => m.enabled && readable(d, actor, m.id))) {
    const page = queryRecords(
      store,
      d.id,
      m.id,
      actor,
      new URLSearchParams({ search: q, size: '5' }),
    );
    total += page.total;
    for (const row of page.rows)
      if (results.length < 30)
        results.push({
          model: m.id,
          modelName: m.name,
          id: row.id,
          label: String(row.values[m.fields[0].id] ?? row.id),
        });
  }
  return { results, total };
}
function filteredWhere(
  store: Store,
  d: Definition,
  model: string,
  actor: string | Principal,
  c?: Condition,
) {
  const scope = store.scopeSql(d, model, actor);
  let sql = 'app=? AND model=?' + scope.sql;
  const args: any[] = [d.id, model, ...scope.args];
  if (c) {
    const m = d.models.find((m) => m.id === model)!,
      f = m.fields.find((f) => f.id === c.field)!;
    const expression = 'json_extract(payload,?)',
      value =
        f.type === 'boolean' && ['true', 'false'].includes(c.value)
          ? Number(c.value === 'true')
          : c.value;
    if (c.operator === 'not_empty') {
      sql += ` AND ${expression} IS NOT NULL AND CAST(${expression} AS TEXT)!=''`;
      args.push('$.' + c.field, '$.' + c.field);
    } else if (['eq', 'neq'].includes(c.operator)) {
      sql += ` AND ${c.operator === 'neq' ? 'COALESCE(CAST(' + expression + " AS TEXT),'')" : 'CAST(' + expression + ' AS TEXT)'} ${c.operator === 'eq' ? '=' : '!='} ?`;
      args.push('$.' + c.field, String(value));
    } else {
      sql += ` AND ${expression} ${{ gt: '>', gte: '>=', lt: '<', lte: '<=' }[c.operator as 'gt' | 'gte' | 'lt' | 'lte']} ?`;
      args.push('$.' + c.field, Number(value));
    }
  }
  return { sql, args };
}
export function pageData(store: Store, d: Definition, actor: string | Principal, id: string) {
  const page = d.pages?.find((p) => p.id === id);
  assert(page && page.roles.includes(roleOf(actor)), 'Page is not available to this role.', 403);
  return pageWithData(store, d, actor, page);
}
/** A page with each widget's figures or rows, as the person's access allows. */
export function pageWithData(
  store: Store,
  d: Definition,
  actor: string | Principal,
  page: NonNullable<Definition['pages']>[number],
) {
  const now = new Date();
  return {
    ...page,
    widgets: page.widgets
      // A widget built on a form the role cannot read, or a field hidden from it, is left out.
      .filter((w) => {
        if (w.kind === 'text') return true;
        if (w.kind === 'button')
          return w.action!.type === 'page'
            ? !!d.pages?.find((p) => p.id === w.action!.page)?.roles.includes(roleOf(actor))
            : readable(d, actor, w.action!.model!);
        if (!readable(d, actor, w.model!)) return false;
        const hidden = store.fieldRules(d, w.model!, actor).hidden;
        return ![
          w.field,
          w.group,
          w.filter?.field,
          w.dateField,
          w.sort?.field,
          d.models.find((m) => m.id === w.model)?.fields[0]?.id,
        ].some((id) => id && hidden.has(id));
      })
      .map((w) => {
        if (w.kind === 'text' || w.kind === 'button') return w;
        const m = d.models.find((m) => m.id === w.model)!,
          hidden = store.fieldRules(d, m.id, actor).hidden;
        let { sql, args } = filteredWhere(store, d, w.model!, actor, w.filter);
        const span = w.dateField && w.range ? rangeDates(w.range, now) : null;
        if (span) {
          sql += ' AND json_extract(payload,?)>=? AND json_extract(payload,?)<?';
          args = [...args, '$.' + w.dateField, span[0], '$.' + w.dateField, span[1]];
        }
        if (w.kind === 'list' || w.kind === 'table') {
          const columns = (
              w.columns ||
              (m.screen?.visible?.length ? m.screen.visible : m.fields.map((f) => f.id)).slice(
                0,
                w.kind === 'list' ? 1 : 4,
              )
            ).filter((id) => !hidden.has(id)),
            order = w.sort
              ? `json_extract(payload,?) ${w.sort.direction === 'desc' ? 'DESC' : 'ASC'},created DESC`
              : 'created DESC',
            rows = store
              .tenant(d.id)
              .prepare(`SELECT * FROM records WHERE ${sql} ORDER BY ${order},id LIMIT ?`)
              .all(...args, ...(w.sort ? ['$.' + w.sort.field] : []), w.limit || 5)
              .map((r) => store.redact(d, m.id, actor, store.decode(r)));
          // Related records and team members are shown by name.
          const names = new Map<string, string>();
          for (const c of columns) {
            const f = m.fields.find((f) => f.id === c)!,
              ids = [...new Set(rows.map((r) => r.values[c]).filter((v) => typeof v === 'string'))];
            if (!ids.length) continue;
            if (f.type === 'user')
              for (const u of store
                .control()
                .prepare(`SELECT id,name FROM users WHERE id IN (${ids.map(() => '?').join(',')})`)
                .all(...ids) as any[])
                names.set(c + ':' + u.id, String(u.name));
            if (f.type === 'relation' && readable(d, actor, f.relation!)) {
              const target = d.models.find((x) => x.id === f.relation)!;
              for (const r of store
                .tenant(d.id)
                .prepare(
                  `SELECT id,json_extract(payload,?) AS label FROM records WHERE app=? AND model=? AND id IN (${ids.map(() => '?').join(',')})`,
                )
                .all('$.' + target.fields[0].id, d.id, target.id, ...ids) as any[])
                names.set(c + ':' + r.id, String(r.label ?? r.id));
            }
          }
          return {
            ...w,
            columns,
            rows: rows.map((row) => ({
              id: row.id,
              label: String(row.values[m.fields[0].id] ?? row.id),
              values: Object.fromEntries(
                columns.map((c) => [
                  c,
                  names.get(c + ':' + row.values[c]) ?? row.values[c] ?? null,
                ]),
              ),
            })),
          };
        }
        const metric = w.metric || 'count',
          aggregate = metric === 'count' ? 'COUNT(*)' : metric.toUpperCase() + '(v)',
          valueArg = metric === 'count' ? [] : ['$.' + w.field],
          source = `SELECT json_extract(payload,?) AS g,${metric === 'count' ? 'NULL' : 'json_extract(payload,?)'} AS v FROM records WHERE ${sql}`;
        if (w.kind === 'metric')
          return {
            ...w,
            value:
              store
                .tenant(d.id)
                .prepare(`SELECT ${aggregate} AS value FROM (${source})`)
                .get(null, ...valueArg, ...args)!.value ?? 0,
          };
        return {
          ...w,
          rows: store
            .tenant(d.id)
            .prepare(
              `SELECT ${groupLabel(w.period || '')} AS label,${aggregate} AS value,COUNT(*) AS records FROM (${source}) GROUP BY label ORDER BY ${w.period ? 'label' : 'value DESC,label'} LIMIT 100`,
            )
            .all('$.' + w.group, ...valueArg, ...args),
        };
      }),
  };
}
const mapValues = (values: ValueMapping[], row: any, target: any = row) =>
  Object.fromEntries(
    values.map((v) => {
      let value =
        v.source === '$record'
          ? row.id
          : v.source === '$today'
            ? new Date().toISOString().slice(0, 10)
            : v.source
              ? (row.values[v.source] ?? null)
              : v.value;
      if (v.operation && v.operation !== 'set') {
        const before = target.values[v.field];
        assert(
          typeof before === 'number' && typeof value === 'number' && Number.isFinite(value),
          'Arithmetic actions need numeric source and target values.',
          422,
        );
        value = v.operation === 'add' ? before + value : before - value;
      }
      return [v.field, value];
    }),
  );
export function runRecordAction(
  store: Store,
  d: Definition,
  model: string,
  record: string,
  actor: string | Principal,
  input: any,
  automatic = false,
) {
  return store.transaction(() => {
    const action = d.recordActions?.find((a) => a.id === input.action && a.model === model);
    assert(
      action && action.roles.includes(roleOf(actor)),
      'Action is not available to this role.',
      403,
    );
    assert(
      automatic
        ? action.trigger && action.trigger !== 'manual'
        : !action.trigger || action.trigger === 'manual',
      'This action is configured for a different trigger.',
      403,
    );
    store.read(d.id, model, record, actor);
    assert(
      typeof input.key === 'string' &&
        /^[a-zA-Z0-9_-]{8,100}$/.test(input.key) &&
        Number.isInteger(input.revision),
      'A request key and record revision are required.',
    );
    for (const step of action.steps)
      store.authorize(
        d,
        step.type === 'update' ? model : step.model,
        actor,
        step.type === 'create' ? 'create' : 'update',
      );
    const fingerprint = createHash('sha256')
        .update(
          JSON.stringify({
            action: action.id,
            model,
            record,
            revision: input.revision,
            definition: d.revision,
          }),
        )
        .digest('hex'),
      previous = store
        .tenant(d.id)
        .prepare('SELECT * FROM local_action_runs WHERE app=? AND actor=? AND key=?')
        .get(d.id, actorId(actor), input.key);
    if (previous) {
      assert(
        previous.fingerprint === fingerprint,
        'This request key was already used for a different action.',
        409,
      );
      return JSON.parse(previous.result as string);
    }
    const { hidden } = store.fieldRules(d, model, actor);
    assert(
      !action.steps.some((step) => step.values.some((v) => v.source && hidden.has(v.source))),
      'This button copies a field your role cannot see.',
      403,
    );
    let source = store.get(d.id, model, record);
    assert(
      source.revision === input.revision,
      'Record changed. Reopen it before running the action.',
      409,
    );
    if (action.condition)
      assert(
        matches(action.condition, source.values[action.condition.field]),
        'Action condition was not met.',
        422,
      );
    const internal: Principal =
      typeof actor === 'string'
        ? { role: actor, userId: actor, automation: true, origin: input.key }
        : { ...actor, automation: true, origin: input.key };
    const created: any[] = [];
    for (const step of action.steps) {
      source = store.get(d.id, model, record);
      const target =
          step.type === 'update_related'
            ? store.get(d.id, step.model, String(source.values[step.relation] || ''))
            : source,
        values = mapValues(step.values, source, target);
      if (step.type === 'update')
        store.update(d.id, model, record, values, source.revision, internal);
      else if (step.type === 'update_related')
        store.update(d.id, step.model, target.id, values, target.revision, internal);
      else {
        values[step.relation] = record;
        const row = store.create(d.id, step.model, values, internal);
        created.push({ model: step.model, id: row.id });
      }
    }
    const result = {
      record: store.redact(d, model, actor, store.get(d.id, model, record)),
      created,
    };
    store
      .tenant(d.id)
      .prepare('INSERT INTO local_action_runs VALUES (?,?,?,?,?)')
      .run(d.id, actorId(actor), input.key, fingerprint, JSON.stringify(result));
    store.audit(d.id, actor, 'action.executed', model, record, { action: action.id, created });
    return result;
  });
}
export async function experienceApi(
  store: Store,
  d: Definition,
  actor: Principal,
  resource: string,
  model: string | undefined,
  id: string | undefined,
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
) {
  if (
    !['search', 'pages', 'record-actions', 'onboarding', 'files', 'documents', 'people'].includes(
      resource,
    )
  )
    return false;
  if (resource === 'people') {
    assert(req.method === 'GET', 'Method not allowed.', 405);
    json(
      res,
      store
        .control()
        .prepare(
          'SELECT u.id,u.name FROM users u JOIN memberships m ON m.user=u.id WHERE m.app=? AND u.enabled=1 ORDER BY u.name',
        )
        .all(d.id),
    );
    return true;
  }
  if (resource === 'documents') {
    assert(req.method === 'GET' && model && id, 'Choose a record to print.');
    json(res, documentData(store, d, actor, model, id, url.searchParams.get('template') || ''));
    return true;
  }
  if (resource === 'search') {
    assert(req.method === 'GET', 'Method not allowed.', 405);
    json(res, globalSearch(store, d, actor, url.searchParams.get('q') || ''));
    return true;
  }
  if (resource === 'pages') {
    assert(req.method === 'GET' && model, 'Choose a page.');
    json(res, pageData(store, d, actor, model));
    return true;
  }
  if (resource === 'record-actions') {
    assert(req.method === 'POST' && model && id, 'Choose a record action.');
    json(res, runRecordAction(store, d, model, id, actor, await body(req)));
    return true;
  }
  if (resource === 'onboarding') {
    if (req.method === 'GET') {
      const profile = store
        .tenant(d.id)
        .prepare('SELECT profile FROM app_profiles WHERE app=?')
        .get(d.id);
      json(res, {
        profile: profile ? JSON.parse(profile.profile as string) : {},
        completed: store
          .tenant(d.id)
          .prepare('SELECT step FROM onboarding_progress WHERE app=? AND user=? AND done=1')
          .all(d.id, actor.userId)
          .map((r) => r.step),
      });
    } else {
      assert(req.method === 'POST', 'Method not allowed.', 405);
      const input = await body(req);
      if (input.profile) {
        assert(actor.role === 'admin', 'Administrator access required.', 403);
        const profile = input.profile;
        assert(
          profile &&
            typeof profile === 'object' &&
            !Array.isArray(profile) &&
            Object.keys(profile).every((k) =>
              ['company', 'address', 'email', 'currency', 'timezone'].includes(k),
            ) &&
            Object.values(profile).every((v) => typeof v === 'string' && v.length <= 500),
          'Invalid company profile.',
        );
        store
          .tenant(d.id)
          .prepare(
            'INSERT INTO app_profiles VALUES (?,?) ON CONFLICT(app) DO UPDATE SET profile=excluded.profile',
          )
          .run(d.id, JSON.stringify(profile));
        store.audit(d.id, actor, 'profile.updated', null, null, {});
      } else {
        assert(
          d.onboarding?.steps.some(
            (s) => s.id === input.step && (!s.model || readable(d, actor, s.model)),
          ) && typeof input.done === 'boolean',
          'Choose an available onboarding step.',
        );
        store
          .tenant(d.id)
          .prepare(
            'INSERT INTO onboarding_progress VALUES (?,?,?,?) ON CONFLICT(app,user,step) DO UPDATE SET done=excluded.done',
          )
          .run(d.id, actor.userId, input.step, Number(input.done));
      }
      json(res, { ok: true });
    }
    return true;
  }
  assert(model && id, 'Choose an attachment record.');
  store.read(d.id, model, id, actor);
  // Files held in fields hidden from the role are neither listed nor downloadable.
  const hiddenFiles = new Set(
    [...store.fieldRules(d, model, actor).hidden].map((f) => store.get(d.id, model, id).values[f]),
  );
  assert(
    d.models.find((m) => m.id === model)?.attachments ||
      d.models
        .find((m) => m.id === model)
        ?.fields.some((f) => ['file', 'image', 'signature'].includes(f.type)),
    'Attachments are not enabled for this form.',
    404,
  );
  if (req.method === 'GET') {
    const download = url.searchParams.get('download');
    if (!download) {
      json(
        res,
        store
          .tenant(d.id)
          .prepare(
            'SELECT id,name,mime,size,at FROM attachments WHERE app=? AND model=? AND record=? ORDER BY at',
          )
          .all(d.id, model, id)
          .filter((file) => !hiddenFiles.has(file.id)),
      );
      return true;
    }
    const file = store
      .tenant(d.id)
      .prepare('SELECT * FROM attachments WHERE app=? AND model=? AND record=? AND id=?')
      .get(d.id, model, id, download);
    assert(file && !hiddenFiles.has(file.id), 'File not found.', 404);
    // Only sniffed raster images are shown inline, in a sandbox; everything else downloads.
    if (url.searchParams.get('inline') === '1' && imageTypes.includes(String(file.mime))) {
      res.writeHead(200, {
        'Content-Type': String(file.mime),
        'Content-Disposition': 'inline',
        'Cache-Control': 'private, max-age=300',
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; sandbox",
      });
      res.end(Buffer.from(file.content as Uint8Array));
      return true;
    }
    res.writeHead(200, {
      'Content-Type': 'application/octet-stream',
      'Content-Disposition': `attachment; filename="attachment"; filename*=UTF-8''${encodeURIComponent(String(file.name))}`,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(Buffer.from(file.content as Uint8Array));
    return true;
  }
  store.authorize(d, model, actor, 'update');
  const input = await body(req);
  if (req.method === 'DELETE') {
    assert(typeof input.file === 'string', 'Choose a file.');
    const file = store
      .tenant(d.id)
      .prepare('SELECT id FROM attachments WHERE app=? AND model=? AND record=? AND id=?')
      .get(d.id, model, id, input.file);
    assert(file, 'File not found.', 404);
    const row = store.get(d.id, model, id),
      usedBy = d.models
        .find((m) => m.id === model)!
        .fields.find(
          (f) => ['file', 'image', 'signature'].includes(f.type) && row.values[f.id] === input.file,
        );
    assert(!usedBy, `This file is used in the ${usedBy?.name} field. Clear the field first.`, 409);
    store.transaction(() => {
      store.tenant(d.id).prepare('DELETE FROM attachments WHERE id=?').run(input.file);
      store.audit(d.id, actor, 'file.deleted', model, id, { file: input.file });
    });
    json(res, { ok: true });
    return true;
  }
  assert(req.method === 'POST', 'Method not allowed.', 405);
  assert(
    typeof input.name === 'string' &&
      input.name.length > 0 &&
      input.name.length <= 200 &&
      !/[\x00-\x1f\/\\]/.test(input.name) &&
      typeof input.content === 'string' &&
      input.content.length <= 700000 &&
      /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(input.content),
    'Choose a valid file of at most 500 KB.',
  );
  const content = Buffer.from(input.content, 'base64');
  assert(content.length > 0 && content.length <= 500000, 'Maximum attachment size is 500 KB.');
  store.checkLimit?.(d.id, 'storage', content.length);
  const hash = createHash('sha256').update(content).digest('hex');
  const file = store.transaction(() => {
    const existing = store
      .tenant(d.id)
      .prepare(
        'SELECT id,name,size FROM attachments WHERE app=? AND model=? AND record=? AND name=? AND hash=?',
      )
      .get(d.id, model, id, input.name, hash);
    if (existing) return existing;
    const used = Number(
      store
        .tenant(d.id)
        .prepare('SELECT COALESCE(SUM(size),0) AS size FROM attachments WHERE app=?')
        .get(d.id)!.size,
    );
    assert(
      used + content.length <= 25000000,
      'This app has reached its 25 MB attachment limit.',
      413,
    );
    const fileId = randomUUID();
    store
      .tenant(d.id)
      .prepare('INSERT INTO attachments VALUES (?,?,?,?,?,?,?,?,?,?,?)')
      .run(
        fileId,
        d.id,
        model,
        id,
        input.name,
        sniffImage(content),
        content.length,
        hash,
        content,
        actor.userId,
        new Date().toISOString(),
      );
    store.audit(d.id, actor, 'file.uploaded', model, id, {
      file: fileId,
      name: input.name,
      size: content.length,
    });
    return { id: fileId, name: input.name, size: content.length };
  });
  json(res, file, 201);
  return true;
}

export function installLocalTriggers(store: Store) {
  const previous = store.onEvent;
  store.onEvent = (app, model, row, event, actor) => {
    // Record buttons never run on deletion: the record is gone.
    if ((typeof actor !== 'string' && actor.automation) || event === 'deleted') {
      previous?.(app, model, row, event, actor);
      return;
    }
    const d = store.definition(app);
    for (const a of d.recordActions || []) {
      const current = store.get(app, model, row.id);
      if (
        a.model !== model ||
        a.trigger !== event ||
        !a.roles.includes(roleOf(actor)) ||
        (a.condition && !matches(a.condition, current.values[a.condition.field]))
      )
        continue;
      const key =
        'event_' +
        createHash('sha256')
          .update([app, a.id, row.id, row.revision, event].join(':'))
          .digest('hex');
      runRecordAction(
        store,
        d,
        model,
        row.id,
        actor,
        { action: a.id, key, revision: current.revision },
        true,
      );
    }
    previous?.(app, model, store.get(app, model, row.id), event, actor);
  };
}
