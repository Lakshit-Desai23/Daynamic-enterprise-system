// Keep validators self-contained: the compiler serializes only selected functions.
export const validators = {
  text: (v: unknown) => typeof v === 'string' && v.length <= 10000,
  textarea: (v: unknown) => typeof v === 'string' && v.length <= 50000,
  email: (v: unknown) =>
    typeof v === 'string' && v.length <= 320 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v),
  phone: (v: unknown) => typeof v === 'string' && /^[+()\d\s.-]{5,30}$/.test(v),
  number: (v: unknown) => typeof v === 'number' && Number.isFinite(v),
  currency: (v: unknown) =>
    typeof v === 'number' &&
    Number.isFinite(v) &&
    Math.abs(v) <= 1e12 &&
    Math.abs(Math.round(v * 100) - v * 100) < 0.001,
  boolean: (v: unknown) => typeof v === 'boolean',
  date: (v: unknown) =>
    typeof v === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(v) &&
    !Number.isNaN(Date.parse(v)) &&
    new Date(v).toISOString().slice(0, 10) === v,
  select: (v: unknown, f: { options?: string[] }) =>
    typeof v === 'string' && !!f.options?.includes(v),
  relation: (v: unknown) => typeof v === 'string' && /^[\w-]{1,100}$/.test(v),
  multiselect: (v: unknown, f: { options?: string[] }) =>
    Array.isArray(v) &&
    v.length <= 100 &&
    new Set(v).size === v.length &&
    v.every((o) => typeof o === 'string' && !!f.options?.includes(o)),
  user: (v: unknown) => typeof v === 'string' && /^[\w-]{1,100}$/.test(v),
  file: (v: unknown) => typeof v === 'string' && /^[0-9a-f-]{36}$/.test(v),
  image: (v: unknown) => typeof v === 'string' && /^[0-9a-f-]{36}$/.test(v),
  // A drawn signature is stored as a PNG attachment of the record.
  signature: (v: unknown) => typeof v === 'string' && /^[0-9a-f-]{36}$/.test(v),
  // GPS position as "latitude,longitude" in decimal degrees, such as 21.170240,72.831061.
  location: (v: unknown) => {
    if (typeof v !== 'string') return false;
    const m = /^(-?\d{1,2}(?:\.\d{1,7})?),(-?\d{1,3}(?:\.\d{1,7})?)$/.exec(v);
    return !!m && Math.abs(Number(m[1])) <= 90 && Math.abs(Number(m[2])) <= 180;
  },
  // Local wall-clock date and time as entered (YYYY-MM-DDTHH:MM), without a time zone.
  datetime: (v: unknown) =>
    typeof v === 'string' &&
    /^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d$/.test(v) &&
    !Number.isNaN(Date.parse(v + ':00Z')) &&
    new Date(v + ':00Z').toISOString().slice(0, 16) === v,
  time: (v: unknown) => typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v),
  url: (v: unknown) => {
    if (typeof v !== 'string' || v.length > 2048 || !/^https?:\/\//i.test(v)) return false;
    try {
      return ['http:', 'https:'].includes(new URL(v).protocol);
    } catch {
      return false;
    }
  },
};
