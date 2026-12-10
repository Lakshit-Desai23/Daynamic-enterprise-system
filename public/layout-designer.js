import { mountRuntime, esc, menuIcons } from './runtime.js';

/**
 * The layout designer: the app's menu, top bar, side menu and footer, with a live preview of
 * the app as people will see it. Menu entries and top bar parts are arranged by dragging.
 */
const option = (value, label, current) =>
  `<option value="${esc(value)}" ${String(current ?? '') === String(value) ? 'selected' : ''}>${esc(label)}</option>`;
const parts = [
  ['title', 'Title text'],
  ['search', 'Search box'],
  ['links', 'Links'],
  ['setup', 'Company setup link'],
  ['bell', 'Notifications bell'],
];
const radios = (name, list, current) =>
  `<div class="ld-choice" role="radiogroup">${list.map(([v, n]) => `<label><input type="radio" name="${name}" value="${v}" ${current === v ? 'checked' : ''}>${esc(n)}</label>`).join('')}</div>`;

/** The menu as groups, from the saved groups or from modules and dashboards. */
export function menuGroups(d) {
  if (d.menu?.groups?.length) {
    const groups = structuredClone(d.menu.groups),
      listed = new Set(groups.flatMap((g) => g.items)),
      rest = [
        ...(d.pages || []).map((p) => 'page:' + p.id),
        ...d.models.map((m) => 'model:' + m.id),
      ].filter((i) => !listed.has(i));
    if (rest.length) groups.push({ name: 'More', items: rest });
    return groups;
  }
  const groups = [];
  if (d.pages?.length)
    groups.push({ name: 'Dashboards', items: d.pages.map((p) => 'page:' + p.id) });
  const used = new Set(),
    order = d.menu?.order || [],
    rank = (id) => (order.includes(id) ? order.indexOf(id) : order.length),
    sorted = [...d.models].sort((a, b) => rank(a.id) - rank(b.id));
  for (const m of d.modules || []) {
    const members = sorted.filter((x) => m.models.includes(x.id) && !used.has(x.id));
    members.forEach((x) => used.add(x.id));
    if (members.length) groups.push({ name: m.name, items: members.map((x) => 'model:' + x.id) });
  }
  const rest = sorted.filter((x) => !used.has(x.id));
  if (rest.length)
    groups.push({
      name: d.modules?.length ? 'More' : 'Forms',
      items: rest.map((x) => 'model:' + x.id),
    });
  return groups;
}

