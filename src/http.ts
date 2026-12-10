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
/**
 * Where the app is reached. By default only from this computer (localhost). On a server,
 * FORMA_PUBLIC_URL names the public address or addresses (comma-separated), for example
 * https://app.example.com; the app then also answers there and listens on all interfaces.
 */
export function deployment(env: NodeJS.ProcessEnv = process.env) {
  const origins = String(env.FORMA_PUBLIC_URL || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => {
      let url: URL;
      try {
        url = new URL(s);
      } catch {
        throw new Error(`FORMA_PUBLIC_URL has an invalid address: ${s}`);
      }
      if (!['http:', 'https:'].includes(url.protocol) || url.pathname !== '/' || url.search)
        throw new Error(`FORMA_PUBLIC_URL must be like https://app.example.com, not ${s}`);
      return url.origin;
    });
  const published = origins.length > 0;
  return {
    origins,
    published,
    host: env.HOST || (published ? '0.0.0.0' : '127.0.0.1'),
    // Behind a proxy (Coolify, Nginx) the visitor's address is in X-Forwarded-For.
    trustProxy: env.FORMA_TRUST_PROXY ? env.FORMA_TRUST_PROXY === '1' : published,
    secure: origins.some((o) => o.startsWith('https://')),
  };
}
let site = deployment();
/** Re-reads the deployment settings; tests use it with their own values. */
export function configureDeployment(env: NodeJS.ProcessEnv = process.env) {
  site = deployment(env);
  return site;
}
export const currentDeployment = () => site;
/** Cookie attributes added on a site served over HTTPS. */
export const cookieSecurity = () => (site.secure ? '; Secure' : '');
/** The visitor's address, for sign-in limits. */
export function clientAddress(req: IncomingMessage) {
  const forwarded = req.headers['x-forwarded-for'];
  if (site.trustProxy && typeof forwarded === 'string' && forwarded.trim())
    return forwarded.split(',')[0].trim().slice(0, 64);
  return req.socket.remoteAddress || 'local';
}
export function localRequest(req: IncomingMessage) {
  const host = String(req.headers.host ?? '').toLowerCase(),
    local = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host),
    origin = site.origins.find((o) => new URL(o).host === host);
  assert(
    local || origin,
    site.published
      ? 'This address is not set up for this app.'
      : 'This local application accepts localhost requests only.',
    403,
  );
  if (req.headers.origin)
    assert(
      req.headers.origin === (origin ?? `http://${host}`),
      'Cross-origin requests are blocked.',
      403,
    );
  assert(req.headers['sec-fetch-site'] !== 'cross-site', 'Cross-site requests are blocked.', 403);
}
export function headers(res: ServerResponse) {
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'self'; form-action 'self'; base-uri 'none'",
  );
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  if (site.secure) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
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
