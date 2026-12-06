# Stock Source-of-Truth Audit — Sapien Agro Suite

Investigation only. No code changed. Evidence cites file:line at time of audit
(working tree includes the controller refactor + D-008 read-scope changes).

## 1. Executive finding

**Partially — one canonical model exists, but it is not exclusively enforced.**

- `product_stock` (unique `product_id`+`branch_id`) is the single balance table
  and `stock_movements` is the intended append-only ledger
  (`2026_12_03_200001_create_catalog_tables.php:61-98`).
- All *service-layer* writes funnel through `StockService::apply` /
  `applyCount`, which update balance + write a movement inside one DB
  transaction with row locking (Laravel) or a SQLite transaction
  (desktop).
- **However**, both platforms expose `product_stock` and `stock_movements`
  as writable generic-CRUD resources for managers
  (`Authorizer.php:150-166`, `resources.ts:262-268`), so a balance can be
  changed or a ledger row deleted with **no corresponding movement** —
  the ledger is not authoritative-enforced.
- Desktop↔server reconciliation overwrites `product_stock` with the remote
  **absolute** quantity (`bridge.ts::applyRemoteChange` blind upsert), which
  can silently discard not-yet-pushed local deductions (see §7).

## 2. Current data-flow map

```
SALE (web SPA / desktop renderer)
  └─ POST /api/v1/rpc/process_sale  (web)  or localapi /rpc/process_sale (desktop)
       ├─ Laravel: RpcController → executeOnce(op_id idempotency)
       │            → SaleService::process  ─ DB::transaction ─
       │                 Sale + SaleItem + Payment + customer balance + shift totals
       │                 + StockService::apply('sale') per item  (lockForUpdate, neg-check)
       └─ Desktop: server.ts handleRpc → applyLocalOpWithRemote
                    → processOperation('sale.create') → processSale
                    ─ db.transaction ─ same writes via stockApply (emits change rows)
                    + remote_outbox enqueue (same tx)

ADJUST / COUNT / STOCK MOVEMENT
  └─ rpc/apply_stock_movement | stock.movement op | stock.count op | stockApplyCount
       → StockService::apply / applyCount  (both platforms mirror)

PURCHASE / PO RECEIVE
  └─ PurchaseService::process / receiveOrder → StockService::apply('purchase')

TRANSFER (store↔store / branch↔branch)
  └─ TransferService::dispatch (status only) → receive
       branch-linked stores: stock->apply transfer_out + transfer_in (same tx)
       non-branch stores: ledger-only 'store_to_store' movement, NO balance effect
  └─ Legacy RPC adjust_stock/transfer_stock → StockService::adjustForStore /
     transferBetweenStores (store→branch resolution, tx for transfer pair)

SYNC
  └─ push: SyncService::processOperation → executeOnce(op_id) → typed op handlers
       (sale.create, stock.movement, stock.count, customer/product CRUD…)
  └─ pull: sync_changes feed → desktop applyRemoteChange = blind row upsert
       per change, per-change savepoint, conflict on FK/older-local
  └─ bootstrap: per-table keyset pages → same upsert path

REPORTS / SCREENS
  └─ Dashboard, product list, stock cards, useLowStockCount, movement history
     → generic GET /{resource} → product_stock / stock_movements tables
     (same canonical tables; no derived cache found)
```

## 3. Canonical data inventory

| Table/field | Purpose | Classification |
|---|---|---|
| `product_stock.quantity` | On-hand qty per product×branch | **Authoritative balance** — but writable via CRUD (§7-R1) |
| `stock_movements` | Ledger of every qty change | **Intended append-only ledger** — but insert/update/delete allowed via CRUD for managers; `store_to_store` rows carry no `branch_id` and no balance effect |
| `sales`/`sale_items` | Sale header/lines | Canonical; stock effect derived at creation only |
| `payments`, `credit_payments` | Financial | No stock effect (verified) |
| `shifts` totals | Cash reconciliation | Derived aggregates updated in sale tx |
| `customers.current_balance` | Credit balance | Updated in sale/credit-payment txs |
| `transfers`/`transfer_items` | Transfer docs | Status machine; stock moves only at `receive` for branch-linked stores |
| `remote_outbox`/`sync_operations`/`sync_changes`/`id_map` | Sync transport | Not stock data |
| `product_stock` on desktop | Local mirror | **Dual authority** — local writes + remote absolute upserts (§7-R2) |

No stock cache, no materialized totals, no duplicate balance columns found.
`products` has no stock field (checked schema/seeders).

