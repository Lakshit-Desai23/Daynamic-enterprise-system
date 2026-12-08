import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Auth, Identity } from './auth.ts';
import { assert } from './errors.ts';
import { body, json } from './http.ts';
export async function membersApi(
  auth: Auth,
  identity: Identity,
  app: string,
  req: IncomingMessage,
  res: ServerResponse,
) {
  const canManage = identity.studioAdmin || (!auth.studio && identity.memberships[app] === 'admin');
  assert(canManage, 'Account management requires owner access.', 403);
  if (req.method === 'GET') {
    json(res, auth.members(app));
    return;
  }
  const data = await body(req);
  if (req.method === 'POST') {
    const d = auth.store.definition(app);
    assert(
      d.roles.some((r) => r.id === data.role),
      'Choose a valid role.',
    );
    // A plan's people limit is checked before an account is created, so none is left unassigned.
    const email = typeof data.email === 'string' ? data.email.trim().toLowerCase() : '';
    if (!auth.members(app).some((u) => u.email === email)) auth.store.checkLimit?.(app, 'users');
    let id: string;
    if (data.existing === true) {
      assert(typeof data.email === 'string', 'Enter the existing account email.');
      const user = auth.store
        .control()
        .prepare('SELECT id FROM users WHERE email=? AND enabled=1')
        .get(data.email.trim().toLowerCase());
      assert(user, 'Existing account not found.', 404);
      id = user.id as string;
    } else id = await auth.createUser(data, false);
    auth.assign(app, id, data.role, data.branch ?? null);
    auth.store.audit(app, identity.id, 'member.assigned', null, null, {
      user: id,
      role: data.role,
    });
    json(res, { id }, 201);
    return;
  }
  assert(req.method === 'PATCH', 'Method not allowed.', 405);
  assert(
    typeof data.user === 'string' && data.user !== identity.id,
    'You cannot change your own access here.',
  );
  assert(
    auth.members(app).some((u) => u.id === data.user),
    'Member not found.',
    404,
  );
  const user = auth.store
    .control()
    .prepare('SELECT studio_admin FROM users WHERE id=?')
    .get(data.user);
  assert(!user?.studio_admin, 'Studio owner access cannot be changed through client membership.');
  auth.store.transaction(() => {
    if (data.remove === true) {
      auth.store
        .control()
        .prepare('DELETE FROM memberships WHERE app=? AND user=?')
        .run(app, data.user);
    } else auth.assign(app, data.user, data.role, data.branch);
    auth.store.control().prepare('DELETE FROM sessions WHERE user=?').run(data.user);
    auth.store.audit(
      app,
      identity.id,
      data.remove ? 'member.removed' : 'member.role_changed',
      null,
      null,
      { user: data.user, role: data.role },
    );
  });
  json(res, { ok: true });
}
