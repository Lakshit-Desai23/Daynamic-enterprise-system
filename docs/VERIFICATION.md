> Historical v0.1 document. See CURRENT-STATUS.md and the README for the implemented v0.2 behavior.

# Verification — 29 October 2026

## Automated checks

`npm test`: **12 tests passed, 0 failed** on Node.js 24.11.0 on Windows.

The tests cover required fields and field types, malformed field values, real calendar dates, permission denial, application isolation, scoped unique values, relationship integrity, referenced-delete protection, record/definition revision conflicts, schema-change safeguards, workflow bypass prevention, transition predicates and roles, atomic field actions, audit events, and selective export dependency resolution.

The standalone integration test generates source into a temporary directory with spaces, starts its HTTP server, creates a record, checks role denial and state protection, executes a transition, checks origin rejection, stops and restarts the app, and confirms the record and state persisted. Test data is isolated from the studio database and temporary files are cleaned up.

`node --check public/studio.js` and `node --check public/runtime.js`: passed. These are syntax checks, not a TypeScript static type check.

## Browser checks

Tested the actual local studio at `http://127.0.0.1:4317` using the in-app browser:

1. Opened the Operations starter and verified its sample data in the client runtime.
2. Created **Brightpath Projects** from the blank template.
3. Created a Projects model and required Status select field.
4. Created Project Delivery with Draft → In progress → Approved states.
5. Configured Start Project for Administrator and Team Member, and Approve Delivery for Administrator.
6. Created a Client Onboarding Portal example record; verified automatic Draft state.
7. Switched to Team Member, ran Start Project, and verified the In progress state and absence of the administrator-only approval button.
8. Saved top navigation, compact density, and record-card layout; verified the live preview changed.
9. Generated a ZIP through the browser; verified successful export feedback and a persisted build audit entry reflected by the overview checklist after reload.
10. Inspected the final overview rendering and browser error log; no browser console errors were reported in the final check.

The example workspace and one demonstration record remain in the local studio for exploration. The delivered export contains the definition and runtime source, with **no client records**. The browser was tested at its existing desktop viewport; mobile breakpoints have CSS support but were not independently exercised on a mobile device.

## Limits of verification

No production deployment, real identity provider, PostgreSQL integration, load test, security audit, accounting/payroll validation, or migration/backfill execution was performed. The account remains a local prototype with demo identity as explained in the README and architecture document.
