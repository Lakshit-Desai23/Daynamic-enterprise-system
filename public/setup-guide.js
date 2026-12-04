import { esc } from './runtime.js';
export function setupSteps(pack) {
  return pack
    ? [
        { id: 'modules', title: 'Choose modules', text: 'Group the parts this template needs.' },
        {
          id: 'models',
          title: 'Set up forms',
          text: 'Choose what information each form collects.',
        },
        {
          id: 'workflows',
          title: 'Set up approvals',
          text: 'Choose statuses, allowed moves and who approves.',
        },
        {
          id: 'roles',
          title: 'Set team access',
          text: 'Decide who can see and change each type of record.',
        },
        {
          id: 'packs',
          title: 'Save your pack',
          text: 'Save the template for future client projects.',
          action: 'save-pack-editor',
        },
      ]
    : [
        {
          id: 'models',
          title: 'Set up forms',
          text: 'Create the records your client needs, such as employees or orders.',
        },
        {
          id: 'workflows',
          title: 'Set up approvals',
          text: 'Add a review or approval process when needed. This step is optional.',
        },
        {
          id: 'roles',
          title: 'Set team access',
          text: 'Review permissions and add your client’s team.',
        },
        {
          id: 'preview',
          title: 'Try the app',
          text: 'Open the forms and test the process before sharing it.',
        },
        {
          id: 'build',
          title: 'Export the app',
          text: 'Choose the required parts and download the client application.',
        },
      ];
}
const target = (s) => (s.action ? `data-action="${s.action}"` : `data-nav="${s.id}"`);
export function setupPath(pack, tab) {
  const steps = setupSteps(pack);
  if (!steps.some((s) => s.id === tab)) return '';
  return `<nav class="setup-path" aria-label="Setup steps">${steps.map((s, i) => `<button ${target(s)} ${s.id === tab ? 'aria-current="step"' : ''}><span>${i + 1}</span>${esc(s.title)}</button>`).join('')}</nav>`;
}
export function setupButtons(pack, tab) {
  const steps = setupSteps(pack),
    index = steps.findIndex((s) => s.id === tab);
  if (index < 0) return '';
  const previous = steps[index - 1],
    next = steps[index + 1];
  return `<div class="setup-buttons"><button class="button" ${previous ? target(previous) : 'data-nav="overview"'}>← ${previous ? esc(previous.title) : 'Setup guide'}</button>${next ? `<button class="primary" ${target(next)}>Continue: ${esc(next.title)} →</button>` : pack ? '<button class="primary" data-action="save-pack-editor">Save pack</button>' : '<button class="button" data-nav="overview">Back to setup guide</button>'}</div>`;
}
export function setupHome(d, pack, exported) {
  const steps = setupSteps(pack);
  return `<div class="page-heading"><div><div class="eyebrow">${pack ? 'REUSABLE PACK' : 'CLIENT PROJECT'} / SETUP GUIDE</div><h1>${pack ? 'Create a template your way.' : 'Build your client app, step by step.'}</h1><p>Work through these ${steps.length} steps. Everything saves as you go, and you can return to any step.</p></div><div class="heading-actions"><button class="button" data-action="requirements">Start from client requirements</button><button class="primary" data-nav="${steps[0].id}">Start with ${pack ? 'modules' : 'forms'} →</button></div></div><section class="setup-summary"><strong>${esc(d.name.replace(/ — pack editor$/, ''))}</strong><span>${d.models.length} forms · ${d.workflows.filter((w) => w.enabled).length} approval flows</span><span>${pack ? 'Template changes apply when you save the pack.' : 'You are configuring this client project.'}</span></section><section class="setup-cards">${steps.map((s, i) => `<article><span class="setup-number">${i + 1}</span><div><h2>${esc(s.title)}</h2><p>${esc(s.text)}</p>${s.id === 'models' ? `<small>${d.models.length ? 'You have ' + d.models.length + ' forms. Edit them or add another.' : 'Start with one form. You can add more later.'}</small>` : s.id === 'build' ? `<small>${exported === d.revision ? 'This saved version has been exported.' : 'Export after testing your forms and permissions.'}</small>` : ''}</div><button class="button" ${target(s)}>${s.action ? 'Save pack' : 'Open step'} →</button></article>`).join('')}</section><section class="setup-help"><div><h2>${pack ? 'Need a different starting point?' : 'Want a quicker start?'}</h2><p>${pack ? 'The pack library lets you create, copy or edit reusable templates.' : 'Use a ready-made business pack, then keep only the modules your client needs.'}</p></div><button class="button" data-nav="packs">Open pack library</button>${!pack ? '<button class="button" data-nav="experience">Customize pages & buttons</button><button class="button" data-nav="modules">Organize modules</button>' : ''}</section>`;
}
