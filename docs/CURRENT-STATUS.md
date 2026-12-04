# Current status — Forma v0.6

## Implemented

| Area                  | Working behavior                                                                                                                                                            |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Accounts              | Salted scrypt passwords, sessions, CSRF checks, password changes, session revocation and persistent login throttling                                                        |
| Client isolation      | Server-resolved memberships, restricted client portal, owner-only builder and preview simulation                                                                            |
| Models                | Stable identifiers, typed fields, relationships, required/unique constraints, combined unique keys and numeric bounds                                                       |
| Calculations          | Visual field/value operands and related-record sums/counts, chained calculations, cycle detection, read-only outputs, transactional cascade and rollback                    |
| Record safeguards     | Cross-field/literal comparisons, conditional checks, ordinary-edit locks and parent-state locks with visual editors                                                         |
| Workflows             | State machines, role checks, field actions, all/any condition groups and distinct-user approval quorum; edits invalidate pending votes                                      |
| Automations           | Created/updated/state-change triggers, optional predicates, execution roles, up to ten ordered actions                                                                      |
| Schedules             | Persistent interval schedules and coalesced missed intervals while the server is available                                                                                  |
| Durable jobs          | Transactional event enqueue, leases, local checkpoints, crash recovery, retry/cancel controls and run history                                                               |
| Notifications         | Role- and client-scoped inbox, message field insertion and read status                                                                                                      |
| WhatsApp              | Meta template adapter, phone/consent checks, test/live modes, encrypted tokens, masked configuration and uncertain-outcome handling                                         |
| Screens               | Automatic forms, field order/help/conditional visibility, table/card layouts, related-record dialogs and theme configuration                                                |
| Requirement wizard    | Local rule-based pack/custom-form selection, plan review, generated approvals/dashboard/checklist and empty client creation                                                 |
| Pages                 | Editable grid/stack pages with metrics, grouped charts, recent records, text and role visibility                                                                            |
| App experience        | App-wide permission-filtered search, module navigation, custom actions, nested related forms, file attachments and record printing/Save PDF                                 |
| Client setup          | Company profile, administrator-only profile changes and private per-user onboarding progress                                                                                |
| Local transactions    | Mapped create/update/reference updates, numeric set/add/subtract, event triggers, idempotent manual requests and all-or-nothing local steps                                 |
| Data tools            | Server pagination/search/sort/filter, atomic CSV imports and spreadsheet-formula protection on CSV export                                                                   |
| Reporting             | Grouped counts/sums/averages/minima/maxima, available in studio and generated apps                                                                                          |
| Definition lifecycle  | Version history, reviewed migration projections, default backfills, explicit removals and pre-apply backups                                                                 |
| Releases              | Immutable source archives, module dependency closure, selected workflows/automations/capabilities and source hashes                                                         |
| Client updates        | Offline generated-app migration command that preserves populated data and requires a fresh preview                                                                          |
| Restore               | Offline integrity-checked studio restore, previous-database safety copy and restored-session revocation                                                                     |
| Editable modules      | Add/edit/delete module groups, model membership and dependency links; preview owned/shared model removal with optional dependency cascades and migration handoff            |
| Editable pack library | Persistent templates, edit workspaces, save as new/update, revision conflict checks and catalog deletion without changing installed apps                                    |
| Business packs        | Selectable HRMS (18 models), ERP (17) and SRM (13); dependency closure, namespace isolation, safe installation preview and migration handoff                                |
| Operational domains   | Configured payroll run totals, signed stock posting/voiding and negative-balance protection, invoice lines/tax/posted payment balances, supplier reviews and quality checks |
| Starters              | CRM, Operations and Purchasing with calculated totals and approval notifications; old HRMS/ERP starter aliases retained                                                     |

The main workspace already contains an owner account. Its existing credentials and data were preserved. No password reset or replacement account was created during this update.

## Verification

**Final automated result: 67 passed, 0 failed.** The full run is recorded in `test-results/latest-tests.txt`. Tests exercise real generated HTTP servers with temporary databases, not only source snapshots. Coverage includes business module selection/install conflicts/namespaces, payroll permissions, supplier reviews, stock/invoice rollback and locks, a generated billing HTTP app, populated-client upgrades, server/migration exclusion, offline restore, multi-rule cooperation, notification isolation, calculations, event rollback, checkpoint recovery, schedules, and connector test mode. WhatsApp HTTP behavior uses injected test responses; no real external message was sent.

v0.5 browser QA used a disposable database to open HRMS for editing, rename Leave management to Time off, move Leave balances into a new Client extras module, save back to the library as Custom HRMS and verify the persisted eight-module catalog entry. `docs/platform-v05.png` shows the editable library.

v0.4 browser QA used a disposable database. It created a billing workspace from selected ERP modules and automatic dependencies, saved a related-record calculation, edited invoice safeguards, created product/customer/invoice/line records, verified subtotal 200 + tax 20 = total 220, issued the invoice and verified its visible lock. It then installed SRM additions without overwriting the customized invoice rules. `docs/platform-v04.png` shows the business pack screen. The earlier v0.3 automation browser checks remain documented in the previous release notes; no main-workspace data was used as a fixture.

## Execution semantics

