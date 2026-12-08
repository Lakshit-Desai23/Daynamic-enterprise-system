// Time-based one-time codes (RFC 6238: SHA-1, 30 seconds, 6 digits) for two-step sign-in with an
// authenticator app such as Google Authenticator or Microsoft Authenticator.
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32(bytes: Buffer) {
  let bits = 0,
    value = 0,
    out = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += alphabet[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += alphabet[(value << (5 - bits)) & 31];
  return out;
}
export function fromBase32(text: string) {
  const clean = text.replace(/[\s=]/g, '').toUpperCase();
  let bits = 0,
    value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const index = alphabet.indexOf(ch);
    if (index < 0) throw new Error('Invalid base32 secret.');
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}
/** A new 160-bit secret, as base32 for the authenticator app. */
export const newSecret = () => base32(randomBytes(20));

export function totp(secret: string, step: number) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const mac = createHmac('sha1', fromBase32(secret)).update(counter).digest(),
    offset = mac[mac.length - 1] & 15,
    code = (mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000;
  return String(code).padStart(6, '0');
}
export const stepAt = (ms: number) => Math.floor(ms / 30_000);

/**
 * The time step of a valid code, allowing one step of clock drift either way, or null. A step at
 * or before `lastStep` is refused, so a code cannot be used twice.
 */
export function verifyTotp(secret: string, code: unknown, now = Date.now(), lastStep = 0) {
  if (typeof code !== 'string' || !/^\d{6}$/.test(code.replace(/\s/g, ''))) return null;
  const clean = Buffer.from(code.replace(/\s/g, ''));
  const current = stepAt(now);
  for (const step of [current - 1, current, current + 1]) {
    if (step <= lastStep) continue;
    if (timingSafeEqual(Buffer.from(totp(secret, step)), clean)) return step;
  }
  return null;
}

/** Ten one-time recovery codes such as 7KQ2-M9XD-4TPA, and their hashes for storage. */
export function recoveryCodes() {
  const codes = Array.from({ length: 10 }, () => {
    const raw = base32(randomBytes(8)).slice(0, 12);
    return `${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}`;
  });
  return { codes, hashes: codes.map(recoveryHash) };
}
export const recoveryHash = (code: string) =>
  createHash('sha256').update(code.replace(/[\s-]/g, '').toUpperCase()).digest('hex');

export function otpauthUri(secret: string, account: string, issuer: string) {
  const label = encodeURIComponent(issuer) + ':' + encodeURIComponent(account);
  return `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
}
