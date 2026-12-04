import { spawn } from 'node:child_process';
import { readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

// Runs the whole test suite with one database per application (works in any shell).
const tests = fileURLToPath(new URL('../tests/', import.meta.url));
const files = (await readdir(tests)).filter((f) => f.endsWith('.test.ts')).map((f) => tests + f);
const child = spawn(process.execPath, ['--test', ...files], {
  stdio: 'inherit',
  env: { ...process.env, FORMA_TENANCY: 'separate' },
});
child.on('exit', (code) => process.exit(code ?? 1));
