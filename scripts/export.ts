import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { Store } from '../src/store.ts';
import { compile } from '../src/compiler.ts';
import { zip } from '../src/zip.ts';
const [name, ...models] = process.argv.slice(2);
if (!name) {
  console.error('Usage: npm run export -- "Application name or ID" [model_id ...]');
  process.exit(1);
}
const store = new Store(fileURLToPath(new URL('../data/studio.sqlite', import.meta.url)));
try {
  const matches = store.apps().filter((d) => d.id === name || d.name === name);
  if (matches.length !== 1)
    throw new Error('Application name is missing or ambiguous. Use its exact ID.');
  const d = matches[0],
    result = await compile(
      d,
      models.length ? models : d.models.filter((m) => m.enabled).map((m) => m.id),
    );
  const filename =
    d.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'client-app';
  const out = new URL('../exports/', import.meta.url);
  await mkdir(out, { recursive: true });
  const target = new URL(filename + '-app.zip', out);
  await writeFile(target, zip(result.files));
  console.log(
    `Exported: ${fileURLToPath(target)}\nModels: ${result.definition.models.map((m) => m.id).join(', ')}\nWorkflows: ${result.workflows.join(', ') || 'none'}\nSource size: ${result.bytes} bytes\nNo client records are included.`,
  );
} finally {
  store.close();
}
