import {
  conditionMatches,
  mountRuntimeTools,
  renderDashboard,
  mountRelated,
  mountFiles,
  printRecord,
} from './app-experience.js';
import { printDocument } from './documents.js';
import { authFetch, currentUser, sessionControls } from './auth.js';
export const esc = (value) =>
  String(value ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
export async function request(url, options = {}, role = 'admin') {
  const response = await authFetch(url, {
    ...options,
    headers: { ...(currentUser?.canPreview ? { 'X-Preview-Role': role } : {}), ...options.headers },
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'Request failed.');
  return result;
}
/** Menu icons: simple line drawings, so nothing is downloaded. */
const iconPaths = {
  list: 'M4 6h16 M4 12h16 M4 18h16',
  people:
    'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2 M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8 M22 21v-2a4 4 0 0 0-3-3.9 M16 3.1a4 4 0 0 1 0 7.8',
  person: 'M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2 M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8',
  building: 'M4 21V3h11v18 M15 9h5v12 M8 7h3 M8 11h3 M8 15h3 M2 21h20',
  home: 'M3 11l9-8 9 8 M5 10v11h14V10 M10 21v-6h4v6',
  box: 'M12 3l9 5-9 5-9-5 9-5z M3 8v9l9 5 9-5V8 M12 13v9',
  cart: 'M3 4h2l2.5 11h11L21 7H6 M9 20a1 1 0 1 0 0-2 1 1 0 0 0 0 2 M18 20a1 1 0 1 0 0-2 1 1 0 0 0 0 2',
  truck:
    'M2 6h12v10H2z M14 10h4l3 3v3h-7 M6 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4 M17 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4',
  money: 'M3 6h18v12H3z M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6 M6 9v.01 M18 15v.01',
  invoice: 'M6 2h9l4 4v16H6z M14 2v5h5 M9 12h7 M9 16h7 M9 8h3',
  calendar: 'M4 5h16v16H4z M4 10h16 M8 3v4 M16 3v4',
  clipboard: 'M8 4h8v3H8z M6 5H5v16h14V5h-1 M8 12h8 M8 16h5',
  chart: 'M4 20V4 M4 20h16 M8 16v-5 M12 16V8 M16 16v-8',
  phone: 'M5 3h4l2 5-3 2a11 11 0 0 0 6 6l2-3 5 2v4a2 2 0 0 1-2 2A17 17 0 0 1 3 5a2 2 0 0 1 2-2',
  star: 'M12 3l2.8 5.7 6.2.9-4.5 4.4 1 6.2-5.5-2.9-5.5 2.9 1-6.2L3 9.6l6.2-.9z',
  tag: 'M3 12V3h9l9 9-9 9z M8 8v.01',
  briefcase: 'M3 7h18v13H3z M8 7V4h8v3 M3 13h18',
  file: 'M6 2h9l4 4v16H6z M14 2v5h5',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18 M12 7v5l3 2',
  check: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18 M8 12l3 3 5-6',
  bell: 'M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9 M10.3 21a1.9 1.9 0 0 0 3.4 0',
  mail: 'M3 5h18v14H3z M3 6l9 7 9-7',
  settings:
    'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6 M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-2.9 1.2V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-2.9-1.2l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1A1.7 1.7 0 0 0 3 15.6H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.2-2.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1A1.7 1.7 0 0 0 9 4.6V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 2.9 1.2l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0 1.2 2.9H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
  menu: 'M3 6h18 M3 12h18 M3 18h18',
};
export const menuIcons = Object.keys(iconPaths).filter((name) => name !== 'menu');
/** A fitting icon for a form that has none chosen, from words in its name. */
const iconWords = [
  [/payment|payroll|salary|expense|fee|account|ledger/i, 'money'],
  [/visit|leave|holiday|event|calendar|booking|appointment|schedule/i, 'calendar'],
  [/project|site|building|propert/i, 'building'],
  [/unit|flat|house|home/i, 'home'],
  [/follow|attendance|shift|time/i, 'clock'],
  [/lead|customer|client|contact|guest|patient|student/i, 'person'],
  [/partner|employee|staff|team|member|agent|people/i, 'people'],
  [/invoice|bill|quotation|quote|receipt|document/i, 'invoice'],
  [/order|sale|purchase|cart/i, 'cart'],
  [/supplier|vendor|dispatch|delivery|shipment/i, 'truck'],
  [/product|item|stock|inventory|warehouse|material/i, 'box'],
  [/task|todo|checklist|approval/i, 'check'],
  [/report|target|metric/i, 'chart'],
  [/call|phone/i, 'phone'],
];
const iconFor = (chosen, name) =>
  chosen || iconWords.find(([pattern]) => pattern.test(name || ''))?.[1] || 'list';
const menuIcon = (name) =>
  `<svg class="rt-menu-icon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${iconPaths[name] || iconPaths.list}"/></svg>`;
/** The badge colour of an option: chosen in the designer, or green for common done states. */
export function badgeClass(f, value) {
  const color = f.optionColors?.[value];
  if (color) return 'c-' + color;
  return ['Won', 'Approved', 'Shipped', 'Active', 'Paid', 'Completed', 'Done'].includes(value)
    ? 'positive'
    : '';
}
/** Font choices; all are fonts already on the computer, so nothing is downloaded. */
export const fontStacks = {
  sans: "'Segoe UI', system-ui, sans-serif",
  serif: "Georgia, 'Times New Roman', serif",
  indic:
    "'Nirmala UI', 'Noto Sans Gujarati', 'Noto Sans Devanagari', 'Shruti', 'Mangal', 'Segoe UI', system-ui, sans-serif",
  rounded: "'Nunito', 'Varela Round', 'Trebuchet MS', 'Segoe UI', sans-serif",
  geometric: "'Century Gothic', 'Avenir Next', 'Futura', 'Segoe UI', sans-serif",
  mono: "'Cascadia Code', Consolas, ui-monospace, monospace",
};
/** The logo, when it is a raster data URL, or the first letter of the name. */
export function logoMark(theme, name) {
  return /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(theme.logo || '')
    ? `<img class="rt-logo-image" src="${theme.logo}" alt="${esc(name)} logo">`
    : `<span class="rt-logo">${esc(name.slice(0, 1))}</span>`;
}
/** Initials of a name, for the account avatar. */
const initials = (name) =>
  String(name || '?')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0])
    .join('')
    .toUpperCase();
