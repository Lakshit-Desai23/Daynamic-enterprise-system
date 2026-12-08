import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Auth, Identity } from './auth.ts';
import type { AutomationEngine } from './automation-engine.ts';
import type { ConnectorVault } from './connectors.ts';
import { assert } from './errors.ts';
import { body, json } from './http.ts';
export async function automationApi(
  engine: AutomationEngine,
  auth: Auth,
  vault: ConnectorVault | null,
  identity: Identity,
  app: string,
  resource: string,
  id: string | undefined,
  req: IncomingMessage,
  res: ServerResponse,
) {
  if (
    ![
      'jobs',
      'automation-preview',
      'automation-run',
      'notifications',
      'connectors',
      'email-outbox',
    ].includes(resource)
  )
    return false;
  const principal = auth.principal(identity, app);
  if (resource === 'notifications') {
    if (req.method === 'GET') json(res, engine.inbox(app, identity.id, principal.role));
    else {
      assert(req.method === 'POST' && id, 'Choose a notification.', 400);
      engine.markRead(app, identity.id, id);
      json(res, { ok: true });
    }
    return true;
  }
  const owner = identity.studioAdmin || (!auth.studio && principal.role === 'admin');
  assert(owner, 'Automation operations require owner access.', 403);
  if (resource === 'connectors') {
    assert(vault, 'No external connector is included in this build.', 404);
    if (req.method === 'GET') json(res, vault.get(app));
    else {
      assert(req.method === 'PUT' && id === 'whatsapp', 'Method not allowed.', 405);
      json(res, vault.save(app, await body(req), identity.id));
    }
    return true;
  }
  if (resource === 'email-outbox') {
    assert(req.method === 'GET', 'Method not allowed.', 405);
    json(res, engine.outbox(app));
    return true;
  }
  if (resource === 'jobs') {
    if (req.method === 'GET') json(res, engine.jobs(app));
    else {
      assert(req.method === 'POST' && id, 'Choose a job.');
      const data = await body(req);
      if (data.action === 'retry') engine.retry(app, id, data.confirmDuplicate === true);
      else {
        assert(data.action === 'cancel', 'Unknown job action.');
        engine.cancel(app, id);
      }
      engine.store.audit(app, identity.id, 'job.' + data.action, null, null, { job: id });
      json(res, { ok: true });
    }
    return true;
  }
  assert(req.method === 'POST' && id, 'Choose an automation.');
  const data = await body(req);
  assert(typeof data.record === 'string', 'Choose a record.');
  if (resource === 'automation-preview') json(res, engine.preview(app, id, data.record));
  else {
    assert(Number.isInteger(data.revision), 'Preview the record before queuing a run.');
    const job = engine.runOnce(app, id, data.record, data.revision);
    engine.store.audit(app, identity.id, 'automation.manual_run', null, data.record, {
      rule: id,
      job: job.id,
    });
    json(res, job, 201);
  }
  return true;
}
