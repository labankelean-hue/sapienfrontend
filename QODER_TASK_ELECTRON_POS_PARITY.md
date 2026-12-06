# Electron POS — Complete Page, Action, and Business-Logic Parity

## Mission
Complete the Electron POS so that **every existing page, subpage, tab, dashboard, report, action, form, filter, statistic, and business workflow** works correctly in the desktop application.

This includes, but is not limited to:
- All sales, cashier sales, sales history, sale details, returns, refunds, voids, and receipts
- Profit, revenue, cost of goods sold, margins, discounts, taxes, and all sales-related summaries
- Purchases, supplier invoices, purchase payments, receiving, purchase returns, and purchase history
- Products, categories, pricing, stock, stock adjustments, transfers, stocktakes, and inventory valuation
- Customers, customer balances, credit sales, repayments, statements, and payment history
- Cashiers, staff, roles, permissions, shifts, opening/closing balances, cash movements, and shift reconciliation
- Dashboard cards, charts, reports, exports, filters, date ranges, branch/store filters, and drill-downs
- Settings, configuration, audit trails, and all other existing modules

**Do not assume this list is exhaustive. Discover the complete application from the actual codebase and running UI.**

## 1. Build a complete application inventory first
Inspect every frontend route and discover:
- Pages, nested routes, tabs, drawers, dialogs, and detail views
- Every visible button, menu item, row action, keyboard shortcut, form, and submission
- Every statistic, chart, total, badge, status, and calculated value
- Every API call, query, mutation, RPC, background job, and sync operation
- Every role- or permission-dependent action
- Every online-only, offline-capable, or partially supported workflow

Create a traceable **Page → UI element/action → frontend handler → canonical business service/API → database records → resulting UI state** matrix.

Include every route, including routes that are hidden from the navigation but reachable directly. Do not stop at the dashboard or the main cashier screen.

## 2. Canonical business logic is mandatory
Identify the authoritative implementation of each business rule in the existing Laravel backend and current POS.

- Reuse the existing canonical services, validations, calculations, and transaction boundaries wherever possible.
- Do not duplicate or simplify business rules in Electron-specific code.
- If offline operation requires local execution, implement a local adapter that follows the same documented rules and is covered by parity tests.
- Keep online Laravel behavior and offline local behavior consistent.
- If a canonical rule is missing, ambiguous, contradictory, or incorrect, document it and request clarification before inventing a replacement.
- Do not create fake success responses or placeholder calculations.

For every workflow, identify its source of truth and the records it creates, updates, or reverses.

## 3. Sales and cashier workflow — complete coverage
Trace and verify the full lifecycle, including all supported variations:

1. Open cashier/POS and load the correct products, prices, stock state, customer options, and permissions.
2. Search, scan, select, and add products; handle quantities, units, variants, modifiers, price rules, discounts, and taxes where supported.
3. Add/remove items, change quantities, suspend/resume orders, clear carts, and recover interrupted carts.
4. Select customer, sale type, branch/store, and any required order metadata.
5. Support every existing payment method and split-payment combination.
6. Correctly handle cash received, change, payment allocation, credit balances, and payment references.
7. Complete the sale atomically: sale header, line items, payments, stock movements, customer balance, cashier/shift totals, and audit records.
8. Produce the correct receipt and preserve receipt history.
9. Support every existing post-sale action: view details, reprint, return, refund, void, cancel, or correction—according to current permissions and business rules.
10. Ensure all totals, sales lists, dashboards, reports, customer statements, inventory balances, and profit calculations reflect the resulting transaction.

Test each payment method independently and in every supported split-payment combination. Verify rounding, discounts, taxes, returns, refunds, voids, and credit sales against canonical rules.

## 4. Purchases and supplier workflows — complete coverage
Trace and verify:
- Supplier selection and supplier records
- Purchase creation and editing, where allowed
- Product selection, quantities, units, costs, discounts, taxes, and totals
- Draft, pending, received, partially received, cancelled, and returned states, where supported
- Receiving and stock updates
- Cash, bank, credit, and split purchase payments wherever the application supports them
- Supplier balances, purchase payment history, and statements
- Purchase returns, reversals, and corrections
- Effects on stock valuation, product cost, profit reports, cash/bank records, and audit history

Verify that a purchase affects inventory and financial balances exactly once and at the correct lifecycle stage.

## 5. Profit, sales, and financial calculations
Inventory every financial or operational figure shown anywhere in the application.

For each metric, document:
- Exact formula and canonical source
- Date/time boundary and timezone behavior
- Included/excluded transaction statuses
- Treatment of discounts, taxes, returns, refunds, voids, credit sales, unpaid balances, and purchase costs
- Branch/store, cashier, product, category, and other filter behavior
- Whether the value is live, cached, or calculated locally
- How it behaves offline and after synchronization

