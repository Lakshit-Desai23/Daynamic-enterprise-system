import type { Store } from './store.ts';
import type { Principal } from './auth.ts';
import { assert } from './errors.ts';
/** The WHERE clause for a person's records: their row scope, search, one field value and a date range. */
function recordFilters(
  store: Store,
  app: string,
  d: ReturnType<Store['definition']>,
  m: ReturnType<Store['model']>,
  model: string,
  actor: string | Principal,
  params: URLSearchParams,
  hidden: Set<string>,
) {
  const search = params.get('search') || '';
  assert(search.length <= 200, 'Invalid pagination or search.');
  const scope = store.scopeSql(d, model, actor);
  let where = 'app=? AND model=?' + scope.sql;
  const values: any[] = [app, model, ...scope.args];
  if (search) {
    // Hidden fields are never searched, or a match would reveal their contents.
    where += ` AND EXISTS (SELECT 1 FROM json_each(records.payload) WHERE instr(lower(CAST(value AS TEXT)),lower(?))>0${hidden.size ? ` AND key NOT IN (${[...hidden].map(() => '?').join(',')})` : ''})`;
    values.push(search, ...hidden);
  }
  const field = params.get('filterField'),
    filter = params.get('filterValue');
  if (field) {
    assert(
      m.fields.some((f) => f.id === field) && !hidden.has(field) && filter !== null,
      'Invalid filter.',
    );
    where +=
      m.fields.find((f) => f.id === field)!.type === 'multiselect'
        ? ' AND EXISTS (SELECT 1 FROM json_each(records.payload,?) WHERE value=?)'
        : ' AND CAST(json_extract(payload,?) AS TEXT)=?';
    values.push(`$.${field}`, filter);
  }
  // Calendar: records whose date field falls in [rangeFrom, rangeTo).
  const rangeField = params.get('rangeField');
  if (rangeField) {
    const from = params.get('rangeFrom') || '',
      to = params.get('rangeTo') || '';
    assert(
      m.fields.some(
        (f) => f.id === rangeField && ['date', 'datetime'].includes(f.type) && !hidden.has(f.id),
      ) &&
        /^\d{4}-\d{2}-\d{2}$/.test(from) &&
        /^\d{4}-\d{2}-\d{2}$/.test(to),
      'Invalid date range.',
    );
    where += ' AND json_extract(payload,?)>=? AND json_extract(payload,?)<?';
    values.push(`$.${rangeField}`, from, `$.${rangeField}`, to);
  }
  return { where, values };
}
export function queryRecords(
  store: Store,
  app: string,
  model: string,
  actor: string | Principal,
  params: URLSearchParams,
) {
  const d = store.definition(app),
    m = store.model(d, model);
  store.authorize(d, model, actor, 'read');
  const page = Number(params.get('page') || 1),
    size = Number(params.get('size') || 50),
    search = params.get('search') || '',
    sort = params.get('sort') || '',
    direction = params.get('direction') || 'asc';
  assert(
    Number.isInteger(page) &&
      page > 0 &&
      page <= 1000000 &&
      Number.isInteger(size) &&
      size >= 1 &&
      size <= 200 &&
      search.length <= 200,
    'Invalid pagination or search.',
  );
  const { hidden } = store.fieldRules(d, model, actor);
  assert(
    !sort || (m.fields.some((f) => f.id === sort) && !hidden.has(sort)),
    'Unknown sort field.',
  );
  assert(['asc', 'desc'].includes(direction), 'Invalid sort order.');
  const { where, values } = recordFilters(store, app, d, m, model, actor, params, hidden);
  const total = Number(
    store
      .tenant(app)
      .prepare(`SELECT COUNT(*) AS n FROM records WHERE ${where}`)
      .get(...values)!.n,
  );
  const order = sort ? `json_extract(payload,?) ${direction.toUpperCase()},id` : 'created DESC,id';
  const args = [...values, ...(sort ? [`$.${sort}`] : []), size, (page - 1) * size];
  const rows = store
    .tenant(app)
    .prepare(`SELECT * FROM records WHERE ${where} ORDER BY ${order} LIMIT ? OFFSET ?`)
    .all(...args)
    .map((r) => store.redact(d, model, actor, store.decode(r)));
  // Totals of every number and amount field the person may see, over all matching records.
  let totals: Record<string, number> | undefined;
  if (params.get('totals') === '1') {
    const numeric = m.fields.filter(
      (f) => ['number', 'currency'].includes(f.type) && !hidden.has(f.id),
    );
    const sums = numeric.length
      ? store
          .tenant(app)
          .prepare(
            `SELECT ${numeric.map((_, i) => `COALESCE(SUM(json_extract(payload,?)),0) AS t${i}`).join(',')} FROM records WHERE ${where}`,
          )
          .get(...numeric.map((f) => `$.${f.id}`), ...values)!
      : {};
    totals = Object.fromEntries(
      numeric.map((f, i) => [f.id, Math.round(Number(sums[`t${i}`]) * 100) / 100]),
    );
  }
  return {
    rows,
    total,
    page,
    size,
    pages: Math.max(1, Math.ceil(total / size)),
    ...(totals ? { totals } : {}),
  };
}
const pad = (n: number) => String(n).padStart(2, '0');
const day = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
/** [from, to) of a named date range, as YYYY-MM-DD, in the server's local time. */
export function rangeDates(range: string, now: Date) {
  const y = now.getFullYear(),
    m = now.getMonth();
  if (range === 'this-month') return [day(new Date(y, m, 1)), day(new Date(y, m + 1, 1))];
  if (range === 'last-month') return [day(new Date(y, m - 1, 1)), day(new Date(y, m, 1))];
  if (range === 'last-3-months') return [day(new Date(y, m - 2, 1)), day(new Date(y, m + 1, 1))];
  if (range === 'this-year') return [day(new Date(y, 0, 1)), day(new Date(y + 1, 0, 1))];
  if (range === 'last-year') return [day(new Date(y - 1, 0, 1)), day(new Date(y, 0, 1))];
  return null;
}
export const periods = ['day', 'week', 'month', 'quarter', 'year'] as const;
/** The label of a report group, as SQL over g, the grouping field's value. */
export function groupLabel(period: string) {
  if (period === 'day') return "COALESCE(substr(g,1,10),'(empty)')";
  if (period === 'month') return "COALESCE(substr(g,1,7),'(empty)')";
  if (period === 'year') return "COALESCE(substr(g,1,4),'(empty)')";
  if (period === 'quarter')
    return "COALESCE(substr(g,1,4)||'-Q'||((CAST(substr(g,6,2) AS INTEGER)+2)/3),'(empty)')";
  if (period === 'week') return "COALESCE(strftime('%Y-W%W',substr(g,1,10)),'(empty)')";
  return "COALESCE(CAST(g AS TEXT),'(empty)')";
}
/**
 * A grouped report over the records a person may see: a count, sum, average, minimum or maximum,
 * grouped by a field (dates by day, week, month, quarter or year), with the same filters as a
 * list. With drill, the records of one group instead.
 */
