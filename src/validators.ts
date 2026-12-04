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
};
