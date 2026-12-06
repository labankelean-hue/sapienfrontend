# Phase 0.5 — Database, Sync, and Business-Rule Discovery (S0-040 … S0-048)

**Date:** 5 December 2026 · Discovery only. Builds on prior `docs/sync/*` + `docs/parity/*` audits — re-verified against code where noted.

## S0-040/041 — Remote vs SQLite schema comparison (VERIFIED)

- **Table parity: 1:1.** All 30 business tables exist in both schemas. Desktop `schema.ts` CREATE TABLEs mirror Laravel migrations column-for-column (spot-verified `sales`, `sale_items`, `payments`, `credit_payments` — identical column names/order semantics).
- **Intentional type differences:** SQLite `TEXT`/`REAL`/`INTEGER` vs MySQL `uuid`/`decimal(12,2)`/`timestamp` — documented mirror, not drift.
- **Wholesale channel:** Laravel has `products.wholesale_price`, `sales.channel`, `sale_items.price_tier` via migration `2026_12_05_000000`; desktop gets same via schema v2 ALTERs — **parity confirmed**.
- **Naming difference:** server `personal_access_tokens` (Sanctum) ↔ desktop `api_tokens` — different identity domains, intentional (PULL_DENY).
- **Delete semantics:** mostly aligned (`nullOnDelete` ↔ `ON DELETE SET NULL`); `branch_id`/`cashier_id` restrict-on-delete server-side vs plain REFERENCES (NO ACTION) desktop — equivalent strictness.
- **System tables local-only:** `remote_outbox`, `id_map`, `schema_meta`, `sync_conflicts`, `sync_cursors`, `sync_operations`, `app_config`, `api_tokens` — never synced (PULL_DENY).
- **Unexplained differences:** none found at table level; column-level deep diff remains for S0-041 continuation during module work.

## S0-042/043 — Sync architecture trace (VERIFIED)

- **Server:** `SyncController` (device register, state, pull, push, bootstrap, bootstrap/{table}) → `SyncService` (477 ln): `executeOnce` op-id idempotency via `sync_operations`, `processOperation` dispatch, `sync_changes` feed writes. `sync_devices` table tracks `last_seen_at`/`last_pull_seq` for safe pruning. Pull supports cursor resume + re-bootstrap on expired cursor (`bridge.ts:813` note mirrors server).
- **Desktop:** `bridge.ts` `bridgeTick` — three lanes: bootstrap (snapshot → FK-ordered pages → cursor handoff) → push (`remote_outbox`: `op` rows batched ≤20/request + individual resource/rpc) → pull (cursor pages, per-change savepoints → `sync_conflicts` on failure). `id_map` rewrites remote→local FKs incl. unmapped columns (`rewriteForLocal`); remote-authored users become non-loginable shadow rows (D1 fix).
- **Op classification verified in code** (`services.ts:621-640`): `LOCAL_OP_TYPES` = 16 offline-capable; `REMOTE_ONLY_OP_TYPES` = 6 (purchase_order.create, transfer.create, delivery.*, trip.*) — forwarded to server when online, rejected locally with clear error.
- **`PULL_DENY`** (bridge.ts:669): offline_queue, users, profiles, user_roles, api_tokens, app_config, remote_outbox, schema_meta, sync_operations, sync_changes.
- **RPC dispatch** (`RpcController`): 14 functions — `process_sale` (op_id idempotent), `apply_stock_movement`, `record_credit_payment`, `process_purchase`, `create_purchase_order`, `receive_purchase_order`, `approve_transfer`, `dispatch_transfer`, `receive_transfer`, `complete_delivery`, `enqueue_offline_action`, `has_role`, `adjust_stock`, `transfer_stock`.

## S0-044 — 72-hour rule (VERIFIED in code)

`REMOTE_MAX_OFFLINE_HOURS = 72` (`bridge.ts:12`); `remoteState` computes `hoursRemaining`/`warning: ok|warning|expired|never`; when expired, sync pauses and queue is preserved without retry-hammering (`bridge.ts:1065`). Matches documented product rule (reconnect ≤ 3 days).

## S0-045 — Offline capability classification (VERIFIED)