function reportQuery(
  store: Store,
  app: string,
  model: string,
  actor: string | Principal,
  params: URLSearchParams,
) {
  const d = store.definition(app),
    m = store.model(d, model);
  store.authorize(d, model, actor, 'read');
  const metric = params.get('metric') || 'count',
    field = params.get('field') || '',
    group = params.get('group') || '',
    period = params.get('period') || '',
    order = params.get('order') || '',
    drill = params.get('drill');
  assert(['count', 'sum', 'avg', 'min', 'max'].includes(metric), 'Unknown report metric.');
  const { hidden } = store.fieldRules(d, model, actor);
  const groupField = m.fields.find((f) => f.id === group);
  assert(!group || (groupField && !hidden.has(group)), 'Unknown grouping field.');
  assert(metric === 'count' || !hidden.has(field), 'Choose a numeric metric field.');
  assert(
    metric === 'count' ||
      m.fields.some((f) => f.id === field && ['number', 'currency'].includes(f.type)),
    'Choose a numeric metric field.',
  );
  assert(
    !period ||
      ((periods as readonly string[]).includes(period) &&
        !!groupField &&
        ['date', 'datetime'].includes(groupField.type)),
    'A period needs a date field to group by.',
  );
  assert(['', 'records', 'value', 'label'].includes(order), 'Unknown report order.');
  assert(drill === null || drill.length <= 200, 'Unknown report group.');
  const { where, values } = recordFilters(store, app, d, m, model, actor, params, hidden);
  const label = group ? groupLabel(period) : "'All records'",
    source = `SELECT records.*,${group ? 'json_extract(payload,?)' : 'NULL'} AS g,${metric === 'count' ? 'NULL' : 'json_extract(payload,?)'} AS v FROM records WHERE ${where}`,
    args = [
      ...(group ? [`$.${group}`] : []),
      ...(metric === 'count' ? [] : [`$.${field}`]),
      ...values,
    ];
  return { store, d, label, source, args, metric, period, order, drill };
}
/** The grouped figures of a report: label, value and number of records per group, up to 100. */
export function report(
  store: Store,
  app: string,
  model: string,
  actor: string | Principal,
  params: URLSearchParams,
) {
  const q = reportQuery(store, app, model, actor, params);
  const sorted =
    q.order === 'label' || (!q.order && q.period)
      ? 'label'
      : q.order === 'value'
        ? 'value DESC,label'
        : 'records DESC,label';
  const metricExpr = q.metric === 'count' ? 'COUNT(*)' : `${q.metric.toUpperCase()}(v)`;
  return store
    .tenant(app)
    .prepare(
      `SELECT ${q.label} AS label,${metricExpr} AS value,COUNT(*) AS records FROM (${q.source}) GROUP BY label ORDER BY ${sorted} LIMIT 100`,
    )
    .all(...q.args);
}
/** The records behind one group of a report (drill-down), newest first, up to 200. */
export function reportRecords(
  store: Store,
  app: string,
  model: string,
  actor: string | Principal,
  params: URLSearchParams,
) {
  const q = reportQuery(store, app, model, actor, params);
  assert(q.drill !== null, 'Choose a report group.');
  const rows = store
    .tenant(app)
    .prepare(`SELECT * FROM (${q.source}) WHERE ${q.label}=? ORDER BY created DESC,id LIMIT 201`)
    .all(...q.args, q.drill);
  return {
    rows: rows.slice(0, 200).map((r: any) => {
      const { g: _g, v: _v, ...record } = r;
      return store.redact(q.d, model, actor, store.decode(record));
    }),
    more: rows.length > 200,
  };
}
export function parseCsv(source: string): string[][] {
  assert(typeof source === 'string' && source.length <= 900000, 'CSV is too large.');
  const rows: string[][] = [];
  let row: string[] = [],
    cell = '',
    quoted = false,
    closed = false;
  for (let i = 0; i < source.length; i++) {
    const c = source[i];
    if (quoted) {
      if (c === '"') {
        if (source[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          quoted = false;
          closed = true;
        }
      } else cell += c;
      continue;
    }
    if (c === '"') {
      assert(!cell && !closed, 'Unexpected quote in CSV.');
      quoted = true;
    } else if (c === ',') {
      row.push(cell);
      cell = '';
      closed = false;
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && source[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
      closed = false;
    } else {
      assert(!closed, 'Unexpected content after closing CSV quote.');
      cell += c;
    }
  }
  assert(!quoted, 'CSV contains an unclosed quote.');
  if (cell || row.length || closed) {
    row.push(cell);
    rows.push(row);
  }
  assert(rows.length >= 1 && rows.length <= 501, 'Import a header and at most 500 records.');
  return rows;
}
export function importCsv(
  store: Store,
  app: string,
  model: string,
  actor: string | Principal,
  csv: string,
) {
  const parsed = parseCsv(csv.replace(/^\uFEFF/, '')),
    header = parsed.shift()!,
    d = store.definition(app),
    m = store.model(d, model);
  store.authorize(d, model, actor, 'create');
  assert(
    header.length > 0 &&
      new Set(header).size === header.length &&
      header.every((id) => m.fields.some((f) => f.id === id)),
    'CSV headers must be unique field identifiers.',
  );
  // An outer transaction plus savepoints makes an import all-or-nothing.
  return store.transaction(() => {
    let created = 0;
    for (const cells of parsed) {
      assert(
        cells.length === header.length,
        `CSV row ${created + 2} has the wrong number of columns.`,
      );
      const values = Object.fromEntries(
        header
          .filter(
            (id) =>
              !m.fields.find((f) => f.id === id)!.formula &&
              !m.fields.find((f) => f.id === id)!.rollup,
          )
          .map((id) => {
            const f = m.fields.find((f) => f.id === id)!,
              v = cells[header.indexOf(id)];
            let value: unknown = v === '' ? null : v;
            if (v !== '' && ['number', 'currency'].includes(f.type)) value = Number(v);
            if (v !== '' && f.type === 'multiselect')
              value = v
                .split(';')
                .map((part) => part.trim())
                .filter(Boolean);
            if (v !== '' && f.type === 'boolean') {
              assert(
                ['true', 'false'].includes(v),
                `CSV row ${created + 2}: booleans must be true or false.`,
              );
              value = v === 'true';
            }
            return [id, value];
          }),
      );
      store.create(app, model, values, actor);
      created++;
    }
    store.audit(app, actor, 'records.imported', model, null, { created });
    return { created };
  });
}
export function exportCsv(store: Store, app: string, model: string, actor: string | Principal) {
  const d = store.definition(app),
    m = store.model(d, model);
  store.authorize(d, model, actor, 'read');
  const rows = store
    .rawList(app, model)
    .filter((row) => store.canSee(store.definition(app), model, actor, row.values));
  const quote = (v: unknown) => '"' + String(v ?? '').replaceAll('"', '""') + '"';
  const { hidden } = store.fieldRules(d, model, actor),
    fields = m.fields.filter((f) => !hidden.has(f.id));
  return (
    '\uFEFF' +
    [
      fields.map((f) => quote(f.id)).join(','),
      ...rows.map((row) =>
        fields
          .map((f) => {
            let v = row.values[f.id];
            if (Array.isArray(v)) v = v.join('; ');
            if (typeof v === 'string' && /^[\s]*[=+\-@]/.test(v)) v = "'" + v;
            return quote(v);
          })
          .join(','),
      ),
    ].join('\r\n')
  );
}
