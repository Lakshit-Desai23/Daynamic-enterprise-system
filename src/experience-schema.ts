import type { Definition, Model, ValueMapping } from './types.ts';
import { assert } from './errors.ts';
import { validators } from './validators.ts';
import { validateCondition } from './predicates.ts';
import { pruneDocuments, validateDocuments } from './documents.ts';
const id = (v: unknown) =>
  typeof v === 'string' &&
  /^[a-z][a-z0-9_]{0,47}$/.test(v) &&
  !['constructor', 'prototype', '__proto__'].includes(v);
const text = (v: unknown, max = 120) =>
  typeof v === 'string' && v.trim().length > 0 && v.length <= max;
function list(items: any[], max: number, label: string) {
  assert(Array.isArray(items) && items.length <= max, `Invalid ${label} list.`);
  const seen = new Set();
  for (const item of items) {
    assert(item && id(item.id) && !seen.has(item.id), `Invalid or duplicate ${label} identifier.`);
    seen.add(item.id);
  }
}
function mappings(d: Definition, source: Model, target: Model, values: ValueMapping[]) {
  assert(
    Array.isArray(values) &&
      values.length <= 100 &&
      new Set(values.map((v) => v?.field)).size === values.length,
    'Invalid action field mappings.',
  );
  for (const v of values) {
    assert(
      v &&
        target.fields.some((f) => f.id === v.field && !f.formula && !f.rollup) &&
        !d.workflows.some((w) => w.enabled && w.model === target.id && w.field === v.field),
      'Action targets must be editable fields; use transitions for workflow states.',
    );
    assert(
      (v.source !== undefined) !== Object.hasOwn(v, 'value'),
      'Map a source field or a fixed value.',
    );
    if (v.source !== undefined)
      assert(
        ['$record', '$today'].includes(v.source) || source.fields.some((f) => f.id === v.source),
        'Unknown source mapping.',
      );
    if (v.operation)
      assert(
        ['set', 'add', 'subtract'].includes(v.operation) &&
          (v.operation === 'set' ||
            target.fields.some((f) => f.id === v.field && ['number', 'currency'].includes(f.type))),
        'Arithmetic mapping needs a numeric target.',
      );
    if (v.source === undefined)
      assert(
        v.value === null ||
          (['string', 'number', 'boolean'].includes(typeof v.value) &&
            (!(typeof v.value === 'number') || Number.isFinite(v.value))),
        'Invalid fixed value.',
      );
  }
}
export const menuIcons = [
  'list',
  'people',
  'person',
  'building',
  'home',
  'box',
  'cart',
  'truck',
  'money',
  'invoice',
  'calendar',
  'clipboard',
  'chart',
  'phone',
  'star',
  'tag',
  'briefcase',
  'file',
  'clock',
  'check',
  'bell',
  'mail',
  'settings',
];
export function validateExperience(d: Definition) {
  validateDocuments(d);
  validateLayout(d);
  if (d.menu !== undefined) {
    const models = new Set(d.models.map((m) => m.id)),
      ids = (list: unknown) =>
        Array.isArray(list) &&
        list.length <= 200 &&
        new Set(list).size === list.length &&
        list.every((id) => models.has(id));
    assert(
      d.menu &&
        typeof d.menu === 'object' &&
        (d.menu.order === undefined || ids(d.menu.order)) &&
        (d.menu.hidden === undefined || ids(d.menu.hidden)) &&
        (d.menu.icons === undefined ||
          (typeof d.menu.icons === 'object' &&
            Object.entries(d.menu.icons).every(
              ([id, icon]) => models.has(id) && menuIcons.includes(icon),
            ))),
      'Invalid menu settings.',
    );
    if (d.menu.groups !== undefined) {
      const pages = new Set((d.pages || []).map((p) => p.id)),
        seen = new Set<string>();
      assert(
        Array.isArray(d.menu.groups) && d.menu.groups.length <= 20,
        'The menu holds up to 20 groups.',
      );
      for (const g of d.menu.groups) {
        assert(
          g && typeof g.name === 'string' && g.name.length <= 60 && Array.isArray(g.items),
          'Invalid menu group.',
        );
        for (const item of g.items) {
          const [kind, id] = String(item).split(':');
          assert(
            ((kind === 'model' && models.has(id)) || (kind === 'page' && pages.has(id))) &&
              !seen.has(item),
            'Each menu entry must be a form or page, listed once.',
          );
          seen.add(item);
        }
      }
    }
    if (d.menu.home !== undefined) {
      const [kind, id] = String(d.menu.home).split(':');
      assert(
        (kind === 'model' && models.has(id) && !d.menu.hidden?.includes(id)) ||
          (kind === 'page' && !!d.pages?.some((p) => p.id === id)),
        'The home screen must be a page or a form shown in the menu.',
      );
    }
  }
  for (const m of d.models)
    for (const f of m.fields) {
      assert(
        (f.help === undefined || text(f.help, 300)) &&
          (f.placeholder === undefined || text(f.placeholder, 120)) &&
          (f.width === undefined || f.width === 'full'),
        `${f.name}: invalid help, placeholder or width.`,
      );
      if (f.defaultValue !== undefined) {
        const special =
          (f.defaultValue === '$today' && ['date', 'datetime'].includes(f.type)) ||
          (f.defaultValue === '$me' && f.type === 'user');
        assert(
          !f.formula &&
            !f.rollup &&
            !d.workflows.some((w) => w.model === m.id && w.field === f.id) &&
            !['file', 'image', 'signature', 'relation', 'multiselect'].includes(f.type) &&
            (special ||
              (!['$today', '$me'].includes(f.defaultValue as string) &&
                (
                  validators[f.type as keyof typeof validators] as (
                    v: unknown,
                    f: unknown,
                  ) => boolean
                )(f.defaultValue, f))),
          `${f.name}: the default value does not fit this field.`,
        );
      }
    }
  for (const m of d.models) {
    if (m.attachments !== undefined)
      assert(typeof m.attachments === 'boolean', 'Invalid attachment setting.');
    for (const f of m.fields)
      if (f.showWhen) {
        validateCondition(m, f.showWhen);
        assert(
          f.showWhen.field !== f.id && !f.formula && !f.rollup,
          'Conditional visibility requires another input field.',
        );
      }
    if (m.form) {
      assert(
        Array.isArray(m.form.order) &&
          m.form.order.length === m.fields.length &&
          new Set(m.form.order).size === m.fields.length &&
          m.form.order.every((id) => m.fields.some((f) => f.id === id)),
        'Form order must include every field once.',
      );
      assert(
        m.form.help === undefined ||
          (typeof m.form.help === 'string' && m.form.help.length <= 1000),
        'Form help is too long.',
      );
      assert(
        !m.form.related || (Array.isArray(m.form.related) && m.form.related.length <= 20),
        'Invalid related sections.',
      );
      assert(
        m.form.columns === undefined || [1, 2, 3].includes(m.form.columns),
        'A form has 1, 2 or 3 columns.',
      );
      assert(
        m.form.sections === undefined ||
          (Array.isArray(m.form.sections) &&
            m.form.sections.length <= 20 &&
            new Set(m.form.sections.map((s) => s?.start)).size === m.form.sections.length &&
            m.form.sections.every(
              (s) => s && text(s.title, 80) && m.fields.some((f) => f.id === s.start),
            )),
        `${m.name}: each form heading needs a title and the field it comes before.`,
      );
      if (m.form.design !== undefined) {
        const tabs = m.form.design?.tabs,
          placed = new Set<string>();
        assert(
          Array.isArray(tabs) && tabs.length >= 1 && tabs.length <= 10,
          `${m.name}: a designed form has 1 to 10 tabs.`,
        );
        for (const tab of tabs) {
          assert(
            tab &&
              text(tab.title, 60) &&
              Array.isArray(tab.sections) &&
              tab.sections.length >= 1 &&
              tab.sections.length <= 20,
            `${m.name}: each tab needs a name and 1 to 20 sections.`,
          );
          for (const section of tab.sections) {
            assert(
              section &&
                (section.title === undefined ||
                  (typeof section.title === 'string' && section.title.length <= 80)) &&
                [1, 2, 3, 4].includes(section.columns) &&
                Array.isArray(section.fields),
              `${m.name}: invalid form section.`,
            );
            for (const f of section.fields) {
              assert(
                f &&
                  typeof f.id === 'string' &&
                  m.fields.some((x) => x.id === f.id) &&
                  !placed.has(f.id) &&
                  (f.span === undefined ||
                    (Number.isInteger(f.span) && f.span >= 1 && f.span <= section.columns)),
                `${m.name}: each field appears once in the form, no wider than its section.`,
              );
              placed.add(f.id);
            }
          }
        }
      }
      const seen = new Set();
      for (const section of m.form.related || []) {
        const child = d.models.find((m) => m.id === section?.model);
        assert(
          child &&
            child.fields.some(
              (f) => f.id === section.relation && f.type === 'relation' && f.relation === m.id,
            ) &&
            text(section.title) &&
            !seen.has(section.model + ':' + section.relation),
          'Choose a child model and its relationship to this model.',
        );
        seen.add(section.model + ':' + section.relation);
      }
    }
  }
  for (const m of d.models) {
    const active = new Set<string>(),
      done = new Set<string>();
    const visit = (id: string) => {
      if (done.has(id)) return;
      assert(!active.has(id), 'Conditional field visibility contains a cycle.');
      active.add(id);
      const f = m.fields.find((f) => f.id === id)!;
      if (f.showWhen) visit(f.showWhen.field);
      active.delete(id);
      done.add(id);
    };
    m.fields.forEach((f) => visit(f.id));
  }
  if (d.pages) {
    list(d.pages, 25, 'pages');
    for (const p of d.pages) {
      assert(
        text(p.name) &&
          ['grid', 'stack', 'canvas'].includes(p.layout) &&
          Array.isArray(p.roles) &&
          p.roles.length > 0 &&
          p.roles.every((id) => d.roles.some((r) => r.id === id)),
        'Invalid page settings.',
      );
      list(p.widgets, 40, 'widgets');
      for (const w of p.widgets) validateWidget(d, p, w);
    }
  }
  if (d.recordActions) {
    list(d.recordActions, 50, 'record actions');
    for (const a of d.recordActions) {
      const m = d.models.find((m) => m.id === a.model);
      assert(
        m &&
          text(a.name) &&
          Array.isArray(a.roles) &&
          a.roles.length > 0 &&
          a.roles.every((id) => d.roles.some((r) => r.id === id)) &&
          Array.isArray(a.steps) &&
          a.steps.length > 0 &&
          a.steps.length <= 10,
        'Invalid action button.',
      );
      if (a.trigger)
        assert(
          ['manual', 'created', 'updated', 'transition'].includes(a.trigger),
          'Invalid local action trigger.',
        );
      if (a.condition) validateCondition(m, a.condition);
      for (const step of a.steps) {
        assert(
          step && ['update', 'create', 'update_related'].includes(step.type),
          'Unknown local action.',
        );
        const target = step.type === 'update' ? m : d.models.find((m) => m.id === step.model);
        assert(target, 'Action target model does not exist.');
        if (step.type === 'update_related')
          assert(
            m.fields.some(
              (f) => f.id === step.relation && f.type === 'relation' && f.relation === target.id,
            ),
            'Choose a source relationship to the target record.',
          );
        if (step.type === 'update') assert(step.values.length > 0, 'Choose fields to update.');
        if (step.type === 'create')
          assert(
            step.values.every((v) => !v.operation || v.operation === 'set'),
            'Creation mappings must set values.',
          );
        if (step.type === 'create')
          assert(
            target.fields.some(
              (f) => f.id === step.relation && f.type === 'relation' && f.relation === m.id,
            ) && !step.values?.some((v) => v.field === step.relation),
            'Choose the child relationship; it is filled automatically.',
          );
        mappings(d, m, target, step.values);
      }
    }
  }
  if (d.onboarding) {
    assert(text(d.onboarding.title), 'Enter an onboarding title.');
    list(d.onboarding.steps, 20, 'onboarding steps');
    for (const step of d.onboarding.steps)
      assert(
        text(step.title) &&
          typeof step.description === 'string' &&
          step.description.length <= 1000 &&
          (!step.model || d.models.some((m) => m.id === step.model)),
        'Invalid onboarding step.',
      );
  }
}
export function pruneExperience(d: Definition, selected: Set<string>) {
  pruneDocuments(d, selected);
  if (d.menu?.groups) {
    const pages = new Set((d.pages || []).map((p) => p.id));
    for (const g of d.menu.groups)
      g.items = g.items.filter((item) => {
        const [kind, id] = item.split(':');
        return kind === 'page' ? pages.has(id) : selected.has(id);
      });
  }
  if (d.menu) {
    const keep = (id: string) => selected.has(id);
    if (d.menu.order) d.menu.order = d.menu.order.filter(keep);
    if (d.menu.hidden) d.menu.hidden = d.menu.hidden.filter(keep);
    if (d.menu.icons)
      d.menu.icons = Object.fromEntries(Object.entries(d.menu.icons).filter(([id]) => keep(id)));
  }
  for (const m of d.models)
    if (m.form?.related) m.form.related = m.form.related.filter((s) => selected.has(s.model));
  if (d.pages)
    d.pages = d.pages
      .map((p) => ({
        ...p,
        widgets: p.widgets.filter((w) =>
          w.kind === 'text'
            ? true
            : w.kind === 'button'
              ? w.action?.type === 'page' || selected.has(w.action?.model!)
              : selected.has(w.model!),
        ),
      }))
      .filter((p) => p.widgets.length);
  // A button to a page that is not in the build goes too.
  if (d.pages)
    for (const p of d.pages)
      p.widgets = p.widgets.filter(
        (w) =>
          w.kind !== 'button' ||
          w.action?.type !== 'page' ||
          d.pages!.some((x) => x.id === w.action!.page),
      );
  if (d.recordActions)
    d.recordActions = d.recordActions.filter(
      (a) =>
        selected.has(a.model) && a.steps.every((s) => s.type === 'update' || selected.has(s.model)),
    );
  if (d.onboarding)
    d.onboarding.steps = d.onboarding.steps.filter((s) => !s.model || selected.has(s.model));
  // A home screen that did not make it into the build falls back to the first screen.
  const home = d.menu?.home?.split(':');
  if (
    home &&
    !(home[0] === 'model' ? selected.has(home[1]) : d.pages?.some((p) => p.id === home[1]))
  )
    delete d.menu!.home;
}