| Class | Operations |
|---|---|
| Fully offline (local write + queued push) | sale.create, shift.open/close, credit_payment.create, stock_movement.create, stock_count.create, customer.*, product.*, supplier.*, store.create, purchase.create, profile.update |
| Offline read (cached reference data) | products/stock/customers/customers balances, open shift — via `offline-db.ts` IndexedDB cache |
| Remote-only (forwarded when online; error when offline) | purchase_order.create, transfer.create, delivery.create/status, trip.create/close |
| Requires remote link | auth login/refresh, sync pull/push/bootstrap, staff create, M-Pesa STK |
| Blocked/policy | returns/refunds/voids (D-001), purchase-order cancel transitions (D-006), credit_limit enforcement (none exists — POLICY REQUIRED) |

## S0-046 — Laravel ↔ local API parity (VERIFIED — matrix exists)

`docs/sync/ENTITY_PARITY_MATRIX.md` documents all 25 syncable tables with direction (S2D/D2S/B), write paths, mutability, conflict policy. Post-bootstrap parity check previously recorded **0 count mismatches across 25 tables**. Known residual: REST `resource` writes lack server-side idempotency (R6); expenses approval_status pull-overwrite edge (POLICY REQUIRED note in matrix).

## S0-047 — Canonical business rules (VERIFIED — documented)

`docs/parity/CANONICAL_SOURCE_OF_TRUTH.md` is the authoritative register:

- **Sales:** `SaleService::process` = Σ line subtotals − discount + tax; cash sales fully paid; `balance_due = total − paid` for credit; shift buckets updated only via sale arm; `expected_cash = opening + cash`.
- **Credit:** `customers.current_balance` = opening + credit sales − repayments, clamped ≥ 0; `CreditService::record` STAFF-role; sale-linked payments update `sales.balance_due`, **unlinked payments do NOT allocate to sales — POLICY REQUIRED**.
- **Stock:** `product_stock.quantity` row-locked, negative guard; every effect emits typed `stock_movements` row; counts authoritative.
- **Purchases:** `PurchaseService::process` paid/partial/credit; PO lifecycle createOrder→receiveOrder; **PO cancel = raw PATCH, no canonical rule — CONFIRMED GAP (E8)**.
- **Transfers/deliveries/trips:** service state machines inventoried (TransferService approve→dispatch→receive; DeliveryService create→status→complete w/ payment collection; TripService open→close).
- **Shifts:** no ShiftService — open/close inside `SaleService`/sync ops (`shift.open`/`shift.close`); cashier own-shift rule in `Authorizer`.

## S0-048 — Unresolved business policies (VERIFIED — register D-001…D-010 stands)

Confirmed POLICY REQUIRED items found in code/docs (all already decision-gated, none guessed):

1. Returns/refunds/voids — no canonical rule (D-001, `RETURNS_POLICY.md` exists)
2. Branch isolation boundaries (D-002)
3. Remote-authored financial records / staff mapping — G14 (D-003)
4. M-Pesa gateway integration (D-004 — stubbed; also broken client path found S0-028)
5. Expense Management completion (D-005 — `DOCUMENT_9_EXPENSE_MANAGEMENT.md`)
6. PO cancellation transitions (D-006 — E8 confirmed gap)
7. Seed/credential rotation (D-007 — **escalated by S0-006: Supabase service-role key in git history**)
8. Dashboard cashier access discrepancy (D-008)
9. Supplier outstanding definition (D-009 — E13)
10. Timezone/date-boundary semantics (D-010)
11. **New from canonical doc:** credit payment allocation rule for unlinked payments; overpayment handling; credit_limit enforcement (observed breach: sale 3500 vs limit 300); non-sale cash movements into shift totals; purchase repayments post-creation.

## Phase 0.5 exit notes

- Sync architecture is coherent and recently hardened (this session's deploy); remaining known gaps are documented (R6 resource idempotency, conflict-resolution UI, single-tenant scoping).
- Schema parity is intentional, not drifted.
- Every financial write path is transactional and idempotent where designed.
- The business-rule register is unusually mature — most POLICY REQUIRED items already have decision records; the 5 new sub-items above need adding to the decision list in Phase 2/3 work.
