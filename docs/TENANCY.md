# Tenancy: one SQLite database per client application

Decision (4 Dec 2026): the hosted platform keeps SQLite and gives every client application its own
database file. A small control database holds accounts and the application registry. PostgreSQL
remains a later option for enterprise customers.

## Why

- The engine is synchronous and uses about 145 SQL statements, many with SQLite JSON functions.
  Moving to PostgreSQL would mean rewriting the engine as asynchronous code.
- Every tenant table already carries an `app` column, so data is already scoped per application.
- A separate file per client gives strong isolation, simple per-client backup/restore/export and
  easy movement of one client to another server.

## Two planes

| Plane   | File                              | Tables                                                                                                                                                                                                                                                   |
| ------- | --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Control | `data/control.sqlite`             | `users`, `sessions`, `login_attempts`, `memberships`, `tenants` (registry), `business_pack_library`; later plans, subscriptions, usage                                                                                                                   |
| Tenant  | `data/tenants/<id>-<hash>.sqlite` | `apps` (definition), `records`, `record_origins`, `workflow_votes`, `audit`, `definition_versions`, `releases`, `jobs`, `automation_schedules`, `notifications`, `connectors`, `local_action_runs`, `onboarding_progress`, `app_profiles`, `attachments` |

Tenant file names are the lowercase application ID plus a 12-character SHA-256 prefix of the exact
ID. Windows file systems ignore letter case, so the hash keeps `Acme` and `acme` apart. IDs must
match `^[\w-]{1,100}$`; anything else is refused before a path is built.

## Transactions across databases

`DatabaseRouter` (`src/tenancy.ts`) owns every connection. Code asks for `router.tenant(app)` or
`router.controlDb()` at each use. Inside `router.transaction(fn)` a database joins the transaction
the first time it is used:

- A database used for the first time inside a transaction starts `BEGIN IMMEDIATE`.
- Nested transactions use savepoints on the databases that already joined.
- A database that first joined inside a nested level is fully rolled back if that level fails, and
  becomes part of the outer level if it succeeds.
- On the outermost commit, tenant databases commit first and the control database commits last.

SQLite cannot commit two files atomically. If the process stops between two commits, a tenant change
can exist without its control-plane change (for example a tenant file without a registry row). The
code orders writes so that this leaves harmless leftovers that a startup check can detect, never a
registry row pointing at missing data. Operations that span tenants are not supported.

## Migration path (small steps, tests green after each)

1. `DatabaseRouter` with tests: isolation, multi-database commit/rollback, nesting, reopen. **Done.**
2. `Store` uses the router internally with every tenant in one file (no behaviour change). **Done:**
   modules register their tables with `addControlSchema` / `addTenantSchema`.
3. Move call sites from `store.db` to `store.tenant(app)` / `store.control()`. **Done** for store,
   rollups, workflow, data tools, lifecycle, connectors, experience, automation, auth, members, pack
   library and server. Studio-level audit events (`app = 'system'`) go to the control database.
   Control rows reference the `tenants` registry in separate mode.
4. Layout marker: the control database records `meta.tenancy`; an existing file always opens in its
   recorded layout and asking for the other one is refused. **Done.**
5. Split command (`src/tenant-files.ts`, `scripts/split-tenants.ts`). **Done.** It previews by
   default, copies each application into its own file, compares every table's row count per
   application, rebuilds the control database (memberships reference the registry), and on
   `--apply` moves the original file into `backups/` unchanged. Reset is aware of tenant files and
   moves them into its backup folder instead of deleting them.
6. Backup and restore. **Done.** A studio backup is always one portable single-file database: a split
   studio is merged with SQLite's online backup. Restore splits it again when the studio is split
   and keeps the previous control file and tenant folder beside the restored ones.

New studios still start in the single-file layout. Splitting is a deliberate, offline step:

```sh
npm run split-tenants              # preview only, changes nothing
npm run split-tenants -- --apply   # stop the server first
```

`npm run check` runs the suite in both layouts; `npm run test:separate` runs only the split layout.

Known follow-ups: the automation worker scans every registered tenant on each claim; a control-plane
"next due" index will avoid opening idle tenants once there are many.

## Not in scope yet

PostgreSQL adapter, read replicas, cross-tenant reporting, moving tenants between servers.