const whole = (n: unknown, min: number, max: number) =>
  Number.isInteger(n) && (n as number) >= min && (n as number) <= max;
/** One block of a page: where it sits, what it shows and the data it is bound to. */
function validateWidget(d: Definition, p: NonNullable<Definition['pages']>[number], w: any) {
  assert(
    text(w.title) && ['metric', 'chart', 'list', 'text', 'table', 'button'].includes(w.kind),
    'Invalid widget.',
  );
  if (p.layout === 'canvas' || w.x !== undefined)
    assert(
      whole(w.x, 0, 11) &&
        whole(w.y, 0, 400) &&
        whole(w.w, 1, 12) &&
        whole(w.h, 1, 24) &&
        w.x + w.w <= 12,
      `${w.title}: invalid place on the page.`,
    );
  if (w.kind === 'text') {
    assert(typeof w.text === 'string' && w.text.length <= 3000, 'Widget text is too long.');
    return;
  }
  if (w.kind === 'button') {
    const a = w.action;
    assert(
      a && ['create', 'open', 'page'].includes(a.type),
      `${w.title}: choose what the button does.`,
    );
    if (a.type === 'page')
      assert(
        d.pages?.some((x) => x.id === a.page),
        `${w.title}: choose a page to open.`,
      );
    else
      assert(
        d.models.some((m) => m.id === a.model),
        `${w.title}: choose a form.`,
      );
    assert(!w.tone || ['primary', 'secondary'].includes(w.tone), 'Invalid button style.');
    return;
  }
  const m = d.models.find((m) => m.id === w.model);
  assert(m, 'Widget needs an existing model.');
  const has = (id: string) => m.fields.some((f) => f.id === id);
  if (w.filter) validateCondition(m, w.filter);
  if (w.dateField !== undefined || w.range !== undefined)
    assert(
      m.fields.some((f) => f.id === w.dateField && ['date', 'datetime'].includes(f.type)) &&
        ['this-month', 'last-month', 'last-3-months', 'this-year', 'last-year'].includes(w.range),
      `${w.title}: choose a date field and a period.`,
    );
  if (w.kind === 'list' || w.kind === 'table') {
    if (w.columns !== undefined)
      assert(
        Array.isArray(w.columns) &&
          w.columns.length >= 1 &&
          w.columns.length <= 8 &&
          w.columns.every(has),
        `${w.title}: choose up to eight columns.`,
      );
    if (w.limit !== undefined) assert(whole(w.limit, 1, 50), `${w.title}: show 1 to 50 rows.`);
    if (w.sort !== undefined)
      assert(
        has(w.sort?.field) && ['asc', 'desc'].includes(w.sort?.direction),
        `${w.title}: invalid order.`,
      );
    return;
  }
  assert(
    ['count', 'sum', 'avg', 'min', 'max'].includes(w.metric || 'count'),
    'Invalid widget metric.',
  );
  if (w.metric && w.metric !== 'count')
    assert(
      m.fields.some((f) => f.id === w.field && ['number', 'currency'].includes(f.type)),
      'Choose a numeric widget field.',
    );
  if (w.target !== undefined)
    assert(Number.isFinite(w.target) && w.target > 0, `${w.title}: the goal must be above zero.`);
  if (w.kind === 'chart') {
    const g = m.fields.find((f) => f.id === w.group);
    assert(g, 'Choose a grouping field.');
    assert(!w.chart || ['bar', 'hbar', 'line', 'donut'].includes(w.chart), 'Invalid chart type.');
    assert(
      !w.period ||
        (['day', 'week', 'month', 'quarter', 'year'].includes(w.period) &&
          ['date', 'datetime'].includes(g.type)),
      `${w.title}: a period needs a date field to group by.`,
    );
  }
}

