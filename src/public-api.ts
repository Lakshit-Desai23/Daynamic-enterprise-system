// Public REST API for client workspaces: API keys, /api/v1 record endpoints, an OpenAPI
// description and signed outgoing webhooks. Keys and webhook secrets never leave this computer
// except in the request headers they are meant for.
import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Store } from './store.ts';
import type { Principal } from './auth.ts';
import type { Definition, Field, RecordRow } from './types.ts';
import { assert } from './errors.ts';
import { body, json } from './http.ts';
import { queryRecords } from './data-tools.ts';
import { transition } from './workflow.ts';

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');
const token = (prefix: string) => prefix + randomBytes(24).toString('base64url');
export const webhookEvents = [
  'record.created',
  'record.updated',
  'record.deleted',
  'record.transition',
];
const retryDelays = [30, 120, 600, 1800, 7200, 21600].map((s) => s * 1000);

export type ApiKeyRow = {
  id: string;
  app: string;
  name: string;
  role: string;
  prefix: string;
  created_by: string;
  created_at: string;
  last_used: string | null;
  revoked_at: string | null;
};

export function setupPublicApi(store: Store) {
  store.addControlSchema(`CREATE TABLE IF NOT EXISTS api_keys (id TEXT PRIMARY KEY,app TEXT NOT NULL,name TEXT NOT NULL,role TEXT NOT NULL,prefix TEXT NOT NULL,hash TEXT NOT NULL UNIQUE,created_by TEXT NOT NULL,created_at TEXT NOT NULL,last_used TEXT,revoked_at TEXT);
    CREATE INDEX IF NOT EXISTS api_keys_app ON api_keys(app);`);
  store.addTenantSchema(`CREATE TABLE IF NOT EXISTS webhooks (id TEXT PRIMARY KEY,app TEXT NOT NULL,name TEXT NOT NULL,url TEXT NOT NULL,model TEXT,events TEXT NOT NULL,role TEXT NOT NULL,secret TEXT NOT NULL,enabled INTEGER NOT NULL,created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS webhook_deliveries (id TEXT PRIMARY KEY,app TEXT NOT NULL,hook TEXT NOT NULL,event TEXT NOT NULL,payload TEXT NOT NULL,status TEXT NOT NULL,attempts INTEGER NOT NULL DEFAULT 0,next_at INTEGER NOT NULL,response INTEGER,error TEXT,created_at TEXT NOT NULL,updated_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS webhook_deliveries_due ON webhook_deliveries(status,next_at);`);
}