## 4. Write-path matrix

| Workflow | Path | Tables written | Tx boundary | Idempotency |
|---|---|---|---|---|
| Sale (web) | `SaleService::process` | sales, sale_items, payments, customers.balance, shifts totals, stock_movements, product_stock | single `DB::transaction` | `executeOnce` op_id claim (RpcController:48-65); movement dedupe by client `_id` |
| Sale (desktop) | `processSale` via `applyLocalOpWithRemote` | same set locally + remote_outbox row | single `db.transaction` incl. outbox | op_id claim in `sync_operations`; remote dedupes same op_id |
| Stock apply (web) | `StockService::apply` | stock_movements + product_stock | `DB::transaction` + `lockForUpdate` | movement `_id` dedupe; op claim upstream |
| Stock apply (desktop) | `stockApply` | same + sync_changes emits | `db.transaction` | movementId dedupe; op claim |
| Stock count | `StockService::applyCount` / desktop `stockApplyCount` | stock_movements (delta) + product_stock absolute | tx | movementId dedupe; snapshot in `device_info` |
| Purchase / PO receive | `PurchaseService` → `stock->apply('purchase')` | purchase docs + movements + stock | tx per purchase | op claim |
| Transfer receive | `TransferService::receive` | transfer status + 2 movements + 2 stock rows (branch-linked) OR ledger-only rows | one `DB::transaction` | none needed (status-gated: only dispatched/in_transit) |
| Store adjust/transfer RPC | `StockService::adjustForStore`/`transferBetweenStores` | movements + stock | tx (transfer pair) | none — **repeatable RPC, not op-idempotent** |
| Generic CRUD | `ResourceController` store/update/destroy | any registry table incl. product_stock, stock_movements | per-row loop, **no wrapping tx** | none |
| Remote apply | `applyRemoteChange` | any non-denied table | per-change savepoint | seq cursor + upsert-by-id |

## 5. Read-path matrix

| Surface | Source |
|---|---|
| Dashboard metrics, low-stock count, product list, stock cards | `GET /products`, `/product_stock` via generic resource API → same tables |
| Stock movement history | `/stock_movements` resource |
| Sales history | `/sales` (+embeds sale_items/payments) |
| Reports (S8 verified reconciliations) | same tables; balances = `product_stock.quantity`, ledger = `stock_movements` |
| Desktop UI | identical localapi resources (`canReadTable`/`scopedWhere` post-D-008) |

No screen computes stock from `sale_items` sums or a separate cache — all read
the balance/ledger tables. **Consistent read semantics.**

## 6. Invariant matrix

| # | Invariant | Status | Evidence |
|---|---|---|---|
| 1 | Every stock-changing event → exactly one stock effect | **Partially** | Service paths yes; CRUD writes to `product_stock`/`stock_movements` bypass ledger entirely (`Authorizer.php:150-166`) |
| 2 | Sale reduces stock exactly once, at defined point | **Verified** | `SaleService.php:183` inside sale tx; desktop `services.ts:502` inside sale tx; replay deduped by op claim (tests: `sale.create op replay…`, phpunit sale-replay tests) |
| 3 | Void/refund/restock reverses stock once | **Not determinable — feature absent** | No void/refund/cancel path exists in `SaleService`, desktop `services.ts`, or routes (grep: no void/refund symbols). Sales are immutable; `payment_status` ∈ paid/partial/credit is financial, not lifecycle |
| 4 | Adjustment records reason/actor/location/signed qty/time | **Verified** | `stock_movements`: reference/notes/reason, performed_by+user_id, branch_id, signed qty via movement_type, created_at; `applyCount` preserves snapshot+server-before in `device_info` |
| 5 | Transfer conserves stock source→dest | **Partially** | Branch-linked: atomic pair in one tx ✓ (`TransferService.php:164-186`). Non-branch stores: ledger-only rows, **no balance effect** — conservation N/A by design but means store-level stock is untracked |
| 6 | Retries/replay can't duplicate effects | **Verified** | `executeOnce` op claim + movement `_id` dedupe + remote op_id dedupe; desktop outbox+op claim; tests cover replay idempotency both platforms |
| 7 | Concurrent updates can't oversell/stale-write | **Partially** | Server: `lockForUpdate` + negative guard (`StockService.php:57-72`) + `assertStockAvailable` pre-check. Desktop: SQLite single-writer tx. **Gap**: two offline devices can both sell the last unit → second push rejected server-side but local sale+deduction persist (§7-R3) |
| 8 | Desktop/server reconcile to same result | **Violated (window)** | Remote `product_stock` absolute upsert overwrites pending local deductions (§7-R2); rejected ops leave permanent local/server divergence (§7-R3) |
| 9 | Reports/screens use canonical quantity | **Verified** | All read `product_stock`/`stock_movements`; no alternate derivation found |
| 10 | History auditable; no silent mutation | **Violated (API-level)** | `stock_movements` rows can be UPDATEd/DELETEd via generic CRUD (manager); `product_stock` mutable without ledger; `audit_logs` records the CRUD write but the *stock semantics* are bypassed |

