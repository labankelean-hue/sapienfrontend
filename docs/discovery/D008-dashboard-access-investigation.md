# D-008 — Cashier Dashboard Access: Investigation Findings

**Date:** 6 December 2026 · Read-only investigation complete. No code changed.

## 1. Current state — who can reach `/dashboard`

| Layer | Cashier access today | Evidence |
|---|---|---|
| Sidebar nav | **Hidden** — Dashboard item `roles: ["admin","super_admin","manager"]` | `AppShell.tsx:29` |
| Route guard | **ALLOWED** — `RoleRoute roles={SALES}` includes `cashier` | `App.tsx:42,75` |
| Deny behaviour | `RoleRoute` failure → `Navigate to={homeFor(roles)}` → cashier lands `/pos` (mechanism already exists) | `App.tsx:53-57` |
| Laravel API read | **ALL tables readable** except `audit_logs` — `canRead()` default `true`; `applyReadScope` only limits profiles/user_roles/offline_queue | `Authorizer.php:20-54` |
| Desktop localapi | **Identical** — `canReadTable`/`scopedWhere` mirror the same gaps | `resources.ts:307-325` |

**Verdict: accidental, not intentional.** The sidebar deliberately hides Dashboard from cashiers; the route guard reuses the broad `SALES` group (needed for `/pos` + `/shifts`) and swept cashier in. Backend read-openness is legacy of the "port of Supabase RLS" design where reads were broadly allowed.

## 2. What `/dashboard` exposes (all-store, all-cashier)

Today's sales total, transaction count, average basket, **gross profit**, 7-day trend, top products, **stock value at cost**, low-stock count, **pending credits**, **active debtors** — aggregates across every cashier/branch, plus underlying `sales`, `sale_items`, `product_stock`, `customers` rows.

## 3. Related gaps found (same root cause)

- **`/credits` and `/customers` routes have NO `RoleRoute`** (`App.tsx:82-83`) — any authenticated role (cashier, distributor, driver) can open them. Credits page lists **all** customers' balances + **all** credit payments.
- **API read scope gaps beyond dashboard:** cashier (and distributor/driver) can `GET` `sales`, `sale_items`, `payments`, `credit_payments`, `shifts` (ALL shifts — no `cashier_id` scoping exists), `stock_movements`, `purchases`, `suppliers`, `stores`, `transfers`, `vehicles`, `expenses` directly. Row ownership exists (`sales.cashier_id`, `shifts.cashier_id`, `deliveries.driver_id`, `trips.driver_id`) but is only enforced on **writes**, not reads.
- **Desktop parity:** identical gaps in `localapi` — a cashier on desktop can read the same tables offline.

## 4. What a cashier legitimately needs (verified from POS/Shifts/Credits code)

| Data | Needed for | Tables |
|---|---|---|
| Product catalogue + stock levels | POS product grid, out-of-stock disable | `products`, `product_categories`, `product_stock` |
| Customer name/balance/credit_limit | Credit sales, walk-in creation, repayment collection | `customers`, `credit_payments` (read+insert) |
| Own shift | Open/close, sale attribution | `shifts` (own only) |
| Own sale receipts | Post-sale receipt fetch | `sales` + embedded items/payments (own only) |
| Branch list | Shift open branch picker | `branches` |
| Write ops | Sale, credit payment, shift, customer create | via `process_sale`/ops — already role-checked |

Cashier does **NOT** need: other cashiers' sales, aggregate dashboards, stock movement history, purchases/suppliers, transfers, expenses, audit data, reports.

## 5. Proposed role-access matrix (for owner approval)

| Surface | admin / super_admin | manager | cashier | distributor | driver |
|---|---|---|---|---|---|
| `/dashboard` | ✓ | ✓ | **✗ → redirect /pos** | ✗ | ✗ |
| `/pos`, `/distributor-pos` terminal | ✓ | ✓ | ✓ | ✓ (existing) | — |
| `/shifts` | ✓ | ✓ | ✓ own | — | — |
| `/sales` history | ✓ | ✓ | ✗ | — | — |
| `/credits` (repayments) | ✓ | ✓ | ✓ (cashier task) | — | — |
| `/customers` | ✓ | ✓ | ✓ | — | — |
| `/reports`, `/audit-logs`, `/offline-queue`, `/staff`, `/settings`, inventory/purchases/transfers/stores/suppliers pages | ✓ (per existing) | ✓ (per existing) | ✗ | ✗ | ✗ |
| API read: `sales`/`sale_items`/`payments` | all | all | **own (`cashier_id`)** | ✗ | ✗ |
| API read: `shifts` | all | all | **own (`cashier_id`)** | ✗ | ✗ |
| API read: `deliveries`/`trips` | all | all | own-allowed (existing write rules) | manage (existing) | **own (`driver_id`)** |
| API read: `stock_movements`, `purchases*`, `suppliers`, `stores`, `transfers*`, `expenses*`, `vehicles`(non-embed) | all | all | **✗** | ✗ | ✗ |
| API read: `products`, `product_categories`, `product_stock`, `customers`, `branches` | all | all | ✓ (POS requirement) | ✓ | ✗ |
| `audit_logs` | manager+ | manager+ | ✗ | ✗ | ✗ (unchanged) |

**Implementation shape (minimal, no new architecture):**
1. `App.tsx`: `/dashboard` → `RoleRoute roles={MANAGERS}`; add missing guards to `/credits`+`/customers` (roles = SALES, matching nav intent).
2. `Authorizer::canRead` + `applyReadScope` (Laravel) and `canReadTable`/`scopedWhere` (desktop): deny/scoped reads per matrix above. POS receipt embeds keep working (embeds resolve inside the parent `sales` read, not via separate table reads).
3. Preserve all existing write rules + own-row shift/delivery/trip logic untouched.
4. Tests: cashier denied `/dashboard` data + scoped API reads; cashier POS flows still pass; manager/admin unchanged; desktop parity test added.

## 6. Owner decision required

Approve the matrix above (or adjust), specifically:
- **A.** Cashiers lose `/dashboard` (redirect to `/pos`) — recommended.
- **B.** API read restrictions for cashier/distributor/driver on financial/stock-history tables — recommended (this is the part that actually protects data; UI-only fix leaves direct-API access open).
- **C.** `/credits` stays open to cashier (they record repayments) — confirm.
- **D.** Scope cashier `sales`/`shifts` reads to own records vs deny entirely — recommend **own records** (receipt reprints, own shift history remain possible).
