# Forma Enterprise Studio — v0.6

A local no-code application builder with authenticated client workspaces, dynamic models, approvals, calculated fields, durable automations, operational HRMS/ERP/SRM modules, reports, and selective source export. UI and documentation are in English.

## Start

Requires Node.js **24.11+**. No package installation or AI API key is needed.

```powershell
npm start
```

Open **http://127.0.0.1:4317**. Existing owner accounts, client definitions and records are preserved. New installations ask you to create the first owner account with a password of at least 12 characters. There is no default password. Restart a previously running server after upgrading the source. `npm run dev` watches server changes; refresh the browser after changing frontend files.

## Running on a server

The repository's `Dockerfile` runs the studio on Coolify or any Docker host; no npm install or build step is needed. Mount a volume at `/data` and set `FORMA_PUBLIC_URL` to the public address (for example `https://app.example.com`). Without it the studio stays local-only (localhost, loopback). On a new installation the server log prints a setup code that is needed to create the owner account (or set your own with `FORMA_SETUP_CODE`). Sessions use secure cookies over HTTPS, sign-in limits use the visitor's address from the proxy, `/healthz` answers health checks, and only one copy of the server may use a data folder at a time. Step-by-step guide (Gujarati): [Hostinger VPS + Coolify](docs/deploy-hostinger-coolify.md).

## Source formatting and clean studio reset

The application still runs without installing packages. Development formatting uses pinned Prettier; run `npm ci` on a fresh checkout, then `npm run format` or `npm run format:check`. Formatting covers TypeScript, browser JavaScript, CSS, HTML and Markdown. `npm test` covers validation, generated apps and safe reset behavior.

To start over, stop the local server and run `npm run reset-data -- --apply`. This creates and verifies a SQLite recovery backup under `data/backups/`, retains the sole enabled studio owner's exact account and password, and clears client applications, records, custom packs, memberships, sessions, history, files, profiles, jobs and connector configuration. With multiple owners, pass `--keep-user USER_ID` to choose the retained owner. The command refuses a running server and unknown database tables.

After reset, sign in with the same credentials. The studio opens a fresh-start screen without recreating demo clients. Built-in business pack templates remain available. Previously downloaded ZIPs and old backups are separate files; the reset command does not erase them. Recovery uses the existing `npm run restore -- BACKUP_PATH --apply` command with the server stopped and the matching vault key retained. Reset is logical cleanup, not secure disk erasure.

## One database per client application

The studio can keep every client application in its own SQLite file, with accounts and the
application list in a separate control database. New studios start with one file. To split an
existing studio, stop the server and run `npm run split-tenants` (preview) and then
`npm run split-tenants -- --apply`. The original file is kept in `data/backups/`. Backups downloaded
from the studio are always one portable file, and `npm run restore` splits them again when needed.
See [Tenancy](docs/TENANCY.md).

## Configure an app from client requirements

Use **Start from client requirements** on the setup guide. Select pack modules and custom forms, choose approval flows, dashboard and attachments, review the generated plan, then create the client app. The rule-based wizard runs locally without an AI API.

**Pages & buttons** edits pages/widgets, field order/help/visibility, related sections, attachment settings, local action buttons or event triggers, and onboarding checklists. The client runtime includes module navigation, app-wide search, dashboards, nested related-record forms, local attachments, record printing/Save PDF, custom actions and company setup. These definitions also work in exported apps and reusable packs. See [Local platform guide](docs/LOCAL-PLATFORM.md).

## Simple setup guide

The home screen walks through Forms → Approvals → Team access → Preview → Export. Each main step has the same step bar and Back/Continue controls. Pack editors use a template-specific guide ending in Save pack. Advanced tools (automations, reporting, integrations, migrations and history) stay collapsed until requested and remain accessible. The reusable pack library is separate from client setup.

## Build a client application

