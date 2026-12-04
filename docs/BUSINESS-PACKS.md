# Business packs — v0.5

Business packs are editable application definitions, not hard-coded screens. They install typed models, relationships, screen layouts, roles, workflow transitions, calculations and record safeguards. The same runtime executes custom models and packaged models. All operations remain local unless an owner explicitly configures an external connector.

## Install or create

1. Open **Business packs** in the studio.
2. Choose HRMS, ERP or SRM and select the modules needed by the client. Required modules are included automatically. Expand **Included records** to inspect the tables.
3. For an existing workspace, select **Preview adding to this workspace**. Review model/field additions, workflows, role grants and conflicts, then apply the reviewed additions.
4. Existing fields with different types, constraints, options or calculation definitions produce conflicts. Existing workflows and permissions are preserved. Use an optional namespace, such as `branch`, to install independent prefixed models, workflows and custom roles.
5. If existing records cannot satisfy newly required fields or safeguards, the proposal opens **Versions & migrations**. Supply appropriate defaults, preview the projected dataset and apply after reviewing the result. The migration saves a database backup. Do not fill unique identifiers with the same default for every record.
6. To start separately, enter a name and select **Create a separate workspace**. The selected modules and dependencies are installed without sample records. The New client workspace dialog also offers the complete packs.

Adding a module changes definitions; it does not import records or users. Repeated installation of the same unmodified modules adds nothing. Namespaced packs have independent records and balances. Compatible ERP and SRM supplier/product definitions can share the same models without a namespace.

## Edit, create and delete packs or modules

The catalog is stored in the SQLite `business_pack_library` table. HRMS/ERP/SRM seed the library once; their source definitions are not reimposed on edited or deleted templates after a restart.

- **Edit selected pack** creates an independent editor workspace. Use **Modules** to add, rename and edit module descriptions, model membership and required modules. Model membership also groups that model's workflows.
- **Data models** adds/edits/removes actual models and fields. **Record safeguards** edits the validation and lock rules. **Workflows** adds/edits/removes workflows, transitions, conditions and actions. A workflow's model and state field can be changed; the explicit cleanup option removes incompatible transitions (all transitions when moving to another model). Existing record states and separately configured locks are preserved.
- **Save this workspace as a pack** creates another template or updates a selected catalog entry. Choose the name, description and save target. It saves the current models, fields, layouts, roles, safeguards, workflows, automations and module groups. Ungrouped models receive an Additional records group. Pack saves reject stale workspace/catalog revisions.
- **Delete selected pack** removes the selected library entry after an explicit second click. It remains removed after restart. Already installed client workspaces and editor workspaces remain intact. Retain database backups if a deleted library entry needs to be recovered.
- **Remove module** defaults to removing only its group. Check removal of owned models to remove their fields, workflows, automations and permissions too. The preview lists the models, records and workflows affected. Shared models stay when another group owns them; dependency cascades may include those models and are an explicit option. Without a cascade, referenced models/dependent modules block removal with an explanation.
- Removing models with records requires the existing migration wizard, explicit data-removal review and a backup. Removing a field with dependent calculations/rules requires editing those references first. Arbitrary field-type/relationship-target conversions still need a dedicated conversion migration.

Catalog changes apply to future installations and do not silently overwrite installed clients. To customize a single client, edit its workspace without saving over the catalog. The CLI `export-template` command also reads saved library definitions. Exports contain the selected runtime definition and module validation, without the pack library or module-edit/removal tools.

## Modules

| Pack            | Module                 | Models                                                          |
| --------------- | ---------------------- | --------------------------------------------------------------- |
| HRMS            | People & organization  | Departments, work locations, employees, holidays                |
| HRMS            | Shifts & attendance    | Shifts, shift assignments, attendance                           |
| HRMS            | Leave management       | Leave types, leave requests, leave balances                     |
| HRMS            | Onboarding             | Cases and tasks                                                 |
| HRMS            | Expense claims         | Expenses with receipt document links                            |
| HRMS            | Payroll preparation    | Salary structures, payroll runs, payroll items                  |
| HRMS            | Exit clearance         | Exit cases and clearance tasks                                  |
| ERP             | Business masters       | Suppliers, products, customers, warehouses                      |
| ERP             | Warehouse inventory    | Product/warehouse balances and signed stock movements           |
| ERP             | Purchase & receipt     | Purchase orders/lines, goods receipts/lines                     |
| ERP             | Sales & delivery       | Sales orders/lines, deliveries/lines                            |
| ERP             | Invoices & payments    | Invoices, invoice lines, recorded payments                      |
| SRM             | Supplier directory     | Suppliers, products, supplier contacts                          |
| SRM             | Supplier onboarding    | Identity, payment-detail and document review checklist          |
| SRM             | RFQs & quotations      | RFQs/lines, supplier quotations/lines                           |
| SRM             | Supplier contracts     | Contract dates, ceiling, reviewed terms and document link       |
| SRM             | Delivery & performance | Supplier deliveries, inspections, evaluations, issues           |
| Real Estate CRM | Projects & inventory   | Projects (with RERA number and possession date), property units |
| Real Estate CRM | Channel partners       | Brokers and agencies with default commission                    |
| Real Estate CRM | Leads & follow-ups     | Leads with source, budget and assignment; follow-up history     |
| Real Estate CRM | Site visits            | Visits, unit shown, attendance and interest rating              |
| Real Estate CRM | Bookings & payments    | Bookings, payment schedule, receipts, brokerage                 |

