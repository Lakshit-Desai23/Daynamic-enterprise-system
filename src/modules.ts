import { pruneExperience } from './experience-schema.ts';
import type { Definition } from './types.ts';
import { assert } from './errors.ts';
export function workspaceModules(d: Definition): NonNullable<Definition['modules']> {
  if (d.modules) return structuredClone(d.modules);
  return (d.businessPacks || []).flatMap((p, i) =>
    Object.entries(p.moduleModels || {}).map(([id, models]) => ({
      id: `pack_${i}_${id}`.slice(0, 48),
      name: id.replaceAll('_', ' '),
      description: 'Installed business module. Edit its name, models and dependencies.',
      models: [...models],
      requires: [],
    })),
  );
}
export function validateModules(d: Definition) {
  assert(
    d.workspaceKind === undefined || ['client', 'pack-editor'].includes(d.workspaceKind),
    'Invalid workspace kind.',
  );
  if (d.packSource)
    assert(
      typeof d.packSource.id === 'string' &&
        /^[a-z][a-z0-9_]{0,47}$/.test(d.packSource.id) &&
        Number.isInteger(d.packSource.revision) &&
        d.packSource.revision > 0,
      'Invalid source pack.',
    );
  if (d.modules === undefined) return;
  assert(Array.isArray(d.modules) && d.modules.length <= 100, 'Maximum 100 modules.');
  const ids = new Set<string>();
  for (const m of d.modules) {
    assert(
      m &&
        typeof m.id === 'string' &&
        /^[a-z][a-z0-9_]{0,47}$/.test(m.id) &&
        !['constructor', 'prototype', '__proto__'].includes(m.id) &&
        !ids.has(m.id) &&
        typeof m.name === 'string' &&
        m.name.trim().length > 0 &&
        m.name.length <= 120 &&
        typeof m.description === 'string' &&
        m.description.length <= 1000,
      'Invalid or duplicate module.',
    );
    ids.add(m.id);
    assert(
      Array.isArray(m.models) &&
        m.models.length <= 100 &&
        new Set(m.models).size === m.models.length &&
        m.models.every((id) => d.models.some((model) => model.id === id)) &&
        Array.isArray(m.requires) &&
        m.requires.length <= 100 &&
        new Set(m.requires).size === m.requires.length,
      'Invalid module models or dependencies.',
    );
  }
  const done = new Set<string>(),
    active = new Set<string>();
  const visit = (id: string) => {
    assert(ids.has(id), 'Module dependency does not exist.');
    if (done.has(id)) return;
    assert(!active.has(id), 'Module dependencies contain a cycle.');
    active.add(id);
    d.modules!.find((m) => m.id === id)!.requires.forEach(visit);
    active.delete(id);
    done.add(id);
  };
  ids.forEach(visit);
}
export function pruneModuleModels(d: Definition, removed: Set<string>) {
  d.modules = workspaceModules(d).map((m) => ({
    ...m,
    models: m.models.filter((id) => !removed.has(id)),
  }));
  if (d.businessPacks)
    d.businessPacks = d.businessPacks
      .map((p) => ({
        ...p,
        models: p.models.filter((id) => !removed.has(id)),
        ...(p.moduleModels
          ? {
              moduleModels: Object.fromEntries(
                Object.entries(p.moduleModels).map(([key, ids]) => [
                  key,
                  ids.filter((id) => !removed.has(id)),
                ]),
              ),
            }
          : {}),
      }))
      .filter((p) => p.models.length);
}
export function moduleRemoval(d: Definition, id: string, removeModels = false, cascade = false) {
  const next = structuredClone(d),
    modules = workspaceModules(d),
    target = modules.find((m) => m.id === id);
  assert(target, 'Module not found.', 404);
  const groups = new Set([id]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const m of modules)
      if (!groups.has(m.id) && m.requires.some((id) => groups.has(id))) {
        if (!cascade && removeModels)
          assert(
            false,
            `${m.name} depends on this module. Include dependent modules or remove its dependency first.`,
            409,
          );
        if (cascade && removeModels) {
          groups.add(m.id);
          changed = true;
        }
      }
  }
  const remaining = modules.filter((m) => !groups.has(m.id)),
    removed = new Set<string>();
  if (removeModels)
    for (const m of modules.filter((m) => groups.has(m.id)))
      for (const model of m.models)
        if (!remaining.some((m) => m.models.includes(model))) removed.add(model);
  changed = true;
  while (changed) {
    changed = false;
    for (const m of d.models)
      if (
        !removed.has(m.id) &&
        m.fields.some(
          (f) =>
            (f.type === 'relation' && removed.has(f.relation!)) ||
            (f.rollup && removed.has(f.rollup.model)),
        )
      ) {
        assert(
          cascade,
          `${m.name} references a removed model. Include dependent models or edit its relationship/calculation first.`,
          409,
        );
        removed.add(m.id);
        changed = true;
      }
  }
  next.models = next.models.filter((m) => !removed.has(m.id));
  next.workflows = next.workflows.filter((w) => !removed.has(w.model));
  if (next.automations) next.automations = next.automations.filter((a) => !removed.has(a.model));
  next.roles.forEach((r) => (r.permissions = r.permissions.filter((p) => !removed.has(p.model))));
  next.modules = remaining.map((m) => ({
    ...m,
    requires: m.requires.filter((id) => !groups.has(id)),
    models: m.models.filter((id) => !removed.has(id)),
  }));
  pruneModuleModels(next, removed);
  pruneExperience(next, new Set(next.models.map((m) => m.id)));
  return {
    definition: next,
    modules: modules.filter((m) => groups.has(m.id)).map((m) => m.name),
    models: d.models.filter((m) => removed.has(m.id)).map((m) => ({ id: m.id, name: m.name })),
    workflows: d.workflows.filter((w) => removed.has(w.model)).map((w) => w.name),
    automations: (d.automations || []).filter((a) => removed.has(a.model)).map((a) => a.name),
  };
}
