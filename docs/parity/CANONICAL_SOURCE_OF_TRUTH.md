# Canonical Source of Truth — Financial Values

Single authoritative owner for every financial value in Sapien POS. Writers are
listed with the exact service; readers are the pages/reports that consume the
value. Statuses refer to verification state, not correctness opinions.

## Credit / receivables

| Value | Canonical owner | Writers | Readers | Status |
|---|---|---|---|---|
| `customers.current_balance` | `customers` table; rule: `opening + credit-sale balances − repayments`, clamped ≥ 0 | `SaleService::process` (credit sales, Laravel + localapi `processSale`), `CreditService::record` / localapi `creditRecord` (repayments) | Credits page, Dashboard "Pending credits"/"Active debtors", Reports credit tab, POS customer picker | REGRESSION-TESTED (SaleFlowTest, parity.test.js, OfflineOpsTest) |
| `sales.balance_due` / `amount_paid` / `payment_status` | `sales` columns; **only updated for sale-linked payments** (`credit_payments.sale_id IS NOT NULL`) and at sale creation | `SaleService::process`, `CreditService::record` (sale-linked arm only), `DeliveryService::complete` (via linked credit payment) | Sales page KPI + per-sale "Balance on credit", sale detail modal, Reports sales tab outstanding | **CONFIRMED STALE for unlinked payments — see FINANCIAL_RECONCILIATION_AUDIT.md; allocation rule POLICY REQUIRED** |
| `credit_payments` rows | `credit_payments` table; `sale_id` nullable = customer-level (unallocated) payment | `CreditService::record` (STAFF role), `DeliveryService::complete` (enforceRole=false), sync op `credit_payment.create` | Credits "Recent repayments", customer ledger view | REGRESSION-TESTED |
| Credit-sale creation rule | `SaleService::process`: `sale_type='credit'` requires `customer_id`; `balance_due = total − paid`; **no `credit_limit` enforcement exists** | — | POS checkout | credit_limit breach observed in production data (sale 3500 vs limit 300) → POLICY REQUIRED |
| Payment allocation rule for unlinked `credit_payments` | **NONE EXISTS** | — | — | POLICY REQUIRED (FIFO? user-selected sale? proportional?) |
| Overpayment rule | **NONE EXISTS** — `CreditService::record` accepts any positive amount; customer balance clamps at 0, excess vanishes silently; sale-linked arm can drive `balance_due` negative? (clamped via `Math.max`/`max()` — verified floor at 0) | — | — | POLICY REQUIRED |
| Repayment → shift cash totals | **NONE EXISTS** — `CreditService::record` does not touch `shifts`; cash/mpesa collected at Credits page never enters `expected_cash`/`total_cash` | — | Shifts page, cash-up variance | POLICY REQUIRED |

## Sales

| Value | Canonical owner | Writers | Readers | Status |
|---|---|---|---|---|
| `sales.total/subtotal/discount/tax` | `SaleService::process` = Σ line subtotals − discount + tax | same | everywhere | REGRESSION-TESTED |
| `payments` rows + `sales.amount_paid` (sale-time) | `SaleService::process`; cash sales must be fully paid | same | Sales detail, Receipts | REGRESSION-TESTED |
| Shift buckets `total_sales/total_cash/total_mpesa/total_card/total_credit/expected_cash` | `sales`+`payments` via `SaleService::process` shift arm; `expected_cash = opening + cash` | `SaleService::process` only | Shifts page, POS shift card | REGRESSION-TESTED (split-payment parity test) |
| Returns/refunds/voids | **no canonical rule** | — | `payment_status='void'` display-only | POLICY REQUIRED (`RETURNS_POLICY.md`) |

## Purchases / suppliers

| Value | Canonical owner | Writers | Status |
|---|---|---|---|
| `purchases` totals/status | `PurchaseService::process` (paid/partial/credit, balance_due) | same + sync op `purchase.create` | REGRESSION-TESTED |
| `purchase_orders` lifecycle | `PurchaseService::createOrder/receiveOrder` state machine | same | END-TO-END-TESTED |
| PO cancel | **raw resource PATCH — no canonical rule**; allowed on any status incl. received | `ResourceController` + `Authorizer` | CONFIRMED GAP (E8) |
| Supplier outstanding | **no ledger** — UI shows Σ open credit-PO `total` | n/a | POLICY REQUIRED (E13) |
| Purchase repayments after creation | **no canonical rule** (no purchase-payment op besides creation-time split) | — | POLICY REQUIRED |

## Stock / inventory

| Value | Canonical owner | Writers | Status |
|---|---|---|---|
| `product_stock.quantity` | `StockService::apply/applyCount` — row-locked, negative guard (−0.0005), count is authoritative | sale/purchase/adjustment/count movements, transfers | REGRESSION-TESTED |
| `stock_movements` | every stock effect emits one typed row (`sale`,`purchase`,`adjustment`,`inventory_count`,`transfer_in/out`,`opening`,`return`,`customer_return`) | `StockService` | REGRESSION-TESTED |
| Stock value (cost/retail) | derived: Σ qty × `products.cost_price`/`selling_price` | — | IMPLEMENTED (client aggregate; E11 scale note) |

## Cash / shifts / expenses

| Value | Canonical owner | Status |
|---|---|---|
| `shifts.*` totals | `SaleService::process` shift arm only — **credit repayments and purchase payments do not update shifts** | POLICY REQUIRED for non-sale cash movements |
| `expenses`, `expense_categories` | generic resource CRUD only (MANAGER); no service, no UI, no P&L | NOT IMPLEMENTED (E7) |
| Cash/bank balances | **no canonical model exists** | POLICY REQUIRED |

## Sync / offline

| Value | Canonical owner | Status |
|---|---|---|
| Op idempotency | `sync_operations.op_id` → `duplicate`; `remote_outbox` dedup by `op_id`; `id_map` local↔remote ids | REGRESSION-TESTED |
| Desktop sale → remote | **was bypassed**: `rpc/process_sale` applied locally without `remote_outbox` enqueue | **FIXED + REGRESSION-TESTED** — both `/sync/push` and `rpc/process_sale` apply locally AND enqueue `remote_outbox` inside one `db.transaction` (atomic); replay dedupes via `sync_operations.op_id`; rejected ops leave no outbox row |
| Remote per-op rejection | `sendOne` honors `rejected`/`conflict`/`retryable` (G13 fix) | verified live (AUDIT.md §11) |

## Duplicated calculations found (consumers of the same canonical rows)

| Calculation | Locations | Divergence risk |
|---|---|---|
| Outstanding credit | Credits/Dashboard/Reports-credit = Σ `customers.current_balance` (**canonical**); Sales page headline KPI now also uses the customer ledger; stored `sales.balance_due` shown only as explicitly-labeled "sale-level (stored)" and flagged "unreconciled" for customers with unlinked payments; Reports-sales "Outstanding (sale-level)" likewise flagged | Presentation aligned (Round 6); true per-sale allocation still POLICY REQUIRED (DI-5) |
| Stock value | Dashboard, Inventory, Reports-inventory (identical formula, duplicated code) | low (same formula) |
| Low stock | Dashboard, Inventory, Products (`onHand` sums all branches — ignores branch scope) | low |
| Sale totals | POS client preview vs `SaleService` server recompute | server is authoritative; preview discarded on submit |
| Shift expected cash | Shifts page display vs `SaleService` maintenance | consistent for sales only |