/** API keys belong to one client workspace and act with one of its roles. */
export class ApiKeys {
  private store: Store;
  private hits = new Map<string, { start: number; count: number }>();
  limit: number;
  constructor(store: Store, limitPerMinute = 600) {
    this.store = store;
    this.limit = limitPerMinute;
  }
  create(app: string, name: string, role: string, actor: string) {
    const d = this.store.definition(app);
    this.store.checkLimit?.(app, 'apiKeys');
    assert(
      typeof name === 'string' && name.trim().length > 0 && name.length <= 80,
      'Name the key, such as "Website form".',
    );
    assert(
      d.roles.some((r) => r.id === role),
      'Choose a role for the key.',
    );
    const key = token('fk_live_'),
      id = randomUUID(),
      prefix = key.slice(0, 16);
    this.store
      .control()
      .prepare('INSERT INTO api_keys VALUES (?,?,?,?,?,?,?,?,NULL,NULL)')
      .run(id, app, name.trim(), role, prefix, sha256(key), actor, new Date().toISOString());
    this.store.audit(app, actor, 'api_key.created', null, null, { key: id, role, prefix });
    // The full key is returned once; only its hash is stored.
    return { id, key, prefix, name: name.trim(), role };
  }
  list(app: string) {
    return this.store
      .control()
      .prepare(
        'SELECT id,app,name,role,prefix,created_by,created_at,last_used,revoked_at FROM api_keys WHERE app=? ORDER BY created_at DESC',
      )
      .all(app) as ApiKeyRow[];
  }
  revoke(app: string, id: string, actor: string) {
    const result = this.store
      .control()
      .prepare('UPDATE api_keys SET revoked_at=? WHERE app=? AND id=? AND revoked_at IS NULL')
      .run(new Date().toISOString(), app, id);
    assert(Number(result.changes) > 0, 'Key not found or already revoked.', 404);
    this.store.audit(app, actor, 'api_key.revoked', null, null, { key: id });
  }
  /** The workspace and principal of a bearer key, or a 401. Counts the request for the limit. */
  authenticate(req: IncomingMessage): { app: string; principal: Principal; key: string } {
    const header = String(req.headers.authorization || ''),
      match = /^Bearer (fk_live_[A-Za-z0-9_-]{32})$/.exec(header);
    assert(match, 'Send an API key: Authorization: Bearer fk_live_…', 401);
    const row = this.store
      .control()
      .prepare('SELECT * FROM api_keys WHERE hash=? AND revoked_at IS NULL')
      .get(sha256(match[1])) as (ApiKeyRow & { hash: string }) | undefined;
    assert(row, 'This API key is not valid or was revoked.', 401);
    const d = this.store.definition(row.app);
    assert(
      d.roles.some((r) => r.id === row.role),
      'The role of this API key no longer exists.',
      403,
    );
    const now = Date.now(),
      hit = this.hits.get(row.id);
    if (!hit || now - hit.start >= 60_000) this.hits.set(row.id, { start: now, count: 1 });
    else {
      hit.count++;
      assert(hit.count <= this.limit, `Too many requests: at most ${this.limit} a minute.`, 429);
    }
    // Last use is written at most once a minute per key.
    if (!row.last_used || now - Date.parse(row.last_used) > 60_000)
      this.store
        .control()
        .prepare('UPDATE api_keys SET last_used=? WHERE id=?')
        .run(new Date(now).toISOString(), row.id);
    return {
      app: row.app,
      key: row.id,
      principal: { role: row.role, userId: 'api-key:' + row.id },
    };
  }
}

const schemaFor = (f: Field): Record<string, unknown> => {
  const base: Record<string, unknown> = { description: f.name };
  switch (f.type) {
    case 'number':
      return { ...base, type: 'number' };
    case 'currency':
      return { ...base, type: 'number', multipleOf: 0.01 };
    case 'boolean':
      return { ...base, type: 'boolean' };
    case 'date':
      return { ...base, type: 'string', format: 'date' };
    case 'datetime':
      return { ...base, type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}$' };
    case 'time':
      return { ...base, type: 'string', pattern: '^\\d{2}:\\d{2}$' };
    case 'email':
      return { ...base, type: 'string', format: 'email' };
    case 'url':
      return { ...base, type: 'string', format: 'uri' };
    case 'select':
      return { ...base, type: 'string', enum: f.options };
    case 'multiselect':
      return { ...base, type: 'array', items: { type: 'string', enum: f.options } };
    case 'relation':
      return { ...base, type: 'string', description: `${f.name}: id of a ${f.relation} record` };
    case 'location':
      return { ...base, type: 'string', pattern: '^-?\\d+(\\.\\d+)?,-?\\d+(\\.\\d+)?$' };
    default:
      return { ...base, type: 'string' };
  }
};