Audit all figures, including revenue, net sales, gross profit, profit margin, cost of goods sold, sales count, average sale, cash collected, outstanding credit, purchases, supplier balances, inventory quantity/value, shift cash, and dashboard summaries.

**Do not infer profit from revenue or cash collected.** Use the canonical cost and transaction rules. If cost history is insufficient, show the correct unavailable/limited state rather than inventing a value.

## 6. Every page and every action
For each page, test every action and state:
- Initial load, loading, empty, populated, error, and retry states
- Search, filters, sorting, pagination, date ranges, and refresh
- Create, view, edit, delete, activate/deactivate, approve/reject, and other actions that actually exist
- Form validation, required fields, boundary values, duplicate submissions, and permission denial
- Dialog open/close, cancellation, confirmation, and keyboard behavior
- Direct route access, browser refresh, and navigation back/forward
- Correct success/error feedback and resulting data refresh
- Cross-page effects on related records, summaries, and reports

Do not remove an action merely because its backend integration is missing. Trace it, implement the correct integration, or report the precise blocker.

## 7. Local database and offline parity
For every feature, classify it as:
- Fully offline-capable
- Offline read-only from cached data
- Offline write queued for synchronization
- Requires connection
- Not implemented / blocked

For offline-capable workflows:
- Use the local database and canonical local business rules.
- Persist every mutation durably before reporting local success.
- Maintain relationships, IDs, audit history, and transaction integrity.
- Queue eligible server synchronization with stable idempotency keys.
- Preserve failed and conflicting changes for review.
- Ensure dashboards and reports clearly identify local/pending data where relevant.
- Never claim that a remote payment, server approval, or central update succeeded while offline.

Test sales, cashier/shift operations, purchases, stock movements, returns, and all other workflows claimed to work offline. If a workflow cannot safely run offline, disable it clearly and explain why.

## 8. End-to-end consistency tests
Build tests that exercise complete workflows and verify the database and UI after each step.

At minimum, test:
- Cash sale → receipt → sales history → dashboard → profit report
- Split payment → payment allocation → shift totals → reports
- Credit sale → customer balance → repayment → statement
- Purchase → receiving → stock quantity/value → supplier balance
- Purchase payment → cash/bank balance → supplier statement
- Return/refund/void → reversed stock and financial effects → reports
- Offline transaction → app restart → reconnect → sync → no duplicates
- Permission-restricted action → rejected safely with no partial mutation

Use representative test data and verify exact expected values. Include boundary cases and failure injection where practical.

## 9. Reconciliation and invariants
Create automated checks for critical invariants, including:
- Sale totals equal the sum of their line and adjustment amounts under canonical rules.
- Payment allocations reconcile to recorded payments.
- Stock changes reconcile to the relevant sale, return, purchase, and adjustment movements.
- Customer and supplier balances reconcile to their ledger activity.
- Shift cash reconciles to opening balance plus/minus applicable cash movements.
- Profit calculations reconcile to the canonical sales and cost records.
- Sync retries do not create duplicate business records.
- Failed transactions do not leave partial financial or inventory updates.

Use the existing domain rules; do not impose new accounting assumptions without evidence.

## 10. Implementation and verification rules
- Audit first; then fix gaps in dependency order.
- Preserve the existing theme, Winbox-inspired UI, routes, permissions, and user workflows.
- Do not replace real data with mock data.
- Do not alter production or run real payments, external transactions, or destructive data operations.
- Preserve the active browser session, local servers, IndexedDB, offline queue, and existing user data.
- Use isolated test databases and clearly identified test accounts/data.
- Test the packaged Electron app, not only browser development mode.

Run relevant backend tests, frontend tests, type checks, migrations, and packaged Windows/Linux checks. Record exact commands and results.

## 11. Required deliverables
Produce and maintain these artifacts:

1. **Complete route/page inventory**
2. **Page/action/API/business-service/database traceability matrix**
3. **Metric dictionary** covering every displayed statistic and financial figure
4. **Online/offline capability matrix** for every feature
5. **Gap register** with severity, evidence, owner/component, and resolution
6. **End-to-end test matrix** with expected and actual results
7. **Reconciliation report** for sales, payments, stock, shifts, purchases, balances, and profit
8. **Electron packaged-app verification report** for Windows and Linux

Final report must distinguish:
- Implemented and tested
- Implemented but not fully verified
- Still blocked or incomplete

**Completion criterion:** No page, visible action, statistic, financial calculation, or supported business workflow may be omitted from the inventory. Do not declare completion until every item has a verified result or an explicit, evidence-backed blocker.
