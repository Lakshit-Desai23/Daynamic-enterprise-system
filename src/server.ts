import { requirementsPlan } from './requirements.ts';
import {
  setupExperience,
  experienceApi,
  installLocalTriggers,
  pageWithData,
} from './experience-api.ts';
import { isPackEditor } from './workspace-kind.ts';
import { PackLibrary } from './pack-library.ts';
import { moduleRemoval, workspaceModules } from './modules.ts';
import { createServer } from 'node:http';
import { mkdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve, join } from 'node:path';
import { Store } from './store.ts';
import { Auth } from './auth.ts';
import { membersApi } from './members-api.ts';
import { preset, starterRecords } from './presets.ts';
import { validateDefinition } from './definition.ts';
import { assert } from './errors.ts';
import { transition } from './workflow.ts';
import { compile, plan } from './compiler.ts';
import { zip } from './zip.ts';
import { headers, localRequest, body, json, asset, failure, currentDeployment } from './http.ts';
import {
  previewMigration,
  applyMigration,
  databaseBackup,
  saveRelease,
  releases,
} from './lifecycle.ts';
import { SavedReports } from './saved-reports.ts';
import { queryRecords, report, reportRecords, exportCsv, importCsv } from './data-tools.ts';
import { AutomationEngine } from './automation-engine.ts';
import { ConnectorVault } from './connectors.ts';
import { automationApi } from './automation-api.ts';
import { acquireRuntimeLock } from './runtime-lock.ts';
import { previewPackInstall } from './business-packs.ts';
import { AutoBackup } from './auto-backup.ts';
import { AuditRetention } from './audit-retention.ts';
import { Plans } from './plans.ts';
import { ApiKeys, Webhooks, apiManagement, publicApi, setupPublicApi } from './public-api.ts';

