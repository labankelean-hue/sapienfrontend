# Electron POS — Parity Audit (Phase 1)

Scope: every route, page action, metric, and business workflow in the React SPA
(`src/`) as run inside the Electron shell (`pos-desktop/`), against the canonical
Laravel business logic (`backend/app/Services/*`).

Architecture recap (verified in code):

- Renderer (`src/`) talks to `API_BASE`. In Electron `API_BASE =
  window.location.origin + /api/v1` → the embedded localapi (better-sqlite3).
  In browser dev it is the Laravel API directly.
- localapi implements: auth, resources (generic table CRUD with role guards),
  `/rpc/*` for `process_sale`, `apply_stock_movement`, `adjust_stock`,
  `transfer_stock`, `record_credit_payment`, `has_role`,
  `enqueue_offline_action`, `POST /staff`, `/sync/pull`, `/sync/push`,
  `/desktop/*` link endpoints.
- All other RPCs (`receive_purchase_order`, `approve/dispatch/receive_transfer`,
  `complete_delivery`, `process_purchase`, …) are forwarded to the linked remote
  Laravel server via `remote_outbox`, or fail `503 ONLINE_REQUIRED` when unlinked.
- Renderer offline ops live in IndexedDB outbox (`src/lib/offline-actions.ts`)
  and are pushed to localapi `/sync/push`. localapi splits them:
  - `LOCAL_OP_TYPES` → applied to local SQLite via `processOperation`
    (idempotent via `sync_operations.op_id`).
  - `REMOTE_ONLY_OP_TYPES` → `purchase_order.create`, `transfer.create`,
    `delivery.create`, `delivery.status`, `trip.create`, `trip.close` → forwarded
    to remote Laravel (queued in `remote_outbox` until linked).
- Bridge (`pos-desktop/src/localapi/bridge.ts`) drains `remote_outbox` and pulls
  remote `sync_changes` when `linked && warning != 'expired'` (72 h max offline).

## 1. Route / page inventory

All routes from `src/app/App.tsx` (react-router-dom, role-guarded):

| Route | Page | Nav roles | Guard |
|---|---|---|---|
| /auth | Auth (login, setup admin) | public | – |
| /dashboard | Dashboard | admin, super_admin, manager | role |
| /pos | POS terminal | admin, super_admin, manager, cashier | role |
| /shifts | Shifts | admin, super_admin, manager, cashier | role |
| /sales | Sales history | admin, super_admin, manager | role |
| /credits | Credit management | all authenticated | – |
| /customers | Customers | all authenticated | – |
| /products | Products | admin, super_admin, manager | role |
| /inventory | Inventory (stock + movements) | admin, super_admin, manager | role |
| /stores | Stores | admin, super_admin, manager | role |
| /transfers | Transfers | admin, super_admin, manager | role |
| /suppliers | Suppliers | admin, super_admin, manager | role |
| /supplier-dashboard | Supplier dashboard | admin, super_admin, manager | role |
| /purchases | Purchases (POs) | admin, super_admin, manager | role |
| /audit-logs | Audit logs | admin, super_admin, manager | role |
| /offline-queue | Offline queue / conflicts | admin, super_admin, manager | role |
| /distributor | Distributor deliveries | admin, super_admin, distributor | role |
| /driver | Driver deliveries/trips | admin, super_admin, driver | role |
| /staff | Staff & roles | admin, super_admin | role |
| /reports | Reports (sales/inventory/credit tabs) | admin, super_admin, manager | role |
| /settings | Settings | admin, super_admin | role |

Hidden-but-reachable: `/auth` (post-login redirect target), any route renders
inside AppShell only when authenticated; role guard redirects unauthorized users.

## 2. Traceability matrix (action → handler → API → DB)

