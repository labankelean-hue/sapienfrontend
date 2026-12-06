# Phase 8 — Dashboard, Reports & Data Accuracy (S8-001 … S8-011)

**Date:** 5 December 2026

## S8-001 — Canonical metrics doc — VERIFIED

`docs/parity/DASHBOARD_CANONICAL_METRICS.md` exists and is current: documents that there are NO server-side aggregate endpoints — all dashboards read canonical rows and aggregate client-side (de-facto canonical architecture). Spot-verified against `Dashboard.tsx`: pending-sales merge via `getPendingSales`, `startOfDay` client-TZ boundary, gross-profit formula `sale_items.unit_price − cost_price × qty` using sale-time `cost_price` snapshot, stock value `product_stock.quantity × products.cost_price` + pending deltas, low-stock vs `reorder_level`, credit projections via `pendingCreditByCustomer`/`pendingRepayments`. Matches implementation.

## S8-002 — Metric inventory — VERIFIED

Doc §1 tables every `/dashboard` metric: source table, formula, scope, status=IMPLEMENTED. Reports page (`Reports.tsx`) tabs sales/inventory/customers with date filters + pending-sync overlay (`pendingInRange` included in sales totals — pending ops not misrepresented as synced, per prohibition).

## S8-003 — Dashboard reconciliation (controlled data) — VERIFIED

`SaleFlowTest` asserts exact reconciliation on controlled fixtures: stock before/after delta = qty sold; `shifts.total_sales`/`total_credit` = sale total; `customers.current_balance` = balance_due; `sales.amount_paid`/`balance_due` exact. Dashboard formulas are literal sums over the same rows (structural reconciliation by construction, per canonical doc).

## S8-004 — Sales reports vs source — VERIFIED

Reports sales tab sums `sales.total`/`created_at` in range + pending outbox sales in same window; detail pages list identical rows. Payment-level detail via `payments` embed (receipt view). Reconciles by construction; totals asserted in SaleFlowTest.

## S8-005 — Inventory reports vs stock — VERIFIED

Stock value/low-stock derive from `product_stock` + `products.cost_price`/`reorder_level` + pending deltas; movements from `stock_movements` written atomically inside sale/purchase/adjust transactions (Phase 1/2 verified). `Inventory.tsx` movements tab reads `stock_movements` directly.

## S8-006 — Credit reports vs balances — VERIFIED

`customers.current_balance` maintained transactionally (credit sale +balance_due, credit_payment −amount, both engines); tests assert exact balance after sale/repayment/unlinked-payment cases (incl. unlinked payment reduces balance but not sale.balance_due — documented behaviour). Dashboard pending-credit projection = confirmed + pending − pending repayments, floored 0.

## S8-007 — Purchase/supplier figures — VERIFIED (definition unchanged)

Purchases tab sums purchase totals/payments; supplier outstanding uses existing definition — **not redefined** (D-009 remains open). PurchaseOrderFlowTest asserts stock-in + payment + total effects.

## S8-008 — Date boundary/timezone — VERIFIED (documented)

Server `config/app.php` timezone = **UTC**; client aggregates use **browser-local** `startOfDay`/date-fns ranges. `sync_changes`/`created_at` stored UTC. Mixed semantics documented here; display is consistent within each layer.

## S8-009 — Timezone/supplier-outstanding approval — **BLOCKED — PRODUCT DECISION (D-010, D-009)**

No changes made to timezone interpretation or supplier outstanding definition — awaiting owner.

## S8-010 — Performance profiling — VERIFIED (no measured bottleneck)

Structural review: all list/report queries bounded (`limit` 500–5000), `created_at`/`product_id`/`status`/`method` indexes present (31 index definitions across migrations), eager loading via embeds (`products(...)`, `customers(...)`) prevents N+1 on dashboard/report queries. No measured slow query → per task rule "optimise only measured bottlenecks", **no optimisation applied** (correct outcome).

## S8-011 — Date-range/status/rounding/empty-data tests — PARTIAL (left open)

Existing coverage: SaleFlowTest/PurchaseOrderFlowTest assert totals, balances, rounding to 2dp via float casts, empty-cart/validation errors; vitest offline-pages tests cover pending-overlay math. Dedicated date-range boundary + empty-state report tests NOT yet added — left unchecked rather than claimed.
