import { validators } from './validators.ts';
import { pruneExperience } from './experience-schema.ts';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { isLogo, validateDefinition } from './definition.ts';
import { assert } from './errors.ts';
import type { Definition } from './types.ts';
const root = new URL('../', import.meta.url);
export function plan(input: Definition, requested: string[]) {
  const d = validateDefinition(input);
  assert(
    Array.isArray(requested) &&
      requested.length > 0 &&
      requested.every((id) => d.models.some((m) => m.id === id)),
    'Select at least one valid model.',
  );
  const selected = new Set(requested),
    dependencies: string[] = [];
  const visited = new Set<string>();
  const include = (id: string) => {
    if (visited.has(id)) return;
    visited.add(id);
    for (const f of d.models.find((m) => m.id === id)!.fields)
      for (const target of [
        f.type === 'relation' ? f.relation : undefined,
        f.rollup?.model,
        ...(d.models.find((m) => m.id === id)!.form?.related || []).map((s) => s.model),
        ...(d.recordActions || [])
          .filter((a) => a.model === id)
          .flatMap((a) => a.steps.filter((s) => s.type !== 'update').map((s) => s.model)),
      ])
        if (target) {
          if (!selected.has(target)) {
            selected.add(target);
            dependencies.push(target);
          }
          include(target);
        }
  };
  for (const id of requested) include(id);
  d.models = d.models.filter((m) => selected.has(m.id)).map((m) => ({ ...m, enabled: true }));
  d.workflows = d.workflows.filter((w) => selected.has(w.model) && w.enabled);
  if (d.automations)
    d.automations = d.automations.filter((a) => selected.has(a.model) && a.enabled);
  d.roles = d.roles.map((r) => ({
    ...r,
    permissions: r.permissions.filter((p) => selected.has(p.model)),
  }));
  if (d.businessPacks)
    d.businessPacks = d.businessPacks
      .map((p) => {
        const moduleModels = p.moduleModels
          ? Object.fromEntries(
              Object.entries(p.moduleModels)
                .map(([id, models]) => [id, models.filter((id) => selected.has(id))])
                .filter(([, models]) => (models as string[]).length),
            )
          : undefined;
        return {
          ...p,
          models: p.models.filter((id) => selected.has(id)),
          modules: moduleModels ? Object.keys(moduleModels) : [],
          ...(moduleModels ? { moduleModels } : {}),
        };
      })
      .filter((p) => p.models.length);
  if (d.modules) {
    d.modules = d.modules
      .map((m) => ({ ...m, models: m.models.filter((id) => selected.has(id)) }))
      .filter((m) => m.models.length);
    const included = new Set(d.modules.map((m) => m.id));
    d.modules.forEach((m) => (m.requires = m.requires.filter((id) => included.has(id))));
  }
  delete d.packSource;
  delete d.workspaceKind;
  pruneExperience(d, selected);
  const fieldTypes = [...new Set(d.models.flatMap((m) => m.fields.map((f) => f.type)))].sort();
  return {
    definition: d,
    requested,
    dependencies,
    fieldTypes,
    excluded: input.models.filter((m) => !selected.has(m.id)).map((m) => m.id),
    workflows: d.workflows.map((w) => w.id),
  };
}
export async function compile(input: Definition, selected: string[]) {
  const p = plan(input, selected),
    files: Record<string, string> = {};
  const hasRollups = p.definition.models.some((m) => m.fields.some((f) => f.rollup)),
    hasCalculations = p.definition.models.some((m) => m.fields.some((f) => f.formula)),
    hasAutomations = !!p.definition.automations?.length,
    hasWhatsApp = !!p.definition.automations?.some((a) =>
      a.actions.some((step) => step.type === 'whatsapp'),
    ),
    hasEmail = !!p.definition.automations?.some((a) =>
      a.actions.some((action) => action.type === 'email'),
    ),
    hasNotifications = !!p.definition.automations?.some((a) =>
      a.actions.some((step) => step.type === 'notify'),
    );
  for (const path of [
    'src/types.ts',
    'src/experience-api.ts',
    'src/documents.ts',
    'src/experience-schema.ts',
    'src/predicates.ts',
    'src/modules.ts',
    'src/errors.ts',
    'src/store.ts',
    'src/tenancy.ts',
    'src/tenant-files.ts',
    'src/record-policies.ts',
    'src/http.ts',
    'src/auth.ts',
    'src/mfa.ts',
    'src/members-api.ts',
    'src/data-tools.ts',
    'src/saved-reports.ts',
    'src/definition.ts',
    'src/lifecycle.ts',
    'src/runtime-lock.ts',
    ...(p.workflows.length ? ['src/workflow.ts'] : []),
    'public/runtime.js',
    'public/runtime.css',
    'public/app-experience.js',
    'public/documents.js',
    'public/app-experience.css',
    'public/forms.css',
    'public/auth.js',
    'public/qr.js',
    'public/auth.css',
    'public/members.js',
    'public/reports.js',
    'public/xlsx.js',
    'public/charts.js',
    'public/page-view.js',
    'public/reports.css',
  ])
    files[path] = await readFile(new URL(path, root), 'utf8');
  const moduleSource = files['src/modules.ts'];
  files['src/modules.ts'] =
    "import type {Definition} from './types.ts';\nimport {assert} from './errors.ts';\n" +
    moduleSource.slice(
      moduleSource.indexOf('export function validateModules'),
      moduleSource.indexOf('export function pruneModuleModels'),
    );
  files['src/rollups.ts'] = hasRollups
    ? await readFile(new URL('src/rollups.ts', root), 'utf8')
    : `import {applyComputed} from './formulas.ts';\nimport {assert} from './errors.ts';\nexport const calculateRecord=(_s:any,_d:any,m:any,v:any,_id?:string)=>applyComputed(m,v);\nexport const refreshRollups=(..._args:any[])=>{};\nexport const rollupOrder=(d:any)=>d.models.map((m:any)=>m.id);\nexport const validateRollups=(d:any)=>assert(!d.models.some((m:any)=>m.fields.some((f:any)=>f.rollup)),'Related-record calculations are not included in this build.');\n`;
  files['src/formulas.ts'] =
    hasCalculations || hasRollups
      ? await readFile(new URL('src/formulas.ts', root), 'utf8')
      : `import {assert} from './errors.ts';\nexport const applyComputed=(_model:any,input:any)=>structuredClone(input);\nexport const rejectComputedInput=(_model:any,_input:any)=>{};\nexport const validateFormulas=(model:any)=>{for(const f of model.fields){assert(!f.formula,'Calculations are not included in this build.');if(f.minimum!==undefined||f.maximum!==undefined)assert(['number','currency'].includes(f.type)&&(f.minimum===undefined||Number.isFinite(f.minimum))&&(f.maximum===undefined||Number.isFinite(f.maximum))&&(f.minimum===undefined||f.maximum===undefined||f.minimum<=f.maximum),'Invalid numeric bounds.');}};\n`;
  files['src/automation-schema.ts'] = hasAutomations
    ? await readFile(new URL('src/automation-schema.ts', root), 'utf8')
    : `import {assert} from './errors.ts';\nexport const validateAutomations=(definition:any)=>assert(!definition.automations?.length,'Automations are not included in this build.');\n`;
  files['migrate.ts'] = await readFile(new URL('src/client-migrate.ts', root), 'utf8');
  if (hasAutomations) {
    for (const path of [
      'src/automation-engine.ts',
      'src/automation-api.ts',
      'public/features.css',
      ...(hasWhatsApp ? ['src/connectors.ts'] : []),
    ])
      files[path] = await readFile(new URL(path, root), 'utf8');
    const ui = await readFile(new URL('public/automation-runtime.js', root), 'utf8'),
      needed = [
        'mountJobs',
        'showRunDialog',
        ...(hasNotifications ? ['mountInbox'] : []),
        ...(hasEmail ? ['mountEmailOutbox'] : []),
        ...(hasWhatsApp ? ['mountConnector'] : []),
      ];
    const parts = ui.split(/(?=export async function )/);
    files['public/automation-runtime.js'] = parts
      .filter(
        (part, i) =>
          i === 0 || needed.some((name) => part.startsWith('export async function ' + name + '(')),
      )
      .join('');
  }
  // Serialize only selected self-contained validators; source formatting cannot change the build.
  const entries = p.fieldTypes.map(
    (type) => `${type}: ${validators[type as keyof typeof validators].toString()}`,
  );
  files['src/validators.ts'] =
    `// Compiled validators: ${p.fieldTypes.join(', ')}\nexport const validators: Record<string, (v: unknown, f?: any) => boolean> = {\n${entries.join(',\n')}\n};\n`;
  files['app.json'] = JSON.stringify(p.definition, null, 2) + '\n';
  files['server.ts'] = (await readFile(new URL('src/standalone-template.ts', root), 'utf8'))
    .replace(
      '// WORKFLOW_IMPORT',
      p.workflows.length ? "import { transition } from './src/workflow.ts';" : '',
    )
    .replace(
      '// WORKFLOW_ROUTE',
      p.workflows.length
        ? "if(req.method==='POST'&&operation==='transition')return json(res,transition(store,app,model,id,data.workflow,data.transition,data.revision,principal));"
        : '',
    );
  files['server.ts'] = files['server.ts']
    .replace(
      '// AUTOMATION_IMPORT',
      hasAutomations
        ? `import { AutomationEngine } from './src/automation-engine.ts';\nimport { automationApi } from './src/automation-api.ts';\n${hasWhatsApp ? "import { ConnectorVault } from './src/connectors.ts';" : ''}`
        : '',
    )
    .replace(
      '// AUTOMATION_SETUP',
      hasAutomations
        ? `const vault=${hasWhatsApp ? "await ConnectorVault.open(store,join(dataDir,'connector-vault.key'))" : 'null'};\nconst automations=new AutomationEngine(store,${hasWhatsApp ? '(app,action,values,key)=>vault.send(app,action,values,key)' : 'undefined'});automations.start();`
        : '',
    )
    .replace(
      '// AUTOMATION_ROUTE',
      hasAutomations
        ? 'const feature=path.match(/^\\/api\\/(jobs|automation-preview|automation-run|notifications|connectors|email-outbox)(?:\\/([\\w-]+))?$/);if(feature&&await automationApi(automations,auth,vault,identity,app,feature[1],feature[2],req,res))return;'
        : '',
    )
    .replace('// AUTOMATION_STOP', hasAutomations ? 'await automations.stop();' : '');
  const escapedName = p.definition.name.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );
  files['public/index.html'] =
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapedName}</title>${isLogo(p.definition.theme.logo) ? `<link rel="icon" href="${p.definition.theme.logo}">` : ''}<link rel="stylesheet" href="/runtime.css"><link rel="stylesheet" href="/app-experience.css"><link rel="stylesheet" href="/auth.css"></head><body><div id="runtime"></div><script type="module" src="/client.js"></script></body></html>`;
  files['public/index.html'] = files['public/index.html'].replace(
    '</head>',
    '<link rel="stylesheet" href="/reports.css">' +
      (hasAutomations ? '<link rel="stylesheet" href="/features.css">' : '') +
      '<link rel="stylesheet" href="/forms.css"></head>',
  );
  // The exported app is one full-window shell: team, notifications, automation runs, the
  // email outbox, the WhatsApp connector and reports are pages of its side menu.
  const branding = JSON.stringify({
    name: p.definition.name,
    primary: p.definition.theme.primary,
    ...(isLogo(p.definition.theme.logo) ? { logo: p.definition.theme.logo } : {}),
    ...(p.definition.theme.tagline ? { tagline: p.definition.theme.tagline } : {}),
    ...(p.definition.theme.loginMessage ? { loginMessage: p.definition.theme.loginMessage } : {}),
  }).replaceAll('<', '\\u003c');
  const automationImports = [
    'mountJobs',
    ...(hasEmail ? ['mountEmailOutbox'] : []),
    ...(hasNotifications ? ['mountInbox'] : []),
    ...(hasWhatsApp ? ['mountConnector'] : []),
  ];
  files['public/client.js'] = [
    "import { mountRuntime,request } from './runtime.js';",
    "import { ensureAuthenticated,currentUser } from './auth.js';",
    "import { mountMembers } from './members.js';",
    "import { mountReports } from './reports.js';",
    ...(hasAutomations
      ? [`import { ${automationImports.join(',')} } from './automation-runtime.js';`]
      : []),
    "if('serviceWorker' in navigator)navigator.serviceWorker.register('/sw.js').catch(()=>{});",
    // Without a connection the app shows a plain offline screen that retries by itself.
    'async function start(){',
    `await ensureAuthenticated(${branding});`,
    "const definition=await request('/api/definition');",
    "const role=currentUser.memberships[definition.id],admin=role==='admin',extras=[];",
    ...(hasNotifications
      ? [
          "extras.push({id:'inbox',name:'Notifications',icon:'bell',mount:(el)=>mountInbox(el,'/api')});",
        ]
      : []),
    'const visibleModels=definition.models.filter(m=>definition.roles.find(r=>r.id===role)?.permissions.some(p=>p.model===m.id&&p.read));',
    "if(visibleModels.length)extras.push({id:'reports',name:'Reports',icon:'chart',mount:(el,shell)=>{el.innerHTML='<div class=\"rt-title\"><div><h1>Reports</h1><p>Group, chart and download your records. Click any bar or row to see the records behind it.</p></div></div><section></section>';mountReports(el.lastChild,{...definition,models:visibleModels},'/api',shell);}});",
    "if(admin)extras.push({id:'team',name:'Team',icon:'people',mount:(el)=>mountMembers(el,'/api',definition.roles)});",
    ...(hasAutomations
      ? [
          "if(admin)extras.push({id:'automations',name:'Automation runs',icon:'clock',mount:(el)=>mountJobs(el,definition,'/api')});",
        ]
      : []),
    ...(hasEmail
      ? [
          "if(admin)extras.push({id:'email',name:'Email outbox',icon:'mail',mount:(el)=>mountEmailOutbox(el,definition,'/api')});",
        ]
      : []),
    ...(hasWhatsApp
      ? [
          "if(admin)extras.push({id:'whatsapp',name:'WhatsApp',icon:'phone',mount:(el)=>mountConnector(el,'/api')});",
        ]
      : []),
    "document.body.classList.add('rt-standalone-body');",
    "mountRuntime(document.querySelector('#runtime'),definition,'/api',{extras,account:true,standalone:true});",
    '}',
    'start().catch((error)=>{if(navigator.onLine&&!(error instanceof TypeError))throw error;const root=document.querySelector(\'#runtime\');root.innerHTML=\'<div class="rt-offline"><img src="/icon.svg" alt="" width="64" height="64"><h1>You are offline</h1><p>This app needs a connection to the office server to show your records. It will open again as soon as the connection returns.</p><button type="button">Try again</button></div>\';root.querySelector(\'button\').onclick=()=>location.reload();window.addEventListener(\'online\',()=>location.reload());});',
    '',
  ].join('\n');
  files['package.json'] = JSON.stringify(
    {
      name: 'forma-client-app',
      version: '1.0.0',
      private: true,
      type: 'module',
      engines: { node: '>=24.11.0' },
      scripts: { start: 'node server.ts', migrate: 'node migrate.ts' },
    },
    null,
    2,
  );
  files['.gitignore'] = 'data/\nnode_modules/\n';
  // Ready for a server: Coolify or any Docker host builds this file; data goes on a volume.
  files['Dockerfile'] = [
    `# ${p.definition.name.replace(/[\r\n]+/g, ' ')}: client app for a server (Coolify, a VPS or any Docker host).`,
    'FROM node:24-bookworm-slim',
    'ENV NODE_ENV=production PORT=4318 FORMA_DATA_DIR=/data',
    'WORKDIR /app',
    'COPY --chown=node:node . .',
    '# Records, uploads, backups and keys live in /data: mount a volume there.',
    'RUN mkdir -p /data && chown node:node /data',
    'VOLUME ["/data"]',
    'USER node',
    'EXPOSE 4318',
    'HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \\',
    `  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || 4318) + '/healthz').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]`,
    'STOPSIGNAL SIGTERM',
    'CMD ["node", "server.ts"]',
    '',
  ].join('\n');
  files['.dockerignore'] = 'data\nnode_modules\n.git\n*.sqlite*\n*.key\n.env\n.env.*\n';
  files['README.md'] =
    `# ${p.definition.name}\n\nGenerated by Forma Studio. Node.js 24.11+ required. No npm installation needed.\n\nRun \`npm start\`, then open http://localhost:4318. Set PORT to use another port.\n\nIncludes ${p.definition.models.length} models and ${p.workflows.length} workflows. Dependencies: ${p.dependencies.join(', ') || 'none'}. No builder, presets, sample records, or excluded model definitions are included. Shared CRUD, permission checks, and persistence are required runtime code.\n\n**Authenticated local application:** create the first administrator account on first launch. Passwords are scrypt hashed; sessions use HttpOnly cookies, server-side membership checks, and CSRF verification. No users or credentials are copied from the studio. Add HTTPS, a hosted deployment architecture, backup operations, and reviewed migrations before internet deployment. The server binds to loopback unless FORMA_PUBLIC_URL is set. Audit events are stored in SQLite but this app does not include an audit UI. Data is stored in data/app.sqlite.\n\n## Running on a server\n\nThe included Dockerfile runs this app on Coolify or any Docker host. Mount a volume at /data and set FORMA_PUBLIC_URL to the address people open, for example https://crm.example.com. On first start the server log prints a setup code that is needed to create the first account. Changing the app later needs the migration steps below, run against the same /data volume. Existing data is never overwritten on startup; schema changes require a reviewed migration.\n`;
  files['README.md'] +=
    `\n## Business module behavior\n\n${p.definition.businessPacks?.length ? 'Included packs: ' + p.definition.businessPacks.map((p) => p.id + ' (' + p.modules.join(', ') + ')').join('; ') + '.' : 'Custom application definition.'} Related-record sums/counts recalculate transactionally and pull their source models into the build. Configured cross-field rules, combined unique keys, record locks and parent-state locks are enforced on the server. Workflow transitions are the only supported way to move controlled states.\n\nPayroll uses configured amounts, leave balances are maintained by HR, and receipt/dispatch documents require separate stock movements. Invoice tax is a configured rate; recorded payments do not transfer money. These modules do not provide statutory payroll, tax filing, double-entry accounting, document upload or employee/supplier self-service portals.\n`;
  files['README.md'] +=
    `\n## Updating this app\n\nStop the old server. Keep the data/ directory and its connector-vault.key, if present. Copy the new source bundle over the old source without deleting data/. Run \`npm run migrate\` to preview schema changes, then \`npm run migrate -- --apply\` to back up and apply the same reviewed plan. Required-field defaults can be supplied with \`--defaults path/to/plan.json\`; destructive changes require \`--allow-removal\` in both commands. Field-type or relationship-target changes still require a dedicated conversion migration. A runtime lock prevents concurrent server/migration use. The local schema revision advances when applying; build-manifest.json retains the exported source revision.\n\n## Automations and connectors\n\nThis build includes ${p.definition.automations?.length || 0} enabled automations. Interval schedules run while the server is running and coalesce missed intervals. Jobs preserve ordered progress, local action checkpoints and uncertain external outcomes. Test-mode WhatsApp sends do not contact Meta. Live sending requires per-installation credentials, explicit activation and recipient consent. Tokens are encrypted with data/connector-vault.key and are never included in the export. Back up that key separately with restricted access; a database-only backup cannot replace it. Provider acceptance is not proof of final delivery.\n`;
  // Installable app (PWA): a manifest, an icon and a service worker that keeps the app's own
  // files for quick starts and offline opening. Records and sign-in always come from the server.
  const theme = p.definition.theme,
    letter = (p.definition.name.trim().slice(0, 1).toUpperCase() || 'A').replace(
      /[&<>"']/g,
      (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
    );
  files['public/icon.svg'] =
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" rx="112" fill="${theme.primary}"/>${
      isLogo(theme.logo)
        ? `<image href="${theme.logo}" x="96" y="96" width="320" height="320" preserveAspectRatio="xMidYMid meet"/>`
        : `<text x="256" y="256" dy=".35em" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="280" font-weight="700" fill="#fff">${letter}</text>`
    }</svg>`;
  files['public/manifest.webmanifest'] = JSON.stringify(
    {
      name: p.definition.name,
      short_name:
        p.definition.name.length > 12 ? p.definition.name.slice(0, 12).trim() : p.definition.name,
      description: theme.tagline || `${p.definition.name} business workspace`,
      start_url: '/',
      scope: '/',
      display: 'standalone',
      background_color: theme.mode === 'dark' ? '#101614' : '#f7f9f8',
      theme_color: theme.primary,
      icons: [{ src: '/icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any maskable' }],
    },
    null,
    2,
  );
  files['public/index.html'] = files['public/index.html'].replace(
    '</head>',
    `<link rel="manifest" href="/manifest.webmanifest"><meta name="theme-color" content="${theme.primary}"><link rel="apple-touch-icon" href="/icon.svg"></head>`,
  );
  if (!isLogo(theme.logo))
    files['public/index.html'] = files['public/index.html'].replace(
      '<link rel="manifest"',
      '<link rel="icon" href="/icon.svg"><link rel="manifest"',
    );
  const shellFiles = [
      '/',
      ...Object.keys(files)
        .filter((f) => f.startsWith('public/') && f !== 'public/index.html')
        .map((f) => f.slice('public'.length)),
    ],
    shellVersion = createHash('sha256')
      .update(
        Object.entries(files)
          .filter(([f]) => f.startsWith('public/'))
          .map(([f, c]) => f + c)
          .join('\n'),
      )
      .digest('hex')
      .slice(0, 16);
  files['public/sw.js'] =
    `// Keeps this app's own files for quick and offline starts. API calls are never cached.
const CACHE = 'app-${shellVersion}';
const SHELL = ${JSON.stringify(shellFiles)};
self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  );
});
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  // Network first, so a new version shows at once; the saved copy when offline.
  event.respondWith(
    fetch(event.request)
      .then((response) => {
        if (response.ok) {
          const copy = response.clone();
          caches.open(CACHE).then((cache) => cache.put(event.request, copy));
        }
        return response;
      })
      .catch(() => caches.match(event.request).then((hit) => hit || (event.request.mode === 'navigate' ? caches.match('/') : Response.error()))),
  );
});
`;
  const hashes = Object.fromEntries(
    Object.entries(files).map(([name, content]) => [
      name,
      createHash('sha256').update(content).digest('hex'),
    ]),
  );
  files['build-manifest.json'] = JSON.stringify(
    {
      compilerVersion: '0.6.0',
      definitionRevision: input.revision,
      models: p.definition.models.map((m) => m.id),
      workflows: p.workflows,
      automations: p.definition.automations?.map((a) => a.id) || [],
      features: {
        rollups: hasRollups,
        calculations: hasCalculations,
        automations: hasAutomations,
        whatsapp: hasWhatsApp,
        notifications: hasNotifications,
      },
      fieldTypes: p.fieldTypes,
      dependencies: p.dependencies,
      excluded: p.excluded,
      files: hashes,
    },
    null,
    2,
  );
  return { ...p, files, bytes: Object.values(files).reduce((n, s) => n + Buffer.byteLength(s), 0) };
}