| Page | Action | Frontend handler | Transport | Canonical service | Records written |
|---|---|---|---|---|---|
| POS | Complete sale | `processSale` rpc via `supabase.rpc` / `enqueueSaleLocal` op `sale.create` | localapi `process_sale`/`processOperation` → local SQLite; **not forwarded to remote** | SaleService::process | sales, sale_items, payments, stock_movements, product_stock, customers.current_balance, shifts totals |
| POS | Suspended carts | local state (IndexedDB/localStorage) | – | – | none (cart recovery) |
| Sales | List/detail/reprint | `supabase.from('sales'…)` reads + mergePendingRecords | localapi resource read | – | – |
| Sales | Return/void | (see Sales.tsx — sale status updates) | resource PATCH / rpc | SaleService has no void RPC; status edit only | sales.status |
| Shifts | Open/close | `openShiftLocal`/`closeShiftLocal` ops `shift.open/close` | localapi LOCAL op | Shift open/close in SyncService | shifts row |
| Credits | Record repayment | `createCreditPaymentLocal` op `credit_payment.create` | localapi `creditRecord` / LOCAL op | CreditService::record | credit_payments, customers.current_balance, sales.amount_paid/balance_due/payment_status |
| Customers | CRUD | `create/update/deleteCustomerLocal` ops | localapi LOCAL ops | SyncService customer.* | customers |
| Products | Create/edit | `create/updateProductLocal` ops | localapi LOCAL ops | SyncService product.* | products |
| Products | Delete | `supabase.from('products').delete()` | localapi resource DELETE + remote forward | ResourceController::destroy | products (hard delete) |
| Inventory | Adjustment | `createStockMovementLocal` op `stock_movement.create` | localapi `stockApply` / LOCAL op | StockService::apply | stock_movements, product_stock |
| Inventory | Physical count | `createStockCountLocal` op `stock_count.create` | localapi `stockApplyCount` | StockService::inventory_count | stock_movements(type=inventory_count), product_stock |
| Transfers | Create draft | `createTransferLocal` op `transfer.create` | REMOTE_ONLY → remote TransferService::create | transfers, transfer_items |
| Transfers | Approve/Dispatch/Receive | `erp.approveTransfer/dispatchTransfer/receiveTransfer` rpc | remote-only RPC (503 unlinked) | TransferService | transfer status + stock movements both branches |
| Stores | Create | `createStoreLocal` op `store.create` | REMOTE_ONLY | SyncService createStore | stores |
| Purchases | Create PO | `createPurchaseOrderLocal` op `purchase_order.create` | REMOTE_ONLY → PurchaseService::createOrder | purchase_orders, purchase_order_items |
| Purchases | Receive PO | `supabase.rpc('receive_purchase_order')` | remote-only RPC | PurchaseService::receiveOrder | purchase status, purchase_items received qty, stock_movements(purchase), product_stock |
| Purchases | Cancel PO | `supabase.from('purchase_orders').update(status)` | resource PATCH + remote forward | none canonical (raw update) | purchase_orders.status |
| Suppliers | CRUD | create/update ops LOCAL; delete = resource DELETE | mixed | SyncService supplier.* / ResourceController | suppliers |
| Supplier Dashboard | Read POs/suppliers | resource reads | localapi | – | – |
| Staff | Create staff | `createStaff` server fn → `POST {apiBaseUrl()}/staff` | **server-fn fetch; in Electron hits 127.0.0.1:8000, not localapi** | StaffService / localapi staffCreate | users, profiles, user_roles |
| Staff | Toggle role / active / branch | resource writes on user_roles/profiles | localapi resource write + remote forward (only when linked at write time) | Authorizer | user_roles, profiles |
| Settings | Profile update | `updateProfileLocal` op `profile.update` | LOCAL op | SyncService updateProfile | profiles |
| Settings | Branches/Categories/Vehicles CRUD | resource insert/update/delete | localapi + remote forward when linked | ResourceController | branches, product_categories, vehicles |
| Settings | Link/unlink remote, sync-now | `fetch(${API_BASE}/desktop/*)` | localapi bridge | – | app_config, remote_outbox |
| AuditLogs | Read | resource read audit_logs | localapi (MANAGERS only) | – | – |
| OfflineQueue | Retry/discard/conflict resolve | sync-engine helpers | IndexedDB outbox + localapi | – | offline ops state |
| Distributor | Create delivery | `createDeliveryLocal` op `delivery.create` | REMOTE_ONLY | DeliveryService::create | deliveries |
| Distributor | Assign driver/vehicle | resource PATCH deliveries | localapi + remote forward | – | deliveries |
| Distributor | Status changes | `updateDeliveryStatusLocal` op `delivery.status` | REMOTE_ONLY | DeliveryService::updateStatus | deliveries.status |
| Driver | Open/close trip | `openTripLocal`/`closeTripLocal` ops | REMOTE_ONLY | TripService | trips |
| Driver | Dispatch/complete delivery | `updateDeliveryStatusLocal`; `rpc complete_delivery` | REMOTE_ONLY / remote RPC | DeliveryService | deliveries.status, payments? |
| Reports | 3 tabs read-only | resource reads + client aggregation | localapi | – | – |
| Dashboard | Stats client-side | resource reads + pending deltas | localapi | – | – |

