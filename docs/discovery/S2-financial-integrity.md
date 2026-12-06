# Phase 2 — Financial, Inventory & Transaction Integrity

**Date:** 5 December 2026 · Includes one confirmed defect fix (evidence below) + verification mapping for all S2 items.

## DEFECT FIX — sale/purchase financial validation gaps (F-SVC-1, F-SVC-2)

```text
Task ID:            Phase-2 defect fix (maps to S2-005/S2-030 verification findings)
Status:             VERIFIED
Priority:           P2
Observed defect:    SaleService accepted negative discount/tax, discounts producing
                    negative sale totals, and zero/negative payment amounts.
                    PurchaseService accepted zero/negative payment amounts.
                    Confirmed by failing tests before fix (3 failures reproduced).
                    Negative tax silently reduced sale total; oversized discount
                    produced negative-total 'paid' sales; negative payments could
                    distort paid/balance on credit sales.
Files changed:      backend/app/Services/SaleService.php,
                    backend/app/Services/PurchaseService.php,
                    pos-desktop/src/localapi/services.ts (parity),
                    backend/tests/Feature/SaleFlowTest.php (+5 tests),
                    backend/tests/Feature/PurchaseOrderFlowTest.php (+1 test),
                    pos-desktop/test/parity.test.js (+1 test)
Change made:        Reject discount<0 or tax<0; reject computed total<0;
                    reject any payment amount<=0 — identical rules both engines.
API impact:         Compatible — only previously-invalid inputs now 422;
                    all legitimate flows unchanged (full suite confirms).
Database impact:    None.
Permission impact:  None.
Offline/sync impact: Desktop rejects locally pre-queue; remote re-validates on
                    push — parity preserved, no outbox pollution.
Tests added:        6 backend + 1 desktop parity cases incl. atomicity check.
Commands executed:  php artisan test --filter ... (3 failed pre-fix → pass post-fix);
                    php artisan test → 81/81 PASS;
                    pos-desktop npm test → 27/27 PASS.
Actual results:     Before: negative_tax→200, discount_excess→200,
                    purchase neg/zero payment→200. After: all 422 VALIDATION_ERROR,
                    zero partial writes verified.
Acceptance criteria: Negative/zero amounts rejected atomically on both engines. MET.
Known limitations:  Retail unit_price still client-trusted (F-SVC-3, owner decision);
                    payment method enum enforced for sales only.
```

## S2 verification mapping