- Formulas use fields in the same record. Related-record sums/counts aggregate children via a relationship with an optional equality filter. Cascades share the originating transaction, validate parent constraints and advance changed parent revisions. Parent recalculations are audited without dispatching new automation events. Arbitrary cross-model lookups and grouped multi-condition rollups are not implemented. Decimal rounding is suitable for local operations, not accounting compliance.
- Automation-generated writes do not recursively trigger rules. Rules from the same source event cooperate in queue insertion order. A human edit invalidates stale queued work. A completed earlier action is not rolled back when a later external step fails.
- Intervals need a running server. Missed periods coalesce into one scan rather than sending every missed occurrence. Cron calendars and cloud scheduling are not implemented.
- Local actions and their checkpoints commit together. A provider timeout or interrupted external send becomes uncertain and requires explicit review. Provider acceptance is not proof of delivery; delivery webhooks are not implemented.
- WhatsApp is disabled by default. Test mode performs no external request. Live mode requires owner activation, the client's own credentials, an approved template and per-record consent. Credentials and the encryption key are never exported.
- Database-only backups do not contain `connector-vault.key`. Preserve that key privately or re-enter tokens after moving installations.
- Build minimization selects models, dependent models, workflows, automations, field validators and optional adapters. Shared runtime helpers and CSS remain; this is not AST-level elimination of every unused line.

## Still required before an internet-facing production offering

1. Select and implement the production database/hosting target: PostgreSQL adapter, tenant defense at the database layer, HTTPS routing, secrets infrastructure, monitored deployment and operational backup schedules.
2. Add identity lifecycle features: MFA/SSO, owner recovery, field/row permissions, audit retention/redaction policy and independent security review.
3. Extend the builder as needed: freeform drag-and-drop canvas composition, general workflow graphs, arbitrary third-party module import and general live cross-record lookups.
4. Add client-specific integrations and domains: email/webhooks, final WhatsApp delivery callbacks, statutory accounting/payroll, automatic document-to-stock integration, manufacturing and domain-specific reporting. Current packs provide operational models/flows and tested balances, with manual steps and limits documented in BUSINESS-PACKS.md.
5. Add conversion migrations, large-dataset batching/index design, load testing and disaster-recovery drills for the chosen hosting environment.

Domain limits: leave balances and salary structure application are maintained by staff; payroll does not calculate statutory liabilities or send money; receipt/dispatch documents require separate stock movements; tax is configured manually; document fields store links; employee/supplier self-service, row/field policies, double-entry accounting and manufacturing are absent. See [Business packs guide](BUSINESS-PACKS.md).

This release is an authenticated local business-app builder. The listed local capabilities are implemented and tested; the entire future enterprise product is not declared complete. The README is the current run guide. Earlier architecture/verification notes are historical.

## Pack editor navigation fix

Client selectors and client account listings omit template-editing workspaces. New editor contexts have an explicit workspace kind; old pack-source workspaces named “— pack editor” are recognized without deleting or rewriting their definitions. Pack edits resume the most recently active draft. Earlier copies remain accessible under Saved pack drafts; an explicit fresh-draft action starts from the current library revision. Editor APIs are owner only, and client exports strip editor context metadata. Browser QA with two legacy duplicate ERP editors verified a two-client selector, a separate editor banner/sidebar, the Save pack dialog, return to the original client, and an unchanged draft count after reopening ERP. See pack-editor-flow.png.

## Direct pack creation

Create business pack accepts a name, description and optional source template, creates a reusable catalog entry, and opens an editor without adding a client project. Blank packs open Data models first. Copying preserves editable models, modules, roles, workflows and rules while keeping the original independent. Delete business pack removes the selected entry after a second confirmation click; client records and editor drafts remain available. API tests cover create/copy/delete and client-list isolation.

## Guided workflow setup

New workflow creation no longer stops at a missing-select-field message. The dialog can create a model, add a required Status/select field, choose states and the initial state, and optionally create sequential Administrator-only transitions in one saved definition. Existing fields controlled by an active workflow are excluded. Existing records that need a new required state use the reviewed migration/default workflow. Browser QA created Requests and Draft → Under review → Approved with two transitions in a disposable database; see workflow-setup.png. Tests cover blank definitions, controlled-state exclusion, validation failures, initial-state defaults and transactional record transitions.

## Simplified builder navigation

The home page now presents five practical setup steps with plain-language explanations. Each step has the same progress navigation and Back/Continue controls. The pack guide ends in Save pack, while client projects end in Export. The main navigation uses Data & forms, Approval flows, Team & access and Preview app. Advanced tools are collapsed by default, can be expanded, and automatically become visible when navigating to an advanced tool. The reusable pack library remains separate. Browser QA verified home rendering, forms-to-approvals progression and the advanced menu toggle on a disposable database. Existing backend checks remain unchanged; no account or client-data changes were made. See setup-guide.png.

## v0.6 verification

New tests cover conditional-required validation/cycle rejection, private search/widgets, local action rollback and idempotency, automatic reference-balance updates, distinct-user quorum and stale votes, requirement-generated apps, namespaced experience definitions and a real exported HTTP app with attachments/onboarding access checks and restart persistence. Browser QA used only a disposable database: dashboard editing, company/checklist setup, a custom site-visit button, nested related-record submission, conditional notes, and a reviewed two-form requirements application. See local-platform.png and LOCAL-PLATFORM.md. Existing main accounts and client records were preserved.