## 3. Metric dictionary (displayed figures)

| Metric | Where | Formula / source | Offline behavior |
|---|---|---|---|
| Today's sales total | Dashboard, POS | Σ sales.total where status completed, today (client TZ) | includes pending local ops via mergePendingRecords |
| Sales count / avg sale | Dashboard, Reports | count & mean of completed sales in range | same |
| Revenue / net sales | Reports sales tab | Σ sale totals minus returns/voids per status filter | cached + pending merged |
| COGS / gross profit / margin | Reports | canonical: Σ(qty × cost_price at sale time); **verify per-row cost capture** — see gaps | limited offline |
| Outstanding credit | Credits page, Dashboard | Σ customers.current_balance > 0, minus pending credit_payment ops | projected locally |
| Stock value (cost) | Inventory | Σ (qty + pendingDelta) × products.cost_price | live local |
| Retail value | Inventory | Σ qty × selling_price | live local |
| Low stock count | Inventory, Dashboard | rows where effective qty ≤ reorder_level | live local |
| Shift totals (cash/mpesa/card/credit/sales/expected) | Shifts, POS | maintained by processSale per payment method | local shifts row |
| Pending ops/conflicts | Dashboard badge, OfflineQueue | outbox counts by status | live |
| Purchase totals | Purchases/SupplierDashboard | PO totals from purchase_orders/items | remote-confirmed only |

## 4. Online / offline capability matrix

Legend: ✅ full offline · 🟡 read-only cached · 🔁 write queued for sync · 🌐 requires remote link · ⛔ blocked/missing

| Feature | Desktop unlinked | Desktop linked | Notes |
|---|---|---|---|
| POS cash/mpesa/card sale | 🔁 local sale + queued op | 🔁 | LOCAL op — **never forwarded to remote (G1)** |
| Credit sale + balance | 🔁 | 🔁 | same G1 |
| Credit repayment | 🔁 | 🔁 | G1 |
| Shift open/close | 🔁 | 🔁 | G1 |
| Customer/Supplier/Store/Product create-edit | 🔁 | 🔁 | ops LOCAL — G1; store.create is REMOTE_ONLY 🌐 |
| Product/Supplier delete | 🔁 local only | 🌐 forward at write time | G2 |
| Stock adjustment / count | 🔁 | 🔁 | G1 |
| PO create | 🌐 queued remote | 🌐 | REMOTE_ONLY — works queued, needs link to complete |
| PO receive | 🌐 | 🌐 | remote RPC only — no offline path |
| Transfer create | 🌐 queued | 🌐 | REMOTE_ONLY |
| Transfer approve/dispatch/receive | 🌐 | 🌐 | remote RPC only |
| Delivery create/status, trips | 🌐 queued | 🌐 | REMOTE_ONLY |
| complete_delivery | 🌐 | 🌐 | remote RPC only |
| Staff create | 🌐 (broken in Electron — G3) | 🌐 | server-fn hits wrong base URL |
| Staff role/active/branch edits | 🔁 local, **not queued when unlinked** | 🌐 forward | G2 |
| Settings branches/categories/vehicles | 🔁 local, not queued | 🌐 forward | G2 |
| Reports/Dashboard reads | 🟡 cached+pending | ✅ | – |
| Audit logs | 🟡 local audit only | ✅ | remote audit not pulled (PULL_DENY) |

