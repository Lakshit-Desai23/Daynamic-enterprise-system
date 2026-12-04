import { Store } from '../src/store.ts';
import { PackLibrary } from '../src/pack-library.ts';
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { preset } from '../src/presets.ts';
import { compile } from '../src/compiler.ts';
import { zip } from '../src/zip.ts';
import { assert } from '../src/errors.ts';
const kind = process.argv[2] || 'procurement';
assert(/^[a-z][a-z0-9_]{0,47}$/.test(kind), 'Choose a valid template or saved pack ID.');
const store = new Store(fileURLToPath(new URL('../data/studio.sqlite', import.meta.url)));
try {
  const library = new PackLibrary(store),
    legacy = ['crm', 'operations', 'procurement'].includes(kind);
  const definition = legacy
    ? preset(
        kind,
        kind === 'procurement' ? 'Purchasing Workspace' : kind.toUpperCase() + ' Workspace',
      )
    : library.instantiate(kind, library.get(kind).definition.name + ' Workspace');
  const result = await compile(
    definition,
    definition.models.map((m) => m.id),
  );
  await mkdir(new URL('../exports/', import.meta.url), { recursive: true });
  const target = new URL(`../exports/${kind}-template-app.zip`, import.meta.url);
  await writeFile(target, zip(result.files));
  console.log(
    JSON.stringify(
      {
        file: fileURLToPath(target),
        models: result.definition.models.length,
        workflows: result.workflows.length,
        automations: result.definition.automations?.length || 0,
        sourceBytes: result.bytes,
      },
      null,
      2,
    ),
  );
} finally {
  store.close();
}
