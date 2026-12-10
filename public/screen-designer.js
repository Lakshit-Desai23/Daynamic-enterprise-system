import { mountRuntime, esc } from './runtime.js';

/**
 * The screen designer: how one model's list screen looks. Choose table, cards, board or calendar,
 * drag the columns into order and switch them on or off, choose what a card shows, and set the
 * table's row height, stripes and grouping, with the real screen as a live preview.
 */
const choice = (name, list, current) =>
  `<div class="ld-choice" role="radiogroup">${list.map(([v, n]) => `<label><input type="radio" name="${name}" value="${v}" ${current === v ? 'checked' : ''}>${esc(n)}</label>`).join('')}</div>`;

export function openScreenDesigner({ d, model, base, onSave }) {
  const m = d.models.find((x) => x.id === model),
    s = structuredClone(m.screen);
  s.card ??= {};
  s.table ??= {};
  // Shown fields keep their order; hidden ones follow in the model's order.
  let order = [...s.visible, ...m.fields.map((f) => f.id).filter((id) => !s.visible.includes(id))],
    dragging = null,
    timer,
    dispose;
  const shown = new Set(s.visible),
    field = (id) => m.fields.find((f) => f.id === id),
    of = (...types) => m.fields.filter((f) => types.includes(f.type)),
    options = (list, current, none) =>
      `<option value="">${esc(none)}</option>${list.map((f) => `<option value="${esc(f.id)}" ${f.id === current ? 'selected' : ''}>${esc(f.name)}</option>`).join('')}`;
  const dialog = document.createElement('dialog');
  dialog.className = 'pb ld sd';
  dialog.innerHTML = `<header class="pb-head"><strong class="ld-title">Screen: ${esc(m.name)}</strong><span class="pb-status" role="status"></span><button type="button" class="button" data-sd-cancel>Cancel</button><button type="button" class="primary" data-sd-save>Save screen</button></header><div class="ld-body"><aside class="ld-panel"></aside><main class="ld-stage"><div class="ld-preview"></div><p class="muted ld-hint">Live preview with this app's data. Nothing is saved until you press Save screen.</p></main></div>`;
  document.body.append(dialog);
  dialog.querySelector('.ld-preview').addEventListener('click', (e) => {
    if (e.target.closest('a[href]')) e.preventDefault();
  });
  const panel = dialog.querySelector('.ld-panel'),
    status = (text, error = false) => {
      const el = dialog.querySelector('.pb-status');
      el.textContent = text;
      el.classList.toggle('error', error);
    };

  /** The screen as it would be saved. */
  function result() {
    const out = { ...s, visible: order.filter((id) => shown.has(id)) };
    const card = Object.fromEntries(
      Object.entries(s.card).filter(([, v]) => v !== undefined && v !== ''),
    );
    const table = Object.fromEntries(
      Object.entries(s.table).filter(
        ([k, v]) => v !== undefined && v !== false && !(k === 'density' && v === 'comfortable'),
      ),
    );
    if (card.size === 'medium') delete card.size;
    if (card.labels === true) delete card.labels;
    Object.keys(card).length ? (out.card = card) : delete out.card;
    Object.keys(table).length ? (out.table = table) : delete out.table;
    for (const key of ['board', 'dateField', 'groupBy', 'rowColor']) if (!out[key]) delete out[key];
    if (!out.totals) delete out.totals;
    if (!out.sort?.field) delete out.sort;
    return out;
  }
  function preview() {
    clearTimeout(timer);
    timer = setTimeout(() => {
      dispose?.();
      const frame = dialog.querySelector('.ld-preview'),
        target = document.createElement('div');
      frame.replaceChildren(target);
      const draft = structuredClone(d);
      draft.models.find((x) => x.id === model).screen = result();
      draft.menu = { ...(draft.menu || {}), home: 'model:' + model };
      dispose = mountRuntime(target, draft, base, { account: true });
    }, 150);
  }

  function draw() {
    const layout = s.layout,
      cardy = layout === 'cards' || layout === 'kanban';
    panel.innerHTML = `<h3>Layout</h3>${choice(
      'layout',
      [
        ['table', 'Table'],
        ['cards', 'Cards'],
        ['kanban', 'Board'],
        ['calendar', 'Calendar'],
      ],
      layout,
    )}${layout === 'kanban' ? `<label>Board columns come from<select data-s="board">${options(of('select'), s.board, 'Choose a choice field')}</select></label>` : ''}${layout === 'calendar' ? `<label>Place records on the calendar by<select data-s="dateField">${options(of('date', 'datetime'), s.dateField, 'Choose a date field')}</select></label>` : ''}
    <h3>${layout === 'table' ? 'Columns' : 'Fields shown'}</h3><p class="muted">Drag to change the order. Untick to hide.${layout === 'kanban' ? ' A board card shows its first four fields.' : ''}</p><ul class="ld-items" data-order>${order
      .map((id, i) => {
        const f = field(id);
        return `<li class="ld-item${shown.has(id) ? '' : ' off'}" draggable="true" data-field="${esc(id)}"><span class="ld-grip" aria-hidden="true">⋮⋮</span><label class="ld-show"><input type="checkbox" data-shown="${esc(id)}" ${shown.has(id) ? 'checked' : ''}>${esc(f.name)}</label><button type="button" class="text-button" data-up="${i}" aria-label="Move ${esc(f.name)} up" ${i ? '' : 'disabled'}>↑</button><button type="button" class="text-button" data-down="${i}" aria-label="Move ${esc(f.name)} down" ${i < order.length - 1 ? '' : 'disabled'}>↓</button></li>`;
      })
      .join('')}</ul>${
      cardy
        ? `<h3>Card</h3><label>Picture<select data-c="image">${options(of('image'), s.card.image, of('image').length ? 'No picture' : 'No picture field in this form')}</select></label><label>Title<select data-c="title">${options(m.fields, s.card.title, 'First field shown')}</select></label><label>Subtitle<select data-c="subtitle">${options(m.fields, s.card.subtitle, 'No subtitle')}</select></label><label>Badge in the corner<select data-c="badge">${options(of('select', 'boolean', 'user', 'relation', 'text'), s.card.badge, 'No badge')}</select></label>${
            layout === 'cards'
              ? `<label>Card size</label>${choice(
                  'size',
                  [
                    ['small', 'Small'],
                    ['medium', 'Medium'],
                    ['large', 'Large'],
                  ],
                  s.card.size || 'medium',
                )}`
              : ''
          }<label class="ld-check"><input type="checkbox" data-labels ${s.card.labels === false ? '' : 'checked'}>Show field names next to values</label>`
        : ''
    }${
      layout === 'table'
        ? `<h3>Table</h3><label>Row height</label>${choice(
            'density',
            [
              ['compact', 'Compact'],
              ['comfortable', 'Normal'],
              ['spacious', 'Roomy'],
            ],
            s.table.density || 'comfortable',
          )}<label class="ld-check"><input type="checkbox" data-t="striped" ${s.table.striped ? 'checked' : ''}>Striped rows</label><label class="ld-check"><input type="checkbox" data-t="wrap" ${s.table.wrap ? 'checked' : ''}>Wrap long text onto more lines</label><label class="ld-check"><input type="checkbox" data-totals ${s.totals ? 'checked' : ''}>Total row for numbers and amounts</label><label>Group rows by<select data-s="groupBy">${options(of('select', 'relation', 'user', 'boolean', 'text'), s.groupBy, 'No grouping')}</select></label>`
        : ''
    }<h3>Colour and order</h3><label>Colour ${layout === 'table' ? 'rows' : 'cards'} by<select data-s="rowColor">${options(of('select'), s.rowColor, 'No colour')}</select></label><label>Open sorted by<select data-sort>${options(m.fields, s.sort?.field, 'Newest first')}</select></label>${
      s.sort?.field
        ? choice(
            'direction',
            [
              ['asc', 'A → Z, 1 → 9'],
              ['desc', 'Z → A, 9 → 1'],
            ],
            s.sort.direction || 'asc',
          )
        : ''
    }`;

    panel.querySelectorAll('input[name="layout"]').forEach(
      (r) =>
        (r.onchange = () => {
          s.layout = r.value;
          if (r.value === 'kanban' && !s.board) s.board = of('select')[0]?.id;
          if (r.value === 'calendar' && !s.dateField) s.dateField = of('date', 'datetime')[0]?.id;
          draw();
        }),
    );
    panel
      .querySelectorAll('[data-s]')
      .forEach((el) => (el.onchange = () => ((s[el.dataset.s] = el.value || undefined), draw())));
    panel
      .querySelectorAll('[data-c]')
      .forEach(
        (el) => (el.onchange = () => ((s.card[el.dataset.c] = el.value || undefined), preview())),
      );
    panel
      .querySelectorAll('input[name="size"]')
      .forEach((r) => (r.onchange = () => ((s.card.size = r.value), preview())));
    panel
      .querySelectorAll('input[name="density"]')
      .forEach((r) => (r.onchange = () => ((s.table.density = r.value), preview())));
    panel
      .querySelectorAll('input[name="direction"]')
      .forEach((r) => (r.onchange = () => ((s.sort.direction = r.value), preview())));
    panel
      .querySelector('[data-labels]')
      ?.addEventListener('change', (e) => ((s.card.labels = e.target.checked), preview()));
    panel
      .querySelectorAll('[data-t]')
      .forEach((el) => (el.onchange = () => ((s.table[el.dataset.t] = el.checked), preview())));
    panel
      .querySelector('[data-totals]')
      ?.addEventListener('change', (e) => ((s.totals = e.target.checked), preview()));
    panel.querySelector('[data-sort]').onchange = (e) => {
      s.sort = e.target.value
        ? { field: e.target.value, direction: s.sort?.direction || 'asc' }
        : undefined;
      draw();
    };
    panel.querySelectorAll('[data-shown]').forEach(
      (box) =>
        (box.onchange = () => {
          if (!box.checked && shown.size === 1) {
            box.checked = true;
            return status('Keep at least one field on the screen.', true);
          }
          status('');
          box.checked ? shown.add(box.dataset.shown) : shown.delete(box.dataset.shown);
          box.closest('.ld-item').classList.toggle('off', !box.checked);
          preview();
        }),
    );
    const move = (from, to) => {
      const [id] = order.splice(from, 1);
      order.splice(to, 0, id);
      draw();
      panel
        .querySelector(
          `[data-field="${CSS.escape(id)}"] [data-${to < from ? 'up' : 'down'}]:not(:disabled)`,
        )
        ?.focus();
    };
    panel
      .querySelectorAll('[data-up]')
      .forEach((b) => (b.onclick = () => move(Number(b.dataset.up), Number(b.dataset.up) - 1)));
    panel
      .querySelectorAll('[data-down]')
      .forEach((b) => (b.onclick = () => move(Number(b.dataset.down), Number(b.dataset.down) + 1)));
    const list = panel.querySelector('[data-order]');
    list.querySelectorAll('[data-field]').forEach((li) => {
      li.ondragstart = (e) => {
        dragging = li.dataset.field;
        e.dataTransfer.setData('text/plain', dragging);
        e.dataTransfer.effectAllowed = 'move';
        li.classList.add('dragging');
      };
      li.ondragend = () => {
        li.classList.remove('dragging');
        dragging = null;
      };
    });
    list.ondragover = (e) => {
      if (!dragging) return;
      e.preventDefault();
      list.classList.add('over');
    };
    list.ondragleave = () => list.classList.remove('over');
    list.ondrop = (e) => {
      e.preventDefault();
      list.classList.remove('over');
      if (!dragging) return;
      const before = [...list.querySelectorAll('[data-field]')].find(
        (li) =>
          li.dataset.field !== dragging &&
          e.clientY < li.getBoundingClientRect().top + li.offsetHeight / 2,
      );
      const id = dragging;
      order = order.filter((x) => x !== id);
      order.splice(before ? order.indexOf(before.dataset.field) : order.length, 0, id);
      dragging = null;
      draw();
    };
    preview();
  }
  dialog.querySelector('[data-sd-cancel]').onclick = () => dialog.close();
  dialog.querySelector('[data-sd-save]').onclick = async () => {
    const screen = result();
    if (screen.layout === 'kanban' && !screen.board)
      return status('Choose the field whose choices make the board columns.', true);
    if (screen.layout === 'calendar' && !screen.dateField)
      return status('Choose the date field for the calendar.', true);
    try {
      status('Saving…');
      await onSave(screen);
      dialog.close();
    } catch (error) {
      status(error.message, true);
    }
  };
  dialog.onclose = () => {
    clearTimeout(timer);
    dispose?.();
    dialog.remove();
  };
  dialog.showModal();
  draw();
  return dialog;
}
