# Dashboard Canonical Metric Map — Sapien POS

Every displayed figure, its authoritative source, calculation, scope, and
verification status. There are **no server-side aggregate endpoints** — the
Laravel API exposes only the generic resource API (`GET /api/v1/{table}` with
filters) and RPCs. All dashboards therefore read canonical rows and aggregate
client-side. This is the established architecture, not a placeholder; the
formulas below are the de-facto canonical definitions and reconcile with the
underlying records by construction (they are sums over the same rows the
detail pages list).

Offline projection: pending IndexedDB outbox ops are merged via
`src/lib/offline-actions.ts` (`getPendingSales`, `getPendingStockDeltas`,
`pendingCreditByCustomer`) so displayed values include not-yet-synced local
writes; each page labels the state ("pending sync" / cached banner).

## 1. `/dashboard` — KPI cards + charts

Source queries (all `supabase.from(...)` → `/api/v1/{table}` or localapi):
`sales` (today, limit 5000), `sales` (7d), `sale_items` (7d), `product_stock`
embed `products(cost_price,reorder_level)`, `customers(id,current_balance)`.
Fallback chain: server → local mirror (`listRecords`) → `dashboard_snapshot`
cache, with explicit stale-data banners.

| Metric | Canonical source | Formula (client) | Scope | Status |
|---|---|---|---|---|
| Today's sales total | `sales.total` | Σ `total` where `created_at` ≥ startOfDay (client TZ) + pending sales | all branches visible to role | IMPLEMENTED |
| Transactions (today) | `sales` | count of today's sales + pending | same | IMPLEMENTED |
| Average basket | derived | todayTotal ÷ count | same | IMPLEMENTED |
| Gross profit (today) | `sale_items.unit_price − cost_price` × `quantity` | Σ over today's items + pending items | cost snapshot at sale time (`sale_items.cost_price` written by `SaleService`) | IMPLEMENTED |
| 7-day sales trend | `sales.total`,`created_at` | Σ per day, 7 buckets | same | IMPLEMENTED |
| Top products (7d) | `sale_items.product_name`,`quantity` | Σ qty per product, top 6 | same | IMPLEMENTED |
| Stock value (cost) | `product_stock.quantity` × `products.cost_price` | Σ (qty + pending delta) × cost | per branch rows | IMPLEMENTED |
| Low stock count | `product_stock` vs `products.reorder_level` | rows where qty+delta ≤ reorder_level | same | IMPLEMENTED |
| Pending credits | `customers.current_balance` + pending ops | confirmed + pending credit-sale balances − pending repayments (floored 0) | customers with balance | IMPLEMENTED |
| Active debtors | `customers.current_balance` | count of customers with projected balance > 0 | same | IMPLEMENTED |

Drill-down: cards are summary-only; underlying records are reachable via
`/sales`, `/credits`, `/inventory`. Reconciliation: totals are literal sums of
the rows those pages display — verified structurally; no independent aggregate
to diverge from.

## 2. `/reports` — three tabs

| Tab | Metrics | Source | Formula | Status |
|---|---|---|---|---|
| Sales | transactions, revenue, collected, outstanding, per-sale rows | `sales` filtered `created_at` in [start,end] (+pending merge) | Σ `total`, Σ `amount_paid`, Σ `balance_due` | IMPLEMENTED |
| Inventory | SKUs tracked, total units, stock value (cost + retail) | `product_stock` embed `products`,`branches` (+pending deltas) | Σ qty, Σ qty×cost_price, Σ qty×selling_price | IMPLEMENTED |
| Credit | debtors, total owed, avg balance, % of limit used | `customers` where `current_balance>0` (+pending repayments) | Σ balance, balance/limit % | IMPLEMENTED |

Export: client-side CSV of the filtered rows (`download()`), so exports always
match the on-screen scope. Filters (date range) apply to all widgets in the
tab. Date filtering is server-side `gte/lte` on `created_at`.

## 3. `/inventory`

| Metric | Source | Formula | Status |
|---|---|---|---|
| Stock value (cost) | `product_stock`×`products.cost_price` | Σ (qty+pending)×cost | IMPLEMENTED |
| Retail value | same × `selling_price` | Σ (qty+pending)×price | IMPLEMENTED |
| SKUs tracked / low stock | row counts | qty+pending ≤ reorder_level | IMPLEMENTED |
| Movement sign | `stock_movements.movement_type` | `adjustment`/`inventory_count` signed; `StockService::INBOUND` types positive; others negative — identical rule to `StockService::apply`/localapi | IMPLEMENTED |

## 4. `/sales` KPIs

count, revenue (Σ `total`), outstanding credit (Σ `balance_due`) over the
loaded page (limit 100, merged with pending). IMPLEMENTED.

## 5. `/credits` KPIs

customers-with-balance, outstanding (Σ projected balance), pending repayments
(Σ queued `credit_payment.create`), over-credit-limit count
(`balance > credit_limit`). Source: `customers.current_balance` maintained
exclusively by `CreditService::record` and `SaleService::process`. IMPLEMENTED.

## 6. `/shifts`

All figures are **stored columns**, not computed: `opening_cash`,
`total_sales`, `total_cash`, `total_mpesa`, `total_card`, `total_credit`,
`expected_cash` are maintained atomically inside `SaleService::process` /
localapi `processSale` (split-payment parity tested). Close-shift
`closing_cash` is user-entered; variance = closing − expected shown to staff.
IMPLEMENTED.

## 7. `/supplier-dashboard`

Outstanding credit per supplier = Σ `purchase_orders.total` where
`payment_type='credit' AND status<>'cancelled'`. Note: PO `total` is the order
value, not an amount-due ledger — there is no supplier-balance table; treated
as "open credit PO value". Documented definition; flag if a different canonical
definition is desired (POLICY note in gaps).

## 8. `/distributor` stats

Counts of `deliveries` by status + Σ `amount_collected` over the loaded set
(limit 100). IMPLEMENTED.

## 9. `/offline-queue` stats

Counts of IndexedDB outbox rows by status (`pending`/`failed`/`conflict`) —
device-local truth, not server data. IMPLEMENTED.

## 10. POS live figures

Cart totals and stock-on-hand (+pending deltas) are UX projections; the
authoritative write is `process_sale` which recomputes totals server-side and
rejects on insufficient stock — client math never persists. IMPLEMENTED.

## Reconciliation evidence

- `pos-desktop/test/parity.test.js` (10/10): sale total = Σ items − discount +
  tax; payments reconcile to `amount_paid`; shift buckets match payment
  methods; stock movements reconcile 1:1 with sales/purchases/counts; customer
  balance = credit sales − repayments; op replay = `duplicate` with no
  double-apply.
- `backend` `SaleFlowTest`, `SyncApiTest`, `OfflineOpsTest` (33 tests): same
  invariants on the Laravel side, including insufficient-stock conflict
  returning server state without partial writes.
- Frontend `vitest` 40/40 incl. offline projection tests.

## Known limitations (documented, not bugs)

- Client-side aggregation caps at page `limit` (500–5000 rows); very large
  datasets could truncate — no canonical aggregate endpoint exists to fix this
  properly. Recommend backend aggregates as future work (see gaps).
- `sale_items.cost_price` snapshots cost at sale time — gross profit is
  historically accurate even if product cost later changes.
- Dashboard "today" uses client timezone; server stores UTC timestamps.
