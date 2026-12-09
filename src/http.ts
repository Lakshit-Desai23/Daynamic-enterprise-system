import type { IncomingMessage, ServerResponse } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, sep, extname } from 'node:path';
import { AppError, assert } from './errors.ts';
export function json(res: ServerResponse, value: unknown, status = 200) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(JSON.stringify(value));
}
export async function body(req: IncomingMessage): Promise<any> {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    assert(size <= 1024 * 1024, 'Request body exceeds 1 MB.', 413);
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString());
  } catch {
    throw new AppError('Request must contain valid JSON.');
  }
}
export function localRequest(req: IncomingMessage) {
  const host = req.headers.host ?? '';
  assert(
    /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host),
    'This local application accepts localhost requests only.',
    403,
  );
  if (req.headers.origin)
    assert(req.headers.origin === `http://${host}`, 'Cross-origin requests are blocked.', 403);
  assert(req.headers['sec-fetch-site'] !== 'cross-site', 'Cross-site requests are blocked.', 403);
}
export function headers(res: ServerResponse) {
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'self'; form-action 'self'; base-uri 'none'",
  );
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
}
export async function asset(path: string, root: string, res: ServerResponse) {
  const relative = path === '/' ? 'index.html' : decodeURIComponent(path).replace(/^\//, '');
  const file = resolve(root, relative);
  assert(file.startsWith(resolve(root) + sep), 'Invalid asset path.', 403);
  const types: Record<string, string> = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.webmanifest': 'application/manifest+json; charset=utf-8',
  };
  assert(types[extname(file)], 'Asset not found.', 404);
  try {
    const data = await readFile(file);
    res.writeHead(200, { 'Content-Type': types[extname(file)], 'Cache-Control': 'no-cache' });
    res.end(data);
  } catch {
    throw new AppError('Asset not found.', 404);
  }
}
export function failure(res: ServerResponse, error: unknown) {
  if (res.headersSent) {
    res.end();
    return;
  }
  if (!(error instanceof AppError)) console.error(error);
  json(
    res,
    { error: error instanceof AppError ? error.message : 'An internal error occurred.' },
    error instanceof AppError ? error.status : 500,
  );
}