## 5. Gap register (severity-ordered)

- **G1 (Critical) — FIXED.** LOCAL_OP_TYPES were applied locally but never
  enqueued to `remote_outbox` when unlinked (forwarding existed but was gated on
  `isLinked` at push time). Now every accepted/duplicate LOCAL op is queued in
  `remote_outbox` (deduped by `op_id`) and drains when the bridge links; the
  remote `SyncService` already supports every LOCAL op type with `op_id`
  idempotency. Evidence: `pos-desktop/src/localapi/server.ts` /sync/push.
  Residual: ops applied before this fix are not backfilled.
- **G2 (High) — FIXED.** `maybeForwardResource` now always enqueues resource
  writes (POST/PATCH/DELETE) instead of dropping them when unlinked, so Staff
  role/branch/active edits, Settings CRUD, and Product/Supplier deletes sync
  after linking.
- **G3 (High) — FIXED (transport).** `Staff.tsx` no longer uses the
  `createStaff` server fn (which resolved `apiBaseUrl()` → 127.0.0.1:8000 and
  bypassed localapi in Electron). It now POSTs `${API_BASE}/staff` directly,
  hitting localapi `staffCreate` on desktop and Laravel `POST /staff` on web.
  Residual: staff created on an unlinked desktop stays local (users are not
  pulled from remote — `PULL_DENY`); creation is gated on `useRemoteReady`.
- **G4 (High) — FIXED.** New `src/hooks/useRemoteReady.ts` reports whether
  remote-only RPCs can run (web: `navigator.onLine`; desktop: localapi
  `/desktop/remote-state` linked && warning !== 'expired'). Applied to:
  Purchases receive, Transfers approve/dispatch/receive, Driver POD complete,
  Staff create/role edits. Purchases cancel-PO and Distributor assign now work
  offline-queued (resource writes forward via G2).
- **G5 (Medium) — FIXED.** `creditRecord` in localapi now enforces the STAFF
  role guard, matching `CreditService::record` / `processSale`.
- **G6 (Medium) — MOSTLY FIXED.** `purchase.create` op implemented end-to-end:
  localapi `purchaseCreate` mirrors `PurchaseService::process` (purchases +
  purchase_items + purchase_payments + `purchase` stock movements, split
  payments, paid/partial/credit status), wired through `processOperation`,
  `createPurchaseLocal` in `offline-actions.ts`, and a Record-purchase modal +
  Purchases tab in `Purchases.tsx`. Remote `SyncService` gained the matching
  `purchase.create` arm → `PurchaseService::process`, so the op syncs once.
  Still absent (no canonical rule exists — see RETURNS_POLICY.md):
  purchase returns/reversals, standalone purchase-payment recording after
  creation, expenses UI (expenses are generic resource CRUD on both web and
  desktop — parity, not a gap).
- **G7 (Medium) — FIXED.** Inventory movement log now derives direction from
  the same sign rules as `stockApply` (inbound types, `inventory_count`,
  signed adjustments); `inventory_count` added to `MovementType`.
- **G8 (Medium) — BLOCKED ON POLICY.** No canonical return/refund/void rule
  exists anywhere (verified: SaleService, RpcController, SyncService, schema,
  both frontends). Actions remain unavailable. Decision document:
  `docs/parity/RETURNS_POLICY.md` — requires approval before implementation.
- **G9 (Low) — FIXED.** Transfers list now renders `transfer_items` with
  product embeds (name/sku/qty) online and in the offline fallback.