The initial templates contain **18 HRMS models, 17 ERP models, 13 SRM models and 9 Real Estate CRM models**; edited packs can contain different models and module counts. ERP and SRM share two models when combined without a namespace. Modules have explicit dependency closure. These are operational modules; the domain limits below remain important when configuring a client.

## Roles

The owner retains administrator access. New pack workspaces give **Team member** and **Viewer** no model permissions until configured. Assign staff under **Roles & access**.

- HR Manager operates people, attendance, leave, onboarding, expenses and exits, without salary/payroll access by default.
- Payroll Manager can read organization/employee records, prepare structures/items/runs and submit a run. Payroll Reviewer reads payroll items and can review run transitions; the reviewer cannot edit earnings and deductions on individual items.
- ERP supplies Supplier Manager, Purchasing Manager, Sales Manager, Inventory Manager and Accountant roles, scoped to their installed model permissions.
- Real Estate CRM supplies Sales Manager (inventory, partners, leads, visits, bookings and payment schedules), Sales Executive (inventory, partners, leads and visits, without bookings) and Accounts (bookings and receipts; only Accounts and administrators post or void receipts).
- SRM uses Supplier Manager. Supplier activation requires its review flag; approval of onboarding requires all three review checks.

Permissions are model based. These staff roles do not provide an employee or supplier self-service portal. Row-level ownership and field-level visibility are not implemented. Review permissions against the client's actual staff responsibilities before adding people.

## Calculations and safeguards

**Data models → Edit field → Calculation mode** supports ordinary input, a formula using the same record, or a sum/count from related records. A related total selects a source model, its relationship to this model, an optional numeric field and an optional equality filter. For example, an invoice sums its line totals; its paid amount sums only payments whose status is Posted.

Changing a child recalculates its parent and any further dependent totals in the same SQLite transaction. A failed balance/validation check rolls back the child, related totals and audit events together. Moving a child recalculates both parents; deleting an editable child recalculates its former parent. Calculated inputs are rejected by the API and ignored as CSV input. Parent revisions advance when their totals change. Derived parent updates are audited but do not trigger new automation events.

**Data models → Record safeguards** configures:

- Cross-field or fixed-value comparisons, optional equality predicates and a validation message. Optional empty operands skip the comparison; use required fields when emptiness should be rejected.
- State-based locks that prevent ordinary updates/deletes while leaving authorized workflow transitions available.
- Parent-state locks that prevent creating, editing, moving or deleting child rows while the related parent is locked.
- Combined unique keys, such as Employee + Payroll run or Product + Warehouse. Incomplete optional keys skip uniqueness; make each component required when needed.

Field minimum/maximum constraints are also enforced on derived values. Calculations reject cycles and invalid types. Calculations use rounded JavaScript numbers; these are not certified accounting or payroll calculations.

## Operational examples

### Inventory

Create a product and warehouse, then one inventory balance for that combination. Set a reviewed opening quantity. Record signed movements: receipts and transfer-in quantities are positive; dispatch and transfer-out quantities are negative. Adjustments may have either sign but cannot be zero. Posting adds the movement to the balance; voiding removes its effect.

Opening 10 and a posted dispatch of -3 gives available 7. Posting another dispatch of -8 fails and leaves that movement in Draft. Voiding a receipt also fails if it would leave negative stock. Posted/voided movements cannot be ordinarily edited or deleted. Transfers are separate reviewed in/out entries; there is no atomic transfer command.