export function openLayoutDesigner({ d, base, onSave, tab = 'menu' }) {
  const draft = structuredClone(d);
  draft.layout ??= {};
  draft.layout.header ??= {};
  draft.layout.sidebar ??= {};
  draft.layout.footer ??= {};
  draft.menu ??= {};
  draft.menu.groups = menuGroups(d);
  draft.menu.hidden ??= [];
  draft.menu.icons ??= {};
  const header = draft.layout.header,
    side = draft.layout.sidebar,
    foot = draft.layout.footer;
  header.items ??= ['search', 'setup', 'bell'];
  let current = tab,
    dispose,
    timer,
    dragging = null;
  const dialog = document.createElement('dialog');
  dialog.className = 'pb ld';
  dialog.innerHTML = `<header class="pb-head"><strong class="ld-title">Layout of ${esc(d.name)}</strong><nav class="ld-tabs" role="tablist">${[
    ['menu', 'Menu'],
    ['header', 'Top bar'],
    ['side', 'Side menu'],
    ['footer', 'Footer'],
  ]
    .map(([v, n]) => `<button type="button" role="tab" data-tab="${v}">${n}</button>`)
    .join(
      '',
    )}</nav><span class="pb-status" role="status"></span><button type="button" class="button" data-ld-cancel>Cancel</button><button type="button" class="primary" data-ld-save>Save layout</button></header><div class="ld-body"><aside class="ld-panel"></aside><main class="ld-stage"><div class="ld-preview"></div><p class="muted ld-hint">Live preview with this app's data. Try the menu and the links: nothing is saved until you press Save layout.</p></main></div>`;
  document.body.append(dialog);
  // Links in the preview do not leave the designer.
  dialog.querySelector('.ld-preview').addEventListener('click', (e) => {
    if (e.target.closest('a[href]')) e.preventDefault();
  });
  const panel = dialog.querySelector('.ld-panel'),
    status = (text, error = false) => {
      const s = dialog.querySelector('.pb-status');
      s.textContent = text;
      s.classList.toggle('error', error);
    };
  const label = (item) => {
    const [kind, id] = item.split(':');
    return kind === 'page'
      ? (draft.pages || []).find((p) => p.id === id)?.name || id
      : draft.models.find((m) => m.id === id)?.name || id;
  };

  /** The preview is the real app shell, mounted again after each change. */
  function preview() {
    clearTimeout(timer);
    timer = setTimeout(() => {
      dispose?.();
      // The app takes over its own element; the frame around it keeps the designer's styling.
      const frame = dialog.querySelector('.ld-preview'),
        target = document.createElement('div');
      frame.replaceChildren(target);
      const shown = structuredClone(draft);
      shown.menu.groups = shown.menu.groups.filter((g) => g.items.length);
      if (!shown.menu.groups.length) delete shown.menu.groups;
      dispose = mountRuntime(target, shown, base, {
        account: true,
        extras: [
          {
            id: 'inbox',
            name: 'Notifications',
            icon: 'bell',
            mount: (el) => (el.innerHTML = '<p class="rt-muted">Notifications appear here.</p>'),
          },
        ],
      });
    }, 120);
  }

  const linkEditor = (list, key) =>
    `<div class="ld-links" data-links="${key}">${list
      .map(
        (l, i) =>
          `<div class="ld-link-row"><input aria-label="Link text" data-link-label="${i}" maxlength="60" placeholder="Text" value="${esc(l.label)}"><input aria-label="Link address" data-link-url="${i}" maxlength="300" placeholder="https://… mailto:… tel:…" value="${esc(l.url)}"><button type="button" class="text-button" data-link-remove="${i}" aria-label="Remove link">×</button></div>`,
      )
      .join(
        '',
      )}${list.length < 8 ? '<button type="button" class="button small" data-link-add>+ Add link</button>' : ''}</div>`;
  function wireLinks(list, rerender) {
    panel.querySelectorAll('[data-link-label]').forEach(
      (input) =>
        (input.oninput = () => {
          list[input.dataset.linkLabel].label = input.value;
          preview();
        }),
    );
    panel.querySelectorAll('[data-link-url]').forEach(
      (input) =>
        (input.oninput = () => {
          list[input.dataset.linkUrl].url = input.value.trim();
          preview();
        }),
    );
    panel.querySelectorAll('[data-link-remove]').forEach(
      (b) =>
        (b.onclick = () => {
          list.splice(Number(b.dataset.linkRemove), 1);
          rerender();
          preview();
        }),
    );
    panel.querySelector('[data-link-add]')?.addEventListener('click', () => {
      list.push({ label: '', url: '' });
      rerender();
      preview();
    });
  }

  function showMenu() {
    const homeOptions = [
      option('', 'Home (built-in overview)', draft.menu.home || ''),
      ...(draft.pages || []).map((p) => option('page:' + p.id, 'Page: ' + p.name, draft.menu.home)),
      ...draft.models.map((m) => option('model:' + m.id, 'Form: ' + m.name, draft.menu.home)),
    ].join('');
    panel.innerHTML = `<h3>Menu</h3><p class="muted">Drag entries to change their order or move them to another group. Rename a group by typing in its name; leave the name empty for no heading.</p><label>Opens first<select data-home>${homeOptions}</select></label><div class="ld-groups">${draft.menu.groups
      .map(
        (g, gi) =>
          `<section class="ld-group" data-group="${gi}"><header><input aria-label="Group name" data-group-name="${gi}" maxlength="60" placeholder="No heading" value="${esc(g.name)}"><button type="button" class="text-button" data-group-up="${gi}" aria-label="Move group up" ${gi ? '' : 'disabled'}>↑</button><button type="button" class="text-button" data-group-remove="${gi}" aria-label="Remove group">Remove</button></header><ul class="ld-items" data-drop="${gi}">${g.items
            .map((item, ii) => {
              const [kind, id] = item.split(':'),
                hidden = kind === 'model' && draft.menu.hidden.includes(id);
              return `<li class="ld-item${hidden ? ' off' : ''}" draggable="true" data-item="${esc(item)}"><span class="ld-grip" aria-hidden="true">⋮⋮</span>${
                kind === 'model'
                  ? `<select data-icon="${esc(id)}" aria-label="Icon for ${esc(label(item))}">${menuIcons.map((ic) => option(ic, ic, draft.menu.icons[id] || '')).join('')}${option('', 'auto', draft.menu.icons[id] || '')}</select>`
                  : '<span class="ld-kind">Page</span>'
              }<strong>${esc(label(item))}</strong>${kind === 'model' ? `<label class="ld-show"><input type="checkbox" data-shown="${esc(id)}" ${hidden ? '' : 'checked'}>Show</label>` : ''}<button type="button" class="text-button" data-item-up="${gi}:${ii}" aria-label="Move up">↑</button><button type="button" class="text-button" data-item-down="${gi}:${ii}" aria-label="Move down">↓</button></li>`;
            })
            .join('')}<li class="ld-drop-hint">Drop here</li></ul></section>`,
      )
      .join(
        '',
      )}</div><button type="button" class="button small" data-group-add ${draft.menu.groups.length >= 20 ? 'disabled' : ''}>+ Add group</button>`;
    panel.querySelector('[data-home]').onchange = (e) => {
      e.target.value ? (draft.menu.home = e.target.value) : delete draft.menu.home;
      preview();
    };
    panel.querySelectorAll('[data-group-name]').forEach(
      (input) =>
        (input.oninput = () => {
          draft.menu.groups[input.dataset.groupName].name = input.value;
          preview();
        }),
    );
    panel.querySelectorAll('[data-group-up]').forEach(
      (b) =>
        (b.onclick = () => {
          const i = Number(b.dataset.groupUp),
            g = draft.menu.groups;
          [g[i - 1], g[i]] = [g[i], g[i - 1]];
          showMenu();
          preview();
        }),
    );
    panel.querySelectorAll('[data-group-remove]').forEach(
      (b) =>
        (b.onclick = () => {
          const i = Number(b.dataset.groupRemove),
            g = draft.menu.groups,
            items = g[i].items;
          g.splice(i, 1);
          // Its entries move to the group above (or the first one), never out of the app.
          if (items.length) {
            if (!g.length) g.push({ name: '', items: [] });
            g[Math.max(0, i - 1)].items.push(...items);
          }
          showMenu();
          preview();
        }),
    );
    panel.querySelector('[data-group-add]').onclick = () => {
      draft.menu.groups.push({ name: 'New group', items: [] });
      showMenu();
    };
    panel.querySelectorAll('[data-icon]').forEach(
      (select) =>
        (select.onchange = () => {
          select.value
            ? (draft.menu.icons[select.dataset.icon] = select.value)
            : delete draft.menu.icons[select.dataset.icon];
          preview();
        }),
    );
    panel.querySelectorAll('[data-shown]').forEach(
      (box) =>
        (box.onchange = () => {
          const id = box.dataset.shown;
          draft.menu.hidden = draft.menu.hidden.filter((x) => x !== id);
          if (!box.checked) {
            draft.menu.hidden.push(id);
            if (draft.menu.home === 'model:' + id) delete draft.menu.home;
          }
          box.closest('.ld-item').classList.toggle('off', !box.checked);
          preview();
        }),
    );
    const move = (from, gi, index) => {
      for (const g of draft.menu.groups) g.items = g.items.filter((x) => x !== from);
      const items = draft.menu.groups[gi].items;
      items.splice(Math.max(0, Math.min(index, items.length)), 0, from);
      showMenu();
      preview();
    };
    panel.querySelectorAll('[data-item-up], [data-item-down]').forEach((b) => {
      const up = 'itemUp' in b.dataset,
        [gi, ii] = (b.dataset.itemUp || b.dataset.itemDown).split(':').map(Number),
        groups = draft.menu.groups,
        item = groups[gi].items[ii];
      b.disabled = up
        ? gi === 0 && ii === 0
        : gi === groups.length - 1 && ii === groups[gi].items.length - 1;
      b.onclick = () => {
        // At the edge of a group an entry moves into the next group.
        if (up) ii > 0 ? move(item, gi, ii - 1) : move(item, gi - 1, groups[gi - 1].items.length);
        else ii < groups[gi].items.length - 1 ? move(item, gi, ii + 1) : move(item, gi + 1, 0);
      };
    });
    panel.querySelectorAll('[data-item]').forEach((li) => {
      li.ondragstart = (e) => {
        dragging = li.dataset.item;
        e.dataTransfer.setData('text/plain', dragging);
        e.dataTransfer.effectAllowed = 'move';
        li.classList.add('dragging');
      };
      li.ondragend = () => {
        dragging = null;
        li.classList.remove('dragging');
      };
    });
    panel.querySelectorAll('[data-drop]').forEach((ul) => {
      ul.ondragover = (e) => {
        if (!dragging) return;
        e.preventDefault();
        ul.classList.add('over');
      };
      ul.ondragleave = () => ul.classList.remove('over');
      ul.ondrop = (e) => {
        e.preventDefault();
        ul.classList.remove('over');
        if (!dragging) return;
        const gi = Number(ul.dataset.drop),
          rows = [...ul.querySelectorAll('[data-item]')].filter((r) => r.dataset.item !== dragging),
          index = rows.findIndex((r) => {
            const box = r.getBoundingClientRect();
            return e.clientY < box.top + box.height / 2;
          });
        move(dragging, gi, index < 0 ? rows.length : index);
      };
    });
  }

  function showHeader() {
    const order = [
      ...header.items,
      ...parts.map(([v]) => v).filter((v) => !header.items.includes(v)),
    ];
    panel.innerHTML = `<h3>Top bar</h3><label>Colour</label>${radios(
      'hstyle',
      [
        ['light', 'Light'],
        ['brand', 'Brand colour'],
        ['dark', 'Dark'],
      ],
      header.style || 'light',
    )}<p class="muted">Tick what the top bar shows and drag to set the order, left to right. The bell and everything after it sit on the right.</p><ul class="ld-items ld-parts" data-parts>${order
      .map(
        (v) =>
          `<li class="ld-item${header.items.includes(v) ? '' : ' off'}" draggable="true" data-part="${v}"><span class="ld-grip" aria-hidden="true">⋮⋮</span><label class="ld-show"><input type="checkbox" data-part-on="${v}" ${header.items.includes(v) ? 'checked' : ''}>${esc(parts.find((p) => p[0] === v)[1])}</label></li>`,
      )
      .join(
        '',
      )}</ul><label>Title text<input data-htitle maxlength="120" placeholder="For example: Customer care 98765 43210" value="${esc(header.title || '')}"></label><label>Links</label>${linkEditor((header.links ??= []), 'header')}`;
    panel.querySelectorAll('[name="hstyle"]').forEach(
      (r) =>
        (r.onchange = () => {
          header.style = r.value;
          preview();
        }),
    );
    const sync = () => {
      header.items = [...panel.querySelectorAll('[data-part]')]
        .map((li) => li.dataset.part)
        .filter((v) => panel.querySelector(`[data-part-on="${v}"]`).checked);
      preview();
    };
    panel.querySelectorAll('[data-part-on]').forEach(
      (box) =>
        (box.onchange = () => {
          box.closest('li').classList.toggle('off', !box.checked);
          sync();
        }),
    );
    const list = panel.querySelector('[data-parts]');
    list.querySelectorAll('[data-part]').forEach((li) => {
      li.ondragstart = (e) => {
        dragging = li;
        e.dataTransfer.setData('text/plain', li.dataset.part);
      };
      li.ondragend = () => (dragging = null);
      li.ondragover = (e) => {
        if (!(dragging instanceof HTMLElement) || dragging === li) return;
        e.preventDefault();
        const box = li.getBoundingClientRect();
        li.parentNode.insertBefore(
          dragging,
          e.clientY < box.top + box.height / 2 ? li : li.nextSibling,
        );
      };
      li.ondrop = (e) => {
        e.preventDefault();
        sync();
      };
    });
    panel.querySelector('[data-htitle]').oninput = (e) => {
      header.title = e.target.value;
      preview();
    };
    wireLinks(header.links, showHeader);
  }

  function showSide() {
    panel.innerHTML = `<h3>Side menu</h3><label>Colour</label>${radios(
      'scolor',
      [
        ['light', 'Light'],
        ['dark', 'Dark'],
        ['brand', 'Brand colour'],
      ],
      draft.theme.sidebar || 'light',
    )}<label>Width</label>${radios(
      'swidth',
      [
        ['narrow', 'Narrow'],
        ['normal', 'Normal'],
        ['wide', 'Wide'],
      ],
      side.width || 'normal',
    )}<label class="ld-check"><input type="checkbox" data-labels ${side.labels === false ? '' : 'checked'}>Show group headings</label><label class="ld-check"><input type="checkbox" data-account ${side.account === false ? '' : 'checked'}>Show the person's name at the bottom (otherwise a round button in the top bar)</label><label>Note at the bottom<input data-note maxlength="160" placeholder="For example: Help: support@yourcompany.com" value="${esc(side.note || '')}"></label><p class="muted">Logo, name and tagline are set in Brand &amp; appearance.</p>`;
    panel.querySelectorAll('[name="scolor"]').forEach(
      (r) =>
        (r.onchange = () => {
          draft.theme.sidebar = r.value;
          preview();
        }),
    );
    panel.querySelectorAll('[name="swidth"]').forEach(
      (r) =>
        (r.onchange = () => {
          side.width = r.value;
          preview();
        }),
    );
    panel.querySelector('[data-labels]').onchange = (e) => {
      side.labels = e.target.checked;
      preview();
    };
    panel.querySelector('[data-account]').onchange = (e) => {
      side.account = e.target.checked;
      preview();
    };
    panel.querySelector('[data-note]').oninput = (e) => {
      side.note = e.target.value;
      preview();
    };
  }

  function showFooter() {
    panel.innerHTML = `<h3>Footer</h3><label class="ld-check"><input type="checkbox" data-fshow ${foot.show ? 'checked' : ''}>Show a footer under every screen</label><label>Text<input data-ftext maxlength="300" placeholder="© {year} {app}. All rights reserved." value="${esc(foot.text || '')}"></label><p class="muted">{year} becomes this year and {app} the app's name.</p><label>Alignment</label>${radios(
      'falign',
      [
        ['left', 'Left'],
        ['center', 'Centre'],
        ['right', 'Right'],
        ['split', 'Text left, links right'],
      ],
      foot.align || 'center',
    )}<label>Links</label>${linkEditor((foot.links ??= []), 'footer')}`;
    panel.querySelector('[data-fshow]').onchange = (e) => {
      foot.show = e.target.checked;
      preview();
    };
    panel.querySelector('[data-ftext]').oninput = (e) => {
      foot.text = e.target.value;
      if (e.target.value && !foot.show) {
        foot.show = true;
        panel.querySelector('[data-fshow]').checked = true;
      }
      preview();
    };
    panel.querySelectorAll('[name="falign"]').forEach(
      (r) =>
        (r.onchange = () => {
          foot.align = r.value;
          preview();
        }),
    );
    wireLinks(foot.links, showFooter);
  }

  function show(next) {
    current = next;
    dialog
      .querySelectorAll('[data-tab]')
      .forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === next)));
    ({ menu: showMenu, header: showHeader, side: showSide, footer: showFooter })[next]();
  }
  dialog.querySelectorAll('[data-tab]').forEach((b) => (b.onclick = () => show(b.dataset.tab)));
  dialog.querySelector('[data-ld-cancel]').onclick = () => dialog.close();
  dialog.querySelector('[data-ld-save]').onclick = async () => {
    // Empty parts are left out, so the saved definition stays small.
    const layout = structuredClone(draft.layout);
    for (const list of [layout.header.links, layout.footer.links])
      if (list)
        list.splice(
          0,
          list.length,
          // A link row left without an address is dropped.
          ...list.filter((l) => l.url.replace(/^https?:\/\/$/, '').trim()),
        );
    if (!layout.header.links?.length) delete layout.header.links;
    if (!layout.footer.links?.length) delete layout.footer.links;
    for (const [k, v] of Object.entries(layout.header))
      if (v === '' || v === undefined) delete layout.header[k];
    for (const [k, v] of Object.entries(layout.sidebar))
      if (v === '' || v === undefined) delete layout.sidebar[k];
    for (const [k, v] of Object.entries(layout.footer))
      if (v === '' || v === undefined) delete layout.footer[k];
    const menu = structuredClone(draft.menu);
    menu.groups = menu.groups.filter((g) => g.items.length);
    if (!menu.groups.length) delete menu.groups;
    if (!menu.hidden.length) delete menu.hidden;
    if (!Object.keys(menu.icons).length) delete menu.icons;
    try {
      status('Saving…');
      await onSave({ layout, menu, sidebar: draft.theme.sidebar });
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
  show(current);
  preview();
  return dialog;
}
