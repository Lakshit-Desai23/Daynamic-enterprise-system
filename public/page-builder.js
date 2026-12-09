import { request, esc } from './runtime.js';
import { renderPage } from './page-view.js';

/**
 * The page builder: drag blocks from the left onto a 12-column canvas, move them by dragging,
 * resize them from the corner, and bind each to a form, a measure, a grouping and filters on the
 * right. The canvas shows live figures from the app's data as you build.
 */
const COLS = 12,
  ROW = 36,
  GAP = 14;
const blocks = [
  ['metric', 'Number', 'A count or total, with an optional goal', 3, 3],
  ['chart', 'Chart', 'Bars, columns, a line or a donut', 6, 7],
  ['table', 'Table', 'Records in columns, sorted your way', 12, 7],
  ['list', 'Record list', 'The latest records, one per line', 4, 7],
  ['text', 'Text', 'A heading, notes or instructions', 6, 3],
  ['button', 'Button', 'Add a record, or open a form or page', 3, 1],
];
const ranges = [
  ['', 'Any date'],
  ['this-month', 'This month'],
  ['last-month', 'Last month'],
  ['last-3-months', 'Last 3 months'],
  ['this-year', 'This year'],
  ['last-year', 'Last year'],
];
const uid = (prefix) => prefix + '_' + Math.random().toString(36).slice(2, 9);
const option = (value, label, current) =>
  `<option value="${esc(value)}" ${String(current ?? '') === String(value) ? 'selected' : ''}>${esc(label)}</option>`;
const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** Pages made before the canvas get places that match how they looked. */
export function placeWidgets(page) {
  if (page.widgets.every((w) => w.x !== undefined)) return page;
  const height = { metric: 3, chart: 7, table: 7, list: 7, text: 3, button: 1 };
  let y = [0, 0];
  for (const [i, w] of page.widgets.entries()) {
    const two = page.layout === 'grid',
      column = two ? (y[0] <= y[1] ? 0 : 1) : 0;
    Object.assign(w, {
      x: two ? column * 6 : 0,
      y: y[column],
      w: two ? 6 : 12,
      h: height[w.kind] || 4,
    });
    y[column] += w.h;
    if (!two) y[1] = y[0];
    void i;
  }
  return page;
}
/** Blocks never overlap: each one that would is pushed down below the others. */
function settle(widgets, moved) {
  const order = [...widgets].sort((a, b) =>
    a === moved ? -1 : b === moved ? 1 : a.y - b.y || a.x - b.x,
  );
  const placed = [];
  for (const w of order) {
    while (placed.some((p) => overlaps(p, w))) w.y++;
    placed.push(w);
  }
  // Then every block floats up as far as it can, so no empty rows are left between them.
  for (const w of [...widgets].sort((a, b) => a.y - b.y || a.x - b.x))
    while (w.y > 0 && !widgets.some((o) => o !== w && overlaps(o, { ...w, y: w.y - 1 }))) w.y--;
}