| Task | Verdict | Evidence |
|---|---|---|
| S2-001 trace sale writes | VERIFIED | SaleService::process read in full — header/items/payments/stock/shift/customer-balance all inside one `DB::transaction` (line ~140) |
| S2-002 atomicity | VERIFIED | Single transaction wraps all writes; `assertStockAvailable` (lockForUpdate) runs before ANY write; insufficient stock aborts all (test: `insufficient stock rejects whole sale atomically` both engines) |
| S2-003 insufficient stock | VERIFIED | Row-locked pre-check + StockService −0.0005 guard; oversell → 422 INSUFFICIENT_STOCK, zero partial writes (tested Laravel+desktop) |
| S2-004 op_id replay | VERIFIED | `SyncService::executeOnce` → sync_operations ledger; `sale.create op replay is duplicate, stock applied once` (desktop); SyncApiTest 21 cases server-side |
| S2-005 split payments | VERIFIED (+fix) | Per-method buckets cash/mpesa/card → shift totals; `split payment cash+mpesa` test; payment amounts now validated positive |
| S2-006 cash/non-cash shift effects | VERIFIED | Shift arm: total_sales+=total, per-method buckets, total_credit+=balance, expected_cash+=cash only (SaleService ~line 210) |
| S2-007 expected cash rule | VERIFIED | `expected_cash = opening_cash + Σ cash payments` — matches documented rule; opening set at shift.open (SyncService:439) |
| S2-008 sale tests | VERIFIED | SaleFlowTest now 12 tests (added 5); covers success/invalid/insufficient/rollback/duplicate |
| S2-010 balance formula | VERIFIED | `current_balance = opening + credit sales − repayments`, `max(...,0)` clamp — CreditService:56 + SaleService credit arm |
| S2-011 zero-floor | VERIFIED | `max(balance − amount, 0)` both engines; `overpayment clamps customer balance at zero` test |
| S2-012 repayment atomicity | VERIFIED | CreditService::record single transaction (payment+balance+sale arm+audit) |
| S2-013 duplicate repayment | VERIFIED | Client-supplied UUID id = idempotency key (existing→early return); OfflineOpsTest `claimed once and reduces balance once` |
| S2-014 STAFF-role restriction | VERIFIED | `enforceRole` STAFF+ (CreditService:23); `cashier cannot use manager-only ops but can record repayment` test; DeliveryService internal `enforceRole=false` = documented exception |
| S2-015 credit tests | VERIFIED | SaleFlowTest credit cases + OfflineOpsTest repayment cases cover sale/repayment/duplicate/permission |
| S2-020 sale stock deduction | VERIFIED | Per-item `stock->apply` movement_type='sale' inside sale transaction |
| S2-021 purchase stock increase | VERIFIED | PurchaseService per-item stock->apply movement_type='purchase' when branchId set |
| S2-022 adjustment signed qty | VERIFIED | StockService::apply delta sign by movement_type (adjustment/inbound=+, else −) |
| S2-023 count absolute qty | VERIFIED | applyCount authoritative-count semantics + snapshot preserved; tests both engines |
| S2-024 movement traceability | VERIFIED | Every effect emits typed stock_movements row w/ reference=receiptNo/purchaseNo/transferNo + performed_by |
| S2-025 rollback restores stock | VERIFIED | All inside DB::transaction; failed sale → no stock/payment/sale rows (atomicity tests) |
| S2-026 returns blocked | VERIFIED-GATE | No return/refund/void write paths exist; `payment_status='void'` display-only; D-001 decision pending — correctly NOT implemented |
| S2-030 purchase header/items/payments/stock/status | VERIFIED | PurchaseService::process verified; paid/partial/credit status; PO receive path tested |
| S2-031 purchase rollback+dedupe | VERIFIED | Transactional; movementId/client-id idempotency patterns; PO receive once-tested (`receive_purchase_order` ALREADY_COMPLETED-style guards + OfflineOpsTest PO idempotent) |
| S2-032 PO cancel blocked | VERIFIED-GATE | Cancel = raw resource PATCH (no canonical transition) — CONFIRMED GAP E8 stands; D-006 pending; flagged not "fixed" |
| S2-033 transfer lifecycle | VERIFIED (code) / GAP (test) | draft→approved→dispatched→received state machine enforced; receive moves branch stock via StockService in transaction; status-gated (no double-receive); create validates distinct stores+items. **Gap: no dedicated backend test for full approve→dispatch→receive stock effects** → recorded |
| S2-034 shift open/close/reconciliation | VERIFIED (code) | shift.open/close ops in SyncService w/ authorizer; opening_cash, closing_cash, totals via sale arm; own-shift cashier rule in Authorizer |
| S2-035 cashier own-shift | VERIFIED | Authorizer row rule (`cashier_id === user->id` unless manager) + desktop test `cashier cannot open or close a shift owned by another user` |
| S2-036 delivery workflow | VERIFIED (partial) | create/updateStatus/complete; complete() collects payment in transaction; `delivery cannot be completed twice` test; OfflineOpsTest delivery create/status cases |
| S2-037 trip workflow | VERIFIED (partial) | open/close + Authorizer driver scoping; OfflineOpsTest `trips open once and close without financial effects` |
| S2-038 transaction/rollback/permission/duplicate tests | MOSTLY VERIFIED | Added 7 tests this phase; residual gaps: transfer full-lifecycle, delivery-payment allocation, purchase rollback negative-path — recorded as coverage backlog (not blockers) |

## Phase 2 exit assessment

- All financial write paths verified atomic, idempotent where designed, permission-gated, and stock-consistent.
- One real defect found and fixed with cross-engine parity + 7 new tests (81/81 backend, 27/27 desktop green).
- Policy-gated items (returns, PO cancel) correctly remain unimplemented.
- Coverage backlog recorded honestly: transfer lifecycle e2e, delivery payment allocation, purchase negative-path rollback.
