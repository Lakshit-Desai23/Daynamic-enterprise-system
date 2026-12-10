import { setupExperience, experienceApi, installLocalTriggers } from './src/experience-api.ts';
import { createServer } from 'node:http';
import { readFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve, join } from 'node:path';
import { Store } from './src/store.ts';
import { Auth } from './src/auth.ts';
import { SavedReports } from './src/saved-reports.ts';
import { membersApi } from './src/members-api.ts';
import { queryRecords, report, reportRecords, exportCsv, importCsv } from './src/data-tools.ts';
import {
  body,
  json,
  localRequest,
  headers,
  asset,
  failure,
  currentDeployment,
} from './src/http.ts';
import { assert } from './src/errors.ts';
import { acquireRuntimeLock } from './src/runtime-lock.ts';
// WORKFLOW_IMPORT
// AUTOMATION_IMPORT
const definition = JSON.parse(await readFile(new URL('./app.json', import.meta.url), 'utf8'));
// Data lives in ./data, or in FORMA_DATA_DIR (a mounted volume on a server).
const dataDir = resolve(
  process.env.FORMA_DATA_DIR || fileURLToPath(new URL('./data/', import.meta.url)),
);
await mkdir(dataDir, { recursive: true });
// On a server a new container may start while the old one is still shutting down: wait for it.
const releaseLock = await acquireRuntimeLock(join(dataDir, 'runtime.lock'), {
  wait: currentDeployment().published ? 90000 : 0,
}).catch((error) => {
  if (error?.status === 409 && currentDeployment().published) {
    console.error(
      'Another copy of this app is still using its data folder. Only one may run at a time: on Coolify, turn on Consistent Container Name (Configuration, Advanced) so an update stops the old copy first.',
    );
    process.exit(1);
  }
  throw error;
});
const store = new Store(join(dataDir, 'app.sqlite'), 'shared'),
  existing = store.apps()[0];
if (!existing) store.addApp(definition);
else
  assert(
    JSON.stringify(existing) === JSON.stringify(definition),
    'Definition differs from this database. Apply a reviewed migration before updating.',
  );
setupExperience(store);
const auth = new Auth(store, false);
const savedReports = new SavedReports(store, auth);
savedReports.start();
// AUTOMATION_SETUP
installLocalTriggers(store);
const server = createServer(async (req, res) => {
  try {
    headers(res);
    localRequest(req);
    const url = new URL(req.url!, 'http://localhost'),
      path = url.pathname,
      app = definition.id;
    if (path === '/healthz') {
      res.writeHead(200, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' });
      return res.end('ok');
    }
    if (!path.startsWith('/api/')) {
      assert(req.method === 'GET', 'Method not allowed.', 405);
      return await asset(path, fileURLToPath(new URL('./public/', import.meta.url)), res);
    }
    if (await auth.handle(path, req, res)) return;
    const identity = auth.require(req),
      principal = auth.principal(identity, app);
    const saved = path.match(
      /^\/api\/(saved-reports|report-runs)(?:\/([\w-]+))?(?:\/(runs|send))?$/,
    );
    if (
      saved &&
      (await savedReports.handle(app, principal, saved[1], saved[2], saved[3], req, res))
    )
      return;
    // AUTOMATION_ROUTE
    const experience = path.match(
      /^\/api\/(search|pages|record-actions|onboarding|files)(?:\/([a-z0-9_]+))?(?:\/([\w-]+))?$/,
    );
    if (
      experience &&
      (await experienceApi(
        store,
        definition,
        principal,
        experience[1],
        experience[2],
        experience[3],
        req,
        res,
        url,
      ))
    )
      return;
    if (path === '/api/definition' && req.method === 'GET') return json(res, definition);
    if (path === '/api/members') return await membersApi(auth, identity, app, req, res);
    const tools = path.match(/^\/api\/(csv|reports)\/([a-z0-9_]+)$/);
    if (tools) {
      const [, kind, model] = tools;
      if (kind === 'reports' && req.method === 'GET')
        return json(
          res,
          (url.searchParams.has('drill') ? reportRecords : report)(
            store,
            app,
            model,
            principal,
            url.searchParams,
          ),
        );
      if (kind === 'csv' && req.method === 'GET') {
        res.writeHead(200, {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="${model}.csv"`,
        });
        return res.end(exportCsv(store, app, model, principal));
      }
      if (kind === 'csv' && req.method === 'POST')
        return json(res, importCsv(store, app, model, principal, (await body(req)).csv), 201);
      assert(false, 'Method not allowed.', 405);
    }
    const m = path.match(/^\/api\/records\/([a-z0-9_]+)(?:\/([\w-]+))?(?:\/(transition))?$/);
    if (m) {
      const [, model, id, operation] = m;
      if (req.method === 'GET' && id) return json(res, store.read(app, model, id, principal));
      if (req.method === 'GET' && !id)
        return json(
          res,
          url.searchParams.has('page')
            ? queryRecords(store, app, model, principal, url.searchParams)
            : store.list(app, model, principal),
        );
      const data = await body(req);
      if (req.method === 'POST' && !id)
        return json(res, store.create(app, model, data.values, principal), 201);
      // WORKFLOW_ROUTE
      if (req.method === 'PATCH' && id && !operation)
        return json(res, store.update(app, model, id, data.values, data.revision, principal));
      if (req.method === 'DELETE' && id && !operation) {
        store.delete(app, model, id, data.revision, principal);
        return json(res, { ok: true });
      }
      assert(false, 'Method not allowed.', 405);
    }
    assert(false, 'Endpoint not found.', 404);
  } catch (error) {
    failure(res, error);
  }
});
const site = currentDeployment();
if (site.published) {
  // A new installation on a public server: only someone who can read the log can claim it.
  const code = auth.requireSetupCode(process.env.FORMA_SETUP_CODE);
  if (code)
    console.log(
      `\n  First start: create the first account at ${site.origins[0]} with setup code ${code}\n`,
    );
}
server.listen(Number(process.env.PORT ?? 4318), site.host, () =>
  console.log(
    'Client app: ' +
      (site.published
        ? site.origins.join(', ')
        : 'http://127.0.0.1:' + (server.address() as any).port),
  ),
);
for (const signal of ['SIGTERM', 'SIGINT'] as const)
  process.on(signal, () => {
    // Open browser connections must not hold the shutdown up.
    setTimeout(() => process.exit(1), 15000).unref();
    server.closeIdleConnections();
    server.close(async () => {
      savedReports.stop();
      // AUTOMATION_STOP
      store.close();
      await releaseLock();
      process.exit(0);
    });
  });
