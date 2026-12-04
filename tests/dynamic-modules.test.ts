import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Store } from '../src/store.ts';
import { PackLibrary } from '../src/pack-library.ts';
import { isPackEditor } from '../src/workspace-kind.ts';
import { moduleRemoval, workspaceModules } from '../src/modules.ts';
import { validateDefinition } from '../src/definition.ts';
import { preset } from '../src/presets.ts';
import { plan } from '../src/compiler.ts';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { previewMigration, applyMigration } from '../src/lifecycle.ts';
test('packs can be created blank or copied, deleted from the catalog and recreated without client changes', () => {
  const s = new Store();
  try {
    const library = new PackLibrary(s),
      client = preset('crm', 'Client');
    s.addApp(client);
    const blank = library.create('Construction', 'Custom operations', 'admin');
    assert.equal(blank.definition.models.length, 0);
    assert.equal(blank.definition.workflows.length, 0);
    assert.equal(library.edit(blank.id).workspaceKind, 'pack-editor');
    const copy = library.create('My ERP', 'A separate copy', 'admin', 'erp');
    assert.equal(copy.definition.models.length, 17);
    assert.notEqual(copy.id, 'erp');
    copy.definition.models[0].name = 'Changed';
    assert.notEqual(library.get('erp').definition.models[0].name, 'Changed');
    library.delete(blank.id, 1, 'admin');
    assert(!library.list().some((p) => p.id === blank.id));
    assert.equal(s.apps().length, 1);
    assert.equal(s.definition(client.id).name, 'Client');
    assert(library.create('Construction', 'Recreated', 'admin').id);
    assert.throws(() => library.create('', 'Invalid', 'admin'), /Name or description/);
  } finally {
    s.close();
  }
});
test('pack drafts are distinct from clients, support legacy drafts and resume without losing edits', () => {
  const s = new Store();
  try {
    const library = new PackLibrary(s),
      client = preset('crm', 'Client project');
    client.packSource = { id: 'erp', revision: 1 };
    assert(!isPackEditor(client));
    client.name = 'ERP — pack editor';
    client.workspaceKind = 'client';
    assert(!isPackEditor(client));
    delete client.workspaceKind;
    assert(isPackEditor(client));
    delete client.packSource;
    assert(!isPackEditor(client));
    const first = library.edit('erp');
    assert(isPackEditor(first));
    s.addApp(first);
    first.models[0].description = 'Keep this unsaved-to-library edit';
    s.saveDefinition(first, 1);
    const resumed = library.edit('erp');
    assert.equal(resumed.id, first.id);
    assert.equal(resumed.models[0].description, 'Keep this unsaved-to-library edit');
    assert.equal(s.apps().length, 1);
    const legacy = structuredClone(resumed);
    delete legacy.workspaceKind;
    legacy.id = crypto.randomUUID();
    legacy.revision = 3;
    s.addApp(legacy);
    assert.equal(library.edit('erp').id, legacy.id);
    assert.equal(s.apps().length, 2);
    const fresh = library.edit('erp', true);
    assert.notEqual(fresh.id, legacy.id);
    assert.equal(fresh.models[0].description, library.get('erp').definition.models[0].description);
    s.addApp(fresh);
    assert.equal(library.edit('erp').id, fresh.id);
    const installation = library.instantiate('erp', 'Client project');
    assert.equal(installation.workspaceKind, 'client');
    assert(!isPackEditor(installation));
  } finally {
    s.close();
  }
});
test('library templates retain edits and deletion across restarts; installed apps remain independent', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'forma library ')),
    path = join(dir, 'library.sqlite');
  let s = new Store(path);
  try {
    let lib = new PackLibrary(s);
    const installed = lib.instantiate('erp', 'Client', ['billing']),
      edit = lib.edit('erp');
    edit.models
      .find((m) => m.id === 'products')!
      .fields.push({ id: 'brand', name: 'Brand', type: 'text', required: false });
    edit.workflows.find((w) => w.model === 'invoices')!.name = 'Custom billing process';
    edit.modules!.find((m) => m.id === 'billing')!.name = 'Client billing';
    const saved = lib.save(edit, 'Custom ERP', 'Edited business pack', 'admin', 'erp', 1);
    assert.equal(saved.revision, 2);
    assert(
      !installed.models.find((m) => m.id === 'products')!.fields.some((f) => f.id === 'brand'),
    );
    const next = lib.instantiate('erp', 'Next', ['billing'], 'client');
    assert(
      next.models.find((m) => m.id === 'client_products')!.fields.some((f) => f.id === 'brand'),
    );
    assert(next.workflows.some((w) => w.name === 'Custom billing process'));
    validateDefinition(next);
    assert(next.modules!.some((m) => m.name === 'Client billing'));
    assert.throws(() => lib.save(edit, 'Wrong', 'Stale', 'admin', 'erp', 1), /changed/);
    lib.delete('hrms', 1, 'admin');
    s.close();
    s = new Store(path);
    lib = new PackLibrary(s);
    assert(!lib.list().some((p) => p.id === 'hrms'));
    assert.equal(lib.get('erp').revision, 2);
    assert.throws(() => lib.instantiate('hrms', 'Removed'), /not found/);
  } finally {
    s.close();
    await rm(dir, { recursive: true, force: true });
  }
});
test('new reusable packs include ungrouped models and preserve custom fields/workflows without copying data', () => {
  const s = new Store();
  try {
    const lib = new PackLibrary(s),
      d = preset('crm');
    s.addApp(d);
    s.create(d.id, 'leads', { name: 'Private record' }, 'admin');
    const saved = lib.save(d, 'My CRM', 'Reusable sales process', 'admin');
    assert.equal(saved.definition.modules!.length, 1);
    const next = lib.instantiate(saved.id, 'Another client', [saved.definition.modules![0].id]);
    assert.equal(next.models[0].id, 'leads');
    assert.equal(next.workflows.length, 1);
    assert(!JSON.stringify(saved.definition).includes('Private record'));
    assert.equal(s.rawList(d.id, 'leads').length, 1);
  } finally {
    s.close();
  }
});
test('module edits validate membership, missing dependencies and cycles; exports prune unused groups', () => {
  const s = new Store();
  try {
    const lib = new PackLibrary(s),
      d = lib.instantiate('erp', 'ERP');
    assert(d.modules!.length > 0);
    const bad = structuredClone(d);
    bad.modules![0].requires = [bad.modules![1].id];
    assert.throws(() => validateDefinition(bad), /cycle/);
    bad.modules![0].requires = ['missing'];
    assert.throws(() => validateDefinition(bad), /does not exist/);
    bad.modules![0].requires = [];
    bad.modules![0].models = ['missing'];
    assert.throws(() => validateDefinition(bad), /Invalid module/);
    const built = plan(d, ['invoices']).definition;
    assert.equal(built.modules!.length, 2);
    assert(!built.modules!.some((m) => m.name === 'Warehouse inventory'));
    validateDefinition(built);
  } finally {
    s.close();
  }
});
test('module removal supports group-only deletion, dependency review, cascades and shared models', () => {
  const s = new Store();
  try {
    const lib = new PackLibrary(s),
      d = lib.instantiate('erp', 'ERP'),
      billing = d.modules!.find((m) => m.name === 'Invoices & payments')!,
      masters = d.modules!.find((m) => m.name === 'Business masters')!;
    const detached = moduleRemoval(d, billing.id);
    assert.equal(detached.definition.models.length, d.models.length);
    assert.equal(detached.definition.workflows.length, d.workflows.length);
    validateDefinition(detached.definition);
    assert.throws(() => moduleRemoval(d, masters.id, true), /depends/);
    const deleted = moduleRemoval(d, billing.id, true);
    assert(deleted.models.some((m) => m.id === 'invoices'));
    assert(!deleted.definition.workflows.some((w) => w.model === 'invoices'));
    validateDefinition(deleted.definition);
    const all = moduleRemoval(d, masters.id, true, true);
    assert.equal(all.definition.models.length, 0);
    validateDefinition(all.definition);
    d.modules!.push({
      id: 'shared_invoice',
      name: 'Shared invoice',
      description: 'Shared ownership',
      models: ['invoices'],
      requires: [],
    });
    assert.throws(() => moduleRemoval(d, billing.id, true), /references a removed model/);
    d.modules!.find((m) => m.id === 'shared_invoice')!.models = [...billing.models];
    const shared = moduleRemoval(d, billing.id, true);
    assert.equal(shared.models.length, 0);
    validateDefinition(shared.definition);
  } finally {
    s.close();
  }
});
test('removing a populated module requires migration, previews records and retains a backup', async () => {
  const s = new Store(),
    dir = await mkdtemp(join(tmpdir(), 'forma module migration '));
  try {
    const d = preset('crm');
    d.modules = [
      { id: 'sales', name: 'Sales', description: 'Sales process', models: ['leads'], requires: [] },
    ];
    s.addApp(d);
    s.create(d.id, 'leads', { name: 'Existing' }, 'admin');
    const proposal = validateDefinition(moduleRemoval(d, 'sales', true).definition);
    assert.throws(() => s.saveDefinition(structuredClone(proposal), 1), /records before removing/);
    const input = { definition: proposal, revision: 1, defaults: {}, allowRemoval: true },
      preview = previewMigration(s, d.id, input);
    assert.equal(preview.removed, 1);
    assert.equal(s.rawList(d.id, 'leads').length, 1);
    const applied = await applyMigration(s, d.id, { ...input, token: preview.token }, 'admin', dir);
    assert(applied.backup);
    assert.equal(s.definition(d.id).models.length, 0);
    assert.equal(s.rawList(d.id, 'leads').length, 0);
  } finally {
    s.close();
    await rm(dir, { recursive: true, force: true });
  }
});