Goods receipt and delivery documents do **not** post inventory automatically. Enter the associated stock movements separately and retain a matching reference. Receipt quantities are checked within the receipt; cumulative receipts/dispatches against an order, costing, reservations, serial numbers and manufacturing are not implemented.

### Invoices and payments

Create a customer/product, an invoice in Draft and its line items. Two units at 100 with configured tax 10% produce subtotal 200, tax 20 and total 220. Issuing requires a positive total. Issued invoice fields and lines lock.

Record payments only against an issued invoice and post them through their workflow. An amount of 200 leaves balance 20; posting 21 more fails atomically. Once balance is zero, use **Mark fully paid**. This status is an explicit reconciliation action, not an automatic update. For corrections to a paid invoice, reopen reconciliation, then void the payment and reconcile again. Cancelling an issued invoice requires no posted payments.

Payments record money handled elsewhere; they do not charge a card or transfer funds. Tax is a manually configured percentage. Credit notes, currency conversion, purchase invoices, tax filing and a double-entry ledger are not included.

### Payroll

Create employees and optional configured salary structures. Create a run and one item per employee. Enter period-specific base earnings, allowances and deductions; salary structures are references for staff and are not copied automatically. Gross is base + allowances; net is gross - deductions. Run totals aggregate its items. Negative net amounts and duplicate employee/run pairs fail validation.

Payroll Manager submits a positive-net run. Payroll Reviewer approves/rejects it and records payment handled externally. Submitted/approved/paid runs and their items lock. Use the rejection/revision workflow to correct a submitted run. Statutory deductions, payslip documents, attendance-based proration, bank files, government submissions and actual disbursement are not implemented.

### HR and suppliers

HR maintains leave entitlement and used days manually; approving requests does not consume balances automatically. Attendance is entered or imported, without a timeclock connector. Onboarding and exit completion/checklist flags require staff review; individual tasks are not automatically reconciled to case completion.

Supplier checklists, contract terms, received/inspected status and evaluation scores are recorded by staff. A supplier's onboarding approval does not automatically activate the supplier. Document fields store links, not uploaded files. Supplier portals, electronic signatures, external identity verification, automatic tender awards and cumulative contract spend controls are not included.

## Export

**Build & export** includes selected models plus all relationship and related-calculation dependencies. Selecting Invoices also includes Invoice lines, Payments, Products and Customers; it does not require the warehouse/purchasing modules. The exported Node application includes its own backend/API, authentication, SQLite persistence, validation, roles and workflow/calculation runtime. It does not require a separately written backend.

The catalog, installer and builder editors are omitted. Only relevant optional calculation/automation/connector implementations are selected. Exported apps start with no copied accounts, records or secrets. Each installation creates its own administrator. The generated README explains domain limits and upgrade commands. Hosting and external connectors still need their own configuration.

## Verification

The v0.4 suite covers module/dependency selection, namespaces, installation conflicts and permission preservation; schema/default previews; signed stock posting/void rollback; invoice calculations and overpayments; child moves/deletes, counts and schema recalculation; HR payroll access and locks; SRM review/inspection checks; and a real exported billing HTTP server without builder assets.

Browser QA uses a disposable database. It checked selected-module workspace creation, rollup editing/saving, safeguard editing/saving, invoice entry, related totals, issued-record locking, and applying SRM additions while preserving a customized billing definition. See `platform-v04.png` and `CURRENT-STATUS.md`.

## Real Estate CRM rules

- A lead moves New → Contacted → Site visit → Negotiation → Won, and can be marked Lost and reopened.
  Follow-up and next follow-up dates are checked; the channel partner field appears for partner
  leads.
- A booking calculates net value (agreement value − discount), brokerage (net value × brokerage %),
  scheduled, received and outstanding amounts. A discount cannot exceed the agreement value.
- A booking can be confirmed only when the payment schedule adds up to the net value exactly; the
  schedule then locks. Scheduling more than the net value is refused.
- Confirming marks the booking as the unit's active allocation; a second booking on the same unit
  cannot be confirmed until the first is cancelled. Registered bookings stay allocated.
- Receipts can be added only to confirmed or registered bookings. Posting a receipt that would make
  the outstanding balance negative is refused. A booking with posted receipts cannot be cancelled;
  void the receipts first.
- Unit status (Available, On hold, Booked, Sold, Blocked) is set by the sales team. It is not
  changed automatically by bookings.
- Not included: refunds, GST and stamp-duty calculation, home-loan tracking, agreement or allotment
  letter generation, and customer self-service.
