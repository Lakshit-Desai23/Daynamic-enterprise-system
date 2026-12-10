// Included in generated applications. Run from the new app bundle while the server is stopped.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Store } from './src/store.ts';
import { previewMigration, applyMigration } from './src/lifecycle.ts';
import { acquireRuntimeLock } from './src/runtime-lock.ts';
import { assert } from './src/errors.ts';
const root = new URL('./', import.meta.url),
  // The same data folder as the server: ./data, or FORMA_DATA_DIR on a server.
  data = process.env.FORMA_DATA_DIR
    ? pathToFileURL(process.env.FORMA_DATA_DIR.replace(/\/?$/, '/'))
    : new URL('./data/', root);
await mkdir(data, { recursive: true });
const unlock = await acquireRuntimeLock(fileURLToPath(new URL('runtime.lock', data)));
let store: Store | undefined;
try {
  store = new Store(fileURLToPath(new URL('app.sqlite', data)), 'shared');
  const target = JSON.parse(await readFile(new URL('app.json', root), 'utf8')),
    current = store.apps()[0];
  assert(
    current,
    'No existing app database was found. Start the app normally for its first installation.',
  );
  assert(target.id === current.id, 'This bundle belongs to a different app.');
  const args = process.argv.slice(2),
    defaultsIndex = args.indexOf('--defaults');
  let defaults: any = {};
  if (defaultsIndex >= 0) {
    assert(args[defaultsIndex + 1], 'Provide a defaults-plan JSON path.');
    const plan = JSON.parse(await readFile(args[defaultsIndex + 1], 'utf8'));
    defaults = plan.defaults || plan;
  }
  // A studio plan may cover more models than the selected client bundle.
  defaults = Object.fromEntries(
    Object.entries(defaults).filter(([id]) => target.models.some((m: any) => m.id === id)),
  );
  target.revision = current.revision;
  const input = {
      definition: target,
      revision: current.revision,
      defaults,
      allowRemoval: args.includes('--allow-removal'),
    },
    planPath = new URL('pending-migration.json', data);
  if (args.includes('--apply')) {
    const planned = JSON.parse(await readFile(planPath, 'utf8'));
    const preview = previewMigration(store, current.id, input);
    assert(
      preview.token === planned.token,
      'Data or target definition changed. Run the preview command again.',
    );
    const result = await applyMigration(
      store,
      current.id,
      { ...input, token: planned.token },
      'local-migration',
      fileURLToPath(new URL('backups/', data)),
    );
    await writeFile(new URL('app.json', root), JSON.stringify(result.definition, null, 2) + '\n');
    console.log(
      JSON.stringify(
        {
          applied: true,
          revision: result.definition.revision,
          backup: result.backup,
          updated: result.updated,
          removed: result.removed,
        },
        null,
        2,
      ),
    );
  } else {
    const preview = previewMigration(store, current.id, input);
    await writeFile(planPath, JSON.stringify(preview, null, 2));
    console.log(
      JSON.stringify(
        {
          ...preview,
          nextCommand:
            'npm run migrate -- --apply (repeat the same --defaults and --allow-removal options)',
        },
        null,
        2,
      ),
    );
  }
} finally {
  store?.close();
  await unlock();
}