const safeLink = (url: unknown) =>
  typeof url === 'string' &&
  url.length <= 300 &&
  /^(https?:\/\/|mailto:|tel:)[^\s<>"]+$/i.test(url);
const links = (list: unknown, what: string) => {
  if (list === undefined) return;
  assert(Array.isArray(list) && list.length <= 8, `${what}: up to eight links.`);
  for (const l of list as any[])
    assert(
      l && typeof l.label === 'string' && l.label.trim() && l.label.length <= 60 && safeLink(l.url),
      `${what}: each link needs a label and a web, e-mail (mailto:) or phone (tel:) address.`,
    );
};
const shortText = (v: unknown, max: number) =>
  v === undefined || (typeof v === 'string' && v.length <= max);
/** The top bar, side menu and footer. */
export function validateLayout(d: Definition) {
  const l = d.layout;
  if (l === undefined) return;
  assert(l && typeof l === 'object', 'Invalid layout.');
  const h = l.header,
    s = l.sidebar,
    f = l.footer;
  if (h !== undefined) {
    assert(
      h &&
        (h.style === undefined || ['light', 'brand', 'dark'].includes(h.style)) &&
        shortText(h.title, 120) &&
        (h.items === undefined ||
          (Array.isArray(h.items) &&
            h.items.length <= 5 &&
            new Set(h.items).size === h.items.length &&
            h.items.every((i) => ['title', 'search', 'links', 'setup', 'bell'].includes(i)))),
      'Invalid top bar settings.',
    );
    links(h.links, 'Top bar');
  }
  if (s !== undefined)
    assert(
      s &&
        (s.width === undefined || ['narrow', 'normal', 'wide'].includes(s.width)) &&
        (s.labels === undefined || typeof s.labels === 'boolean') &&
        (s.account === undefined || typeof s.account === 'boolean') &&
        shortText(s.note, 160),
      'Invalid side menu settings.',
    );
  if (f !== undefined) {
    assert(
      f &&
        (f.show === undefined || typeof f.show === 'boolean') &&
        shortText(f.text, 300) &&
        (f.align === undefined || ['left', 'center', 'right', 'split'].includes(f.align)),
      'Invalid footer settings.',
    );
    links(f.links, 'Footer');
  }
}