1. **New client workspace:** choose Blank, CRM, HRMS, ERP, SRM, Operations, or Purchasing. Business packs lets you select individual modules, inspect dependencies and preview additions to an existing workspace.
2. **Data models:** add typed fields (text, email, phone, number, currency, yes/no, date, date & time, time, web link, select, multi-select, file, image, relationship), relationships, required/unique constraints and numeric bounds. In conditions, _equals_ on a multi-select means _contains_; CSV files list its values separated by `;`. File and image fields (up to 500 KB, 25 MB per app) upload after the record is saved; images must be PNG, JPEG, GIF or WebP, and a file in use cannot be deleted until its field is cleared. To require a file before a step, add a workflow condition _is not empty_. Choose manual input, a formula, or a related-record sum/count visually. Record safeguards configures comparison rules, conditional checks, state/parent locks and combined unique keys.
3. **Workflows:** New workflow can create its model and Status field in the same dialog when missing. Enter two or more states and choose the initial state; optional sequential transitions start with Administrator access. Configure a select/state field, initial state, permitted transitions, conditions, actions and allowed roles.
4. **Automations:** choose a created/updated/state-change trigger or interval schedule, optional condition, execution role and ordered actions. Save, preview against a record, then enable or run it. Actions can update a field, send an in-app notification, or use an approved WhatsApp template.
5. **Roles & access:** configure model permissions and assign actual user accounts to this client. The **Records** column limits a role to its own records (a _Team member_ field names the person) or to the person's branch (set per member on the team screen). Limited people see, search, report, export and print only those records; new records are assigned to them, and they cannot move a record outside their access. Custom roles start without access. The studio owner can simulate a role in preview; ordinary users cannot choose their role through request headers.
6. **App designer:** customize branding, navigation, density, typeface, radius, visible fields and table/card layouts.
7. **Client preview:** work with real local records. Calculated fields and workflow state are read-only in ordinary forms. Search, sorting, filters and pagination run on the server. CSV import is atomic and supports up to 500 rows/900 KB per file.
8. **Reports:** group records and calculate counts, sums, averages, minima or maxima. Reports also appear in generated apps for accessible models.
9. **Build & export:** select models. Relationship and related-calculation dependencies are included automatically. Selected enabled workflows, automations, validators and runtime capabilities are packaged into an independent app. Builder UI, sample records, accounts, tokens and excluded model definitions are omitted.
10. Extract the ZIP to its own folder, run `npm start` and open **http://127.0.0.1:4318**. Set up that application's own first administrator. It starts with an empty database.

The **Purchasing** template includes Vendors, Purchase Requests, a calculated total (`quantity × unit price`), approval/decline/order transitions, a Purchase Approver role, and a submission notification. Assign people to the approver role to receive those notifications. This is a purchasing-request template, not a full accounting or inventory ledger.

## Business modules

Client project selectors show only real client workspaces. Pack editors have a separate context with Save pack and Back to client project actions. Edit selected pack resumes the most recently active draft instead of creating another project. Existing legacy editor copies remain recoverable under Saved pack drafts; they are hidden from client lists. Start a new draft from the latest template only when intentionally replacing an outdated editing base.

**Create/delete packs:** Business packs → Create business pack starts a blank template or copies a selected pack and opens its separate editor. Delete business pack removes the selected catalog entry after confirmation, while installed clients and saved drafts are kept.

**Editable library:** Business packs → Edit selected pack opens an independent editor workspace. Use Modules to add/rename groups, choose their models and dependencies, and preview removal. Data models and Workflows edit the actual fields, states, conditions, actions and transitions. Save this workspace as a pack creates a new reusable template or updates a selected one; Delete selected pack removes it from the catalog without changing installed clients. Updates are revision checked and stored in SQLite.

Module removal can keep all records and workflows, or remove owned models and review dependent modules/models. Populated model removal goes through the migration preview and pre-apply backup. Shared model ownership is respected unless an explicit dependency cascade includes the shared model.

The initial templates contain **HRMS:** 18 models for organization/people, attendance, leave, onboarding, expense claims, payroll preparation and exits. **ERP:** 17 models for business masters, stock movements, purchase/receipt, sales/delivery, invoices and recorded payments. **SRM:** 13 models for supplier review, sourcing, quotations, contracts, inspections, evaluations and issues.

Use **Business packs** to install a subset, review conflicts and permissions, or create a separate workspace. An optional namespace installs separate prefixed models. Existing data that cannot satisfy new constraints goes through the migration preview. See [Business packs guide](docs/BUSINESS-PACKS.md) for role setup, workflows, examples and domain limits.

Payroll uses configured amounts; leave balances are maintained by HR. Receipt/dispatch documents require separate stock postings. Invoice tax is a configured rate and payments record funds handled elsewhere. Statutory payroll, tax filing, double-entry accounting and self-service portals remain future work.

## Printable documents

Document templates turn a record into an A4 document: invoice, quotation, purchase order, payment receipt or cost sheet. A template names the printed title, number and date fields, the other party through a relationship, detail fields, child line items, totals, terms, the roles that may print it and an optional condition (for example, not Draft). Open a record and choose the document button; the browser print dialog offers **Save as PDF**. The company name, address, email and currency from **Company setup** appear on every document.

ERP includes a tax invoice, quotation and purchase order; Real Estate CRM includes a cost sheet with the payment schedule and a payment receipt. Related records print by name only for people who may read them, and printing is recorded in the activity log. Templates are defined in the app definition; a visual template editor is planned.

## Calculations and automations

Calculations support add, subtract, multiply, divide, percentage, text join/case, day differences and first nonempty value. Dependencies can chain through other calculated fields; cycles and incompatible operands are rejected. Existing records are recalculated transactionally when a definition changes. Related-record sums/counts cascade transactionally and validate the final balances; changing a child can be rejected if a parent would become invalid. Derived parent updates are audited without firing parent automation events. CSV imports recompute calculated columns rather than trusting imported totals. Monetary calculations use rounded JavaScript numbers and are not an accounting engine.

