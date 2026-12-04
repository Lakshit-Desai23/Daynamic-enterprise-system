import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { assert } from '../src/errors.ts';
import { resetStudioData } from '../src/studio-reset.ts';

assert(
  process.argv.includes('--apply'),
  'Stop the server, then run npm run reset-data -- --apply. This removes all studio data except the retained owner and creates a recovery backup.',
);
const index = process.argv.indexOf('--keep-user');
if (index !== -1)
  assert(
    process.argv[index + 1] && !process.argv[index + 1].startsWith('--'),
    'Provide the owner ID after --keep-user.',
  );
const directory = resolve(
  process.env.FORMA_DATA_DIR || fileURLToPath(new URL('../data/', import.meta.url)),
);
console.log(
  JSON.stringify(
    await resetStudioData(directory, index === -1 ? undefined : process.argv[index + 1]),
    null,
    2,
  ),
);