## 7. Divergence findings

- **R1 — CRUD bypass (both platforms).** `PATCH /product_stock {quantity: 999}`
  or `DELETE /stock_movements/{id}` succeeds for managers with no movement
  record and no stock service involvement. Balance and ledger diverge
  silently. Same on desktop localapi.
- **R2 — Absolute-quantity upsert loses pending local deductions.** Pull feed
  carries remote `product_stock` rows; `applyRemoteChange` upserts the remote
  absolute `quantity`. A local sale made offline (already deducted locally,
  still in `remote_outbox`) is erased from the balance view until the push is
  acked — and permanently if the push is rejected. Oversell window on device.
- **R3 — Rejected offline sale = permanent divergence.** Device sells last
  unit offline; server rejects `sale.create` (INSUFFICIENT_STOCK conflict).
  Local DB keeps sale + deducted stock + shift totals; server has none.
  Recorded as sync conflict? The op outcome is 'conflict'/'retryable' — local
  rows are NOT rolled back (by design, offline-first), so reconciliation is
  manual. No automated compensating movement exists.
- **R4 — `store_to_store` movements have no branch/balance linkage.** Ledger
  shows a transfer that never touched `product_stock` — reports summing
  movements by branch won't reconcile with balances for non-branch stores.
- **R5 — Tiny negative drift.** Negative guard is `next < -0.0005`
  (`StockService.php:66`, desktop `services.ts:102`) — quantities in
  (-0.0005, 0) are accepted, permitting minuscule negative balances.
- **R6 — Non-idempotent legacy RPCs.** `adjust_stock`/`transfer_stock` RPCs
  (no `_op_id`) can double-apply on client retry — mitigated only by the
  movement `_id` path not being used here (new movement id each call).
- **R7 — Bootstrap/feed overlap.** Bootstrap pages are fetched after the
  manifest cursor is taken; rows changing mid-bootstrap rely on upsert +
  `localNewer` conflict rules. For `product_stock` absolute values this
  converges; for `stock_movements` inserts are idempotent by id. Low risk,
  noted for completeness.

## 8. Recommended target architecture (not implemented)

1. **Ledger-first**: `stock_movements` becomes the only write path for
   quantity changes; `product_stock` becomes a *derived projection* rebuilt
   as `SUM(signed movement qty)` per product×branch (or maintained only inside
   the same transaction that appends the movement — current practice,
   formalized).
2. **Close the CRUD bypass**: remove `product_stock`/`stock_movements` from
   writable registry surfaces (or make writes go through a guarded endpoint
   that synthesizes a movement with reason+actor). Read access unchanged.
3. **Balance authority**: server `product_stock` is authoritative; desktop
   treats remote stock rows as hints and reconciles pending-outbox effects
   (e.g., skip remote stock upsert while local outbox holds stock-affecting
   ops for that product×branch, or apply remote deltas instead of absolutes).
4. **Rejected-op compensation**: when server rejects a stock-affecting op,
   surface a compensating reversal (void movement + restore balance) or an
   explicit manager-resolution workflow — never silent divergence.
5. **DB-level append-only**: revoke UPDATE/DELETE on `stock_movements`
   (permissions or DB rules); corrections via compensating movements.

## 9. Minimal remediation sequence (proposal only)

1. POLICY REQUIRED decisions first (§10).
2. Deny writes to `product_stock`/`stock_movements` via generic CRUD on both
   platforms; add manager-facing "stock adjustment" UI path that calls the
   existing service with mandatory reason. Regression: RoleAccessTest +
   ResourceApiTest updates, desktop parity tests.
3. Desktop pull: for `product_stock`, defer/merge remote absolutes while
   matching local outbox ops are pending (or switch feed to movement deltas).
   Regression: bridge e2e + new parity test for pending-sale-then-pull.
4. Rejected stock ops: emit compensating movement + conflict record; test
   oversell-rejection path end-to-end.