Jobs use a transactional outbox, persistent queue, execution leases and per-step checkpoints. Local updates and notifications commit with their checkpoint. Automation writes do not recursively retrigger other rules. Rules from the same original event can cooperate in insertion order; intervening human edits cancel stale jobs. Partial completed steps remain completed if a later step fails.

Interval schedules run while the server is running. The start is stored as an absolute timestamp; missed intervals coalesce into one scan after restart. This is interval scheduling, not cron/BPMN or a hosted scheduler. Review jobs and refresh their status in Automations. A provider rate limit is retried with bounded backoff; an uncertain external outcome requires operator review before a possible duplicate retry. Provider acceptance does not confirm final delivery.

## WhatsApp

**Integrations → WhatsApp Business** starts disabled. Test mode makes no external request and can be configured without credentials. Live mode requires your Meta business phone-number ID, supported Graph API version, access token, approved template name/language/parameters and recipient consent field. The owner must explicitly activate live sending. No real WhatsApp message was sent during verification; payload and adapter behavior were tested with injected responses.

Tokens use AES-256-GCM encryption in the database. The key is `data/connector-vault.key`. Tokens never appear in definitions, API read responses, generated source or release manifests. Keep a restricted backup of this key separately: database-only backups cannot recover it. Live provider use may have its own charges; the application does not connect an AI service.

## Versions, migrations and recovery

**Versions & migrations** preserves definitions and immutable release ZIPs. A failed schema save can open the migration wizard, where defaults fill empty values, projections are validated without committing, and applying creates a backup first. Field/model removals require explicit review. Type/relationship-target conversions still require a dedicated migration. Restoring an old definition creates a new revision; it does not silently revert user records.

For an exported client update: stop the old server, retain its `data/` directory, copy in the new bundle's source, then run:

```powershell
npm run migrate
npm run migrate -- --apply
```

Use the same `--defaults path/to/plan.json` and, when intentionally removing data, `--allow-removal` options in both commands. The studio migration wizard can download a typed defaults plan. The exported migration command verifies that its preview has not become stale, backs up the client database, applies the change and updates `app.json`. Each bundle includes its own migration instructions. Data-directory locks prevent concurrent server and migration/restore operations.

Download a database backup from Versions & Migrations. To restore the studio database **with the server stopped**:

```powershell
npm run restore -- "path\to\backup.sqlite" --apply
```

Restore checks database integrity, retains the previous database as a safety copy, and revokes restored sessions. Keep the corresponding vault key. Backups contain all local client data and password hashes; store them privately.

## Export and verification commands

```powershell
npm run export -- "Brightpath Projects" projects
npm run export-template -- procurement
npm run export-template -- hrms
npm run export-template -- erp
npm run export-template -- srm
npm test
```

`export` uses an existing application name/ID and selected model IDs; omitting IDs selects enabled models. `export-template` creates a clean source app from the saved, editable pack library (or a legacy CRM/Operations/Purchasing starter); it accepts custom pack IDs too. Archives are written to `exports/`; repeating the same export filename replaces that artifact. Source hashes and selected capabilities are recorded in `build-manifest.json`.

Tests use disposable databases and local loopback servers. They cover domain validation, role and client isolation, sessions/CSRF, calculations, queue recovery/idempotency, schedules, masked connectors, selected exports, populated-client upgrades and offline restore. A restricted execution environment may require local network permission for integration tests.

## Data, scope and remaining work

The studio stores data in `data/studio.sqlite`; each exported app uses its own `data/app.sqlite`. SQLite WAL/SHM files may exist while running. The initial Operations workspace contains fictional demonstration records; new client workspaces have no records. Browser QA uses a separate temporary database and does not alter the main owner's account.

This is an authenticated local platform. It remains bound to loopback; do not expose it publicly as-is. PostgreSQL/multi-node hosting, HTTPS deployment, MFA/account recovery, row/field access rules, arbitrary canvas/graph builders, delivery webhooks, additional integrations, advanced reporting, conversion migrations, statutory accounting/payroll, automatic document-to-stock posting, and manufacturing remain unimplemented. There has been no load test or independent security audit. See [Current status](docs/CURRENT-STATUS.md) for the feature matrix and verification limits.

Core source: `src/definition.ts`, `src/store.ts`, `src/formulas.ts`, `src/rollups.ts`, `src/record-policies.ts`, `src/business-packs.ts`, `src/workflow.ts`, `src/automation-engine.ts`, `src/connectors.ts`, `src/compiler.ts`, `src/lifecycle.ts`. The earlier architecture and verification notes describe historical releases.
