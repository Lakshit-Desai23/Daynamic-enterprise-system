import type { Store } from './store.ts';
import type { Principal } from './auth.ts';
import { assert } from './errors.ts';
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
export function report(
  store: Store,
  app: string,
  model: string,
  actor: string | Principal,
  params: URLSearchParams,
) {
  const d = store.definition(app),
    m = store.model(d, model);
  store.authorize(d, model, actor, 'read');
  const scope = store.scopeSql(d, model, actor);
  const metric = params.get('metric') || 'count',
    field = params.get('field') || '',
    group = params.get('group') || '';
  assert(['count', 'sum', 'avg', 'min', 'max'].includes(metric), 'Unknown report metric.');
  const { hidden } = store.fieldRules(d, model, actor);
  assert(
    !group || (m.fields.some((f) => f.id === group) && !hidden.has(group)),
    'Unknown grouping field.',
  );
  assert(metric === 'count' || !hidden.has(field), 'Choose a numeric metric field.');
  assert(
    metric === 'count' ||
      m.fields.some((f) => f.id === field && ['number', 'currency'].includes(f.type)),
    'Choose a numeric metric field.',
  );
  const groupExpr = group
      ? "COALESCE(CAST(json_extract(payload,?) AS TEXT),'(empty)')"
      : "'All records'",
    metricExpr =
      metric === 'count' ? 'COUNT(*)' : `${metric.toUpperCase()}(json_extract(payload,?))`;
  const args = [
    ...(group ? [`$.${group}`] : []),
    ...(metric === 'count' ? [] : [`$.${field}`]),
    app,
    model,
    ...scope.args,
  ];
  return store
    .tenant(app)
    .prepare(
      `SELECT ${groupExpr} AS label,${metricExpr} AS value,COUNT(*) AS records FROM records WHERE app=? AND model=?${scope.sql} GROUP BY label ORDER BY records DESC,label LIMIT 100`,
    )
    .all(...args);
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
