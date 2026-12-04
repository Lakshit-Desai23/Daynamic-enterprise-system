import { pruneExperience } from './experience-schema.ts';
import { prefixDocuments } from './documents.ts';
import { preset } from './presets.ts';
import { isPackEditor } from './workspace-kind.ts';
import { createHash, randomUUID } from 'node:crypto';
import type { Store } from './store.ts';
import type { Definition } from './types.ts';
import { businessPack, packCatalog } from './business-packs.ts';
import { workspaceModules } from './modules.ts';
import { validateDefinition } from './definition.ts';
import { assert } from './errors.ts';
export class PackLibrary {
  store: Store;
  constructor(store: Store) {
    this.store = store;
    store.addControlSchema(
      'CREATE TABLE IF NOT EXISTS business_pack_library(id TEXT PRIMARY KEY,definition TEXT NOT NULL,limits TEXT NOT NULL,revision INTEGER NOT NULL,deleted INTEGER NOT NULL DEFAULT 0)',
    );
    for (const p of packCatalog()) {
      const d = businessPack(p.id, p.name);
      d.modules = p.modules.map((m) => ({
        id: m.id,
        name: m.name,
        description: m.description,
        requires: m.requires,
        models: m.models.map((m) => m.id),
      }));
      store
        .control()
        .prepare('INSERT OR IGNORE INTO business_pack_library VALUES (?,?,?,?,0)')
        .run(p.id, JSON.stringify(validateDefinition(d)), p.limits, 1);
    }
  }
  get(id: string) {
    const row = this.store
      .control()
      .prepare('SELECT * FROM business_pack_library WHERE id=? AND deleted=0')
      .get(id);
    assert(row, 'Business pack not found.', 404);
    return {
      id,
      revision: Number(row.revision),
      definition: JSON.parse(row.definition as string) as Definition,
      limits: String(row.limits),
    };
  }
  list() {
    return this.store
      .control()
      .prepare('SELECT id FROM business_pack_library WHERE deleted=0 ORDER BY rowid')
      .all()
      .map((row) => {
        const p = this.get(String(row.id)),
          d = p.definition;
        return {
          id: p.id,
          name: d.name,
          description: d.description,
          limits: p.limits,
          version: String(p.revision),
          revision: p.revision,
          modules: workspaceModules(d).map((m) => ({
            ...m,
            models: m.models.map((id) => ({ id, name: d.models.find((m) => m.id === id)!.name })),
            workflows: d.workflows.filter((w) => m.models.includes(w.model)).length,
          })),
        };
      });
  }
  save(
    source: Definition,
    name: string,
    description: string,
    actor: string,
    id?: string,
    expected?: number,
  ) {
    return this.store.transaction(() => {
      const d = structuredClone(source);
      d.name = name;
      d.description = description;
      d.modules = workspaceModules(d);
      const loose = d.models.filter(
        (m) => !d.modules!.some((group) => group.models.includes(m.id)),
      );
      if (loose.length) {
        let key = 'additional_records',
          i = 2;
        while (d.modules.some((m) => m.id === key)) key = 'additional_records_' + i++;
        d.modules.push({
          id: key,
          name: 'Additional records',
          description: 'Models not assigned to another module.',
          models: loose.map((m) => m.id),
          requires: [],
        });
      }
      delete d.packSource;
      delete d.workspaceKind;
      delete d.businessPacks;
      validateDefinition(d);
      let revision = 1,
        limits =
          'Custom business pack. Models, fields, roles, safeguards and workflows are editable in its workspace.';
      if (id) {
        const old = this.get(id);
        assert(
          old.revision === expected,
          'Pack changed in another window. Start a new draft from the latest template or save as a new pack.',
          409,
        );
        revision = old.revision + 1;
        limits = old.limits;
        this.store
          .control()
          .prepare('UPDATE business_pack_library SET definition=?,revision=? WHERE id=?')
          .run(JSON.stringify(d), revision, id);
      } else {
        id = 'custom_' + randomUUID().replaceAll('-', '').slice(0, 16);
        this.store
          .control()
          .prepare('INSERT INTO business_pack_library VALUES (?,?,?,?,0)')
          .run(id, JSON.stringify(d), limits, revision);
      }
      this.store.audit('system', actor, 'pack.saved', null, id, { revision, name });
      return this.get(id);
    });
  }
  create(name: string, description: string, actor: string, from?: string) {
    assert(from === undefined || typeof from === 'string', 'Choose a valid source pack.');
    const source = from ? this.get(from).definition : preset('blank', name);
    return this.save(source, name, description, actor);
  }
  delete(id: string, revision: number, actor: string) {
    this.store.transaction(() => {
      assert(this.get(id).revision === revision, 'Pack changed. Refresh before deleting.', 409);
      this.store
        .control()
        .prepare('UPDATE business_pack_library SET deleted=1,revision=revision+1 WHERE id=?')
        .run(id);
      this.store.audit('system', actor, 'pack.deleted', null, id, { revision });
    });
  }
  edit(id: string, fresh = false) {
    const p = this.get(id),
      drafts = this.store.apps().filter((d) => isPackEditor(d) && d.packSource?.id === id),
      recent = new Map(
        // Timestamps compare across databases; audit row IDs only count within one database.
        drafts.map((d) => [
          d.id,
          String(
            this.store
              .tenant(d.id)
              .prepare("SELECT COALESCE(MAX(at),'') AS recent FROM audit WHERE app=?")
              .get(d.id)!.recent,
          ),
        ]),
      ),
      existing = drafts.toSorted(
        (a, b) =>
          recent.get(b.id)!.localeCompare(recent.get(a.id)!) ||
          drafts.indexOf(b) - drafts.indexOf(a),
      )[0];
    if (existing && !fresh) return existing;
    const d = structuredClone(p.definition);
    d.workspaceKind = 'pack-editor';
    d.id = randomUUID();
    d.revision = 1;
    d.name = p.definition.name + ' — pack editor';
    d.packSource = { id, revision: p.revision };
    return validateDefinition(d);
  }
  instantiate(id: string, name: string, selected?: string[], namespace = '') {
    const p = this.get(id),
      d = structuredClone(p.definition),
      modules = workspaceModules(d);
    assert(
      typeof namespace === 'string' && (!namespace || /^[a-z][a-z0-9_]{0,11}$/.test(namespace)),
      'Use a namespace of at most 12 lowercase letters, digits or underscores, starting with a letter.',
    );
    assert(
      selected === undefined ||
        (Array.isArray(selected) &&
          selected.length > 0 &&
          selected.every((id) => modules.some((m) => m.id === id))),
      'Select valid business modules.',
    );
    const chosen = new Set<string>();
    const add = (id: string) => {
      if (chosen.has(id)) return;
      chosen.add(id);
      modules.find((m) => m.id === id)!.requires.forEach(add);
    };
    (selected || modules.map((m) => m.id)).forEach(add);
    const models = new Set(
      selected === undefined
        ? d.models.map((m) => m.id)
        : modules.filter((m) => chosen.has(m.id)).flatMap((m) => m.models),
    );
    let changed = true;
    while (changed) {
      changed = false;
      for (const m of d.models.filter((m) => models.has(m.id)))
        for (const f of m.fields)
          for (const target of [f.relation, f.rollup?.model])
            if (target && !models.has(target)) {
              models.add(target);
              changed = true;
            }
    }
    d.models = d.models.filter((m) => models.has(m.id));
    d.workflows = d.workflows.filter((w) => models.has(w.model));
    if (d.automations) d.automations = d.automations.filter((a) => models.has(a.model));
    d.roles.forEach((r) => (r.permissions = r.permissions.filter((p) => models.has(p.model))));
    pruneExperience(d, models);
    const used = modules.filter((m) => chosen.has(m.id) || m.models.some((id) => models.has(id))),
      prefix = (id: string) => (namespace ? namespace + '_' + id : id);
    const moduleId = (id: string) =>
      'module_' +
      createHash('sha256')
        .update(p.id + ':' + namespace + ':' + id)
        .digest('hex')
        .slice(0, 20);
    d.modules = used.map((m) => ({
      ...m,
      id: moduleId(m.id),
      models: m.models.filter((id) => models.has(id)).map(prefix),
      requires: m.requires.filter((id) => used.some((m) => m.id === id)).map(moduleId),
    }));
    if (namespace) {
      for (const m of d.models) {
        m.id = prefix(m.id);
        for (const f of m.fields) {
          if (f.relation) f.relation = prefix(f.relation);
          if (f.rollup) f.rollup.model = prefix(f.rollup.model);
        }
        for (const section of m.form?.related || []) section.model = prefix(section.model);
      }
      for (const page of d.pages || []) {
        page.id = prefix(page.id);
        page.roles = page.roles.map((id) =>
          ['admin', 'member', 'viewer'].includes(id) ? id : prefix(id),
        );
        for (const w of page.widgets) if (w.model) w.model = prefix(w.model);
      }
      for (const a of d.recordActions || []) {
        a.id = prefix(a.id);
        a.model = prefix(a.model);
        a.roles = a.roles.map((id) =>
          ['admin', 'member', 'viewer'].includes(id) ? id : prefix(id),
        );
        for (const step of a.steps) if (step.type !== 'update') step.model = prefix(step.model);
      }
      for (const s of d.onboarding?.steps || []) if (s.model) s.model = prefix(s.model);
      prefixDocuments(d.documents || [], prefix);
      const role = (id: string) => (['admin', 'member', 'viewer'].includes(id) ? id : prefix(id));
      for (const r of d.roles) {
        r.id = role(r.id);
        r.permissions.forEach((p) => (p.model = prefix(p.model)));
      }
      for (const w of d.workflows) {
        w.id = prefix(w.id);
        w.model = prefix(w.model);
        w.transitions.forEach((t) => (t.roles = t.roles.map(role)));
      }
      for (const a of d.automations || []) {
        a.id = prefix(a.id);
        a.model = prefix(a.model);
        a.runAs = role(a.runAs);
        a.actions.forEach((step) => {
          if (step.type === 'notify') step.role = role(step.role);
        });
      }
    }
    d.id = randomUUID();
    d.name = name;
    d.revision = 1;
    d.workspaceKind = 'client';
    delete d.packSource;
    d.businessPacks = [
      {
        id: p.id,
        version: String(p.revision),
        namespace,
        modules: used.map((m) => m.id),
        models: d.models.map((m) => m.id),
        moduleModels: Object.fromEntries(
          used.map((m) => [m.id, m.models.filter((id) => models.has(id)).map(prefix)]),
        ),
      },
    ];
    return validateDefinition(d);
  }
}
