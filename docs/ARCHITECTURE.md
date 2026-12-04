> Historical v0.1 document. See CURRENT-STATUS.md and the README for the implemented v0.2 behavior.

# Forma: architecture and implementation decisions

## Product interpretation

The product is a **business application builder plus a selective application compiler**. An agency operator sits with a client, translates requirements into models/screens/workflows/permissions, and delivers an application tailored to that client. The client does not need the builder to run the delivered application.

CRM, HRMS, and ERP are templates made from the same primitives. A new vertical should mostly add definitions, not fork the entire codebase. The platform engineer still writes and maintains those primitives. A configuration UI can cover only the business rules its engine understands; it cannot promise arbitrary software without extending the engine.

The useful first commercial target is a narrow operational workflow, such as lead management or leave approval. Accounting, payroll, tax, manufacturing planning, and regulated records need dedicated domain models, invariants, and review beyond generic CRUD.

## Language choice

| Candidate            | Strength for this concept                                                                      | Tradeoff                                                                                                           | Decision                                           |
| -------------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------- |
| TypeScript / Node.js | Share definition types, validation contracts, and tooling across browser, server, and compiler | Runtime input validation is still mandatory; type annotations alone do not secure APIs                             | Recommended primary language                       |
| Python / Django      | Mature admin, ORM, and business APIs; good if the team already knows Python                    | Visual browser builder and generated web apps still need JavaScript; dynamic schemas cross two language boundaries | Strong alternative for an existing Python team     |
| C# / ASP.NET         | Strong typing and mature enterprise backend tooling                                            | More platform concepts for a small team and a separate frontend stack unless using Blazor                          | Good for an experienced .NET team                  |
| Java / Spring        | Established large-enterprise backend ecosystem                                                 | Heavier initial structure for an experimental builder and generator                                                | Useful when an existing organization requires Java |
| PHP / Laravel        | Fast conventional business CRUD development                                                    | The browser builder/compiler still need a frontend-language strategy                                               | Good if PHP is already the team's strongest skill  |