/** OpenAPI 3 description of what one role may do in a workspace. */
export function openApi(store: Store, d: Definition, role: string) {
  const r = d.roles.find((x) => x.id === role);
  assert(r, 'Unknown role.', 404);
  const principal: Principal = { role, userId: 'openapi' };
  const paths: Record<string, unknown> = {},
    schemas: Record<string, unknown> = {};
  const error = { $ref: '#/components/responses/Error' };
  for (const m of d.models.filter((m) => m.enabled)) {
    const p = r.permissions.find((p) => p.model === m.id);
    if (!p?.read) continue;
    const { hidden, locked } = store.fieldRules(d, m.id, principal);
    const fields = m.fields.filter((f) => !hidden.has(f.id)),
      writable = fields.filter(
        (f) =>
          !locked.has(f.id) &&
          !f.formula &&
          !f.rollup &&
          !['file', 'image', 'signature'].includes(f.type),
      );
    schemas[m.id] = {
      type: 'object',
      description: m.name,
      properties: {
        id: { type: 'string' },
        revision: { type: 'integer' },
        createdAt: { type: 'string', format: 'date-time' },
        updatedAt: { type: 'string', format: 'date-time' },
        values: {
          type: 'object',
          properties: Object.fromEntries(fields.map((f) => [f.id, schemaFor(f)])),
        },
      },
    };
    schemas[m.id + '_input'] = {
      type: 'object',
      properties: Object.fromEntries(writable.map((f) => [f.id, schemaFor(f)])),
      required: writable.filter((f) => f.required && f.defaultValue === undefined).map((f) => f.id),
    };
    const ref = { $ref: `#/components/schemas/${m.id}` },
      one = { description: 'The record', content: { 'application/json': { schema: ref } } },
      tag = [m.name];
    paths[`/records/${m.id}`] = {
      get: {
        tags: tag,
        summary: `List ${m.name}`,
        parameters: [
          { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1 } },
          { name: 'size', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 200 } },
          { name: 'search', in: 'query', schema: { type: 'string' } },
          { name: 'sort', in: 'query', schema: { type: 'string', enum: fields.map((f) => f.id) } },
          { name: 'direction', in: 'query', schema: { type: 'string', enum: ['asc', 'desc'] } },
          { name: 'filterField', in: 'query', schema: { type: 'string' } },
          { name: 'filterValue', in: 'query', schema: { type: 'string' } },
        ],
        responses: {
          200: {
            description: 'A page of records',
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  properties: {
                    rows: { type: 'array', items: ref },
                    total: { type: 'integer' },
                    page: { type: 'integer' },
                    pages: { type: 'integer' },
                  },
                },
              },
            },
          },
          default: error,
        },
      },
      ...(p.create
        ? {
            post: {
              tags: tag,
              summary: `Create a ${m.name} record`,
              requestBody: {
                required: true,
                content: {
                  'application/json': {
                    schema: {
                      type: 'object',
                      required: ['values'],
                      properties: { values: { $ref: `#/components/schemas/${m.id}_input` } },
                    },
                  },
                },
              },
              responses: { 201: one, default: error },
            },
          }
        : {}),
    };
    const revision = {
      type: 'object',
      required: ['revision'],
      properties: { revision: { type: 'integer', description: 'The revision you last read' } },
    };
    paths[`/records/${m.id}/{id}`] = {
      parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
      get: {
        tags: tag,
        summary: `Read a ${m.name} record`,
        responses: { 200: one, default: error },
      },
      ...(p.update
        ? {
            patch: {
              tags: tag,
              summary: `Change a ${m.name} record`,
              description: 'Send only the fields to change, with the revision you last read.',
              requestBody: {
                required: true,
                content: {
                  'application/json': {
                    schema: {
                      allOf: [
                        revision,
                        {
                          type: 'object',
                          properties: { values: { $ref: `#/components/schemas/${m.id}_input` } },
                        },
                      ],
                    },
                  },
                },
              },
              responses: { 200: one, default: error },
            },
          }
        : {}),
      ...(p.delete
        ? {
            delete: {
              tags: tag,
              summary: `Delete a ${m.name} record`,
              requestBody: {
                required: true,
                content: { 'application/json': { schema: revision } },
              },
              responses: { 200: { description: 'Deleted' }, default: error },
            },
          }
        : {}),
    };
    const flows = d.workflows.filter(
      (w) => w.enabled && w.model === m.id && w.transitions.some((t) => t.roles.includes(role)),
    );
    if (flows.length)
      paths[`/records/${m.id}/{id}/transition`] = {
        parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }],
        post: {
          tags: tag,
          summary: `Run a workflow step on a ${m.name} record`,
          description: flows
            .flatMap((w) =>
              w.transitions
                .filter((t) => t.roles.includes(role))
                .map((t) => `${w.id} / ${t.id}: ${t.name} (${t.from} → ${t.to})`),
            )
            .join('\n'),
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['workflow', 'transition', 'revision'],
                  properties: {
                    workflow: { type: 'string', enum: flows.map((w) => w.id) },
                    transition: { type: 'string' },
                    revision: { type: 'integer' },
                  },
                },
              },
            },
          },
          responses: { 200: one, default: error },
        },
      };
  }
  return {
    openapi: '3.0.3',
    info: {
      title: `${d.name} API`,
      version: String(d.revision),
      description: `Records of ${d.name} as the role ${r.name} sees them. Send an API key as a bearer token. Every write is checked like a change in the app: permissions, field access, required fields, workflows and record locks.`,
    },
    servers: [{ url: '/api/v1' }],
    security: [{ apiKey: [] }],
    paths,
    components: {
      securitySchemes: { apiKey: { type: 'http', scheme: 'bearer', bearerFormat: 'fk_live_…' } },
      responses: {
        Error: {
          description: 'Error',
          content: {
            'application/json': {
              schema: { type: 'object', properties: { error: { type: 'string' } } },
            },
          },
        },
      },
      schemas,
    },
  };
}

