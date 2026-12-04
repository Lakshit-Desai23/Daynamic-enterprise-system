# Local platform guide — v0.6

The builder, application screens and this guide use English. Run `npm start` and open the loopback address printed in the terminal. Existing accounts and client data are retained.

## Build an application

1. Open **Setup guide → Start from client requirements**. Name the client, choose business packs and modules, add custom forms, and choose approvals, dashboard and attachments.
2. Review the generated plan, then create the empty client workspace. This local wizard uses configurable rules; it does not call a paid AI service.
3. Edit models, fields, relationships, validations and workflows. Business packs are editable templates; new clients receive copies, so changing a pack does not silently change existing clients.
4. Open **Pages & buttons** to customize pages, forms, actions and onboarding. Preview with the intended role before exporting.
5. Select modules for export. The compiler includes required model dependencies and runtime capabilities. Exports contain source and configuration, without studio editors, client records, accounts or connector secrets. The generated app includes its own local backend/API and SQLite storage; it needs Node.js to run.

## Pages and forms

Create grid or stacked pages with count/sum/average/minimum/maximum metrics, grouped charts, recent records and text. Set page roles and optional widget filters. Data queries enforce the caller's model permissions.

Reorder form fields, add help text and conditional visibility, enable attachments and choose related-record sections. Related forms open inside the current record; save parent changes first. Hidden required fields are optional while their visibility condition is false. Visibility is a presentation rule, not a field-level access policy.

Search finds matching records across readable enabled models. Print opens the browser print dialog, where supported browsers offer Save as PDF. There is no server PDF generator or statutory invoice certification.

## Buttons, local triggers and approvals

Custom actions can update the current record, create a related record or update a referenced parent. Map fixed values, source fields, record IDs or today's UTC date. Numeric fields support set/add/subtract. The caller must have the required record permissions. Workflow-controlled fields must be changed through workflow transitions.

Manual requests use idempotency keys, and local action steps commit together or roll back together. Created/updated/transition triggers run within the originating transaction. Generated writes do not recursively start action chains. Durable automations remain available separately for scheduled or queued work.

Workflow transitions support all/any condition groups and a required number of distinct reviewers. Duplicate votes do not count twice. Changing a record or definition invalidates pending votes; approval applies to the reviewed revision.

## Files and company setup

Attachments must be enabled for the model. Limits are 500,000 bytes per file and 25 MB per app. Read/update permissions govern download and management. Files are stored in SQLite and downloaded as attachments rather than rendered as executable content. Database backups include file blobs; keep backups private.

Administrators can save company details. Each user has their own onboarding checklist progress. Checklist links respect model permissions.

## Verification and remaining scope

The v0.6 regression suite passes 67 tests, including a generated application exercised through HTTP and restarted to verify persistence. Disposable browser QA covered requirement-based app creation, nested related forms, conditional fields, transitions, custom buttons, company setup and dashboard editing. Main user accounts and client records were not used for those tests.

This release covers the implemented local workflow, not the entire enterprise roadmap. Row/field access controls, MFA/SSO/account recovery, arbitrary drag-and-drop canvas/BPMN, additional delivery integrations, statutory payroll/tax/accounting, manufacturing and production deployment remain future work. No independent security audit or load test has been performed. Business packs supply configurable starting models; they do not certify legal or financial calculations.

See [Current status](CURRENT-STATUS.md) for the wider feature matrix and [README](../README.md) for backup, restore and export commands.