TypeScript is a judgment for this product and shared-code goal, not a claim that it is universally easiest or fastest. Someone entirely new to programming should learn JavaScript fundamentals before TypeScript. TypeScript checks types before execution; API validation and database constraints remain necessary. [TypeScript Handbook](https://www.typescriptlang.org/docs/handbook/intro).

### Implemented stack

- **Core and generator:** TypeScript, run by Node 24's native type stripping. No TypeScript compilation or static type-checking step is configured in this prototype; automated tests exercise runtime behavior.
- **Builder and client UI:** native browser JavaScript modules, HTML, and CSS. This keeps the initial platform and generated apps independent of package downloads and framework services.
- **Local storage:** Node's built-in SQLite module. It is available on the supplied Node 24.11 runtime and may emit an experimental warning. [Node SQLite documentation](https://nodejs.org/api/sqlite.html).
- **Distribution:** source ZIP with TypeScript server, browser assets, immutable definition, build manifest, and empty client database initialized on first launch.

### Production direction

Keep TypeScript as the common language. Move storage to PostgreSQL. Add React only when the builder needs richer graph editing, form composition, undo/redo, and complex state; it is a UI implementation choice rather than a prerequisite for the model engine. Add a maintained HTTP framework and vetted authentication middleware when the API becomes public. Choose versions and packages at that time from current official documentation and lock the dependencies.

Do not introduce microservices, Kubernetes, Redis, and a complex orchestrator just to start. A modular application with a database and background worker is a more manageable next stage. Split services when measured load, fault isolation, or team ownership justify the cost.

## Two planes and one definition

```text
Operator → Studio → validated AppDefinition (revision N)
                      ├─ Preview runtime → scoped records + audit
                      └─ Compiler → selected module dependency closure
                                      → standalone source + app.json
                                      → independent client database
```

The **builder/control plane** edits definitions. The **client/runtime plane** renders screens and executes permitted operations. The runtime never needs builder editing routes, presets, or compiler code.

`AppDefinition` version 1 includes:

- App identity, name, description, definition version, and revision.
- Models with stable identifiers, labels, descriptions, enabled flags, typed fields, constraints, and relationship targets.
- Screen definitions with model, table/card layout, and visible fields.
- Roles with model-level read/create/update/delete flags.
- Workflows with model, select/state field, initial state, enabled flag, transitions, allowed roles, optional predicate, and optional field update.
- Theme tokens with primary color, radius, font, density, and navigation.

Labels can change without renaming field/model identifiers. Identifiers are restricted and configuration strings are escaped before HTML rendering. Values never become executable JavaScript, SQL fragments, or arbitrary expressions. The current predicate engine uses an allowlist of operators and never calls `eval`.

## Implemented request paths

1. Resolve the app definition and requested model.
2. Resolve the role (currently a local demo header; replace this with verified identity).
3. Deny operations not allowed by role/model permissions.
4. Begin an immediate SQLite transaction for a mutation.
5. For updates, check the expected revision to prevent lost writes.
6. Validate known fields, types, required values, uniqueness, and relationships in the app scope.
7. For workflow actions, check state, role, and condition, then apply the state/action as one mutation.
8. Write the record and audit event and commit.

New records always begin in the configured initial state. Generic updates cannot change an active workflow's state field. Transition action fields cannot overwrite any active workflow state field. Referenced records cannot be deleted until their referencing values/records are removed.

The initial demo seed bypasses initial-state assignment only during server bootstrap to show multiple pipeline stages. No API exposes this option.

## Selective compilation

The build is deterministic for an unchanged definition and model selection:

1. Validate the full saved definition.
2. Start with the explicitly selected model IDs.
3. Follow relationship targets recursively until the set stops growing; cycles are handled by a visited set.
4. Keep only selected/dependent model definitions and their screens.
5. Keep enabled workflows whose model is included.
6. Keep role permissions only for included models.
7. Collect the field types actually used and emit only their server validators.
8. Copy the small required runtime. Include the server workflow engine only if at least one workflow remains.
9. Write app definition, server entry point, public assets, instructions, and a manifest of source hashes.
10. Create a ZIP without builder UI, presets, sample records, compiler source, or excluded app configuration.

**Scope of minimization:** This is metadata compilation with selective runtime packaging. It does not generate fully bespoke React components or physical SQL tables per model, and it does not perform AST-level dead-code elimination of every shared helper or CSS rule. Generic CRUD, permission checks, form controls, and persistence code are required runtime infrastructure. The browser renderer currently contains its general field-rendering logic even when some field types are unused. The manifest makes included modules/types transparent.

The output is runnable source rather than a single native executable. It depends on a compatible Node runtime. Development tests actually launch the generated app, write records, exercise transitions and permissions, restart it, and confirm persistence.

## Data storage and performance

### Current prototype

The SQLite store has apps, records, and audit tables. Records use `(app, model, id)` as a compound key and hold JSON values. Parameterized SQL queries always scope records by app/model. A scope index avoids scanning other clients. SQLite transactions serialize mutations; uniqueness checks occur inside those transactions. Record revisions support optimistic concurrency. The UI renders at most the prototype's 10,000-record model cap, and search happens in the browser.

This is intentionally a local development store, not the final query engine for large CRM/ERP deployments. Synchronous SQLite calls can block the Node event loop under load. JSON lookups for unique values have no per-field index in this version. No claim about production throughput or latency has been benchmarked.

### Recommended production storage

Use PostgreSQL for reliable multi-user transactions, database-enforced constraints, query planning, indexing, and tenant defense. PostgreSQL supports row security policies, which require careful role/owner setup because superusers and table owners can bypass policies. [PostgreSQL row security](https://www.postgresql.org/docs/current/ddl-rowsecurity.html).

For dedicated generated client apps, compile typed relational tables and constraints from the definition. For a shared hosted builder preview, choose one explicit strategy:

- Dedicated database/schema per client for stronger isolation and clear deployment ownership, at increased operational cost.
- Shared tables with a non-null tenant identifier, scoped unique keys, verified tenant resolution, forced row policies where appropriate, and tested cross-tenant protection.

Keep schema definitions and versions in metadata tables. Use typed columns for frequently queried business fields and JSONB for truly flexible extensions. Avoid a pure entity-attribute-value design for every value: reporting, joins, range queries, and constraints become harder to manage.

Performance should come from server-side pagination/filtering/sorting, indexes driven by actual query patterns, compiled definition caches keyed by revision/hash, small selected bundles, and efficient workflow dispatch. Benchmark representative records and concurrent users before claiming a speed advantage.

## Versioning and migrations

Draft definitions and released definitions should become separate immutable resources. A production build should pin a release ID, compiler version, plugin versions, dependency versions, schema checksum, and artifact hashes.

The current prototype increments the definition revision on save. It checks all existing records before accepting schema changes, blocks field removal/type/relationship changes with data, and refuses new required fields without values in existing rows. It does not automatically transform client data.

Next implement a reviewed migration plan: diff definitions, classify additive/destructive changes, estimate affected records, collect defaults/backfills, run a dry run on a copy, take a backup, and apply transactionally where supported. Never regenerate and overwrite a populated production database. Data migrations need their own rollback strategy; reverting source alone does not revert changed data.

## Workflow expansion

The implemented engine is a record state machine with one predicate and one optional field action per transition. It supports equals, not-equals, greater/less comparisons, inclusive comparisons, and not-empty checks. A transition requires model update access plus an allowed workflow role.

To reach more general no-code automation, introduce a typed action registry and a validated graph:

- Triggers: record created/changed, scheduled time, validated webhook.
- Nodes: condition groups, calculation, record lookup/create/update, approval task, notification, delay, subflow.
- Compile-time checks: compatible input/output types, missing edges, unreachable nodes, cycle bounds, required permissions, and secret references.
- Reliable execution: transactional outbox, persisted run state, idempotency keys, job leases, bounded retries, timeouts, and dead-letter handling.
- Approval identity: authenticated actor, delegation policy, and server-side eligibility checks.

Do not run arbitrary operator-supplied scripts in the main API process. External side effects such as email/webhooks cannot be rolled back with a database transaction; handle them through durable jobs with idempotency and explicit failure states. Custom connectors and new domain primitives require platform engineering even if client configuration is no-code.

## Security and operations before real client delivery

Replace demo role headers with verified sessions from a maintained identity provider. Resolve tenant membership and role assignments on the server. Add scoped field/row rules, HTTPS, secure cookies and CSRF protection, appropriate rate limits, secret management, backup/restore drills, and audit access/retention controls. Restrict sensitive audit payloads and add encryption/access controls where needed. Never use a client-provided tenant ID or role as proof of authorization.

The prototype's loopback binding, host/origin checks, HTML escaping, parameterized SQL, bounded request bodies, restricted identifiers, and content security policy reduce local exposure. They do not replace real authentication or production tenant isolation. Do not expose this server on a public address.

Generated apps need a deployment target, container/runtime pinning, health checks, logs, monitored migrations, and a repeatable release/rollback process. Uploaded files, if added, belong in object storage with scoped access rather than as unbounded inline record JSON.

## Implementation sequence

1. **Delivered foundation:** metadata model, visual configuration, client preview, transactional CRUD, state transitions, permissions, themes, selective source export, tests.
2. **First production pilot:** real identity/membership, PostgreSQL adapter and constraints, query API with pagination, migration preview/backfill, backups, deployment pipeline, validation of one client's complete workflow.
3. **Visual builder depth:** richer screen components and layouts, conditional visibility, calculated fields, grouped conditions, reusable modules, undo/redo, import/export with schema validation.
4. **Operational automation:** durable jobs, notifications/connectors, approvals with identity, schedules, dashboards/reporting, file storage.
5. **Domain packs:** CRM sales rules, HR policy rules, inventory movements and reconciliation; add accounting/payroll only with domain expertise and complete tests.
6. **Scale work based on measurements:** cached compiled definitions, indexed query paths, worker isolation, observability, load and tenant-isolation testing.

The first acceptance milestone should be one operator delivering one complete client workflow through the UI without source edits. A platform that handles every possible ERP/HRMS requirement is a continuing product effort; it is not complete just because generic forms exist.