/** /api/v1: records for an API key, with the key's role and the same checks as the app. */
export async function publicApi(
  store: Store,
  keys: ApiKeys,
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
) {
  const { app, principal } = keys.authenticate(req);
  store.checkActive?.(app);
  const d = store.definition(app),
    parts = url.pathname.split('/').filter(Boolean).slice(2);
  res.setHeader('Cache-Control', 'no-store');
  if (parts[0] === 'openapi.json' && parts.length === 1 && req.method === 'GET')
    return json(res, openApi(store, d, principal.role));
  if (parts[0] === 'models' && parts.length === 1 && req.method === 'GET')
    return json(
      res,
      d.models
        .filter(
          (m) =>
            m.enabled &&
            d.roles
              .find((r) => r.id === principal.role)
              ?.permissions.some((p) => p.model === m.id && p.read),
        )
        .map((m) => {
          const { hidden } = store.fieldRules(d, m.id, principal);
          return {
            id: m.id,
            name: m.name,
            fields: m.fields
              .filter((f) => !hidden.has(f.id))
              .map((f) => ({
                id: f.id,
                name: f.name,
                type: f.type,
                required: f.required,
                ...(f.options ? { options: f.options } : {}),
                ...(f.relation ? { relation: f.relation } : {}),
              })),
          };
        }),
    );
  assert(parts[0] === 'records' && parts[1], 'Unknown API endpoint.', 404);
  const [, model, id, operation] = parts;
  assert(
    d.models.some((m) => m.id === model && m.enabled),
    'Unknown model.',
    404,
  );
  if (req.method === 'GET' && !id)
    return json(res, queryRecords(store, app, model, principal, withPage(url)));
  if (req.method === 'GET' && id && !operation)
    return json(res, store.read(app, model, id, principal, d));
  const data = await body(req);
  assert(data && typeof data === 'object', 'Send a JSON object.');
  if (req.method === 'POST' && !id)
    return json(res, store.create(app, model, data.values, principal), 201);
  assert(Number.isInteger(data.revision), 'Send the revision you last read.', 400);
  if (req.method === 'PATCH' && id && !operation)
    return json(res, store.update(app, model, id, data.values, data.revision, principal));
  if (req.method === 'DELETE' && id && !operation) {
    store.delete(app, model, id, data.revision, principal);
    return json(res, { ok: true });
  }
  if (req.method === 'POST' && operation === 'transition')
    return json(
      res,
      transition(store, app, model, id, data.workflow, data.transition, data.revision, principal),
    );
  assert(false, 'Method not allowed.', 405);
}
const withPage = (url: URL) => {
  const params = new URLSearchParams(url.searchParams);
  if (!params.has('page')) params.set('page', '1');
  return params;
};