- **G10 (Low) — FIXED.** `audit_logs` removed from `PULL_DENY`; remote audit
  rows now pull via idempotent upsert, so the desktop Audit Logs page shows
  remote + local audit entries.
- **G11 (Info) — FIXED.** Resource-insert ID divergence resolved: forwarded
  POSTs now request `?select=id`, `insertResources` returns local ids, the
  outbox row carries `local_ids`, and `sendOne` records `id_map` entries
  (local↔remote) on success so subsequent PATCH/DELETE rewrite to the remote
  id. Pull-time natural-key matching remains as fallback.

## 6. Stranded pre-G1 operations (section 1 investigation)

Read-only inspection of the live local DB
(`%APPDATA%/Sapien POS/data/sapien-pos.db`) and the `.bak` copy:

- `sync_operations`: exactly 2 rows, both installer seeds
  (`inst-shift-1` shift.open, `inst-sale-1` sale.create, op ids prefixed
  `inst-`, dated 2026-12-04). No user transactions.
- `remote_outbox`: 0 rows. `app_config`: empty (no remote link ever
  configured on this install). `offline_queue`: 0.
- `.bak` DB: empty (0 ops, 0 sales).

Conclusion: **no genuine user operations were stranded.** The only affected
records are two installer demo rows on a dev install that was never linked to
a remote server, so there is nothing to replay and replaying would risk
duplicates on an unknown remote. They are preserved untouched for manual
reconciliation. Going forward, every accepted LOCAL op is enqueued to
`remote_outbox` regardless of link state (G1 fix) and drains on link.

## 7. End-to-end test matrix

Local canonical service tests — `pos-desktop/test/parity.test.js`
(`npm test` in pos-desktop → compile + run; isolated temp SQLite DB):

| Workflow | Expected | Actual | Result |
|---|---|---|---|
| Cash sale 2×100 | total 200, stock −2, 1 payment, sale_items subtotal 200 | identical | PASS |
| Split payment 100 cash + 50 mpesa on 150 sale | shift total_sales 150, cash 100, mpesa 50, expected_cash = opening+100 | identical | PASS |
| Credit sale 300 unpaid → repay 100 | customer balance 300→200; sale paid 100/balance 200/partial | identical | PASS |
| Credit-payment op replay | status `duplicate`, balance unchanged | identical | PASS |
| Purchase 5×40, pay 100 cash + 100 bank | purchase total/paid 200, balance 0, 2 purchase_payments, stock +5, 1 purchase movement | identical | PASS |
| Credit purchase 3×40 unpaid | balance_due 120, status credit, stock +3 once | identical | PASS |
| Sale exceeding stock | whole tx rejected; 0 new sales/movements; stock unchanged | identical | PASS |
| Cashier runs purchase.create | 403 Forbidden, no writes | identical | PASS |
| `transfer.create` op locally | rejected UNKNOWN_OPERATION (REMOTE_ONLY) | identical | PASS |
| sale.create op replay | `duplicate`; stock decremented once | identical | PASS |
| stock_count to absolute qty | product_stock = counted; movement recorded | identical | PASS |

Totals: **9/9 PASS**. Frontend suite: `npm test` (root vitest) **40/40 PASS**.
Typecheck: root `tsc --noEmit` clean; pos-desktop `tsc` clean.

## 8. Reconciliation / invariants verified by tests

- Sale total = Σ line subtotals − discount + tax (processSale, canonical
  SaleService parity).
- Payment allocations reconcile: payments rows sum = amount_paid; shift
  cash/mpesa/card buckets match payment methods.
- Stock movements reconcile: every sale emits one `sale` movement per line;
  purchase emits one `purchase` movement per line; counts emit
  `inventory_count`; insufficient stock aborts atomically (no partial writes).
- Customer balance = opening + credit-sale balances − credit payments
  (clamped ≥ 0, matching CreditService).
- Op idempotency: `sync_operations` dedupe by `op_id` returns `duplicate`
  without re-applying (sales and credit payments verified).
- Permission denial produces no partial mutation (cashier purchase rejected).

## 9. Packaged-app verification