const directory = resolve(
  process.env.FORMA_DATA_DIR || fileURLToPath(new URL('../data/', import.meta.url)),
);
await mkdir(directory, { recursive: true });
// On a server a new container may start while the old one is still shutting down: wait for it.
const releaseLock = await acquireRuntimeLock(join(directory, 'runtime.lock'), {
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
const store = new Store(join(directory, 'studio.sqlite')),
  auth = new Auth(store);
if (!store.apps().length && auth.setupRequired()) {
  const d = preset();
  store.addApp(d);
  for (const [model, rows] of Object.entries(starterRecords))
    for (const values of rows) store.create(d.id, model, values, 'admin', true);
}
setupExperience(store);
const library = new PackLibrary(store);
const vault = await ConnectorVault.open(store, join(directory, 'connector-vault.key'));
const automations = new AutomationEngine(store, (app, action, values, key) =>
  vault.send(app, action, values, key),
);
automations.start();
const savedReports = new SavedReports(store, auth);
savedReports.start();
installLocalTriggers(store);
// Public REST API keys and outgoing webhooks; webhooks queue with record changes.
setupPublicApi(store);
const apiKeys = new ApiKeys(store),
  webhooks = new Webhooks(store);
webhooks.start();
// One verified backup of the whole studio per day in data/backups/daily, newest 14 kept.
// FORMA_AUTO_BACKUP=off turns it off; FORMA_BACKUP_KEEP changes how many are kept.
const autoBackup = new AutoBackup(
  store,
  directory,
  Math.min(365, Math.max(1, Number(process.env.FORMA_BACKUP_KEEP) || 14)),
);
if (process.env.FORMA_AUTO_BACKUP !== 'off') autoBackup.start();
const retention = new AuditRetention(store);
// Plans: limits per client workspace, and pausing a workspace. Payment is handled elsewhere.
const plans = new Plans(store);
retention.start();
const server = createServer(async (req, res) => {
  try {
    headers(res);
    localRequest(req);
    const url = new URL(req.url!, 'http://localhost'),
      path = url.pathname;
    // For the hosting platform's health check.
    if (path === '/healthz') {
      res.writeHead(200, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' });
      return res.end('ok');
    }
    if (!path.startsWith('/api/')) {
      assert(req.method === 'GET', 'Method not allowed.', 405);
      return await asset(path, fileURLToPath(new URL('../public/', import.meta.url)), res);
    }
    // API-key requests use a bearer key, never the browser session.
    if (path.startsWith('/api/v1/')) return await publicApi(store, apiKeys, req, res, url);
    if (await auth.handle(path, req, res)) return;
    const identity = auth.require(req);
    if (path === '/api/requirements-plan') {
      assert(identity.studioAdmin, 'Owner access required.', 403);
      assert(req.method === 'POST', 'Method not allowed.', 405);
      return json(res, requirementsPlan(library, await body(req)));
    }
    if (path === '/api/packs' || path.startsWith('/api/packs/')) {
      assert(identity.studioAdmin, 'Owner access required.', 403);
      const parts = path.split('/').filter(Boolean),
        packId = parts[2];
      if (req.method === 'GET' && !packId) return json(res, library.list());
      const data = await body(req);
      if (req.method === 'POST' && packId === 'create' && parts.length === 3) {
        const d = store.transaction(() => {
          const pack = library.create(
              data.name,
              data.description ?? '',
              identity.id,
              data.from || undefined,
            ),
            editor = library.edit(pack.id);
          store.addApp(editor);
          auth.assign(editor.id, identity.id, 'admin');
          store.audit(editor.id, identity.id, 'pack.editor_opened', null, null, {
            pack: pack.id,
            fresh: true,
          });
          return editor;
        });
        return json(res, d, 201);
      }
      if (req.method === 'POST' && parts[3] === 'edit') {
        let added = false;
        const d = store.transaction(() => {
          const d = library.edit(packId, data.fresh === true);
          if (!store.apps().some((app) => app.id === d.id)) {
            store.addApp(d);
            added = true;
          }
          auth.assign(d.id, identity.id, 'admin');
          store.audit(d.id, identity.id, 'pack.editor_opened', null, null, {
            pack: packId,
            fresh: data.fresh === true,
          });
          return d;
        });
        return json(res, d, added ? 201 : 200);
      }
      if (req.method === 'DELETE' && packId) {
        library.delete(packId, data.revision, identity.id);
        return json(res, { ok: true });
      }
      if ((req.method === 'POST' && !packId) || (req.method === 'PUT' && packId)) {
        const source = store.definition(data.app);
        assert(
          source.revision === data.appRevision,
          'Workspace changed. Refresh before saving the pack.',
          409,
        );
        const result = store.transaction(() => {
          const p = library.save(
            source,
            data.name,
            data.description,
            identity.id,
            packId,
            data.revision,
          );
          source.packSource = { id: p.id, revision: p.revision };
          const definition = store.saveDefinition(source, source.revision, identity.id);
          return { id: p.id, revision: p.revision, name: p.definition.name, definition };
        });
        return json(res, result, packId ? 200 : 201);
      }
      assert(false, 'Method not allowed.', 405);
    }
    if (path === '/api/health') {
      assert(req.method === 'GET', 'Method not allowed.', 405);
      return json(res, {
        ok: true,
        version: '0.6.0',
        database: store.control().prepare('PRAGMA quick_check').get(),
      });
    }
    if (path === '/api/backup') {
      assert(identity.studioAdmin, 'Owner access required.', 403);
      assert(req.method === 'POST', 'Method not allowed.', 405);
      const saved = await databaseBackup(store, join(directory, 'backups')),
        bytes = await readFile(saved.target);
      store.audit('system', identity.id, 'backup.created', null, null, {
        filename: saved.filename,
      });
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Content-Disposition': `attachment; filename="${saved.filename}"`,
      });
      return res.end(bytes);
    }
    if (path === '/api/backups') {
      assert(identity.studioAdmin, 'Owner access required.', 403);
      if (req.method === 'POST') await autoBackup.run(identity.id);
      else assert(req.method === 'GET', 'Method not allowed.', 405);
      return json(res, await autoBackup.status());
    }
    if (path.startsWith('/api/admin/')) {
      assert(identity.studioAdmin, 'Owner access required.', 403);
      const [, , , kind, id] = path.split('/');
      if (kind === 'overview' && req.method === 'GET') return json(res, plans.overview());
      const data = req.method === 'GET' ? {} : await body(req);
      if (kind === 'workspaces' && id && req.method === 'PUT') {
        plans.assign(id, data, identity.id);
        return json(res, plans.overview());
      }
      if (kind === 'plans' && !id && req.method === 'POST') {
        plans.savePlan(data);
        return json(res, plans.overview(), 201);
      }
      if (kind === 'plans' && id && req.method === 'PUT') {
        plans.savePlan(data, id);
        return json(res, plans.overview());
      }
      if (kind === 'plans' && id && req.method === 'DELETE') {
        plans.removePlan(id);
        return json(res, plans.overview());
      }
      assert(false, 'Endpoint not found.', 404);
    }
    if (path === '/api/audit-retention') {
      assert(identity.studioAdmin, 'Owner access required.', 403);
      if (req.method === 'PUT') {
        const removed = retention.set(Number((await body(req)).days), identity.id);
        return json(res, { days: retention.days, removed });
      }
      assert(req.method === 'GET', 'Method not allowed.', 405);
      return json(res, { days: retention.days });
    }
    if (path === '/api/users') {
      assert(identity.studioAdmin, 'Owner access required.', 403);
      assert(req.method === 'GET', 'Method not allowed.', 405);
      return json(
        res,
        store.control().prepare('SELECT id,name,email,enabled FROM users ORDER BY name').all(),
      );
    }
    if (path === '/api/apps') {
      if (req.method === 'GET') {
        const editors = url.searchParams.get('scope') === 'pack-editors';
        assert(!editors || identity.studioAdmin, 'Owner access required.', 403);
        return json(
          res,
          store
            .apps()
            .filter((d) =>
              isPackEditor(d)
                ? editors && identity.studioAdmin
                : !editors && (identity.studioAdmin || identity.memberships[d.id]),
            )
            .map((d) => ({
              id: d.id,
              name: d.name,
              description: d.description,
              models: d.models.length,
              revision: d.revision,
              workspaceKind: isPackEditor(d) ? 'pack-editor' : 'client',
            })),
        );
      }
      assert(identity.studioAdmin, 'Builder access requires a studio owner.', 403);
      assert(req.method === 'POST', 'Method not allowed.', 405);
      const data = await body(req);
      if (data.template === 'requirements') {
        const { definition: d } = requirementsPlan(library, data.requirements);
        store.transaction(() => {
          store.addApp(d);
          auth.assign(d.id, identity.id, 'admin');
        });
        return json(res, d, 201);
      }
      assert(
        (['blank', 'crm', 'hrms_starter', 'erp_starter', 'operations', 'procurement'].includes(
          data.template,
        ) ||
          library.list().some((p) => p.id === data.template)) &&
          typeof data.name === 'string',
        'Choose a valid name and template.',
      );
      const d = validateDefinition(
        library.list().some((p) => p.id === data.template)
          ? library.instantiate(data.template, data.name.trim(), data.modules, data.namespace || '')
          : preset(data.template, data.name.trim()),
      );
      store.transaction(() => {
        store.addApp(d);
        auth.assign(d.id, identity.id, 'admin');
      });
      return json(res, d, 201);
    }
    const match = path.match(
      /^\/api\/apps\/([\w-]+)\/([a-z-]+)(?:\/([\w-]+))?(?:\/([\w-]+))?(?:\/(transition))?$/,
    );
    assert(match, 'Endpoint not found.', 404);
    const [, app, resource, model, id, operation] = match,
      principal = auth.principal(identity, app, req),
      d = store.definition(app);
    if (!identity.studioAdmin) store.checkActive?.(app);
    assert(
      !isPackEditor(d) || identity.studioAdmin,
      'Pack editors are available to studio owners only.',
      403,
    );
    if (resource === 'page-preview') {
      // The page builder's live preview of an unsaved page, with the owner's chosen role.
      assert(identity.studioAdmin && req.method === 'POST', 'Owner access required.', 403);
      const page = (await body(req)) as any,
        next = structuredClone(d);
      next.pages = [...(next.pages || []).filter((p) => p.id !== page?.id), page];
      validateDefinition(next);
      return json(res, pageWithData(store, next, principal, page));
    }
    if (await experienceApi(store, d, principal, resource, model, id, req, res, url)) return;
    if (await savedReports.handle(app, principal, resource, model, id, req, res)) return;
    if (await automationApi(automations, auth, vault, identity, app, resource, model, req, res))
      return;
    if (resource === 'records') {
      assert(model, 'Model is required.');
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
      if (req.method === 'PATCH' && id && !operation)
        return json(res, store.update(app, model, id, data.values, data.revision, principal));
      if (req.method === 'DELETE' && id && !operation) {
        store.delete(app, model, id, data.revision, principal);
        return json(res, { ok: true });
      }
      if (req.method === 'POST' && operation === 'transition')
        return json(
          res,
          transition(
            store,
            app,
            model,
            id,
            data.workflow,
            data.transition,
            data.revision,
            principal,
          ),
        );
      assert(false, 'Method not allowed.', 405);
    }
    if (resource === 'reports' && req.method === 'GET' && model)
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
    if (resource === 'csv' && model) {
      if (req.method === 'GET') {
        const csv = exportCsv(store, app, model, principal);
        res.writeHead(200, {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="${model}.csv"`,
        });
        return res.end(csv);
      }
      assert(req.method === 'POST', 'Method not allowed.', 405);
      const data = await body(req);
      return json(res, importCsv(store, app, model, principal, data.csv), 201);
    }
    if (resource === 'definition' && req.method === 'GET' && !model) return json(res, d);
    if (resource === 'members' && !model) return await membersApi(auth, identity, app, req, res);
    assert(identity.studioAdmin, 'Builder access requires a studio owner.', 403);
    if (
      await apiManagement(store, apiKeys, webhooks, d, identity.id, resource, model, req, res, url)
    )
      return;
    if (resource === 'pack-preview' && req.method === 'POST') {
      const data = await body(req);
      assert(
        data.revision === d.revision,
        'Definition changed. Refresh before installing modules.',
        409,
      );
      return json(
        res,
        previewPackInstall(
          d,
          data,
          library.instantiate(data.pack, d.name, data.modules, data.namespace || ''),
        ),
      );
    }
    if (resource === 'modules' && req.method === 'GET') return json(res, workspaceModules(d));
    if (resource === 'module-preview' && req.method === 'POST') {
      const data = await body(req);
      assert(data.revision === d.revision, 'Definition changed. Refresh the removal preview.', 409);
      const result = moduleRemoval(d, data.module, !!data.removeModels, !!data.cascade);
      validateDefinition(result.definition);
      return json(res, {
        ...result,
        records: result.models.map((m) => ({ ...m, count: store.rawList(app, m.id).length })),
      });
    }
    if (resource === 'definition' && req.method === 'PUT' && !model) {
      const data = await body(req),
        next = validateDefinition(data.definition);
      assert(next.id === app, 'Application ID cannot change.');
      return json(res, store.saveDefinition(next, data.revision, identity.id));
    }
    if (resource === 'activity' && req.method === 'GET') return json(res, store.activity(app));
    if (resource === 'versions' && req.method === 'GET')
      return json(res, model ? store.snapshot(app, Number(model)) : store.history(app));
    if (resource === 'migration-preview' && req.method === 'POST')
      return json(res, previewMigration(store, app, await body(req)));
    if (resource === 'migration-apply' && req.method === 'POST')
      return json(
        res,
        await applyMigration(store, app, await body(req), identity.id, join(directory, 'backups')),
      );
    if (resource === 'releases' && req.method === 'GET') {
      if (!model) return json(res, releases(store, app));
      const release = store
        .tenant(app)
        .prepare('SELECT archive FROM releases WHERE app=? AND id=?')
        .get(app, model);
      assert(release, 'Release not found.', 404);
      res.writeHead(200, {
        'Content-Type': 'application/zip',
        'Content-Disposition': 'attachment; filename="forma-release.zip"',
      });
      return res.end(Buffer.from(release.archive as Uint8Array));
    }
    if (['build', 'build-plan'].includes(resource) && req.method === 'POST') {
      const data = await body(req);
      if (resource === 'build-plan') {
        const p = plan(d, data.models);
        return json(res, {
          models: p.definition.models.map((m) => m.id),
          dependencies: p.dependencies,
          excluded: p.excluded,
          fieldTypes: p.fieldTypes,
          workflows: p.workflows,
        });
      }
      assert(data.revision === d.revision, 'Definition changed. Refresh before exporting.', 409);
      const result = await compile(d, data.models),
        archive = zip(result.files);
      assert(
        store.definition(app).revision === d.revision,
        'Definition changed during compilation. Build again.',
        409,
      );
      store.transaction(() => {
        const release = saveRelease(
          store,
          app,
          d.revision,
          result.definition.models.map((m) => m.id),
          archive,
          identity.id,
        );
        store.audit(app, identity.id, 'build.exported', null, null, {
          revision: d.revision,
          release: release.id,
          models: result.definition.models.map((m) => m.id),
          bytes: archive.length,
        });
      });
      res.writeHead(200, {
        'Content-Type': 'application/zip',
        'Content-Disposition': 'attachment; filename="forma-client-app.zip"',
        'Content-Length': archive.length,
      });
      return res.end(archive);
    }
    assert(false, 'Endpoint or method not supported.', 404);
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
      `\n  First start: create the owner account at ${site.origins[0]} with setup code ${code}\n`,
    );
}
server.listen(Number(process.env.PORT ?? 4317), site.host, () =>
  console.log(
    `Forma Studio: ${site.published ? site.origins.join(', ') : 'http://127.0.0.1:' + (server.address() as any).port}`,
  ),
);
for (const signal of ['SIGTERM', 'SIGINT'] as const)
  process.on(signal, () => {
    // Open browser connections must not hold the shutdown up.
    setTimeout(() => process.exit(1), 15000).unref();
    server.closeIdleConnections();
    server.close(async () => {
      await automations.stop();
      savedReports.stop();
      webhooks.stop();
      retention.stop();
      await autoBackup.stop();
      store.close();
      await releaseLock();
      process.exit(0);
    });
  });