export type WebhookInput = {
  name: string;
  url: string;
  model?: string | null;
  events: string[];
  role: string;
  enabled?: boolean;
};

/** Outgoing webhooks: queued with the record change, delivered and retried in the background. */
export class Webhooks {
  private store: Store;
  private timer?: ReturnType<typeof setInterval>;
  private busy = false;
  send: (url: string, init: RequestInit) => Promise<Response>;
  now: () => number;
  constructor(
    store: Store,
    send: (url: string, init: RequestInit) => Promise<Response> = fetch,
    now = () => Date.now(),
  ) {
    this.store = store;
    this.send = send;
    this.now = now;
    const previous = store.onEvent;
    store.onEvent = (app, model, row, event, actor) => {
      previous?.(app, model, row, event, actor);
      this.enqueue(app, model, row, event);
    };
  }
  private validate(d: Definition, input: WebhookInput) {
    assert(
      typeof input.name === 'string' && input.name.trim().length > 0 && input.name.length <= 80,
      'Name the webhook.',
    );
    let parsed: URL | null = null;
    try {
      parsed = new URL(input.url);
    } catch {
      parsed = null;
    }
    assert(
      parsed &&
        ['http:', 'https:'].includes(parsed.protocol) &&
        input.url.length <= 2000 &&
        !parsed.username &&
        !parsed.password,
      'Enter an http or https address without a user name or password in it.',
    );
    assert(
      input.model == null || d.models.some((m) => m.id === input.model),
      'Choose a model or all models.',
    );
    assert(
      Array.isArray(input.events) &&
        input.events.length > 0 &&
        input.events.every((e) => webhookEvents.includes(e)),
      'Choose the events to send.',
    );
    assert(
      d.roles.some((r) => r.id === input.role),
      'Choose the role whose view is sent.',
    );
  }
  create(app: string, input: WebhookInput, actor: string) {
    const d = this.store.definition(app);
    this.validate(d, input);
    const id = randomUUID(),
      secret = token('whsec_');
    this.store
      .tenant(app)
      .prepare('INSERT INTO webhooks VALUES (?,?,?,?,?,?,?,?,?,?)')
      .run(
        id,
        app,
        input.name.trim(),
        input.url,
        input.model ?? null,
        JSON.stringify(input.events),
        input.role,
        secret,
        input.enabled === false ? 0 : 1,
        new Date(this.now()).toISOString(),
      );
    this.store.audit(app, actor, 'webhook.created', null, null, { webhook: id, url: input.url });
    return this.get(app, id);
  }
  update(app: string, id: string, input: WebhookInput, actor: string) {
    const d = this.store.definition(app);
    this.validate(d, input);
    const result = this.store
      .tenant(app)
      .prepare(
        'UPDATE webhooks SET name=?,url=?,model=?,events=?,role=?,enabled=? WHERE app=? AND id=?',
      )
      .run(
        input.name.trim(),
        input.url,
        input.model ?? null,
        JSON.stringify(input.events),
        input.role,
        input.enabled === false ? 0 : 1,
        app,
        id,
      );
    assert(Number(result.changes) > 0, 'Webhook not found.', 404);
    this.store.audit(app, actor, 'webhook.updated', null, null, { webhook: id });
    return this.get(app, id);
  }
  remove(app: string, id: string, actor: string) {
    this.store.transaction(() => {
      const result = this.store
        .tenant(app)
        .prepare('DELETE FROM webhooks WHERE app=? AND id=?')
        .run(app, id);
      assert(Number(result.changes) > 0, 'Webhook not found.', 404);
      this.store
        .tenant(app)
        .prepare("DELETE FROM webhook_deliveries WHERE app=? AND hook=? AND status='pending'")
        .run(app, id);
      this.store.audit(app, actor, 'webhook.deleted', null, null, { webhook: id });
    });
  }
  get(app: string, id: string) {
    const row = this.store
      .tenant(app)
      .prepare('SELECT * FROM webhooks WHERE app=? AND id=?')
      .get(app, id);
    assert(row, 'Webhook not found.', 404);
    return { ...row, events: JSON.parse(String(row.events)), enabled: !!row.enabled };
  }
  list(app: string) {
    return this.store
      .tenant(app)
      .prepare('SELECT * FROM webhooks WHERE app=? ORDER BY created_at')
      .all(app)
      .map((row) => ({ ...row, events: JSON.parse(String(row.events)), enabled: !!row.enabled }));
  }
  deliveries(app: string) {
    return this.store
      .tenant(app)
      .prepare(
        'SELECT id,hook,event,status,attempts,next_at,response,error,created_at,updated_at FROM webhook_deliveries WHERE app=? ORDER BY created_at DESC,rowid DESC LIMIT 100',
      )
      .all(app);
  }
  retry(app: string, id: string, actor: string) {
    const result = this.store
      .tenant(app)
      .prepare(
        "UPDATE webhook_deliveries SET status='pending',next_at=?,updated_at=? WHERE app=? AND id=? AND status='failed'",
      )
      .run(this.now(), new Date(this.now()).toISOString(), app, id);
    assert(Number(result.changes) > 0, 'Only failed deliveries can be sent again.', 409);
    this.store.audit(app, actor, 'webhook.retry', null, null, { delivery: id });
  }
  /** Queues one delivery per matching webhook, in the same transaction as the record change. */
  enqueue(app: string, model: string, row: RecordRow, event: string) {
    const name = 'record.' + event;
    if (!webhookEvents.includes(name)) return;
    let hooks: any[] = [];
    try {
      hooks = this.store
        .tenant(app)
        .prepare('SELECT * FROM webhooks WHERE app=? AND enabled=1 AND (model IS NULL OR model=?)')
        .all(app, model);
    } catch {
      return; // A workspace without the webhook tables (an old database) sends nothing.
    }
    if (!hooks.length) return;
    const d = this.store.definition(app),
      at = new Date(this.now()).toISOString();
    for (const hook of hooks) {
      if (!JSON.parse(hook.events).includes(name)) continue;
      // The payload is the record as the webhook's role sees it, or nothing for that role.
      const viewer: Principal = { role: hook.role, userId: 'webhook:' + hook.id };
      const readable = d.roles
        .find((r) => r.id === hook.role)
        ?.permissions.some((p) => p.model === model && p.read);
      if (!readable || !this.store.canSee(d, model, viewer, row.values)) continue;
      const id = randomUUID(),
        payload = {
          id,
          event: name,
          app: { id: app, name: d.name },
          model,
          occurredAt: at,
          record: this.store.redact(d, model, viewer, row),
        };
      this.store
        .tenant(app)
        .prepare("INSERT INTO webhook_deliveries VALUES (?,?,?,?,?,'pending',0,?,NULL,NULL,?,?)")
        .run(id, app, hook.id, name, JSON.stringify(payload), this.now(), at, at);
    }
  }
  start(interval = 3000) {
    this.timer = setInterval(() => void this.tick().catch(() => {}), interval);
    this.timer.unref?.();
  }
  stop() {
    clearInterval(this.timer);
  }
  /** Sends due deliveries. A 2xx answer delivers; anything else is retried with growing gaps. */
  async tick(limit = 20) {
    if (this.busy) return 0;
    this.busy = true;
    let sent = 0;
    try {
      for (const d of this.store.apps()) {
        let due: any[] = [];
        try {
          due = this.store
            .tenant(d.id)
            .prepare(
              "SELECT w.*,h.url,h.secret FROM webhook_deliveries w JOIN webhooks h ON h.id=w.hook WHERE w.app=? AND w.status='pending' AND w.next_at<=? ORDER BY w.next_at LIMIT ?",
            )
            .all(d.id, this.now(), limit);
        } catch {
          continue;
        }
        for (const job of due) {
          let response: number | null = null,
            error: string | null = null;
          try {
            const result = await this.send(job.url, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'User-Agent': 'Forma-Webhooks/1',
                'X-Forma-Event': job.event,
                'X-Forma-Delivery': job.id,
                'X-Forma-Signature':
                  'sha256=' + createHmac('sha256', job.secret).update(job.payload).digest('hex'),
              },
              body: job.payload,
              redirect: 'manual',
              signal: AbortSignal.timeout(10_000),
            });
            response = result.status;
            if (result.status < 200 || result.status >= 300) error = `Answered ${result.status}.`;
          } catch (e) {
            // fetch reports "fetch failed"; the cause names the network error, such as ECONNREFUSED.
            const cause = (e as { cause?: { code?: string } }).cause?.code;
            error = (
              (e as Error).name === 'TimeoutError'
                ? 'No answer within 10 seconds.'
                : cause
                  ? `Could not connect (${cause}).`
                  : 'Could not connect.'
            ).slice(0, 300);
          }
          const attempts = job.attempts + 1,
            status = !error ? 'delivered' : attempts >= retryDelays.length ? 'failed' : 'pending';
          this.store
            .tenant(d.id)
            .prepare(
              'UPDATE webhook_deliveries SET status=?,attempts=?,next_at=?,response=?,error=?,updated_at=? WHERE id=?',
            )
            .run(
              status,
              attempts,
              this.now() + (status === 'pending' ? retryDelays[attempts - 1] : 0),
              response,
              error,
              new Date(this.now()).toISOString(),
              job.id,
            );
          sent++;
        }
      }
    } finally {
      this.busy = false;
    }
    return sent;
  }
}

