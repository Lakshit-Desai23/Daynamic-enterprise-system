import { esc } from './runtime.js';

/**
 * The form designer: a record form arranged by hand. Fields are dragged into sections and tabs,
 * each section has its own number of columns, a field can be made wider, and labels, help text
 * and placeholders are edited in place.
 */
const typeNames = {
  text: 'Text',
  textarea: 'Long text',
  number: 'Number',
  currency: 'Amount',
  date: 'Date',
  datetime: 'Date & time',
  time: 'Time',
  email: 'E-mail',
  phone: 'Phone',
  url: 'Web address',
  select: 'Choice',
  multiselect: 'Choices',
  boolean: 'Yes / No',
  relation: 'Link',
  user: 'Team member',
  file: 'File',
  image: 'Picture',
  signature: 'Signature',
  location: 'Location',
};
/** A design for a form that has none yet: its headings become sections. */
export function designFromForm(m) {
  if (m.form?.design?.tabs?.length) return structuredClone(m.form.design);
  const order = m.form?.order || m.fields.map((f) => f.id),
    columns = m.form?.columns || 2,
    fields = [...m.fields].sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id)),
    sections = [{ title: '', columns, fields: [] }];
  for (const f of fields) {
    const heading = m.form?.sections?.find((s) => s.start === f.id);
    if (heading) {
      if (sections.at(-1).fields.length || sections.at(-1).title)
        sections.push({ title: heading.title, columns, fields: [] });
      else sections.at(-1).title = heading.title;
    }
    sections.at(-1).fields.push({
      id: f.id,
      span: f.width === 'full' || ['textarea', 'signature'].includes(f.type) ? columns : 1,
    });
  }
  return { tabs: [{ title: 'Details', sections }] };
}

