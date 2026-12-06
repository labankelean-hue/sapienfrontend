# Phase 1.2 — Controllers, Requests, and Services Review (S1-010 … S1-025)

**Date:** 5 December 2026 · Review-only; no code changed. All 5 controllers + all 10 services inspected (key paths read in full: AuthController, StaffController, SyncController, ResourceController, RpcController, SaleService head+process, StockService::apply, CreditService::record, PurchaseService::process).

## S1-010 — Business logic in controllers — PASS

Controllers are thin: `AuthController` (validate→Hash check→token issue), `StaffController` (delegate), `SyncController` (validate→delegate; device bookkeeping + pull filtering), `ResourceController` (generic CRUD plumbing), `RpcController` (dispatch table → services). **No business rules live in controllers** — all canonical logic is in services. PASS.

## S1-011 — Duplicated queries/validation — PASS

No duplicated query patterns found; shared concerns centralized (`TableRegistry` columns/embeds, `Authorizer`, `SelectSpec`, `AuditLogger`). Service payloads use consistent `_`-prefixed/alias input convention (`_branch_id|branch_id` etc.) — deliberate dual-format tolerance for sync payloads, not duplication.

## S1-012 — Transaction coordination & exceptions — PASS

Every multi-write path wraps `DB::transaction` (verified S0-018): SaleService:130, PurchaseService ×3, StockService ×2, TransferService ×2, CreditService:51, DeliveryService:162, TripService:81, StaffService:54, SyncService:57. Errors funnel through `ApiException` (status+code) → consistent JSON; `StockConflictException`/`SyncConflictException` for conflict paths. Rollback semantics rely on Laravel's transaction wrapper — sound.

## S1-013/014 — Validation boundaries — PASS with findings

No FormRequests (structural fact). Validation is inline but consistent: role check → input extraction → existence checks (branch/customer/product/shift/sale/store) → numeric/shape checks → transaction. **Nested line-item validation exists** (per-item product_id + qty>0 in SaleService/PurchaseService). Findings:

- **F-SVC-1 (P2):** `SaleService` does not bound `discount`/`tax` — negative discount or discount > subtotal+tax can produce zero/negative `total`; a cash sale with negative total passes `paid < total` trivially. Edge-case validation gap → S2-001 verification + likely small fix.
- **F-SVC-2 (P2):** `payments[]` amounts in `SaleService`/`PurchaseService` are summed raw — **no per-payment positivity/type validation**; a negative payment amount distorts `paid`/`balance` (cash-sale guard partially mitigates). → S2-005 verification.
- **F-SVC-3 (P2, decision):** Retail-channel `unit_price` is **client-trusted** — only wholesale is server-enforced. Likely intentional (cashier price override / RecordSale feature) but means a crafted client can sell below catalog price. Confirm intended → owner/Phase 2.
- **F-SVC-4 (P3):** `CreditService` `method` and payment `method` fields accept arbitrary strings (UI offers cash/mpesa/card/bank_transfer); no enum validation.

## S1-015 — Service responsibility duplication — PASS

Each service owns one domain; `SyncService` dispatches ops to the same canonical services (no parallel implementations). `OfflineService` only enqueues. Desktop `localapi/services.ts` intentionally mirrors (parity target, Phase 7).

## S1-016 — SaleService & callers — REVIEWED

`process()` verified: STAFF+ role, branch/sale_type/channel/customer/shift existence checks, per-item product+qty validation, **server-authoritative wholesale pricing** (`WHOLESALE_PRICE_MISMATCH` before any write), cash-fully-paid rule, credit-requires-customer, `sale_type∈{cash,credit}`, `channel∈{retail,wholesale}`, receipt_no generation, single transaction covering header/items/payments/stock/shift/customer balance. Callers: `RpcController` (`process_sale`, `_op_id`→`SyncService::executeOnce` idempotency), `SyncService` ops. Findings F-SVC-1/2/3 above.

## S1-017 — PurchaseService — REVIEWED

`process` (MANAGERS+): supplier optional, items qty>0+product_id, paid/partial/credit status, purchase_no, transaction covers header/items/payments/stock-in. `createOrder`/`receiveOrder` PO lifecycle in separate transactions. Same unvalidated payment-amount note (F-SVC-2).

## S1-018 — TransferService — REVIEWED (signature-level)

`create`/`approve`/`dispatch`/`receive` + MANAGERS+ guard (line 219); state machine + stock effects in transactions (82/163). Deep verification deferred to S2-033.

## S1-019 — DeliveryService — REVIEWED (signature-level)

`create`/`updateStatus`/`complete`; complete() collects payment inside transaction (162) and can create linked credit payment (`enforceRole=false` path — documented canonical exception). Deep verification → S2-036.

## S1-020 — TripService — REVIEWED (signature-level)

`open`/`close`; Authorizer `assertWrite` on trips insert/update (42/75) — driver scoping enforced. Deep → S2-037.

## S1-021 — CreditService — REVIEWED

`record($user,$input,$enforceRole=true)`: STAFF+ unless internal caller (DeliveryService passes false — canonical exception). Validates customer/sale existence, amount>0, UUID id; **client-supplied id = idempotency key** (existing → return early); transaction: insert credit_payment + `current_balance = max(balance − amount, 0)` + sale-linked arm (`amount_paid`/`balance_due`/`payment_status`) + audit. Matches canonical doc exactly; unlinked-allocation gap already POLICY REQUIRED.

## S1-022 — StockService — REVIEWED

`apply`: product/branch existence, numeric qty, UUID movementId optional idempotency, `lockForUpdate` row lock, **negative-stock guard (−0.0005 tolerance)**, typed movement + stock update atomic. `applyCount`: absolute-quantity semantics w/ snapshot preserved. `transactionNo` generator. Solid — matches canonical doc.

## S1-023 — ShiftService — RESCOPED

**No ShiftService exists.** Shift open/close flows through sync ops (`shift.open`/`shift.close`) handled in `SyncService` (MANAGERS+ checks at 312/323) and `SaleService` shift arm. Task S1-023 effectively covered by SyncService+SaleService review; own-shift cashier rule in `Authorizer` (row-level, verified S0-016). Mark reviewed-as-embedded.

## S1-024 — SyncService & OfflineService — REVIEWED (no redesign)

`SyncService` (477 ln): `executeOnce` op-id idempotency ledger (`sync_operations` done→duplicate), `processOperation` typed dispatch with per-type `assertWrite`, change-feed writes. `OfflineService::enqueue` admin-or-own guard. Consistent with docs/sync architecture; known residual R6 (raw REST resource writes not idempotent) already registered.

## S1-025 — StaffService — REVIEWED

`create`: ADMINS-only, transaction creates user+profile+role; validation inline. Thin and correct.

## Phase 1.2 exit notes

- Architecture is clean: thin controllers → canonical services → transactions → Authorizer. No refactoring justified.
- Findings escalated: F-SVC-1 (unbounded discount/tax), F-SVC-2 (unvalidated payment amounts), F-SVC-3 (retail price client-trust — needs owner confirmation), F-SVC-4 (method enum) — all queued for Phase 2 verification tasks, none fixed unilaterally.