/** Studio management of keys, webhooks and the API description (owners and workspace admins). */
export async function apiManagement(
  store: Store,
  keys: ApiKeys,
  hooks: Webhooks,
  d: Definition,
  actor: string,
  resource: string,
  id: string | undefined,
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
) {
  if (!['api-keys', 'webhooks', 'webhook-deliveries', 'openapi'].includes(resource)) return false;
  if (resource === 'openapi') {
    assert(req.method === 'GET', 'Method not allowed.', 405);
    json(res, openApi(store, d, url.searchParams.get('role') || 'admin'));
    return true;
  }
  if (resource === 'api-keys') {
    if (req.method === 'GET') json(res, keys.list(d.id));
    else if (req.method === 'POST' && !id) {
      const data = await body(req);
      json(res, keys.create(d.id, data.name, data.role, actor), 201);
    } else {
      assert(req.method === 'DELETE' && id, 'Method not allowed.', 405);
      keys.revoke(d.id, id, actor);
      json(res, { ok: true });
    }
    return true;
  }
  if (resource === 'webhook-deliveries') {
    if (req.method === 'GET') json(res, hooks.deliveries(d.id));
    else {
      assert(req.method === 'POST' && id, 'Method not allowed.', 405);
      hooks.retry(d.id, id, actor);
      json(res, { ok: true });
    }
    return true;
  }
  if (req.method === 'GET') json(res, hooks.list(d.id));
  else if (req.method === 'POST' && !id) json(res, hooks.create(d.id, await body(req), actor), 201);
  else if (req.method === 'PUT' && id) json(res, hooks.update(d.id, id, await body(req), actor));
  else {
    assert(req.method === 'DELETE' && id, 'Method not allowed.', 405);
    hooks.remove(d.id, id, actor);
    json(res, { ok: true });
  }
  return true;
}