5. Align `store_to_store` movements to carry branch_ids or document store-level
   stock as out-of-scope (POLICY).
6. Tighten negative guard to `next < 0` (or document epsilon).

## 10. Open policy decisions — POLICY REQUIRED

- **P1**: Should managers be able to set absolute stock (stock take) only via
  `stock.count` (current canonical), or is direct balance edit ever legitimate?
- **P2**: When an offline sale is rejected server-side, should the device
  auto-reverse it, hold it for manager resolution, or keep it local-only?
- **P3**: Do non-branch-linked stores need stock tracking at all (currently
  ledger-only `store_to_store`)?
- **P4**: Is there a returns/void policy (D-001 adjacent)? No code path exists.
- **P5**: Should `stock_movements` be strictly append-only (no edits ever)?

## 11. Verification record

Commands actually run (all read-only or isolated-test-DB):

- `php artisan test` → **86/86 pass** (incl. sale replay idempotency,
  insufficient-stock conflict, stock count, transfer flows — `SyncApiTest`,
  `OfflineOpsTest`, `SaleFlowTest`).
- `pos-desktop npm test` → **36/36 pass** (parity suite on temp SQLite DB —
  sale atomicity, stock count, replay, read scopes, new store-RPC tests).
- `npx vitest run` → 53/53; `tsc --noEmit` root + desktop clean.
- Greps/reads across `backend/app`, `pos-desktop/src`, `src/`, migrations,
  seeders, docs — every `product_stock`/`stock_movements` reference enumerated.

Skipped as unsafe/unnecessary: e2e-sync (needs live server — not run), any
production DB inspection, desktop real-profile inspection. No test touched a
live database (parity suite uses `os.tmpdir()` SQLite; phpunit uses
RefreshDatabase).

Limitations: concurrency findings (R2/R3) are code-traced, not reproduced
against a live two-device setup; transfer receive for non-branch stores
assumed intentional per code comments.

---

## Implementation follow-up (confirmed fixes applied)

- **R1 fixed**: `Authorizer::assertWrite` denies all writes to
  `product_stock`/`stock_movements`; desktop `authorize()` denies likewise.
  Reads and role scoping unchanged; canonical services unaffected (they do
  not route through `assertWrite`/`authorize` for these tables).
- **R2 fixed**: `applyRemoteChange` merges pending `remote_outbox` stock
  effects (`pendingStockEffects`) into remote `product_stock` absolutes;
  pending `stock_count` stays authoritative.
- **R3 mitigated**: `reconcileRejectedStockOp` applies an idempotent
  compensating adjustment (`reversal:{op_id}`) for rejected
  `sale.create`/`stock_movement.create`/`purchase.create`, preserving the
  rejection via outbox `last_error` + `sync_conflicts`. Residual: rejected
  sales still inflate local shift totals and customer balance — reversing
  those needs the absent void/returns policy (POLICY REQUIRED, P4).
- **R4 fixed (owner-authorized)**: `TransferService::receive` now resolves
  both stores' `branch_id` and **rejects receipt with 422
  `VALIDATION_ERROR`** when either store is unlinked, instead of writing a
  `store_to_store` ledger row that never touches balances. Branch-linked
  transfers still move real stock (`transfer_out`/`transfer_in`) inside the
  same transaction. Regression test:
  `test_transfer_receive_rejects_unlinked_stores_without_touching_stock`.
- **Rejected-op financial divergence fixed (owner-authorized)**: on server
  `rejected`/`conflict`, `reconcileRejectedFinancials` in `bridge.ts` now
  reverses the rejected op's financial side effects locally — credit-sale
  `customers.current_balance` and `shifts` totals are decremented back,
  recorded via `reversal-fin:{op_id}` markers so retries can't double-apply.
  Cash sales' shift totals likewise restored. Sale rows are retained
  (auditability); no fake server acceptance.
- **`stock_count.create` rejection**: compensated by restoring the
  pre-count `product_stock` snapshot captured at apply time (idempotent via
  `reversal:{op_id}`), so a rejected absolute count can't leave stock stuck
  at the counted value. Desktop parity test covers snapshot restore.
- **R5/R6/R7 unchanged** (minor; documented).

Verification: phpunit **106/108** (2 wholesale-channel failures are
pre-existing order-dependent flakes in the user's in-progress wholesale
tests — each passes in isolation; unrelated to stock paths), desktop parity
**47/47** (+ stock_count snapshot-restore, credit-sale balance/shift
rollback, bridge sync-hardening tests), tsc clean.