/** A date or date-time value as people read it: 8 Dec 2026, 8 Dec 2026, 10:30. */
export function readableDate(value, withTime = false) {
  const text = String(value || ''),
    match = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/.exec(text);
  if (!match) return text;
  const [, y, mo, d, h, mi] = match,
    date = new Date(Number(y), Number(mo) - 1, Number(d)).toLocaleDateString('en-IN', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
  return withTime && h ? `${date}, ${h}:${mi}` : date;
}
/**
 * Mounts a client app. Options, used by the exported app and the client portal:
 * extras (more menu pages: {id, name, icon, mount(element)}), account (the signed-in person's
 * menu in the sidebar), standalone (fill the browser window) and workspaces ({apps, current,
 * onSwitch}) to switch between client apps.
 */
export function mountRuntime(root, definition, base, options = {}) {
  let role = currentUser?.canPreview
      ? 'admin'
      : currentUser?.memberships[definition.id] || 'viewer',
    modelId = '',
    rows = [],
    search = '',
    relations = {},
    people = null,
    generation = 0,
    page = 1,
    total = 0,
    pages = 1,
    sort = '',
    filter = '',
    sums = null,
    month = '',
    defaultsFor = '',
    searchTimer;
  // A screen opens with its configured order and filter; the calendar opens on this month.
  const applyDefaults = (m) => {
    sort = m?.screen.sort ? m.screen.sort.field + ':' + m.screen.sort.direction : '';
    filter = m?.screen.filter?.value || '';
    const now = new Date();
    month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    defaultsFor = m?.id || '';
  };
  /** The list view a model shows; kanban and calendar fall back to a table without their field. */
  const viewOf = (m) =>
    m.screen.layout === 'kanban' && m.fields.some((f) => f.id === m.screen.board)
      ? 'kanban'
      : m.screen.layout === 'calendar' && m.fields.some((f) => f.id === m.screen.dateField)
        ? 'calendar'
        : m.screen.layout === 'cards'
          ? 'cards'
          : 'table';
  const filterFieldOf = (m) =>
    m.fields.find((f) => f.id === m.screen.filter?.field && f.type === 'select') ||
    m.fields.find((f) => f.type === 'select');
  const d = definition,
    theme = d.theme;
  let activePage = '',
    toolsCleanup;
  const availablePages = () => (d.pages || []).filter((p) => p.roles.includes(role));
  // Besides dashboards, the active page can be the built-in home or one of the extra pages.
  const HOME = '@home',
    extras = options.extras || [],
    extraOf = (page) => extras.find((x) => '@x:' + x.id === page);
  let unread = 0,
    closeAccountMenu,
    installPrompt;
  /** "Install app" in the account menu, once the browser says the app can be installed. */
  const addInstallButton = () => {
    const controls = root.querySelector('.rt-account-menu .session-controls');
    if (!installPrompt || !controls || controls.querySelector('[data-install]')) return;
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.install = '';
    button.textContent = 'Install app on this device';
    button.onclick = async () => {
      installPrompt.prompt();
      await installPrompt.userChoice.catch(() => null);
      installPrompt = null;
      button.remove();
    };
    controls.prepend(button);
    controls.prepend(controls.querySelector('span') || '');
  };
  // The home screen from the menu settings, when this role can open it; else the first page.
  const goHome = () => {
    const [kind, id] = (d.menu?.home || '').split(':');
    if (kind === 'page' && availablePages().some((p) => p.id === id)) activePage = id;
    else if (kind === 'model' && models().some((m) => m.id === id)) {
      activePage = '';
      modelId = id;
    } else activePage = HOME;
  };
  const openRecord = async (model, id) => {
    try {
      activePage = '';
      modelId = model;
      shell();
      await load();
      await edit(await request(`${base}/records/${model}/${id}`, {}, role));
    } catch (e) {
      notice(e.message, true);
    }
  };
  const navigateModel = async (model) => {
    activePage = '';
    modelId = model;
    shell();
    await load();
  };
  root.className = `client-runtime ${theme.navigation} ${theme.density} mode-${theme.mode || 'light'} sidebar-${theme.sidebar || 'light'}${options.standalone ? ' standalone' : ''}`;
  root.style.setProperty('--client-primary', theme.primary);
  root.style.setProperty('--client-radius', theme.radius + 'px');
  root.style.setProperty('--client-font', fontStacks[theme.font] || fontStacks.sans);
  const permission = (id) =>
    d.roles.find((r) => r.id === role)?.permissions.find((p) => p.model === id);
  const models = () => d.models.filter((m) => m.enabled && permission(m.id)?.read);
  goHome();
  const fieldRule = (model, field) => permission(model)?.fields?.[field];
  // The model as the current role sees it: hidden fields are not shown anywhere.
  const shownModel = (m) => {
    if (!m || !Object.values(permission(m.id)?.fields || {}).includes('hidden')) return m;
    const keep = (id) => fieldRule(m.id, id) !== 'hidden';
    return {
      ...m,
      fields: m.fields.filter((f) => keep(f.id)),
      screen: { ...m.screen, visible: m.screen.visible.filter(keep) },
      ...(m.form?.order ? { form: { ...m.form, order: m.form.order.filter(keep) } } : {}),
    };
  };
  const endpoint = (model) => `${base}/records/${model}`;
  const flows = (m) => d.workflows.filter((w) => w.enabled && w.model === m.id);
  function notice(message, error = false) {
    const n = root.querySelector('.rt-notice');
    n.textContent = message;
    n.className = `rt-notice ${error ? 'error' : 'success'}`;
    n.hidden = false;
  }
  // Fields with several controls are a labelled group, not a <label>: a click inside a label
  // would activate its first button (for a signature pad, Clear drawing).
  const grouped = (f) => f.type === 'multiselect' || f.type === 'signature';
  const fileUrl = (row, value, inline) =>
    `${base}/files/${row.model}/${row.id}?download=${encodeURIComponent(value)}${inline ? '&inline=1' : ''}`;
  function format(f, value, row) {
    if (value === null || value === undefined || value === '')
      return '<span class="rt-muted">—</span>';
    if ((f.type === 'image' || f.type === 'signature') && row)
      return `<a href="${fileUrl(row, value)}"><img class="rt-thumb${f.type === 'signature' ? ' rt-signature-image' : ''}" alt="${esc(f.name)}" src="${fileUrl(row, value, true)}" loading="lazy"></a>`;
    if (f.type === 'file' && row) return `<a href="${fileUrl(row, value)}">Download</a>`;
    if (f.type === 'boolean')
      return `<span class="rt-badge ${value ? 'positive' : ''}">${value ? 'Yes' : 'No'}</span>`;
    if (f.type === 'currency')
      return esc(
        Number(value).toLocaleString('en-IN', {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        }),
      );
    if (f.type === 'select')
      return `<span class="rt-badge ${badgeClass(f, value)}">${esc(value)}</span>`;
    if (f.type === 'relation')
      return esc(relations[f.relation]?.find((r) => r.id === value)?.label || value);
    if (f.type === 'user') return esc(people?.find((p) => p.id === value)?.name || 'Former member');
    if (f.type === 'multiselect')
      return Array.isArray(value) && value.length
        ? value.map((v) => `<span class="rt-badge ${badgeClass(f, v)}">${esc(v)}</span>`).join(' ')
        : '<span class="rt-muted">—</span>';
    if (f.type === 'url' && /^https?:\/\//i.test(value))
      return `<a href="${esc(value)}" target="_blank" rel="noopener noreferrer">${esc(value)}</a>`;
    if (f.type === 'datetime') return esc(readableDate(value, true));
    if (f.type === 'date') return esc(readableDate(value));
    if (f.type === 'location' && /^-?[\d.]+,-?[\d.]+$/.test(value))
      return `<a href="https://www.google.com/maps?q=${esc(value)}" target="_blank" rel="noopener noreferrer">${esc(value.replace(',', ', '))}</a>`;
    return esc(value);
  }
  function shell() {
    toolsCleanup?.();
    const available = models();
    if (
      activePage &&
      activePage !== HOME &&
      !extraOf(activePage) &&
      !availablePages().some((p) => p.id === activePage)
    )
      activePage = '';
    if (!available.some((m) => m.id === modelId)) modelId = available[0]?.id || '';
    const roleName = d.roles.find((r) => r.id === role)?.name || role,
      navButton = (key, icon, label) =>
        `<button data-go="${esc(key)}" class="${activePage === key ? 'active' : ''}" ${activePage === key ? 'aria-current="page"' : ''}>${menuIcon(icon)}<span>${esc(label)}</span></button>`,
      ws = options.workspaces;
    const layout = d.layout || {},
      header = layout.header || {},
      side = layout.sidebar || {},
      foot = layout.footer || {},
      items = header.items || ['search', 'setup', 'bell'],
      linkList = (list, cls) =>
        (list || [])
          .map(
            (l) =>
              `<a class="${cls}" href="${esc(l.url)}"${/^https?:/i.test(l.url) ? ' target="_blank" rel="noopener noreferrer"' : ''}>${esc(l.label)}</a>`,
          )
          .join(''),
      fill = (text) =>
        String(text || '')
          .replaceAll('{year}', String(new Date().getFullYear()))
          .replaceAll('{app}', d.name),
      bell = extraOf('@x:inbox')
        ? `<button type="button" class="rt-bell" data-go="@x:inbox" aria-label="Notifications${unread ? ', ' + unread + ' unread' : ''}">${menuIcon('bell')}${unread ? `<span>${unread > 99 ? '99+' : unread}</span>` : ''}</button>`
        : '',
      // The top bar's parts in the designed order; the search box and setup link share a slot.
      part = (item) =>
        item === 'title'
          ? header.title
            ? `<div class="rt-top-title">${esc(header.title)}</div>`
            : ''
          : item === 'links'
            ? header.links?.length
              ? `<nav class="rt-top-links" aria-label="Links">${linkList(header.links, 'rt-top-link')}</nav>`
              : ''
            : item === 'bell'
              ? bell
              : item === 'search'
                ? '<div class="rt-experience-tools"></div>'
                : '',
      before = items.slice(0, Math.max(0, items.indexOf('bell'))),
      top = (items.includes('bell') ? before : items).map(part).join(''),
      end = items.includes('bell') ? items.slice(items.indexOf('bell')).map(part).join('') : '';
    root.innerHTML = `<div class="rt-app side-${side.width || 'normal'}${side.labels === false ? ' no-labels' : ''} header-${header.style || 'light'}${items.includes('setup') ? '' : ' no-setup'}"><aside class="rt-side"><div class="rt-brand">${logoMark(theme, d.name)}<div><strong>${esc(d.name)}</strong><small>${esc(theme.tagline || 'Business workspace')}</small></div></div>${
      ws && ws.apps.length > 1
        ? `<label class="rt-switch"><span class="rt-sr">Client workspace</span><select data-workspace>${ws.apps.map((a) => `<option value="${esc(a.id)}" ${a.id === ws.current ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select></label>`
        : ''
    }<nav class="rt-nav" aria-label="Application models">${navButton(HOME, 'home', 'Home')}${menuHtml(available, navButton)}${
      extras.length
        ? `<small>Workspace</small>${extras.map((x) => navButton('@x:' + x.id, x.icon, x.name)).join('')}`
        : ''
    }</nav>${side.note ? `<p class="rt-side-note">${esc(fill(side.note))}</p>` : ''}${
      options.account && currentUser && side.account !== false
        ? `<div class="rt-side-foot"><button type="button" class="rt-account" aria-haspopup="true" aria-expanded="false"><span class="rt-avatar">${esc(initials(currentUser.name))}</span><span class="rt-account-text"><strong>${esc(currentUser.name)}</strong><small>${esc(roleName)}</small></span></button><div class="rt-account-menu" hidden></div></div>`
        : ''
    }</aside><div class="rt-scrim" data-close-nav></div><div class="rt-frame"><header class="rt-top"><button type="button" class="rt-nav-toggle" aria-label="Open menu">${menuIcon('menu')}</button>${items.includes('search') ? '' : '<div class="rt-experience-tools rt-no-search"></div>'}${top}<div class="rt-top-end">${
      currentUser?.canPreview
        ? `<label class="rt-role">Preview as <select aria-label="Preview role">${d.roles.map((r) => `<option value="${r.id}" ${r.id === role ? 'selected' : ''}>${esc(r.name)}</option>`).join('')}</select></label>`
        : ''
    }${end}${
      options.account && currentUser && side.account === false
        ? `<div class="rt-side-foot rt-top-account"><button type="button" class="rt-account" aria-haspopup="true" aria-expanded="false" aria-label="Account"><span class="rt-avatar">${esc(initials(currentUser.name))}</span></button><div class="rt-account-menu" hidden></div></div>`
        : ''
    }</div></header><main class="rt-main"><div class="rt-notice" role="status" hidden></div><div class="rt-content"></div></main>${
      foot.show
        ? `<footer class="rt-footer align-${foot.align || 'center'}"><span>${esc(fill(foot.text || '© {year} {app}'))}</span>${foot.links?.length ? `<nav aria-label="Footer links">${linkList(foot.links, 'rt-footer-link')}</nav>` : ''}</footer>`
        : ''
    }</div></div><dialog class="rt-dialog"></dialog>`;
    const app = root.querySelector('.rt-app');
    root.querySelector('.rt-nav-toggle').onclick = () => app.classList.add('nav-open');
    root.querySelector('[data-close-nav]').onclick = () => app.classList.remove('nav-open');
    root
      .querySelector('[data-workspace]')
      ?.addEventListener('change', (e) => ws.onSwitch(e.target.value));
    root.querySelectorAll('[data-go]').forEach(
      (b) =>
        (b.onclick = () => {
          activePage = b.dataset.go;
          shell();
          load();
        }),
    );
    const account = root.querySelector('.rt-account');
    if (account) {
      const menu = root.querySelector('.rt-account-menu');
      sessionControls(menu);
      addInstallButton();
      const toggle = (open) => {
        menu.hidden = !open;
        account.setAttribute('aria-expanded', String(open));
      };
      account.onclick = () => toggle(menu.hidden);
      closeAccountMenu = (e) => {
        if (!e.target.closest?.('.rt-side-foot')) toggle(false);
      };
    }
    if (root.querySelector('.rt-role select'))
      root.querySelector('.rt-role select').onchange = (e) => {
        role = e.target.value;
        goHome();
        search = '';
        page = 1;
        defaultsFor = '';
        shell();
        load();
      };
    toolsCleanup = mountRuntimeTools(
      root.querySelector('.rt-experience-tools'),
      d,
      base,
      request,
      role,
      openRecord,
      navigateModel,
    );
    root.querySelectorAll('[data-model]').forEach(
      (b) =>
        (b.onclick = () => {
          activePage = '';
          modelId = b.dataset.model;
          search = '';
          page = 1;
          defaultsFor = '';
          shell();
          load();
        }),
    );
  }
  /**
   * The menu between Home and the workspace pages: the groups arranged in the layout designer,
   * or dashboards then forms grouped by module. Entries in no group follow, so nothing is lost.
   */
  function menuHtml(available, navButton) {
    const groups = d.menu?.groups,
      pages = availablePages();
    if (!groups?.length)
      return (
        (pages.length
          ? `<small>Dashboards</small>${pages.map((p) => navButton(p.id, 'chart', p.name)).join('')}`
          : '') + modelNavigation(menuModels(available))
      );
    const used = new Set(),
      entry = (item) => {
        const [kind, id] = item.split(':');
        if (used.has(item)) return '';
        if (kind === 'page') {
          const p = pages.find((x) => x.id === id);
          if (!p) return '';
          used.add(item);
          return navButton(p.id, 'chart', p.name);
        }
        const m = available.find((x) => x.id === id);
        if (!m || d.menu?.hidden?.includes(id)) return '';
        used.add(item);
        return modelButton(m);
      };
    let html = '';
    for (const g of groups) {
      const inner = g.items.map(entry).join('');
      if (inner)
        html += `<section class="rt-nav-group">${g.name ? `<small>${esc(g.name)}</small>` : ''}${inner}</section>`;
    }
    const rest = [
      ...pages.map((p) => 'page:' + p.id),
      ...menuModels(available).map((m) => 'model:' + m.id),
    ]
      .map(entry)
      .join('');
    return html + (rest ? `<section class="rt-nav-group">${rest}</section>` : '');
  }
  /** Menu forms in the configured order, without the ones kept out of the menu. */
  function menuModels(available) {
    const order = d.menu?.order || [],
      rank = (id) => (order.includes(id) ? order.indexOf(id) : order.length);
    return available
      .filter((m) => !d.menu?.hidden?.includes(m.id))
      .sort((a, b) => rank(a.id) - rank(b.id));
  }
  function modelButton(m) {
    const on = !activePage && m.id === modelId;
    return `<button data-model="${m.id}" class="${on ? 'active' : ''}" ${on ? 'aria-current="page"' : ''}>${menuIcon(iconFor(d.menu?.icons?.[m.id], m.name))}<span>${esc(m.name)}</span></button>`;
  }
  function modelNavigation(available) {
    const used = new Set(),
      button = (m) =>
        `<button data-model="${m.id}" class="${!activePage && m.id === modelId ? 'active' : ''}" ${!activePage && m.id === modelId ? 'aria-current="page"' : ''}>${menuIcon(iconFor(d.menu?.icons?.[m.id], m.name))}<span>${esc(m.name)}</span></button>`;
    let html = '';
    for (const group of d.modules || []) {
      const members = available.filter((m) => group.models.includes(m.id) && !used.has(m.id));
      if (!members.length) continue;
      members.forEach((m) => used.add(m.id));
      html += `<section class="rt-nav-group"><small>${esc(group.name)}</small>${members.map(button).join('')}</section>`;
    }
    return (
      html +
      available
        .filter((m) => !used.has(m.id))
        .map(button)
        .join('')
    );
  }
  /** The built-in home: a greeting, a count per form, quick actions and the latest records. */
  async function renderHome(content, token) {
    const list = menuModels(models()),
      hour = new Date().getHours(),
      greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening',
      first = String(currentUser?.name || '').split(/\s+/)[0];
    if (!content.querySelector('.rt-home')) content.innerHTML = '<p class="rt-muted">Loading…</p>';
    const loaded = await Promise.all(
      list.slice(0, 8).map((m) =>
        request(`${endpoint(m.id)}?page=1&size=5`, {}, role).catch(() => ({
          rows: [],
          total: 0,
        })),
      ),
    );
    if (token !== generation) return;
    const shown = list.slice(0, 8).map((m, i) => ({ m: shownModel(m), ...loaded[i] })),
      creatable = list.filter((m) => permission(m.id)?.create).slice(0, 2),
      recent = shown.filter((x) => x.rows.length).slice(0, 2);
    const titleOf = (m) =>
        m.fields.find(
          (f) =>
            m.screen.visible.includes(f.id) &&
            !['relation', 'user', 'image', 'signature', 'file'].includes(f.type),
        ) || m.fields[0],
      statusOf = (m) =>
        m.fields.find((f) => f.type === 'select' && m.screen.visible.includes(f.id));
    content.innerHTML = `<div class="rt-home"><div class="rt-title"><div><h1>${esc(greeting)}${first ? ', ' + esc(first) : ''}</h1><p>${esc(new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }))}</p></div>${
      creatable.length
        ? `<div class="rt-title-actions">${creatable.map((m, i) => `<button class="${i ? '' : 'rt-primary'}" data-home-create="${m.id}">+ New ${esc(m.name.replace(/s$/, ''))}</button>`).join('')}</div>`
        : ''
    }</div>${
      shown.length
        ? `<div class="rt-metrics">${shown.map((x) => `<button class="rt-metric" data-home-model="${x.m.id}">${menuIcon(iconFor(d.menu?.icons?.[x.m.id], x.m.name))}<span>${esc(x.m.name)}</span><strong>${x.total.toLocaleString('en-IN')}</strong></button>`).join('')}</div>`
        : '<div class="rt-empty"><h2>Nothing to show yet</h2><p>Your role has no forms to open. Ask your administrator for access.</p></div>'
    }${
      recent.length
        ? `<div class="rt-recent-grid">${recent
            .map(({ m, rows: latest }) => {
              const title = titleOf(m),
                status = statusOf(m);
              return `<section class="rt-recent"><header><h2>Latest ${esc(m.name.toLowerCase())}</h2><button class="rt-link" data-home-model="${m.id}">View all →</button></header><ul>${latest
                .map(
                  (row) =>
                    `<li><button type="button" data-home-open="${m.id}:${row.id}"><span><strong>${esc(plainValue(title, row.values[title.id]) || 'Record')}</strong><small>${row.createdAt ? 'Added ' + esc(readableDate(row.createdAt)) : ''}</small></span>${status && row.values[status.id] ? format(status, row.values[status.id], row) : ''}</button></li>`,
                )
                .join('')}</ul></section>`;
            })
            .join('')}</div>`
        : ''
    }</div>`;
    content
      .querySelectorAll('[data-home-model]')
      .forEach((b) => (b.onclick = () => navigateModel(b.dataset.homeModel)));
    content.querySelectorAll('[data-home-open]').forEach((b) => {
      const [model, id] = b.dataset.homeOpen.split(':');
      b.onclick = () => openRecord(model, id);
    });
    content.querySelectorAll('[data-home-create]').forEach(
      (b) =>
        (b.onclick = async () => {
          await navigateModel(b.dataset.homeCreate);
          edit();
        }),
    );
  }
  /** The unread count on the bell, when the app has a notifications page. */
  async function refreshUnread() {
    if (!extraOf('@x:inbox')) return;
    try {
      const notes = await request(`${base}/notifications`, {}, role);
      unread = notes.filter((n) => !n.is_read).length;
      const bell = root.querySelector('.rt-bell');
      if (!bell) return;
      bell.setAttribute('aria-label', `Notifications${unread ? ', ' + unread + ' unread' : ''}`);
      bell.querySelector('span')?.remove();
      if (unread)
        bell.insertAdjacentHTML('beforeend', `<span>${unread > 99 ? '99+' : unread}</span>`);
    } catch {
      // The bell stays without a count.
    }
  }
  async function load() {
    const token = ++generation;
    refreshUnread();
    const content = root.querySelector('.rt-content');
    if (activePage === HOME) {
      try {
        await renderHome(content, token);
      } catch (e) {
        if (token === generation) notice(e.message, true);
      }
      return;
    }
    const extra = extraOf(activePage);
    if (extra) {
      content.innerHTML = '<div class="rt-extra"></div>';
      try {
        await extra.mount(content.firstChild, { openRecord });
      } catch (e) {
        if (token === generation) notice(e.message, true);
      }
      return;
    }
    if (activePage) {
      try {
        const page = await request(`${base}/pages/${activePage}`, {}, role);
        if (token === generation)
          renderDashboard(root.querySelector('.rt-content'), page, {
            definition: d,
            openRecord,
            openModel: navigateModel,
            createRecord: async (model) => {
              await navigateModel(model);
              edit();
            },
            openPage: (id) => {
              activePage = id;
              shell();
              load();
            },
            can: (model, action) => !!permission(model)?.[action],
            format,
          });
      } catch (e) {
        if (token === generation) notice(e.message, true);
      }
      return;
    }
    if (!modelId) {
      root.querySelector('.rt-content').innerHTML =
        '<div class="rt-empty"><h2>No accessible models</h2><p>Enable a model and grant this role read access in the builder.</p></div>';
      return;
    }
    if (!root.querySelector('.rt-search'))
      root.querySelector('.rt-content').innerHTML = '<p class="rt-muted">Loading records…</p>';
    try {
      const m = shownModel(d.models.find((m) => m.id === modelId));
      if (defaultsFor !== m.id) applyDefaults(m);
      const view = viewOf(m),
        whole = view === 'kanban' || view === 'calendar',
        [sortField, sortDirection] = sort.split(':');
      const params = new URLSearchParams({
        page: String(whole ? 1 : page),
        size: whole ? '200' : '50',
        search,
        sort: sortField || '',
        direction: sortDirection || 'asc',
      });
      const sf = filterFieldOf(m);
      if (filter && sf) {
        params.set('filterField', sf.id);
        params.set('filterValue', filter);
      }
      if (view === 'calendar') {
        const [y, mo] = month.split('-').map(Number),
          next = new Date(y, mo, 1);
        params.set('rangeField', m.screen.dateField);
        params.set('rangeFrom', month + '-01');
        params.set(
          'rangeTo',
          `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}-01`,
        );
      }
      if (view === 'table' && m.screen.totals) params.set('totals', '1');
      const loaded = await request(endpoint(modelId) + '?' + params, {}, role);
      // Names of the app's members, loaded once when a model has a team-member field.
      if (people === null && d.models.some((x) => x.fields.some((f) => f.type === 'user')))
        people = await request(`${base}/people`, {}, role).catch(() => []);
      const lookup = {};
      await Promise.all(
        [...new Set(m.fields.filter((f) => f.type === 'relation').map((f) => f.relation))].map(
          async (id) => {
            if (!permission(id)?.read) return;
            const target = d.models.find((m) => m.id === id);
            const values = await request(endpoint(id), {}, role);
            lookup[id] = values.map((r) => ({
              id: r.id,
              label: String(r.values[target.fields[0].id] ?? r.id),
            }));
          },
        ),
      );
      if (token !== generation) return;
      const focused = root.querySelector('.rt-search') === document.activeElement;
      rows = loaded.rows;
      total = loaded.total;
      sums = loaded.totals || null;
      pages = loaded.pages;
      relations = lookup;
      renderRecords();
      if (focused) {
        const input = root.querySelector('.rt-search');
        input.focus();
        input.setSelectionRange(search.length, search.length);
      }
    } catch (e) {
      if (token === generation) {
        root.querySelector('.rt-content').innerHTML = '';
        notice(e.message, true);
      }
    }
  }
  /** The default value of a new record's field, as the form shows it. */
  function fieldDefault(f) {
    if (f.defaultValue === undefined) return '';
    if (f.defaultValue === '$me') return currentUser?.id || '';
    if (f.defaultValue === '$today') {
      const now = new Date(),
        pad = (n) => String(n).padStart(2, '0'),
        day = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
      return f.type === 'datetime' ? `${day}T${pad(now.getHours())}:${pad(now.getMinutes())}` : day;
    }
    return f.defaultValue;
  }
  const headingBefore = (m, id) => {
    const title = m.form?.sections?.find((s) => s.start === id)?.title;
    return title ? `<h3 class="rt-form-section">${esc(title)}</h3>` : '';
  };
  /** A value as plain text: related records and team members by name. */
  function plainValue(f, value) {
    if (value === null || value === undefined || value === '') return '';
    if (f.type === 'relation')
      return relations[f.relation]?.find((r) => r.id === value)?.label || '';
    if (f.type === 'user') return people?.find((p) => p.id === value)?.name || '';
    if (Array.isArray(value)) return value.join(', ');
    return String(value);
  }
  /** Kanban board: one column per option of the board field; cards move between columns. */
  /**
   * A card's content: an optional picture, a title, a subtitle and a badge chosen in the screen
   * designer, then the other visible fields. Without a design the first field is the title.
   */
  function cardBody(m, fields, row, limit = Infinity) {
    const c = m.screen.card || {},
      pick = (id) => (id ? m.fields.find((f) => f.id === id) : undefined),
      title = pick(c.title) || fields[0],
      subtitle = pick(c.subtitle),
      badge = pick(c.badge),
      image = pick(c.image),
      used = new Set([title, subtitle, badge, image].filter(Boolean).map((f) => f.id)),
      rest = fields
        .filter((f) => !used.has(f.id))
        .slice(0, limit === Infinity ? undefined : Math.max(0, limit - used.size)),
      value = (f) => format(f, row.values[f.id], row);
    const picture =
      image && row.values[image.id]
        ? `<div class="rt-card-media"><img alt="" src="${fileUrl(row, row.values[image.id], true)}" loading="lazy"></div>`
        : '';
    return `${picture}<div class="rt-card-head"><div><h3>${value(title)}</h3>${subtitle ? `<p class="rt-card-sub">${value(subtitle)}</p>` : ''}</div>${badge && row.values[badge.id] !== undefined && row.values[badge.id] !== null && row.values[badge.id] !== '' ? `<span class="rt-card-badge">${value(badge)}</span>` : ''}</div>${rest
      .map((f) =>
        c.labels === false
          ? `<p class="bare">${value(f)}</p>`
          : `<p><span>${esc(f.name)}</span>${value(f)}</p>`,
      )
      .join('')}`;
  }
  function kanban(m, fields, list, can, tint, actions) {
    const board = m.fields.find((f) => f.id === m.screen.board),
      movable = !!can.update && fieldRule(m.id, board.id) !== 'readonly',
      columns = [...board.options];
    if (list.some((row) => !board.options.includes(row.values[board.id]))) columns.unshift('');
    const shown = fields.filter((f) => f.id !== board.id);
    return `<div class="rt-kanban" role="list" aria-label="${esc(m.name)} board">${columns
      .map((option) => {
        const cards = list.filter((row) =>
          option ? row.values[board.id] === option : !board.options.includes(row.values[board.id]),
        );
        return `<section class="rt-column" role="listitem" data-column="${esc(option)}" aria-label="${esc(option || 'No ' + board.name)}: ${cards.length}"><header>${option ? format(board, option, null) : `<span class="rt-badge">No ${esc(board.name)}</span>`}<small>${cards.length}</small></header><div class="rt-column-cards">${cards
          .map(
            (row) =>
              `<article class="rt-kcard"${tint(row)} data-card="${row.id}" ${movable ? 'draggable="true"' : ''}>${cardBody(m, shown.length ? shown : [board], row, 4)}<footer>${actions(row)}${
                movable
                  ? `<select data-move-card="${row.id}" aria-label="Move ${esc(plainValue(shown[0] || board, row.values[(shown[0] || board).id]) || 'record')} to another column"><option value="">Move to…</option>${board.options
                      .filter((o) => o !== row.values[board.id])
                      .map((o) => `<option>${esc(o)}</option>`)
                      .join('')}</select>`
                  : ''
              }</footer></article>`,
          )
          .join('')}</div></section>`;
      })
      .join('')}</div>`;
  }
  /** Moves a card: through an allowed workflow step when the board field is a workflow state. */
  async function moveCard(m, id, target) {
    const row = rows.find((r) => r.id === id),
      board = m.screen.board;
    if (!row || !target || row.values[board] === target) return;
    try {
      const w = flows(m).find((w) => w.field === board);
      if (w) {
        const t = w.transitions.find(
          (t) => t.from === row.values[board] && t.to === target && t.roles.includes(role),
        );
        if (!t)
          throw new Error(
            `There is no workflow step from ${row.values[board]} to ${target} for your role.`,
          );
        await request(
          `${endpoint(m.id)}/${row.id}/transition`,
          {
            method: 'POST',
            body: JSON.stringify({ workflow: w.id, transition: t.id, revision: row.revision }),
          },
          role,
        );
      } else
        await request(
          `${endpoint(m.id)}/${row.id}`,
          {
            method: 'PATCH',
            body: JSON.stringify({ values: { [board]: target }, revision: row.revision }),
          },
          role,
        );
      notice(`Moved to ${target}.`);
    } catch (e) {
      notice(e.message, true);
    }
    await load();
  }
  function wireKanban(m) {
    const board = root.querySelector('.rt-kanban');
    board
      .querySelectorAll('[data-move-card]')
      .forEach(
        (select) => (select.onchange = () => moveCard(m, select.dataset.moveCard, select.value)),
      );
    board.querySelectorAll('[data-card][draggable]').forEach((card) => {
      card.ondragstart = (e) => {
        e.dataTransfer.setData('text/plain', card.dataset.card);
        card.classList.add('dragging');
      };
      card.ondragend = () => card.classList.remove('dragging');
    });
    board.querySelectorAll('[data-column]').forEach((column) => {
      column.ondragover = (e) => {
        e.preventDefault();
        column.classList.add('drop-target');
      };
      column.ondragleave = () => column.classList.remove('drop-target');
      column.ondrop = (e) => {
        e.preventDefault();
        column.classList.remove('drop-target');
        moveCard(m, e.dataTransfer.getData('text/plain'), column.dataset.column);
      };
    });
  }
  /** Month calendar of the screen's date field, Monday first. */
  function calendar(m, list, tint) {
    const dateField = m.fields.find((f) => f.id === m.screen.dateField),
      title =
        m.fields.find((f) => f.id === m.screen.card?.title) ||
        m.fields.find((f) => f.id === m.screen.visible[0]) ||
        m.fields[0],
      [y, mo] = month.split('-').map(Number),
      first = new Date(y, mo - 1, 1),
      days = new Date(y, mo, 0).getDate(),
      lead = (first.getDay() + 6) % 7,
      now = new Date(),
      today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const byDay = {};
    for (const row of list) {
      const day = String(row.values[dateField.id] || '').slice(0, 10);
      (byDay[day] ||= []).push(row);
    }
    const cells = [];
    for (let i = 0; i < lead; i++)
      cells.push('<div class="rt-day outside" aria-hidden="true"></div>');
    for (let n = 1; n <= days; n++) {
      const day = `${month}-${String(n).padStart(2, '0')}`,
        items = byDay[day] || [];
      cells.push(
        `<div class="rt-day${day === today ? ' today' : ''}" role="gridcell" aria-label="${esc(new Date(y, mo - 1, n).toLocaleDateString('en-IN', { day: 'numeric', month: 'long' }))}: ${items.length} record${items.length === 1 ? '' : 's'}"><span class="rt-day-number">${n}</span>${items
          .map(
            (row) =>
              `<button type="button" class="rt-event"${tint(row)} data-open="${row.id}">${dateField.type === 'datetime' && row.values[dateField.id] ? `<b>${esc(String(row.values[dateField.id]).slice(11, 16))}</b> ` : ''}${esc(plainValue(title, row.values[title.id]) || 'Record')}</button>`,
          )
          .join('')}</div>`,
      );
    }
    return `<div class="rt-calendar"><div class="rt-calendar-head"><button type="button" data-month="-1" aria-label="Previous month">←</button><h2>${esc(first.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' }))}</h2><button type="button" data-month="1" aria-label="Next month">→</button><button type="button" data-month="0">Today</button><small>By ${esc(dateField.name)}</small></div><div class="rt-calendar-grid" role="grid"><div class="rt-weekdays" role="row">${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((w) => `<span role="columnheader">${w}</span>`).join('')}</div>${cells.join('')}</div></div>`;
  }
  function wireCalendar() {
    root.querySelectorAll('[data-month]').forEach(
      (b) =>
        (b.onclick = () => {
          const step = Number(b.dataset.month),
            [y, mo] = month.split('-').map(Number),
            target = step ? new Date(y, mo - 1 + step, 1) : new Date();
          month = `${target.getFullYear()}-${String(target.getMonth() + 1).padStart(2, '0')}`;
          load();
        }),
    );
  }
  function renderRecords() {
    const m = shownModel(d.models.find((m) => m.id === modelId)),
      fields = m.screen.visible.map((id) => m.fields.find((f) => f.id === id)).filter(Boolean),
      view = viewOf(m);
    const filtered = rows,
      can = permission(modelId);
    const actions = (row) => `<button class="rt-link" data-open="${row.id}">Open</button>`;
    const field = (id) => m.fields.find((f) => f.id === id);
    // The colour of a record: the option colour of the screen's row-colour field.
    const tint = (row) => {
      const f = field(m.screen.rowColor),
        color = f && f.optionColors?.[row.values[f.id]];
      return color ? ` data-tint="${color}"` : '';
    };
    const cells = (row) =>
      fields.map((f) => `<td>${format(f, row.values[f.id], row)}</td>`).join('');
    const group = field(m.screen.groupBy);
    let body = '';
    if (group) {
      // Rows of this page under a heading per value, in the order they first appear.
      const groups = new Map();
      for (const row of filtered) {
        const key = JSON.stringify(row.values[group.id] ?? null);
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(row);
      }
      for (const [key, list] of groups)
        body += `<tr class="rt-group-row"><th colspan="${fields.length + 1}" scope="rowgroup">${format(group, JSON.parse(key), list[0])} <small>${list.length}</small></th></tr>${list.map((row) => `<tr${tint(row)} data-row="${row.id}">${cells(row)}<td>${actions(row)}</td></tr>`).join('')}`;
    } else
      body = filtered
        .map(
          (row) =>
            `<tr${tint(row)} data-row="${row.id}">${cells(row)}<td>${actions(row)}</td></tr>`,
        )
        .join('');
    const totalsRow =
      sums && fields.some((f) => f.id in sums)
        ? `<tfoot><tr>${fields
            .map((f, i) =>
              f.id in sums
                ? `<td>${format(f, sums[f.id], null)}</td>`
                : `<td>${i === 0 ? `Total of ${total} record${total === 1 ? '' : 's'}` : ''}</td>`,
            )
            .join('')}<td></td></tr></tfoot>`
        : '';
    const look = m.screen.table || {},
      tableClass = [
        'density-' + (look.density || 'comfortable'),
        look.striped ? 'striped' : '',
        look.wrap ? 'wrap' : '',
      ].join(' ');
    const table = `<div class="rt-table-wrap ${tableClass}"><table><thead><tr>${fields.map((f) => `<th>${esc(f.name)}</th>`).join('')}<th><span class="rt-sr">Actions</span></th></tr></thead><tbody>${body}</tbody>${totalsRow}</table></div>`;
    const cards = `<div class="rt-cards size-${esc(m.screen.card?.size || 'medium')}">${filtered
      .map(
        (row) =>
          `<article class="rt-card"${tint(row)}>${cardBody(m, fields, row)}${actions(row)}</article>`,
      )
      .join('')}</div>`;
    let content = '';
    if (view === 'kanban') content = kanban(m, fields, filtered, can, tint, actions);
    else if (view === 'calendar') content = calendar(m, filtered, tint);
    else
      content = filtered.length
        ? view === 'cards'
          ? cards
          : table
        : `<div class="rt-empty"><h2>${search ? 'No matching records' : 'A fresh start'}</h2><p>${search ? 'Try another search.' : 'Add your first record to bring this workspace to life.'}</p></div>`;
    const sf = filterFieldOf(m);
    const first = (page - 1) * 50 + 1,
      range = total
        ? `${first}–${Math.min(total, first + rows.length - 1)} of ${total}`
        : '0 records';
    root.querySelector('.rt-content').innerHTML =
      `<div class="rt-title"><div><h1>${esc(m.name)}</h1>${m.description ? `<p>${esc(m.description)}</p>` : ''}</div><div class="rt-title-actions"><button data-export-csv>Export</button>${can.create ? '<label class="rt-file-import">Import<input type="file" accept=".csv,text/csv" data-import-csv hidden></label><button class="rt-primary" data-create>+ Add ' + esc(m.name.replace(/s$/, '').toLowerCase()) + '</button>' : ''}</div></div><div class="rt-toolbar"><input class="rt-search" type="search" placeholder="Search ${esc(m.name.toLowerCase())}…" aria-label="Search records" value="${esc(search)}"><div class="rt-query-controls">${
        sf
          ? `<select class="rt-filter" aria-label="Filter records"><option value="">All ${esc(sf.name.toLowerCase())}</option>${sf.options
              .map((o) => `<option ${filter === o ? 'selected' : ''}>${esc(o)}</option>`)
              .join('')}</select>`
          : ''
      }${
        view === 'calendar'
          ? ''
          : `<select class="rt-sort" aria-label="Sort records"><option value="">Newest first</option>${m.fields
              .map(
                (f) =>
                  `<option value="${f.id}:asc" ${sort === f.id + ':asc' ? 'selected' : ''}>${esc(f.name)} ↑</option><option value="${f.id}:desc" ${sort === f.id + ':desc' ? 'selected' : ''}>${esc(f.name)} ↓</option>`,
              )
              .join('')}</select>`
      }</div></div>${content}<div class="rt-pagination">${
        view === 'kanban' || view === 'calendar'
          ? `<span>${total} record${total === 1 ? '' : 's'}${view === 'calendar' ? ' this month' : ''}${total > 200 ? ' · showing the first 200. Search or filter to narrow them.' : ''}</span>`
          : `<span>${range}</span>${pages > 1 ? `<button data-page-prev ${page <= 1 ? 'disabled' : ''} aria-label="Previous page">‹ Previous</button><button data-page-next ${page >= pages ? 'disabled' : ''} aria-label="Next page">Next ›</button>` : ''}`
      }</div>`;
    if (view === 'kanban') wireKanban(m);
    if (view === 'calendar') wireCalendar();
    root.querySelector('.rt-search').oninput = (e) => {
      search = e.target.value;
      page = 1;
      clearTimeout(searchTimer);
      searchTimer = setTimeout(load, 250);
    };
    root.querySelector('.rt-sort')?.addEventListener('change', (e) => {
      sort = e.target.value;
      page = 1;
      load();
    });
    root.querySelector('.rt-filter')?.addEventListener('change', (e) => {
      filter = e.target.value;
      page = 1;
      load();
    });
    root.querySelector('[data-page-prev]')?.addEventListener('click', () => {
      page--;
      load();
    });
    root.querySelector('[data-page-next]')?.addEventListener('click', () => {
      page++;
      load();
    });
    root.querySelector('[data-export-csv]').onclick = async () => {
      try {
        const r = await authFetch(`${base}/csv/${modelId}`, {
          headers: currentUser?.canPreview ? { 'X-Preview-Role': role } : {},
        });
        if (!r.ok) throw new Error((await r.json()).error);
        const url = URL.createObjectURL(await r.blob()),
          a = document.createElement('a');
        a.href = url;
        a.download = modelId + '.csv';
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      } catch (e) {
        notice(e.message, true);
      }
    };
    root.querySelector('[data-import-csv]')?.addEventListener('change', async (e) => {
      try {
        const file = e.target.files[0];
        if (!file) return;
        if (file.size > 900000)
          throw new Error('CSV is too large. Maximum 900 KB and 500 records.');
        const result = await request(
          `${base}/csv/${modelId}`,
          { method: 'POST', body: JSON.stringify({ csv: await file.text() }) },
          role,
        );
        page = 1;
        await load();
        notice(`${result.created} records imported.`);
      } catch (error) {
        notice(error.message, true);
      }
    });
    root.querySelector('[data-create]')?.addEventListener('click', () => edit());
    root
      .querySelectorAll('[data-open]')
      .forEach((b) => (b.onclick = () => edit(rows.find((r) => r.id === b.dataset.open))));
    // A click anywhere on a table row opens it, except on a link or control inside the row.
    root.querySelectorAll('tr[data-row]').forEach(
      (tr) =>
        (tr.onclick = (e) => {
          if (e.target.closest('a, button, input, select')) return;
          edit(rows.find((r) => r.id === tr.dataset.row));
        }),
    );
  }
  /**
   * The fields of a record form: as designed (tabs of sections with their own columns and field
   * widths) or, without a design, in the form's order with its headings. A field the design does
   * not place follows at the end, so a new field is never lost.
   */
  function formBody(m, field) {
    const order = m.form?.order || m.fields.map((f) => f.id),
      ordered = [...m.fields].sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id)),
      design = m.form?.design;
    if (!design?.tabs?.length)
      return `<div class="rt-fields cols-${m.form?.columns || 2}">${ordered
        .map((f) => headingBefore(m, f.id) + field(f))
        .join('')}</div>`;
    const placed = new Set(
        design.tabs.flatMap((t) => t.sections.flatMap((s) => s.fields.map((x) => x.id))),
      ),
      leftover = ordered.filter((f) => !placed.has(f.id)),
      tabs = design.tabs.map((t, ti) => ({
        ...t,
        sections: t.sections.map((s, si) => ({
          ...s,
          fields: [
            ...s.fields,
            ...(ti === design.tabs.length - 1 && si === t.sections.length - 1
              ? leftover.map((f) => ({ id: f.id }))
              : []),
          ],
        })),
      })),
      section = (s) => {
        const inner = s.fields
          .map((x) => {
            const f = m.fields.find((f) => f.id === x.id);
            return f ? field(f, Math.min(x.span || 1, s.columns)) : '';
          })
          .join('');
        return inner
          ? `<section class="rt-form-block">${s.title ? `<h3 class="rt-form-section">${esc(s.title)}</h3>` : ''}<div class="rt-fields cols-${s.columns}">${inner}</div></section>`
          : '';
      };
    if (tabs.length === 1) return tabs[0].sections.map(section).join('');
    return `<div class="rt-form-tabs" role="tablist">${tabs
      .map(
        (t, i) =>
          `<button type="button" role="tab" data-form-tab="${i}" aria-selected="${i === 0}">${esc(t.title)}</button>`,
      )
      .join('')}</div>${tabs
      .map(
        (t, i) =>
          `<div class="rt-form-panel" role="tabpanel" data-form-panel="${i}" ${i ? 'hidden' : ''}>${t.sections.map(section).join('')}</div>`,
      )
      .join('')}`;
  }
  async function edit(row, overriddenModel = modelId, prefill = {}, afterSave) {
    const m = shownModel(d.models.find((m) => m.id === overriddenModel)),
      can = permission(overriddenModel),
      dialog = document.createElement('dialog'),
      controlled = new Set(flows(m).map((w) => w.field));
    dialog.className = 'rt-dialog';
    root.append(dialog);
    dialog.onclose = () => dialog.remove();
    const editRelations = { ...relations };
    await Promise.all(
      [
        ...new Set(
          m.fields
            .filter((f) => f.type === 'relation' && permission(f.relation)?.read)
            .map((f) => f.relation),
        ),
      ].map(async (id) => {
        const target = d.models.find((m) => m.id === id),
          values = await request(endpoint(id), {}, role);
        editRelations[id] = values.map((r) => ({
          id: r.id,
          label: String(r.values[target.fields[0].id] ?? r.id),
        }));
      }),
    );
    const recordLocked =
      !!row && m.lockedWhen?.states.includes(String(row.values[m.lockedWhen.field]));
    const readonly = !!row && (!can.update || recordLocked);
    const input = (f) => {
      const w = flows(m).find((w) => w.field === f.id),
        value = row?.values[f.id] ?? prefill[f.id] ?? (w ? w.initial : row ? '' : fieldDefault(f)),
        disabled =
          readonly ||
          controlled.has(f.id) ||
          !!(f.formula || f.rollup) ||
          fieldRule(m.id, f.id) === 'readonly';
      const attrs = `name="${f.id}" data-base-disabled="${disabled}" data-base-required="${f.required}" ${f.minimum !== undefined ? 'min="' + f.minimum + '"' : ''} ${f.maximum !== undefined ? 'max="' + f.maximum + '"' : ''} ${disabled ? 'disabled' : ''} ${f.required ? 'required' : ''} ${f.placeholder ? `placeholder="${esc(f.placeholder)}"` : ''} ${f.help ? `aria-describedby="rt-help-${f.id}"` : ''}`;
      if (f.type === 'boolean')
        return `<select ${attrs}><option value="" ${value === '' ? 'selected' : ''}>Choose…</option><option value="true" ${value === true ? 'selected' : ''}>Yes</option><option value="false" ${value === false ? 'selected' : ''}>No</option></select>`;
      if (f.type === 'select' || f.type === 'relation' || f.type === 'user') {
        const options =
          f.type === 'select'
            ? f.options.map((o) => ({ id: o, label: o }))
            : f.type === 'user'
              ? (people || []).map((p) => ({ id: p.id, label: p.name }))
              : editRelations[f.relation] || [];
        return `<select ${attrs}><option value="">Choose…</option>${value && !options.some((o) => o.id === value) ? `<option value="${esc(value)}" selected>${esc(value)}</option>` : ''}${options.map((o) => `<option value="${esc(o.id)}" ${o.id === value ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}</select>${f.type === 'relation' && !permission(f.relation)?.read ? '<small>Read access to related records is needed to choose a value.</small>' : ''}`;
      }
      if (f.type === 'multiselect') {
        const chosen = Array.isArray(value) ? value : [];
        return `<div class="rt-multi">${f.options
          .map(
            (o) =>
              `<label class="rt-check"><input type="checkbox" name="${f.id}" value="${esc(o)}" data-base-disabled="${disabled}" data-base-required="false" ${chosen.includes(o) ? 'checked' : ''} ${disabled ? 'disabled' : ''}>${esc(o)}</label>`,
          )
          .join('')}</div>`;
      }
      if (f.type === 'file' || f.type === 'image') {
        // The hidden input keeps the current file; a new choice uploads after the record is saved.
        const current =
          value && row
            ? f.type === 'image'
              ? `<img class="rt-thumb large" alt="${esc(f.name)}" src="${fileUrl({ model: m.id, id: row.id }, value, true)}">`
              : `<a href="${fileUrl({ model: m.id, id: row.id }, value)}">Download current file</a>`
            : '';
        return `<div class="rt-file-field"><input type="hidden" name="${f.id}" value="${esc(value || '')}" data-base-disabled="${disabled}" data-base-required="false" ${disabled ? 'disabled' : ''}><span data-file-current="${f.id}">${current}</span>${
          disabled
            ? ''
            : `<input type="file" data-upload="${f.id}" data-base-disabled="false" data-base-required="false" ${f.type === 'image' ? 'accept="image/png,image/jpeg,image/gif,image/webp"' : ''}>${value ? `<button type="button" class="rt-link" data-clear-file="${f.id}">Remove file</button>` : ''}`
        }<small>Up to 500 KB${f.type === 'image' ? ' · PNG, JPEG, GIF or WebP' : ''}</small></div>`;
      }
      if (f.type === 'signature') {
        const current =
          value && row
            ? `<img class="rt-thumb large rt-signature-image" alt="Current ${esc(f.name)}" src="${fileUrl({ model: m.id, id: row.id }, value, true)}">`
            : '';
        return `<div class="rt-file-field"><input type="hidden" name="${f.id}" value="${esc(value || '')}" data-base-disabled="${disabled}" data-base-required="false" ${disabled ? 'disabled' : ''}><span data-file-current="${f.id}">${current}</span>${
          disabled
            ? ''
            : `<canvas class="rt-signature" data-signature="${f.id}" width="480" height="160" role="img" aria-label="Signature pad for ${esc(f.name)}. Draw with a mouse, pen or finger."></canvas><span class="rt-signature-actions"><button type="button" class="rt-link" data-signature-clear="${f.id}">Clear drawing</button>${value ? `<button type="button" class="rt-link" data-clear-file="${f.id}">Remove signature</button>` : ''}</span>`
        }<small>${value ? 'Draw a new signature to replace the current one.' : 'Sign inside the box.'}</small></div>`;
      }
      if (f.type === 'location')
        return `<div class="rt-location"><input ${attrs} type="text" inputmode="decimal" placeholder="21.170240,72.831061" value="${esc(value)}">${disabled ? '' : `<button type="button" class="rt-link" data-locate="${f.id}">Use my location</button>`}<small data-locate-status="${f.id}" role="status">Latitude,longitude</small></div>`;
      if (f.type === 'textarea') return `<textarea ${attrs} rows="3">${esc(value)}</textarea>`;
      return `<input ${attrs} type="${['number', 'currency'].includes(f.type) ? 'number' : f.type === 'date' ? 'date' : f.type === 'datetime' ? 'datetime-local' : f.type === 'time' ? 'time' : f.type === 'url' ? 'url' : f.type === 'email' ? 'email' : 'text'}" ${f.type === 'currency' ? 'step="0.01"' : f.type === 'number' ? 'step="any"' : ''} value="${esc(value)}">`;
    };
    const transitions =
      row && can.update
        ? flows(m).flatMap((w) =>
            w.transitions
              .filter((t) => t.from === row.values[w.field] && t.roles.includes(role))
              .map((t) => ({ w, t })),
          )
        : [];
    dialog.innerHTML = `<form><header><div><small>${esc(m.name.toUpperCase())}</small><h2>${row ? esc(plainValue(m.fields[0], row.values[m.fields[0].id]) || m.name) : 'New ' + esc(m.name.replace(/s$/, '').toLowerCase())}</h2></div><button type="button" class="rt-close" aria-label="Close dialog">×</button></header><div class="rt-form-error" role="alert" hidden></div>${recordLocked ? '<p class="rt-lock-notice">This record is locked. Use an authorized workflow action to continue.</p>' : ''}<p class="rt-form-help">${esc(m.form?.help || '')}</p>${formBody(m, (f, span) => `<${grouped(f) ? `div role="group" class="rt-field-group${f.width === 'full' && !span ? ' rt-full' : ''}"${span ? ` style="grid-column:span ${span}"` : ''} aria-labelledby="rt-group-${f.id}"` : `label${f.width === 'full' && !span ? ' class="rt-full"' : ''}${span ? ` style="grid-column:span ${span}"` : ''}`} data-field-wrapper="${f.id}">${grouped(f) ? `<span id="rt-group-${f.id}">${esc(f.name)}${f.required ? ' *' : ''}</span>` : esc(f.name) + (f.required ? ' *' : '')}${input(f)}${f.help ? `<small class="rt-help" id="rt-help-${f.id}">${esc(f.help)}</small>` : ''}${controlled.has(f.id) ? '<small>Managed by workflow</small>' : fieldRule(m.id, f.id) === 'readonly' ? '<small>Read only for your role</small>' : f.rollup ? '<small>Calculated from related records</small>' : f.formula ? '<small>Calculated on the server</small>' : ''}</${grouped(f) ? 'div' : 'label'}>`)}${
      row
        ? '<section class="rt-extra-actions"><button type="button" class="rt-link" data-print-record>Print / Save PDF</button>' +
          (d.documents || [])
            .filter(
              (t) =>
                t.model === m.id &&
                t.roles.includes(role) &&
                (!t.condition || conditionMatches(t.condition, row.values[t.condition.field])),
            )
            .map(
              (t) =>
                `<button type="button" class="rt-link" data-document="${esc(t.id)}">${esc(t.name)} (PDF)</button>`,
            )
            .join('') +
          (d.recordActions || [])
            .filter(
              (a) =>
                a.model === m.id &&
                (!a.trigger || a.trigger === 'manual') &&
                a.roles.includes(role) &&
                (!a.condition || conditionMatches(a.condition, row.values[a.condition.field])),
            )
            .map(
              (a) =>
                `<button type="button" class="rt-link" data-record-action="${a.id}">${esc(a.name)}</button>`,
            )
            .join('') +
          '</section><div data-related-sections></div>' +
          (m.attachments ? '<section class="rt-files" data-files></section>' : '')
        : ''
    }${transitions.length ? `<section class="rt-workflow-actions"><small>AVAILABLE WORKFLOW ACTIONS</small>${transitions.map(({ w, t }) => `<button type="button" data-workflow="${w.id}" data-transition="${t.id}">${esc(t.name)}${t.approvals > 1 ? ` (${t.approvals} reviewers)` : ''} →</button>`).join('')}</section>` : ''}<footer>${row && can.delete && !recordLocked ? '<button type="button" class="rt-danger" data-delete>Delete record</button>' : ''}<div></div><button type="button" class="rt-close">Close</button>${!readonly && (row ? can.update : can.create) ? '<button class="rt-primary" type="submit">Save record</button>' : ''}</footer></form>`;
    dialog.querySelectorAll('.rt-close').forEach((b) => (b.onclick = () => dialog.close()));
    const run = async (fn) => {
      const buttons = [...dialog.querySelectorAll('button')];
      buttons.forEach((b) => (b.disabled = true));
      try {
        const outcome = await fn();
        dialog.close();
        await load();
        if (afterSave) await afterSave();
        notice(
          outcome?.approvalProgress
            ? `${outcome.approvalProgress.count} of ${outcome.approvalProgress.required} approvals recorded. The record stays in its current state until enough reviewers approve.`
            : 'Saved successfully.',
        );
      } catch (e) {
        const n = dialog.querySelector('.rt-form-error');
        n.textContent = e.message;
        n.hidden = false;
        buttons.forEach((b) => (b.disabled = false));
      }
    };
    // Form tabs; a field that needs attention brings its tab forward.
    const showTab = (i) => {
      dialog
        .querySelectorAll('[data-form-tab]')
        .forEach((b) => b.setAttribute('aria-selected', String(b.dataset.formTab === String(i))));
      dialog
        .querySelectorAll('[data-form-panel]')
        .forEach((p) => (p.hidden = p.dataset.formPanel !== String(i)));
    };
    dialog
      .querySelectorAll('[data-form-tab]')
      .forEach((b) => (b.onclick = () => showTab(b.dataset.formTab)));
    dialog.querySelector('form').addEventListener(
      'invalid',
      (e) => {
        const panel = e.target.closest?.('[data-form-panel]');
        if (panel?.hidden) {
          showTab(panel.dataset.formPanel);
          setTimeout(() => e.target.reportValidity(), 0);
        }
      },
      true,
    );
    dialog.querySelector('form').onsubmit = (e) => {
      e.preventDefault();
      const form = new FormData(e.target),
        values = {};
      for (const f of m.fields) {
        if (
          controlled.has(f.id) ||
          f.formula ||
          f.rollup ||
          fieldRule(m.id, f.id) === 'readonly' ||
          dialog.querySelector(`[data-field-wrapper="${f.id}"]`).hidden
        )
          continue;
        if (f.type === 'multiselect') {
          const chosen = form.getAll(f.id);
          values[f.id] = chosen.length ? chosen : null;
          continue;
        }
        const value = form.get(f.id);
        values[f.id] =
          value === '' || value === null
            ? null
            : ['number', 'currency'].includes(f.type)
              ? Number(value)
              : f.type === 'boolean'
                ? value === 'true'
                : f.type === 'location'
                  ? value.replace(/\s+/g, '')
                  : value;
      }
      const shown = (id) => !dialog.querySelector(`[data-field-wrapper="${id}"]`).hidden;
      const uploads = [...dialog.querySelectorAll('[data-upload]')]
        .filter((input) => input.files[0] && shown(input.dataset.upload))
        .map((input) => ({ field: input.dataset.upload, file: input.files[0] }));
      const signatures = [...dialog.querySelectorAll('[data-signature]')].filter(
        (canvas) => canvas.dataset.drawn === 'true' && shown(canvas.dataset.signature),
      );
      run(async () => {
        // A drawn signature uploads as a PNG file, exactly like a chosen image.
        for (const canvas of signatures) {
          const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
          uploads.push({
            field: canvas.dataset.signature,
            file: new File([blob], `${canvas.dataset.signature}-signature.png`, {
              type: 'image/png',
            }),
          });
        }
        for (const { file } of uploads)
          if (file.size > 500000) throw new Error(`${file.name}: the maximum file size is 500 KB.`);
        let saved = await request(
          endpoint(m.id) + (row ? '/' + row.id : ''),
          {
            method: row ? 'PATCH' : 'POST',
            body: JSON.stringify({ values, revision: row?.revision }),
          },
          role,
        );
        if (!uploads.length) return saved;
        // Files attach to the saved record, then the fields point at them in one more update.
        const changes = {};
        for (const { field, file } of uploads) {
          const content = await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result).split(',')[1]);
            reader.onerror = () => reject(new Error(`${file.name} could not be read.`));
            reader.readAsDataURL(file);
          });
          const uploaded = await request(
            `${base}/files/${m.id}/${saved.id}`,
            { method: 'POST', body: JSON.stringify({ name: file.name, content }) },
            role,
          );
          changes[field] = uploaded.id;
        }
        saved = await request(
          `${endpoint(m.id)}/${saved.id}`,
          { method: 'PATCH', body: JSON.stringify({ values: changes, revision: saved.revision }) },
          role,
        );
        return saved;
      });
    };
    dialog.querySelectorAll('[data-signature]').forEach((canvas) => {
      const pen = canvas.getContext('2d');
      pen.lineWidth = 3;
      pen.lineCap = 'round';
      pen.lineJoin = 'round';
      pen.strokeStyle = '#1d2b24';
      let drawing = false;
      const point = (e) => {
        const box = canvas.getBoundingClientRect();
        return [
          ((e.clientX - box.left) * canvas.width) / box.width,
          ((e.clientY - box.top) * canvas.height) / box.height,
        ];
      };
      canvas.onpointerdown = (e) => {
        drawing = true;
        try {
          canvas.setPointerCapture(e.pointerId);
        } catch {
          // Drawing still works without capture; strokes stop at the edge of the pad.
        }
        pen.beginPath();
        pen.moveTo(...point(e));
        pen.lineTo(...point(e));
        pen.stroke();
        canvas.dataset.drawn = 'true';
      };
      canvas.onpointermove = (e) => {
        if (!drawing) return;
        pen.lineTo(...point(e));
        pen.stroke();
      };
      canvas.onpointerup = canvas.onpointercancel = () => (drawing = false);
    });
    dialog.querySelectorAll('[data-signature-clear]').forEach(
      (b) =>
        (b.onclick = () => {
          const canvas = dialog.querySelector(`[data-signature="${b.dataset.signatureClear}"]`);
          canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height);
          delete canvas.dataset.drawn;
        }),
    );
    dialog.querySelectorAll('[data-locate]').forEach(
      (b) =>
        (b.onclick = () => {
          const input = dialog.querySelector(`[name="${b.dataset.locate}"]`),
            status = dialog.querySelector(`[data-locate-status="${b.dataset.locate}"]`);
          if (!navigator.geolocation) {
            status.textContent = 'This browser cannot share its location. Type the coordinates.';
            return;
          }
          status.textContent = 'Finding your location…';
          navigator.geolocation.getCurrentPosition(
            (p) => {
              input.value = `${p.coords.latitude.toFixed(6)},${p.coords.longitude.toFixed(6)}`;
              input.dispatchEvent(new Event('input', { bubbles: true }));
              status.textContent = `Found, accurate to about ${Math.round(p.coords.accuracy)} m.`;
            },
            (error) => {
              status.textContent =
                error.code === 1
                  ? 'Location permission was denied. Type the coordinates instead.'
                  : 'Location is not available here. Type the coordinates instead.';
            },
            { enableHighAccuracy: true, timeout: 15000 },
          );
        }),
    );
    dialog.querySelectorAll('[data-clear-file]').forEach(
      (b) =>
        (b.onclick = () => {
          dialog.querySelector(`input[name="${b.dataset.clearFile}"]`).value = '';
          dialog.querySelector(`[data-file-current="${b.dataset.clearFile}"]`).textContent =
            'The file will be removed from this field when you save.';
          b.remove();
        }),
    );
    dialog.querySelector('[data-delete]')?.addEventListener('click', (e) => {
      const button = e.currentTarget;
      if (button.dataset.confirm !== 'yes') {
        button.dataset.confirm = 'yes';
        button.textContent = 'Confirm permanent deletion';
        return;
      }
      run(() =>
        request(
          `${endpoint(m.id)}/${row.id}`,
          { method: 'DELETE', body: JSON.stringify({ revision: row.revision }) },
          role,
        ),
      );
    });
    dialog.querySelectorAll('[data-transition]').forEach(
      (b) =>
        (b.onclick = () =>
          run(() =>
            request(
              `${endpoint(m.id)}/${row.id}/transition`,
              {
                method: 'POST',
                body: JSON.stringify({
                  revision: row.revision,
                  workflow: b.dataset.workflow,
                  transition: b.dataset.transition,
                }),
              },
              role,
            ),
          )),
    );
    const inputValues = () =>
      Object.fromEntries(
        m.fields.map((f) => {
          if (f.type === 'multiselect')
            return [
              f.id,
              [...dialog.querySelectorAll(`[name="${f.id}"]:checked`)].map((el) => el.value),
            ];
          const el = dialog.querySelector(`[name="${f.id}"]`),
            value = el?.value;
          return [
            f.id,
            value === '' || value === undefined
              ? null
              : ['number', 'currency'].includes(f.type)
                ? Number(value)
                : f.type === 'boolean'
                  ? value === 'true'
                  : value,
          ];
        }),
      );
    const visibility = () => {
      const values = inputValues();
      for (const f of m.fields) {
        const wrapper = dialog.querySelector(`[data-field-wrapper="${f.id}"]`),
          shown = !f.showWhen || conditionMatches(f.showWhen, values[f.showWhen.field]);
        wrapper.hidden = !shown;
        for (const el of wrapper.querySelectorAll('input,select,textarea')) {
          el.disabled = !shown || el.dataset.baseDisabled === 'true';
          el.required = shown && el.dataset.baseRequired === 'true';
        }
      }
    };
    dialog.querySelector('form').addEventListener('input', visibility);
    dialog.querySelector('form').addEventListener('change', visibility);
    visibility();
    const initialInputs = JSON.stringify(inputValues());
    if (row) {
      dialog.querySelector('[data-print-record]').onclick = () => printRecord(d, m, row);
      dialog.querySelectorAll('[data-document]').forEach(
        (b) =>
          (b.onclick = () =>
            run(async () => {
              const data = await request(
                `${base}/documents/${m.id}/${row.id}?template=${encodeURIComponent(b.dataset.document)}`,
                {},
                role,
              );
              printDocument(d, data);
            })),
      );
      dialog.querySelectorAll('[data-record-action]').forEach((b) => {
        const key = crypto.randomUUID();
        b.onclick = () =>
          run(() =>
            request(
              `${base}/record-actions/${m.id}/${row.id}`,
              {
                method: 'POST',
                body: JSON.stringify({
                  action: b.dataset.recordAction,
                  key,
                  revision: row.revision,
                }),
              },
              role,
            ),
          );
      });
      mountRelated(
        dialog.querySelector('[data-related-sections]'),
        d,
        m,
        row,
        base,
        request,
        role,
        (child, childRow, values) =>
          edit(childRow, child, values, async () => {
            const fresh = await request(`${endpoint(m.id)}/${row.id}`, {}, role);
            dialog.close();
            await edit(fresh, m.id);
          }),
        () => JSON.stringify(inputValues()) !== initialInputs,
      );
      if (m.attachments)
        mountFiles(
          dialog.querySelector('[data-files]'),
          base,
          m.id,
          row,
          request,
          role,
          !!can.update,
        );
    }
    dialog.showModal();
  }
  const onDocumentClick = (e) => closeAccountMenu?.(e);
  document.addEventListener('click', onDocumentClick);
  // An installed or full-window app says when the connection is lost, and offers installing.
  const onConnection = () => {
    if (!navigator.onLine)
      notice(
        'You are offline. You can look around, but changes cannot be saved until the connection returns.',
        true,
      );
    else if (root.querySelector('.rt-notice')?.textContent.startsWith('You are offline')) {
      root.querySelector('.rt-notice').hidden = true;
      load();
    }
  };
  const onInstallable = (e) => {
    e.preventDefault();
    installPrompt = e;
    addInstallButton();
  };
  if (options.standalone) {
    window.addEventListener('online', onConnection);
    window.addEventListener('offline', onConnection);
    window.addEventListener('beforeinstallprompt', onInstallable);
  }
  shell();
  load();
  return () => {
    document.removeEventListener('click', onDocumentClick);
    window.removeEventListener('online', onConnection);
    window.removeEventListener('offline', onConnection);
    window.removeEventListener('beforeinstallprompt', onInstallable);
    generation++;
    toolsCleanup?.();
    clearTimeout(searchTimer);
    root.replaceChildren();
  };
}