export function openPageBuilder({ d, base, page, onSave }) {
  const draft = placeWidgets(
    structuredClone(
      page || {
        id: uid('page'),
        name: 'New page',
        roles: ['admin'],
        layout: 'canvas',
        widgets: [],
      },
    ),
  );
  draft.layout = 'canvas';
  let selected = null,
    data = {},
    timer,
    generation = 0;
  const dialog = document.createElement('dialog');
  dialog.className = 'pb';
  dialog.innerHTML = `<header class="pb-head"><input class="pb-name" aria-label="Page name" maxlength="120" value="${esc(draft.name)}"><details class="pb-roles"><summary>Who can see it</summary><div>${d.roles.map((r) => `<label><input type="checkbox" value="${esc(r.id)}" ${draft.roles.includes(r.id) ? 'checked' : ''}> ${esc(r.name)}</label>`).join('')}</div></details><span class="pb-status" role="status"></span><button type="button" class="button" data-pb-cancel>Cancel</button><button type="button" class="primary" data-pb-save>Save page</button></header>
  <div class="pb-body"><aside class="pb-palette" aria-label="Blocks"><h3>Blocks</h3><p>Drag onto the page, or click to add.</p>${blocks.map(([kind, name, help]) => `<button type="button" class="pb-block" draggable="true" data-add="${kind}"><strong>${name}</strong><small>${help}</small></button>`).join('')}</aside>
  <main class="pb-stage"><div class="pb-canvas client-runtime ${esc(d.theme.navigation || '')}" style="--client-primary:${esc(d.theme.primary)};--client-radius:${Number(d.theme.radius) || 10}px"></div></main>
  <aside class="pb-props" aria-label="Block settings"></aside></div>`;
  document.body.append(dialog);
  const canvas = dialog.querySelector('.pb-canvas'),
    props = dialog.querySelector('.pb-props'),
    status = (text, error = false) => {
      const s = dialog.querySelector('.pb-status');
      s.textContent = text;
      s.classList.toggle('error', error);
    };
  const model = (id) => d.models.find((m) => m.id === id),
    widget = () => draft.widgets.find((w) => w.id === selected);

  /** Live figures for the page as it stands; only data settings need a new fetch. */
  function refresh() {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      const token = ++generation;
      try {
        const result = await request(`${base}/page-preview`, {
          method: 'POST',
          body: JSON.stringify(draft),
        });
        if (token !== generation) return;
        data = Object.fromEntries(result.widgets.map((w) => [w.id, w]));
        status('');
        draw();
      } catch (error) {
        if (token === generation) status(error.message, true);
      }
    }, 250);
  }
  function draw() {
    const shown = {
      ...draft,
      widgets: draft.widgets.map((w) => ({
        ...w,
        ...(data[w.id]
          ? { value: data[w.id].value, rows: data[w.id].rows, columns: data[w.id].columns }
          : {}),
      })),
    };
    renderPage(canvas, shown, { definition: d });
    const grid = canvas.querySelector('.rt-dashboard');
    const last = Math.max(8, ...draft.widgets.map((w) => w.y + w.h)) + 6;
    grid.style.gridTemplateRows = `repeat(${last}, ${ROW}px)`;
    if (!draft.widgets.length)
      grid.insertAdjacentHTML(
        'beforeend',
        '<p class="pb-empty">Drag a block from the left onto the page to start.</p>',
      );
    grid.querySelectorAll('[data-widget]').forEach((el) => {
      const w = draft.widgets.find((x) => x.id === el.dataset.widget);
      el.classList.toggle('pb-selected', w.id === selected);
      el.tabIndex = 0;
      el.setAttribute('aria-label', `${w.title}: ${w.kind} block. Click to edit, drag to move.`);
      el.insertAdjacentHTML(
        'beforeend',
        `<span class="pb-resize" title="Drag to resize" aria-hidden="true"></span>`,
      );
      el.querySelectorAll('button, a, [tabindex]:not([data-widget])').forEach((n) => {
        n.tabIndex = -1;
      });
      el.onpointerdown = (e) => startDrag(e, w, el, e.target.classList.contains('pb-resize'));
      el.onkeydown = (e) => keyMove(e, w);
    });
  }
  const cell = (e) => {
    const r = canvas.querySelector('.rt-dashboard').getBoundingClientRect(),
      colW = (r.width - GAP * (COLS - 1)) / COLS;
    return {
      x: Math.floor((e.clientX - r.left) / (colW + GAP)),
      y: Math.floor((e.clientY - r.top) / (ROW + GAP)),
      colW,
    };
  };
  function startDrag(e, w, el, resize) {
    if (e.button !== 0) return;
    e.preventDefault();
    select(w.id);
    const start = cell(e),
      origin = { x: w.x, y: w.y, w: w.w, h: w.h };
    let moved = false;
    el.setPointerCapture(e.pointerId);
    el.onpointermove = (ev) => {
      const now = cell(ev),
        dx = now.x - start.x,
        dy = now.y - start.y;
      if (!dx && !dy && !moved) return;
      moved = true;
      if (resize) {
        w.w = Math.max(1, Math.min(COLS - w.x, origin.w + dx));
        w.h = Math.max(1, Math.min(24, origin.h + dy));
      } else {
        w.x = Math.max(0, Math.min(COLS - w.w, origin.x + dx));
        w.y = Math.max(0, origin.y + dy);
      }
      el.style.gridColumn = `${w.x + 1} / span ${w.w}`;
      el.style.gridRow = `${w.y + 1} / span ${w.h}`;
      el.classList.add('pb-dragging');
    };
    el.onpointerup = () => {
      el.onpointermove = null;
      el.onpointerup = null;
      if (!moved) return;
      settle(draft.widgets, w);
      draw();
      showSize(w);
    };
  }
  function keyMove(e, w) {
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[
      e.key
    ];
    if (e.key === 'Enter') return select(w.id);
    if (e.key === 'Delete') return remove(w.id);
    if (!step) return;
    e.preventDefault();
    if (e.shiftKey) {
      w.w = Math.max(1, Math.min(COLS - w.x, w.w + step[0]));
      w.h = Math.max(1, Math.min(24, w.h + step[1]));
    } else {
      w.x = Math.max(0, Math.min(COLS - w.w, w.x + step[0]));
      w.y = Math.max(0, w.y + step[1]);
    }
    settle(draft.widgets, w);
    draw();
    showSize(w);
    canvas.querySelector(`[data-widget="${CSS.escape(w.id)}"]`)?.focus();
  }
  const sizeText = (w) => `Size: ${w.w} × ${w.h} · place: column ${w.x + 1}, row ${w.y + 1}`;
  function showSize(w) {
    const p = props.querySelector('.pb-size');
    if (p && w.id === selected) p.textContent = sizeText(w);
  }
  function add(kind, at) {
    if (draft.widgets.length >= 40) return status('A page holds up to 40 blocks.', true);
    const [, name, , width, height] = blocks.find((b) => b[0] === kind),
      m = d.models.find((m) => m.enabled !== false) || d.models[0],
      group = m?.fields.find((f) => f.type === 'select') || m?.fields[0],
      w = {
        id: uid('widget'),
        kind,
        title:
          kind === 'button' ? `New ${(m?.name || 'record').replace(/s$/, '').toLowerCase()}` : name,
        x: Math.max(0, Math.min(COLS - width, at?.x ?? 0)),
        y: at?.y ?? Math.max(0, ...draft.widgets.map((w) => w.y + w.h)),
        w: width,
        h: height,
      };
    if (kind === 'text') w.text = '# Heading\nWrite a note for your team here.';
    else if (kind === 'button') w.action = { type: 'create', model: m.id };
    else {
      if (!m) return status('Add a form first.', true);
      w.model = m.id;
      if (kind === 'metric' || kind === 'chart') w.metric = 'count';
      if (kind === 'chart') {
        w.group = group.id;
        w.chart = 'hbar';
      }
      if (kind === 'table' || kind === 'list') w.limit = kind === 'table' ? 10 : 5;
    }
    draft.widgets.push(w);
    settle(draft.widgets, w);
    select(w.id);
    refresh();
  }
  function remove(id) {
    draft.widgets = draft.widgets.filter((w) => w.id !== id);
    selected = null;
    showProps();
    draw();
  }
  function select(id) {
    if (selected === id) return;
    selected = id;
    showProps();
    canvas
      .querySelectorAll('[data-widget]')
      .forEach((el) => el.classList.toggle('pb-selected', el.dataset.widget === id));
  }

  function showProps() {
    const w = widget();
    if (!w) {
      props.innerHTML = `<h3>Page</h3><p class="muted">Click a block to change what it shows. Drag a block to move it and its corner to resize it. With a block selected, arrow keys move it and Shift + arrows resize it.</p><p class="muted">${draft.widgets.length} block${draft.widgets.length === 1 ? '' : 's'} on this page.</p>`;
      return;
    }
    const m = model(w.model),
      fields = m?.fields || [],
      numeric = fields.filter((f) => ['number', 'currency'].includes(f.type)),
      dates = fields.filter((f) => ['date', 'datetime'].includes(f.type)),
      groupable = fields.filter(
        (f) => !['image', 'file', 'signature', 'location', 'textarea'].includes(f.type),
      ),
      g = fields.find((f) => f.id === w.group),
      forms = d.models.map((x) => option(x.id, x.name, w.model)).join(''),
      fieldOptions = (list, current, empty) =>
        (empty ? option('', empty, current) : '') +
        list.map((f) => option(f.id, f.name, current)).join('');
    let html = `<h3>${esc(blocks.find((b) => b[0] === w.kind)[1])}</h3><label>${w.kind === 'button' ? 'Button text' : 'Title'}<input data-p="title" maxlength="120" value="${esc(w.title)}"></label>`;
    if (w.kind === 'text')
      html += `<label>Text<textarea data-p="text" rows="8" maxlength="3000">${esc(w.text || '')}</textarea></label><p class="muted"># for a heading, - for a bullet, **bold**.</p>`;
    else if (w.kind === 'button')
      html += `<label>When clicked<select data-p="action.type">${option('create', 'Add a new record', w.action.type)}${option('open', 'Open a form’s list', w.action.type)}${(d.pages || []).filter((p) => p.id !== draft.id).length ? option('page', 'Open another page', w.action.type) : ''}</select></label>${
        w.action.type === 'page'
          ? `<label>Page<select data-p="action.page">${(d.pages || [])
              .filter((p) => p.id !== draft.id)
              .map((p) => option(p.id, p.name, w.action.page))
              .join('')}</select></label>`
          : `<label>Form<select data-p="action.model">${d.models.map((x) => option(x.id, x.name, w.action.model)).join('')}</select></label>`
      }<label>Style<select data-p="tone">${option('primary', 'Filled', w.tone || 'primary')}${option('secondary', 'Outline', w.tone)}</select></label>`;
    else {
      html += `<label>Form<select data-p="model">${forms}</select></label>`;
      if (w.kind === 'metric' || w.kind === 'chart')
        html += `<label>Show<select data-p="measure">${option('count', 'Number of records', w.metric === 'count' || !w.metric ? 'count' : '')}${numeric
          .map((f) =>
            [
              ['sum', 'Total'],
              ['avg', 'Average'],
              ['min', 'Lowest'],
              ['max', 'Highest'],
            ]
              .map(([k, n]) =>
                option(`${k}:${f.id}`, `${n} ${f.name.toLowerCase()}`, `${w.metric}:${w.field}`),
              )
              .join(''),
          )
          .join('')}</select></label>`;
      if (w.kind === 'chart') {
        html += `<label>Group by<select data-p="group">${fieldOptions(groupable, w.group)}</select></label>`;
        if (g && ['date', 'datetime'].includes(g.type))
          html += `<label>By<select data-p="period">${option('', 'Each date', w.period)}${[
            ['day', 'Day'],
            ['week', 'Week'],
            ['month', 'Month'],
            ['quarter', 'Quarter'],
            ['year', 'Year'],
          ]
            .map(([v, n]) => option(v, n, w.period))
            .join('')}</select></label>`;
        html += `<fieldset class="pb-charts"><legend>Chart</legend>${[
          ['hbar', 'Bars'],
          ['bar', 'Columns'],
          ['line', 'Line'],
          ['donut', 'Donut'],
        ]
          .map(
            ([v, n]) =>
              `<label><input type="radio" name="chart-${esc(w.id)}" data-p="chart" value="${v}" ${(w.chart || 'hbar') === v ? 'checked' : ''}>${n}</label>`,
          )
          .join('')}</fieldset>`;
      }
      if (w.kind === 'metric')
        html += `<label>Goal (optional)<input data-p="target" type="number" min="0" step="any" value="${w.target ?? ''}"></label>`;
      if (w.kind === 'table')
        html += `<fieldset class="pb-columns"><legend>Columns</legend>${fields
          .map(
            (f) =>
              `<label><input type="checkbox" data-column="${esc(f.id)}" ${(w.columns || m.screen?.visible?.slice(0, 4) || []).includes(f.id) ? 'checked' : ''}>${esc(f.name)}</label>`,
          )
          .join('')}</fieldset>`;
      if (w.kind === 'table' || w.kind === 'list')
        html += `<label>Order<select data-p="sort">${option('', 'Newest first', w.sort ? `${w.sort.field}:${w.sort.direction}` : '')}${fields
          .map(
            (f) =>
              option(
                `${f.id}:asc`,
                `${f.name} ↑`,
                w.sort ? `${w.sort.field}:${w.sort.direction}` : '',
              ) +
              option(
                `${f.id}:desc`,
                `${f.name} ↓`,
                w.sort ? `${w.sort.field}:${w.sort.direction}` : '',
              ),
          )
          .join(
            '',
          )}</select></label><label>Rows<input data-p="limit" type="number" min="1" max="50" value="${w.limit || 5}"></label>`;
      html += `<details class="pb-filters" ${w.filter || w.dateField ? 'open' : ''}><summary>Filters</summary><label>Only where<select data-p="filter.field">${fieldOptions(groupable, w.filter?.field, 'All records')}</select></label>${
        w.filter
          ? `<label>Is<select data-p="filter.operator">${[
              ['eq', 'equal to'],
              ['neq', 'not equal to'],
              ['gt', 'more than'],
              ['lt', 'less than'],
              ['not_empty', 'filled in'],
            ]
              .map(([v, n]) => option(v, n, w.filter.operator))
              .join('')}</select></label>${
              w.filter.operator === 'not_empty'
                ? ''
                : `<label>Value${(() => {
                    const f = fields.find((x) => x.id === w.filter.field);
                    return f?.type === 'select'
                      ? `<select data-p="filter.value">${f.options.map((o) => option(o, o, w.filter.value)).join('')}</select>`
                      : `<input data-p="filter.value" value="${esc(w.filter.value)}">`;
                  })()}</label>`
            }`
          : ''
      }${
        dates.length
          ? `<label>Dates<select data-p="dateField">${fieldOptions(dates, w.dateField, 'Any date field')}</select></label>${
              w.dateField
                ? `<label>Period<select data-p="range">${ranges
                    .slice(1)
                    .map(([v, n]) => option(v, n, w.range))
                    .join('')}</select></label>`
                : ''
            }`
          : ''
      }</details>`;
    }
    html += `<p class="pb-size">${sizeText(w)}</p><div class="pb-prop-actions"><button type="button" class="button" data-duplicate>Duplicate</button><button type="button" class="danger-text" data-remove>Remove block</button></div>`;
    props.innerHTML = html;
    props.querySelectorAll('[data-p]').forEach((input) => {
      const live =
        input.tagName === 'TEXTAREA' || (input.tagName === 'INPUT' && input.type !== 'radio');
      input.addEventListener(live ? 'input' : 'change', () =>
        change(w, input.dataset.p, input.value, input),
      );
    });
    props.querySelectorAll('[data-column]').forEach(
      (box) =>
        (box.onchange = () => {
          const columns = [...props.querySelectorAll('[data-column]:checked')].map(
            (b) => b.dataset.column,
          );
          if (!columns.length || columns.length > 8) {
            box.checked = !box.checked;
            return status('Choose one to eight columns.', true);
          }
          w.columns = columns;
          refresh();
        }),
    );
    props.querySelector('[data-remove]').onclick = () => remove(w.id);
    props.querySelector('[data-duplicate]').onclick = () => {
      const copy = { ...structuredClone(w), id: uid('widget'), y: w.y + w.h };
      draft.widgets.push(copy);
      settle(draft.widgets, copy);
      select(copy.id);
      refresh();
    };
  }
  /** One setting changed in the panel. Settings that change the form or kind redraw the panel. */
  function change(w, path, value, input) {
    let rebuild = false;
    if (path === 'title') w.title = value;
    else if (path === 'text') w.text = value;
    else if (path === 'tone') w.tone = value;
    else if (path === 'target') value === '' ? delete w.target : (w.target = Number(value));
    else if (path === 'limit') w.limit = Math.max(1, Math.min(50, Number(value) || 5));
    else if (path === 'chart') w.chart = input.value;
    else if (path === 'period') value ? (w.period = value) : delete w.period;
    else if (path === 'range') w.range = value;
    else if (path === 'sort') {
      if (value) {
        const [field, direction] = value.split(':');
        w.sort = { field, direction };
      } else delete w.sort;
    } else if (path === 'measure') {
      const [metric, field] = value.split(':');
      w.metric = metric;
      field ? (w.field = field) : delete w.field;
    } else if (path === 'group') {
      w.group = value;
      delete w.period;
      rebuild = true;
    } else if (path === 'dateField') {
      if (value) {
        w.dateField = value;
        w.range ||= 'this-month';
      } else {
        delete w.dateField;
        delete w.range;
      }
      rebuild = true;
    } else if (path === 'model') {
      // A new form starts the data settings over.
      const m = model(value);
      for (const key of [
        'field',
        'group',
        'period',
        'filter',
        'dateField',
        'range',
        'columns',
        'sort',
      ])
        delete w[key];
      w.model = value;
      w.metric = w.kind === 'metric' || w.kind === 'chart' ? 'count' : undefined;
      if (w.kind === 'chart')
        w.group = (m.fields.find((f) => f.type === 'select') || m.fields[0]).id;
      rebuild = true;
    } else if (path === 'filter.field') {
      if (value) {
        const f = model(w.model).fields.find((x) => x.id === value);
        w.filter = { field: value, operator: 'eq', value: f.type === 'select' ? f.options[0] : '' };
      } else delete w.filter;
      rebuild = true;
    } else if (path === 'filter.operator') {
      w.filter.operator = value;
      rebuild = true;
    } else if (path === 'filter.value') w.filter.value = value;
    else if (path.startsWith('action.')) {
      const key = path.slice(7);
      w.action[key] = value;
      if (key === 'type') {
        w.action =
          value === 'page'
            ? { type: 'page', page: (d.pages || []).find((p) => p.id !== draft.id)?.id }
            : { type: value, model: w.action.model || d.models[0]?.id };
        rebuild = true;
      }
    }
    if (rebuild) showProps();
    if (['title', 'text', 'tone'].includes(path) || path.startsWith('action.')) draw();
    else refresh();
  }

  // Blocks dragged in from the palette land on the cell under the pointer.
  dialog.querySelectorAll('[data-add]').forEach((b) => {
    b.onclick = () => add(b.dataset.add);
    b.ondragstart = (e) => {
      e.dataTransfer.setData('text/x-block', b.dataset.add);
      e.dataTransfer.effectAllowed = 'copy';
    };
  });
  const stage = dialog.querySelector('.pb-stage');
  stage.ondragover = (e) => {
    if (![...e.dataTransfer.types].includes('text/x-block')) return;
    e.preventDefault();
    stage.classList.add('pb-drop');
  };
  stage.ondragleave = () => stage.classList.remove('pb-drop');
  stage.ondrop = (e) => {
    e.preventDefault();
    stage.classList.remove('pb-drop');
    const kind = e.dataTransfer.getData('text/x-block');
    if (kind) add(kind, cell(e));
  };
  canvas.addEventListener('pointerdown', (e) => {
    if (!e.target.closest('[data-widget]')) select(null);
  });
  dialog.querySelector('.pb-name').oninput = (e) => (draft.name = e.target.value);
  dialog.querySelectorAll('.pb-roles input').forEach(
    (box) =>
      (box.onchange = () => {
        draft.roles = [...dialog.querySelectorAll('.pb-roles input:checked')].map((b) => b.value);
      }),
  );
  dialog.querySelector('[data-pb-cancel]').onclick = () => dialog.close();
  dialog.querySelector('[data-pb-save]').onclick = async () => {
    draft.name = draft.name.trim();
    if (!draft.name) return status('Give the page a name.', true);
    if (!draft.roles.length) return status('Choose at least one role that can see the page.', true);
    if (!draft.widgets.length) return status('Add at least one block.', true);
    try {
      status('Saving…');
      await onSave(structuredClone(draft));
      dialog.close();
    } catch (error) {
      status(error.message, true);
    }
  };
  dialog.onclose = () => dialog.remove();
  dialog.showModal();
  showProps();
  draw();
  refresh();
  return dialog;
}