- `npm run dist:win` (pos-desktop): **built OK** —
  `release/SapienPOS-Setup-1.0.1-x64.exe` (126.5 MB NSIS installer) +
  `release/win-unpacked/`.
- Smoke test: launched `release/win-unpacked/Sapien POS.exe`; process stayed
  alive (PID observed via tasklist, ~28 MB working set), no crash output.
  **Not verified:** clean-machine installer run, first-run setup wizard,
  offline-sale-persistence round-trip in the packaged build, restart
  persistence, and Linux artifacts (`dist:linux` config exists; no Linux
  build/test performed — requires Linux or CI).

## 10. Final status summary

**Implemented and tested:** G1–G5, G7, G9–G11 fixes; `purchase.create`
workflow end-to-end (local + remote canonical path); 9 localapi invariant
tests; 40 frontend tests; Windows packaged build + launch smoke test.

**Implemented but not fully verified:** packaged-app data-persistence and
sync round-trips (build verified, runtime flows not exercised in packaged
mode); remote `purchase.create` arm compiles but has not been exercised
against a live Laravel server.

**Blocked / awaiting decision:** G8 returns/refunds/voids — policy decision
required (`docs/parity/RETURNS_POLICY.md`); purchase returns and standalone
purchase payments — no canonical rule exists; expenses UI — none exists on
web either (parity, not a gap).

**Not tested:** Linux packaged build; installer on a clean machine.

## 11. Round-2 verification evidence (packaged app + live Laravel sync)

Environment: Windows 11, isolated `--user-data-dir=C:\Temp\sapien-e2e\ud`,
installed via `SapienPOS-Setup-1.0.1-x64.exe /S /D=C:\Temp\sapien-e2e\app`
(NSIS silent install verified; uninstaller `/S` verified — install dir removed,
user-data dir preserved). Laravel test instance: `php artisan serve
--port=8899` against isolated DB `C:\Temp\sapien-e2e\laravel\test.sqlite`
(fresh `artisan migrate`), test account `remote@test.local` (super_admin).
Note: `ELECTRON_RUN_AS_NODE=1` in the agent shell env makes Electron exes
exit instantly — launch with `env -u ELECTRON_RUN_AS_NODE`.

### Packaged-app E2E (driven via localapi HTTP, same calls the UI makes)

| Step | Expected | Actual | Result |
|---|---|---|---|
| First run `GET /setup/status` | needs_setup true | true | PASS |
| `POST /setup/admin` | admin + branch created, token issued | user `4b3c9d10…`, branch `d705dd85…` | PASS |
| Login | bearer token | 64-char token, `/auth/me` OK after restart | PASS |
| Create product/customer | rows returned | `34b63766…`, `4b74c492…` | PASS |
| Opening stock op (10 @ cost 50) | stock=10 | quantity 10 | PASS |
| Shift open 1000 | shift open | opening_cash 1000 | PASS |
| Cash sale 3×100 pay 300 | total/paid 300, balance 0, paid | identical; item subtotal 300 cost 50; payment cash 300; stock 10→7; shift total_sales 300 total_cash 300 expected_cash 1300; movements opening+sale | PASS |
| Replay same op_id | duplicate, no double-apply | `duplicate`, stock still 7, 1 sale | PASS |
| Kill + relaunch | data persists | sale/stock/shift/token all intact | PASS |
| `db.backup()` copy | consistent backup | backup DB: 1 sale, stock 7, 1 user | PASS |
| Uninstall `/S` | app removed, data kept | install dir gone, `ud/data/sapien-pos.db` intact | PASS |

Not exercised: guided-wizard GUI clicks (API-equivalent calls used instead),
real payment methods, upgrade-over-existing-data path.

### Remote sync round-trip (packaged app ↔ Laravel :8899)