export function openFormDesigner({ d, model, onSave }) {
  const m = structuredClone(d.models.find((x) => x.id === model)),
    design = designFromForm(m);
  let tab = 0,
    selected = null,
    dragging = null;
  const dialog = document.createElement('dialog');
  dialog.className = 'pb fd';
  dialog.innerHTML = `<header class="pb-head"><strong class="ld-title">Form: ${esc(m.name)}</strong><span class="pb-status" role="status"></span><button type="button" class="button" data-fd-cancel>Cancel</button><button type="button" class="primary" data-fd-save>Save form</button></header><div class="pb-body"><aside class="pb-palette fd-palette" aria-label="Fields and blocks"></aside><main class="pb-stage fd-stage"></main><aside class="pb-props" aria-label="Field settings"></aside></div>`;
  document.body.append(dialog);
  const palette = dialog.querySelector('.fd-palette'),
    stage = dialog.querySelector('.fd-stage'),
    props = dialog.querySelector('.pb-props'),
    status = (text, error = false) => {
      const s = dialog.querySelector('.pb-status');
      s.textContent = text;
      s.classList.toggle('error', error);
    };
  const field = (id) => m.fields.find((f) => f.id === id),
    placed = () =>
      new Set(design.tabs.flatMap((t) => t.sections.flatMap((s) => s.fields.map((x) => x.id)))),
    current = () => design.tabs[tab];
  /** Takes a field out of wherever it is. */
  const lift = (id) => {
    for (const t of design.tabs)
      for (const s of t.sections) s.fields = s.fields.filter((x) => x.id !== id);
  };

  function drawPalette() {
    const on = placed(),
      off = m.fields.filter((f) => !on.has(f.id));
    palette.innerHTML = `<h3>Blocks</h3><button type="button" class="pb-block" data-add-section><strong>+ Section</strong><small>A group of fields with its own heading and columns</small></button><button type="button" class="pb-block" data-add-tab ${design.tabs.length >= 10 ? 'disabled' : ''}><strong>+ Tab</strong><small>Split a long form into pages</small></button><h3>Fields not placed</h3><p>${off.length ? 'Drag onto the form. Fields not placed appear at the end of the form.' : 'Every field is on the form. Drag a field here to take it off its place.'}</p><ul class="fd-pool" data-pool>${off
      .map(
        (f) =>
          `<li class="fd-chip" draggable="true" data-field="${esc(f.id)}"><strong>${esc(f.name)}</strong><small>${esc(typeNames[f.type] || f.type)}</small></li>`,
      )
      .join('')}</ul>`;
    palette.querySelector('[data-add-section]').onclick = () => {
      if (current().sections.length >= 20) return status('A tab holds up to 20 sections.', true);
      current().sections.push({ title: 'New section', columns: 2, fields: [] });
      draw();
    };
    palette.querySelector('[data-add-tab]').onclick = () => {
      design.tabs.push({
        title: 'Tab ' + (design.tabs.length + 1),
        sections: [{ title: '', columns: 2, fields: [] }],
      });
      tab = design.tabs.length - 1;
      draw();
    };
    wireDrag(palette);
    const pool = palette.querySelector('[data-pool]');
    pool.ondragover = (e) => {
      if (!dragging) return;
      e.preventDefault();
      pool.classList.add('over');
    };
    pool.ondragleave = () => pool.classList.remove('over');
    pool.ondrop = (e) => {
      e.preventDefault();
      pool.classList.remove('over');
      if (!dragging) return;
      lift(dragging);
      dragging = null;
      draw();
    };
  }

  function drawStage() {
    const t = current();
    stage.innerHTML = `<div class="fd-sheet"><nav class="fd-tabs" role="tablist">${design.tabs
      .map(
        (x, i) =>
          `<span class="fd-tab ${i === tab ? 'on' : ''}">${i === tab ? `<input aria-label="Tab name" data-tab-name maxlength="60" value="${esc(x.title)}">` : `<button type="button" role="tab" data-tab="${i}">${esc(x.title)}</button>`}${design.tabs.length > 1 && i === tab ? `<button type="button" class="text-button" data-tab-left aria-label="Move tab left" ${i ? '' : 'disabled'}>←</button><button type="button" class="text-button" data-tab-remove aria-label="Remove tab">×</button>` : ''}</span>`,
      )
      .join(
        '',
      )}</nav><p class="fd-note">${design.tabs.length > 1 ? 'Tabs appear across the top of the form.' : 'One tab: the form shows no tab bar. Add a tab to split a long form.'}</p>${t.sections
      .map(
        (s, si) =>
          `<section class="fd-section" data-section="${si}"><header><input aria-label="Section heading" data-section-title="${si}" maxlength="80" placeholder="Section heading (optional)" value="${esc(s.title || '')}"><span class="fd-cols" role="group" aria-label="Columns">${[1, 2, 3, 4].map((c) => `<button type="button" data-cols="${si}:${c}" aria-pressed="${s.columns === c}">${c}</button>`).join('')}</span><button type="button" class="text-button" data-section-up="${si}" aria-label="Move section up" ${si ? '' : 'disabled'}>↑</button><button type="button" class="text-button" data-section-remove="${si}" aria-label="Remove section">Remove</button></header><div class="fd-grid" data-drop="${si}" style="--cols:${s.columns}">${s.fields
            .map((x) => {
              const f = field(x.id);
              if (!f) return '';
              const span = Math.min(x.span || 1, s.columns);
              return `<div class="fd-field ${selected === f.id ? 'on' : ''}" draggable="true" data-field="${esc(f.id)}" style="grid-column:span ${span}" tabindex="0"><span class="fd-label">${esc(f.name)}${f.required ? ' *' : ''}</span><span class="fd-input fd-${esc(f.type)}">${esc(f.placeholder || typeNames[f.type] || '')}</span>${f.help ? `<small>${esc(f.help)}</small>` : ''}<span class="fd-width"><button type="button" data-narrow="${esc(f.id)}" aria-label="Narrower" ${span > 1 ? '' : 'disabled'}>−</button><b>${span === s.columns ? 'Full' : span + '/' + s.columns}</b><button type="button" data-wide="${esc(f.id)}" aria-label="Wider" ${span < s.columns ? '' : 'disabled'}>+</button></span></div>`;
            })
            .join('')}<div class="fd-drop-hint">Drop fields here</div></div></section>`,
      )
      .join('')}</div>`;
    stage
      .querySelectorAll('[data-tab]')
      .forEach((b) => (b.onclick = () => ((tab = Number(b.dataset.tab)), draw())));
    stage.querySelector('[data-tab-name]').oninput = (e) => (t.title = e.target.value);
    stage.querySelector('[data-tab-left]')?.addEventListener('click', () => {
      [design.tabs[tab - 1], design.tabs[tab]] = [design.tabs[tab], design.tabs[tab - 1]];
      tab--;
      draw();
    });
    stage.querySelector('[data-tab-remove]')?.addEventListener('click', () => {
      // Its fields go back to the pool and then the end of the form, never lost.
      design.tabs.splice(tab, 1);
      tab = Math.max(0, tab - 1);
      draw();
    });
    stage
      .querySelectorAll('[data-section-title]')
      .forEach((i) => (i.oninput = () => (t.sections[i.dataset.sectionTitle].title = i.value)));
    stage.querySelectorAll('[data-cols]').forEach(
      (b) =>
        (b.onclick = () => {
          const [si, c] = b.dataset.cols.split(':').map(Number);
          t.sections[si].columns = c;
          for (const x of t.sections[si].fields) x.span = Math.min(x.span || 1, c);
          draw();
        }),
    );
    stage.querySelectorAll('[data-section-up]').forEach(
      (b) =>
        (b.onclick = () => {
          const i = Number(b.dataset.sectionUp);
          [t.sections[i - 1], t.sections[i]] = [t.sections[i], t.sections[i - 1]];
          draw();
        }),
    );
    stage.querySelectorAll('[data-section-remove]').forEach(
      (b) =>
        (b.onclick = () => {
          const i = Number(b.dataset.sectionRemove),
            fields = t.sections[i].fields;
          t.sections.splice(i, 1);
          if (!t.sections.length) t.sections.push({ title: '', columns: 2, fields: [] });
          t.sections[Math.max(0, i - 1)].fields.push(...fields);
          draw();
        }),
    );
    const spanOf = (id) =>
      t.sections.flatMap((s) => s.fields.map((x) => ({ x, s }))).find((p) => p.x.id === id);
    stage.querySelectorAll('[data-narrow], [data-wide]').forEach(
      (b) =>
        (b.onclick = (e) => {
          e.stopPropagation();
          const p = spanOf(b.dataset.narrow || b.dataset.wide);
          p.x.span = Math.max(
            1,
            Math.min(p.s.columns, (p.x.span || 1) + (b.dataset.wide ? 1 : -1)),
          );
          draw();
        }),
    );
    stage.querySelectorAll('.fd-field').forEach((el) => {
      el.onclick = () => select(el.dataset.field);
      el.onkeydown = (e) => {
        if (e.key === 'Enter') select(el.dataset.field);
        if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
          e.preventDefault();
          moveBy(el.dataset.field, e.key === 'ArrowUp' ? -1 : 1);
        }
      };
    });
    wireDrag(stage);
    stage.querySelectorAll('[data-drop]').forEach((grid) => {
      grid.ondragover = (e) => {
        if (!dragging) return;
        e.preventDefault();
        grid.classList.add('over');
      };
      grid.ondragleave = () => grid.classList.remove('over');
      grid.ondrop = (e) => {
        e.preventDefault();
        grid.classList.remove('over');
        if (!dragging) return;
        const target = t.sections[Number(grid.dataset.drop)],
          moving = dragging,
          old = spanOf(moving)?.x,
          // The field lands before the field under the pointer, else at the end.
          rows = [...grid.querySelectorAll('.fd-field')].filter((r) => r.dataset.field !== moving),
          before = rows.find((r) => {
            const b = r.getBoundingClientRect();
            return (
              e.clientY < b.top + b.height / 2 ||
              (e.clientY < b.bottom && e.clientX < b.left + b.width / 2)
            );
          });
        lift(moving);
        const at = before
          ? target.fields.findIndex((x) => x.id === before.dataset.field)
          : target.fields.length;
        target.fields.splice(at < 0 ? target.fields.length : at, 0, {
          id: moving,
          span: Math.min(old?.span || 1, target.columns),
        });
        dragging = null;
        select(moving);
      };
    });
  }
  /** Keyboard: a field moves one place, across sections at their edges. */
  function moveBy(id, step) {
    const flat = current().sections.flatMap((s, si) => s.fields.map((x, i) => ({ si, i, x })));
    const at = flat.findIndex((p) => p.x.id === id),
      to = flat[at + step];
    if (!to) return;
    const from = flat[at];
    current().sections[from.si].fields.splice(from.i, 1);
    const index = current().sections[to.si].fields.findIndex((x) => x.id === to.x.id);
    current().sections[to.si].fields.splice(step < 0 ? index : index + 1, 0, from.x);
    draw();
    stage.querySelector(`[data-field="${CSS.escape(id)}"]`)?.focus();
  }
  function wireDrag(scope) {
    scope.querySelectorAll('[draggable][data-field]').forEach((el) => {
      el.ondragstart = (e) => {
        dragging = el.dataset.field;
        e.dataTransfer.setData('text/plain', dragging);
        e.dataTransfer.effectAllowed = 'move';
        el.classList.add('dragging');
      };
      el.ondragend = () => {
        el.classList.remove('dragging');
        dragging = null;
      };
    });
  }

  function drawProps() {
    const f = field(selected);
    if (!f) {
      props.innerHTML = `<h3>Form</h3><p class="muted">Click a field to change its label, help text and placeholder. Drag fields between sections, or use the arrow keys on a selected field. Use − and + to make a field narrower or wider.</p><p class="muted">Field types and choices are set in Data &amp; forms.</p>`;
      return;
    }
    props.innerHTML = `<h3>${esc(f.name)}</h3><p class="muted">${esc(typeNames[f.type] || f.type)}</p><label>Label<input data-p="name" maxlength="120" value="${esc(f.name)}"></label><label>Help text<input data-p="help" maxlength="300" placeholder="Shown under the field" value="${esc(f.help || '')}"></label>${['text', 'textarea', 'number', 'currency', 'email', 'phone', 'url'].includes(f.type) ? `<label>Placeholder<input data-p="placeholder" maxlength="120" placeholder="Example inside the empty box" value="${esc(f.placeholder || '')}"></label>` : ''}<label class="ld-check"><input type="checkbox" data-p="required" ${f.required ? 'checked' : ''}>Must be filled in</label>`;
    props.querySelectorAll('[data-p]').forEach(
      (input) =>
        (input.oninput = () => {
          const key = input.dataset.p;
          if (key === 'required') f.required = input.checked;
          else if (key === 'name') f.name = input.value;
          else input.value ? (f[key] = input.value) : delete f[key];
          drawStage();
        }),
    );
  }
  function select(id) {
    selected = id;
    draw();
  }
  function draw() {
    drawPalette();
    drawStage();
    drawProps();
  }
  dialog.querySelector('[data-fd-cancel]').onclick = () => dialog.close();
  dialog.querySelector('[data-fd-save]').onclick = async () => {
    for (const f of m.fields) if (!f.name.trim()) return status('Every field needs a label.', true);
    const clean = {
      tabs: design.tabs.map((t, i) => ({
        title: t.title.trim() || 'Tab ' + (i + 1),
        sections: t.sections.map((s) => ({
          ...(s.title?.trim() ? { title: s.title.trim() } : {}),
          columns: s.columns,
          fields: s.fields.map((x) => ({ id: x.id, ...(x.span > 1 ? { span: x.span } : {}) })),
        })),
      })),
    };
    try {
      status('Saving…');
      await onSave({ design: clean, fields: m.fields });
      dialog.close();
    } catch (error) {
      status(error.message, true);
    }
  };
  dialog.onclose = () => dialog.remove();
  dialog.showModal();
  draw();
  return dialog;
}

/** Opens the designer and saves into the app; resolves true once saved, false when closed. */
export function designForm({ d, model, save }) {
  return new Promise((resolve) => {
    let saved = false;
    const dialog = openFormDesigner({
      d,
      model,
      onSave: async ({ design, fields }) => {
        await save((n) => {
          const target = n.models.find((x) => x.id === model),
            placedIds = design.tabs.flatMap((t) =>
              t.sections.flatMap((s) => s.fields.map((x) => x.id)),
            );
          for (const f of target.fields) {
            const edited = fields.find((x) => x.id === f.id);
            if (!edited) continue;
            f.name = edited.name.trim();
            f.required = Boolean(edited.required);
            for (const key of ['help', 'placeholder'])
              edited[key]?.trim() ? (f[key] = edited[key].trim()) : delete f[key];
          }
          target.form = {
            ...(target.form || {}),
            design,
            order: [
              ...placedIds,
              ...target.fields.map((f) => f.id).filter((id) => !placedIds.includes(id)),
            ],
          };
        });
        saved = true;
      },
    });
    dialog.addEventListener('close', () => resolve(saved));
  });
}
