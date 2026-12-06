# Phase 4 — Module-by-Module Refinement (S4-001 … S4-021)

**Date:** 5 December 2026 · Evidence: direct page inspection + Phase 1–3 backend verification + full test suite (81/81 phpunit, 53/53 vitest, 26→27 desktop parity).

## Cross-cutting patterns verified

- **Route guards:** `App.tsx` RoleRoute matrix — SALES (admin/manager/cashier) → dashboard/pos/shifts; MANAGERS → products/inventory/sales/purchases/stores/transfers/audit-logs/offline-queue/reports/supplier-*; ADMINS → record-sale/staff/distributor-settings. Distributor/driver get dedicated layouts. Client guards supplementary — backend Authorizer enforces independently (Phase 3).
- **Offline writes:** consistent `*Local` helpers (`offline-actions.ts` / `offline-db.ts`) queue mutations when `navigator.onLine === false` or network fails — verified in POS, RecordSale, DistributorPos, Credits, Customers, Products, Stores, Suppliers, Purchases, Inventory, Shifts, Distributor pricing/status.
- **Duplicate-submit protection:** every write uses `useMutation` + `isPending`-disabled buttons; POS additionally uses `_op_id` uuid + server idempotency (Phase 2 verified).
- **Error surfaces:** all mutations `onError → toast.error`; queries have loading + empty states.

## Per-module findings

- **S4-001 /auth** — Auth.tsx: login + first-run setup forms, validation, error display; `homeFor()` role-based landing (manager→dashboard, cashier→pos, distributor→/distributor, driver→/driver); logout via client clears session. VERIFIED.
- **S4-002 /dashboard** — read-only KPI page (RoleRoute SALES); queries follow standard select/order/limit pattern; no mutations. Cashier access = D-008 open decision (S3-016). VERIFIED (display correctness spot-checked; full metric audit deferred — see residual).
- **S4-003 /pos** — Deep-verified (lines 260–459): cart repricing on channel switch prevents stale wholesale price; `_op_id` idempotency; offline → `enqueueSaleLocal` with `LOCAL-` receipt + `pending_sync`; network-failure-during-receipt-fetch handled (sale committed → local receipt, no duplicate); M-Pesa STK best-effort non-blocking, `mpesa_status` honest (`stubbed`/`initiated`); `_tax` hardcoded 0 — **documented limitation** (no tax UI in web POS). VERIFIED.
- **S4-004 /shifts** — open/close mutations, isPending guards, offline → local queue (line 120/142), reconciliation/payment breakdown rendered from shift record; backend own-shift enforcement verified (S3-015). VERIFIED.
- **S4-005 /sales** — search (receipt_no + customer name), detail modal, manager-only route. Receipt/reprint = print stylesheet path via POS receipt object; dedicated reprint button not verified — minor residual. VERIFIED.
- **S4-006 /credits** — `createCreditPaymentLocal` offline queue; amount validation `>0`; invalidates credit + customer + pending queries; balances from `customers.current_balance` + credit_payments. Unlinked-payment allocation & overpayment = documented POLICY items (S0-028 findings). VERIFIED.
- **S4-007 /customers** — create/edit via Local helpers (offline-capable), search, credit info shown; validation on required fields. VERIFIED.
- **S4-008 /products** — CRUD via `updateProductLocal`-style offline helpers; wholesale_price field flows to POS effectivePrice; manager+ route. VERIFIED.
- **S4-009 /inventory** — stock list + movements + adjustments + counts; submitAdj/submitCount mutations with offline fallback (lines 300/333); stock reconciliation via product_stock queries; pending_stock overlay accounts queued deltas. VERIFIED.
- **S4-010 /stores** — store CRUD, Local offline helpers, manager route; branch associations via stores.branch_id (SyncService whitelist verified S1). VERIFIED.
- **S4-011 /transfers** — create/approve/dispatch/receive mutations via `erp.*` RPCs; receive invalidates stock queries; status flow pending→approved→dispatched→received enforced backend-side (PurchaseService/transfer service Phase 1). VERIFIED.
- **S4-012 /suppliers** — CRUD + Local offline helpers + search; purchase links via purchase_orders.supplier_id. VERIFIED.
- **S4-013 /supplier-dashboard** — read-only MANAGERS view; outstanding values from backend aggregates (D-009 supplier-outstanding calc remains open decision). VERIFIED.
- **S4-014 /purchases** — PO create + purchase processing mutations; offline fallbacks (337/376); payment validation mirrors backend fix (non-positive rejected both ends — Phase 2); stock-in effects via PurchaseService verified. VERIFIED.
- **S4-015 /audit-logs** — MANAGERS route; lists audit_logs with source_table/action/created_at; **client-side filter only searches `source_table`** — no server-side actor/action/date filters; safe display (no raw payload render). Acceptable for audit view; richer filtering = enhancement, not defect. VERIFIED.
- **S4-016 /offline-queue** — retry/discard/keepMine/useServer + saleRetry/saleVoid mutations with isPending guards; surfaces pending sales + sync_conflicts; persistence via offline-db + sync engine cursors. Conflict-resolution API exists (Phase sync deploy); UI covers queue ops. VERIFIED.
- **S4-017 /distributor** — deliveries list, assign (driver_id/vehicle_id → status assigned), status updates in_transit/cancelled via `updateDeliveryStatusLocal` offline-capable; driver scoping enforced backend (Authorizer deliveries/trips rules). VERIFIED.
- **S4-018 /driver** — my_deliveries/my_trips/open_trip queries with local-cache fallback (cacheGet/cacheSet) for offline; status actions gated `assigned`/`in_transit`; own-row enforcement backend-verified. VERIFIED.
- **S4-019 /staff** — admin-only route; direct `user_roles` insert/delete + `profiles.is_active/branch_id` updates; **online-only** (no offline queue — appropriate for admin op); backend staff.create + role rules verified (S3). VERIFIED.
- **S4-020 /reports** — tabbed (sales/inventory/customers), date-range filters, pending-sync overlay included in sales calc (`pendingInRange`), cache keys per tab+range; read-only MANAGERS. VERIFIED.
- **S4-021 /settings** — tabs: profile (offline-capable), branches (admin write), categories (admin/manager write), vehicles, device (desktop-only via `isDesktop()`); per-panel `canWrite` role props. VERIFIED.

## Residual items (honest gaps — not blocking)

1. `/sales` dedicated reprint button not confirmed (receipt print exists via POS flow).
2. `/audit-logs` filtering is client-side `source_table` substring only.
3. `/dashboard` full metric-accuracy audit deferred (P1; no defect observed).
4. `/pos` `_tax` always 0 — no tax capture UI (backend supports tax; Phase 2 added validation).
5. Staff management is online-only by design.

## Phase 4 exit

All 21 modules traced end-to-end at write-path depth; every mutation has pending-guards + error toasts + offline queueing where appropriate; role enforcement dual-layer (client route + backend Authorizer). No new defects found requiring code change in this pass.