- Link via `POST /desktop/link` → `linked:true, reachable:true`.
- Remote pull **was deadlocked**: remote `profiles`/`user_roles` changes
  FK-fail against device-local `users` (PULL_DENY missed them) — every pull
  rolled back at cursor 0. **FIXED**: added `profiles`,`user_roles` to the
  bridge PULL_DENY (local auth is device-local; remote auth rows can never
  resolve). After fix: cursor advanced to 9, remote branch/supplier/product
  pulled down with remote ids.
- Resource forwarding verified: local product/customer POSTs arrived remotely;
  `id_map` recorded local↔remote ids at send time (G11 working live).
- `purchase.create` op (UUID op_id, pulled remote ids): local accepted
  (P-261204-ED2BP4, total 120, paid 120 cash 80 + bank 40); remote applied via
  `PurchaseService::process` (P-261204-U32E7Z — remote generates own
  purchase_no, canonical), remote payments 80+40, remote stock +4, one
  `purchase` movement. **PASS** — local/remote totals, payments, stock match.
- Remote idempotent replay of same op_id → `duplicate`; remote still 1
  purchase, 1 movement, stock 4 (not 8). **PASS**.
- **BUG FOUND + FIXED**: remote `/sync/push` returns HTTP 200 with per-op
  `results[].status`; `sendOne` marked any 2xx as `sent`, silently dropping
  remote rejections (observed: op referencing local-only branch was 'sent'
  but never applied remotely). Now `rejected`/`conflict` → outbox `failed`
  with error preserved; `retryable` → stays pending. Verified live: second
  bad op recorded `failed: "rejected: Branch not found"`, remote unchanged.
- Known divergence (documented, canonical): remote assigns its own
  `purchase_no`/ids for op-created documents; local keeps local numbers.
  Local-only entities (e.g. setup branch with unique name) correctly reject
  remotely — now surfaced as failed outbox rows for manual reconciliation.

### Status changes

- G11 strengthened: send-time `id_map` + pull natural-key fallback verified
  live; resource inserts no longer diverge silently.
- New gap register entries:
  - **G12 (fixed)** remote pull FK deadlock on profiles/user_roles.
  - **G13 (fixed)** remote per-op rejections misreported as sent.
  - **G14 (open, by design)** remote-authored shifts/sales/deliveries carry
    remote user ids that cannot satisfy local `users` FKs — pull of those
    tables will fail until a remote-staff mapping policy is decided
    (related to RETURNS_POLICY decision #1 scope). Catalog/purchase/sync
    data unaffected.
- Policy: RETURNS_POLICY.md now includes a 10-row decision checklist;
  returns/refunds/voids remain **POLICY REQUIRED** — unavailable until approved.
- Linux: **NOT TESTED** — no Linux build environment available on this
  machine; `dist:linux` config exists but no artifacts were produced or run.

## 12. Round-3 admin-surface audit (docs/parity/*)

Full admin page/action/dashboard audit produced three artifacts:
`ADMIN_PAGE_ACTION_MATRIX.md`, `DASHBOARD_CANONICAL_METRICS.md`,
`END_TO_END_GAPS.md`. Fixes landed this round:

- Backend test suite repaired (was 2/57 → now **57/57**): seeder admin
  credentials moved to `SEED_ADMIN_EMAIL`/`SEED_ADMIN_PASSWORD` env
  (production defaults preserved), `phpunit.xml` supplies test credentials,
  `ExampleTest` uses `session.driver=array` + `withoutVite()`.
- localapi `shift.open`/`shift.close` ops now enforce the canonical
  `Authorizer` shifts rule (own shift or manager) — previously a cashier
  could open/close other users' shifts locally.
- localapi `enqueue_offline_action` RPC aligned with `OfflineService`
  (`_`-prefixed args, required action_type/payload, admin user_id override).

New open items (see END_TO_END_GAPS.md): branch-level isolation absent
(E4, policy), M-Pesa stubbed (E6), expense module UI missing (E7),
committed seeder credentials should be rotated (E10), no server-side
aggregates (E11).

Test totals after round 3: Laravel **57/57**, localapi parity **10/10**,
frontend vitest **40/40**, `tsc --noEmit` clean both trees.
