import type { Store } from './store.ts';
import type { Definition, DocumentTemplate, Model, RecordRow } from './types.ts';
import type { Principal } from './auth.ts';
import { roleOf } from './auth.ts';
import { assert } from './errors.ts';
import { matches, validateCondition } from './predicates.ts';

const identifier = /^[a-z][a-z0-9_]{0,47}$/;
const text = (v: unknown, max = 120) =>
  typeof v === 'string' && v.trim().length > 0 && v.length <= max;
const fieldList = (m: Model, list: unknown, max: number) =>
  Array.isArray(list) &&
  list.length <= max &&
  new Set(list).size === list.length &&
  list.every((id) => typeof id === 'string' && m.fields.some((f) => f.id === id));

/** Validates printable document templates (invoices, quotations, receipts). */
export function validateDocuments(d: Definition) {
  if (d.documents === undefined) return;
  assert(Array.isArray(d.documents) && d.documents.length <= 50, 'Invalid document template list.');
  const seen = new Set<string>();
  for (const t of d.documents) {
    assert(
      t && typeof t.id === 'string' && identifier.test(t.id) && !seen.has(t.id),
      'Invalid or duplicate document template identifier.',
    );
    seen.add(t.id);
    const m = d.models.find((x) => x.id === t.model);
    assert(m, 'A document template needs an existing model.');
    assert(text(t.name) && text(t.title, 80), 'Enter a document name and printed title.');
    assert(
      Array.isArray(t.roles) &&
        t.roles.length > 0 &&
        t.roles.every((r) => d.roles.some((x) => x.id === r)),
      `${t.name}: choose roles that may print it.`,
    );
    if (t.number !== undefined)
      assert(
        m.fields.some((f) => f.id === t.number),
        `${t.name}: unknown number field.`,
      );
    if (t.date !== undefined)
      assert(
        m.fields.some((f) => f.id === t.date && ['date', 'datetime'].includes(f.type)),
        `${t.name}: the document date must be a date field.`,
      );
    assert(fieldList(m, t.details, 30), `${t.name}: invalid detail fields.`);
    assert(fieldList(m, t.totals, 12), `${t.name}: invalid total fields.`);
    if (t.party) {
      const link = m.fields.find((f) => f.id === t.party!.relation && f.type === 'relation'),
        target = link && d.models.find((x) => x.id === link.relation);
      assert(
        target &&
          t.party.fields.length > 0 &&
          fieldList(target, t.party.fields, 10) &&
          (t.party.title === undefined || text(t.party.title, 60)),
        `${t.name}: choose a relationship and the fields to print for the other party.`,
      );
    }
    if (t.lines) {
      const lines = d.models.find((x) => x.id === t.lines!.model);
      assert(
        lines &&
          lines.fields.some(
            (f) => f.id === t.lines!.relation && f.type === 'relation' && f.relation === m.id,
          ) &&
          t.lines.columns.length > 0 &&
          fieldList(lines, t.lines.columns, 8),
        `${t.name}: line items need a child model linked to ${m.name} and up to 8 columns.`,
      );
    }
    assert(
      t.terms === undefined || (typeof t.terms === 'string' && t.terms.length <= 2000),
      `${t.name}: terms can have at most 2000 characters.`,
    );
    assert(
      t.accent === undefined || (typeof t.accent === 'string' && /^#[0-9a-f]{6}$/i.test(t.accent)),
      `${t.name}: the accent colour must look like #176b52.`,
    );
    if (t.condition) validateCondition(m, t.condition);
  }
}

/** Keeps templates whose model is exported; drops line items whose model is not. */
export function pruneDocuments(d: Definition, selected: Set<string>) {
  if (!d.documents) return;
  d.documents = d.documents
    .filter((t) => selected.has(t.model))
    .map((t) => {
      const copy = structuredClone(t);
      if (copy.lines && !selected.has(copy.lines.model)) delete copy.lines;
      return copy;
    });
}

/** Renames template models and roles when a pack is installed under a namespace. */
export function prefixDocuments(documents: DocumentTemplate[], prefix: (id: string) => string) {
  const role = (id: string) => (['admin', 'member', 'viewer'].includes(id) ? id : prefix(id));
  for (const t of documents) {
    t.id = prefix(t.id);
    t.model = prefix(t.model);
    t.roles = t.roles.map(role);
    if (t.lines) t.lines.model = prefix(t.lines.model);
  }
}

const readable = (d: Definition, actor: string | Principal, model: string) =>
  !!d.roles
    .find((r) => r.id === roleOf(actor))
    ?.permissions.some((p) => p.model === model && p.read);

/**
 * Everything needed to print one record as a document. Relationship values are replaced by the
 * related record's name, and only when the person may read that model; line items and the other
 * party are left out when the person cannot read them.
 */
export function documentData(
  store: Store,
  d: Definition,
  actor: string | Principal,
  model: string,
  id: string,
  templateId: string,
) {
  const t = d.documents?.find((x) => x.id === templateId && x.model === model);
  assert(t && t.roles.includes(roleOf(actor)), 'This document is not available to your role.', 403);
  const m = store.model(d, model),
    row = store.read(d.id, model, id, actor, d);
  assert(
    !t.condition || matches(t.condition, row.values[t.condition.field]),
    'This document is not available for the record in its current state.',
    409,
  );
  const labels = new Map<string, string>();
  const label = (target: string, value: unknown) => {
    if (typeof value !== 'string') return value;
    // Without read access the related record is printed as a dash, never as its identifier.
    if (!readable(d, actor, target)) return null;
    const key = target + '/' + value;
    if (!labels.has(key)) {
      const targetModel = d.models.find((x) => x.id === target)!;
      let shown = value;
      try {
        const related = store.get(d.id, target, value).values;
        if (!store.canSee(d, target, actor, related)) return null;
        const first = targetModel.fields.find((f) => ['text', 'email', 'phone'].includes(f.type));
        shown = String(related.name ?? (first ? related[first.id] : '') ?? value) || value;
      } catch {
        // A deleted related record prints its stored identifier.
      }
      labels.set(key, shown);
    }
    return labels.get(key);
  };
  // Signatures print as the stored PNG, embedded so the print window needs no further requests.
  const signature = (source: Model, value: unknown) => {
    if (typeof value !== 'string') return value;
    let file: Record<string, unknown> | undefined;
    try {
      file = store
        .tenant(d.id)
        .prepare(
          "SELECT content FROM attachments WHERE app=? AND model=? AND id=? AND mime='image/png'",
        )
        .get(d.id, source.id, value);
    } catch {
      // Apps without the attachments table print the signature as missing.
    }
    return file
      ? 'data:image/png;base64,' + Buffer.from(file.content as Uint8Array).toString('base64')
      : null;
  };
  const shown = (source: Model, values: RecordRow['values']) =>
    Object.fromEntries(
      source.fields.map((f) => [
        f.id,
        f.type === 'relation'
          ? label(f.relation!, values[f.id])
          : f.type === 'signature'
            ? signature(source, values[f.id])
            : values[f.id],
      ]),
    );
  let party: { model: string; title?: string; values: Record<string, unknown> } | null = null;
  if (t.party) {
    const link = m.fields.find((f) => f.id === t.party!.relation)!,
      target = d.models.find((x) => x.id === link.relation)!,
      value = row.values[link.id];
    if (typeof value === 'string' && readable(d, actor, target.id))
      try {
        party = {
          model: target.id,
          title: t.party.title,
          values: shown(target, store.read(d.id, target.id, value, actor, d).values),
        };
      } catch {
        party = null;
      }
  }
  let lines: Record<string, unknown>[] | null = null;
  if (t.lines && readable(d, actor, t.lines.model)) {
    const lineModel = d.models.find((x) => x.id === t.lines!.model)!,
      lineScope = store.scopeSql(d, lineModel.id, actor);
    // Lines print in the order they were entered (rowid), even within the same millisecond.
    lines = store
      .tenant(d.id)
      .prepare(
        `SELECT * FROM records WHERE app=? AND model=? AND json_extract(payload,?)=?${lineScope.sql} ORDER BY created,rowid`,
      )
      .all(d.id, lineModel.id, '$.' + t.lines.relation, id, ...lineScope.args)
      .map((r) => shown(lineModel, store.redact(d, lineModel.id, actor, store.decode(r)).values));
  }
  let profile: Record<string, unknown> | undefined;
  try {
    profile = store.tenant(d.id).prepare('SELECT profile FROM app_profiles WHERE app=?').get(d.id);
  } catch {
    // Apps without the experience tables print without a company profile.
  }
  store.audit(d.id, actor, 'document.printed', model, id, { template: t.id });
  return {
    template: t,
    record: { id: row.id, values: shown(m, row.values), updatedAt: row.updatedAt },
    party,
    lines,
    company: profile ? (JSON.parse(profile.profile as string) as Record<string, string>) : {},
    generatedAt: new Date().toISOString(),
  };
}
