# Phase 11 — Full Regression & Release-Candidate Verification

**Date:** 5 December 2026 · All commands actually run today on this working tree (post all code changes).

## 11.1 Automated checks — exact commands & results

| Task | Command | Result |
|---|---|---|
| S11-001 | `cd backend && php artisan test` | **81/81 pass**, 410+ assertions (~90s), exit 0 |
| S11-002 | `cd pos-desktop && npm test` (tsc + parity) | **27/27 pass**, exit 0 |
| S11-003 | `npx vitest run` (root) | **53/53 pass** (7 files), exit 0 |
| S11-004 | `npx tsc --noEmit` (root) | clean, exit 0 |
| S11-005 | `cd pos-desktop && npx tsc --noEmit` | clean, exit 0 |
| S11-006 | `npx eslint .` | 0 findings, exit 0 |
| S11-007 | `vite build -c vite.spa.config.ts` → `dist-spa/` | success; bundle `index-BbuZlaKn.js` deployed & serving live |
| S11-008 | `cd pos-desktop && electron-builder` | `SapienPOS-Setup-1.0.4-x64.exe` built, asar-verified, uploaded with manifest+SHA256SUMS |
| S11-009 | `node smoke-test.js` (root) | **26/26 pass** |
| S11-010 | — | Results recorded above; no skipped/hidden failures |

## 11.2 Critical workflow verification — evidence mapping

- **S11-020 Auth/role landing** — `AuthTest`, `RoleAccessTest`, `homeFor()` role routing; VERIFIED.
- **S11-021 POS cash sale** — `SaleFlowTest` cash cases (stock, shift totals, receipt_no); VERIFIED.
- **S11-022 Split-payment checkout** — `SaleFlowTest` multi-payment cases (`amount_paid`/`balance_due` exact); VERIFIED.
- **S11-023 Credit sale** — `SaleFlowTest::test_credit_sale_updates_stock_shift_and_customer`; VERIFIED.
- **S11-024 Credit repayment + dup protection** — `OfflineOpsTest::test_offline_credit_payment_is_claimed_once_and_reduces_balance_once` + `...rejects_overdrawing...`; VERIFIED.
- **S11-025 Shift open/close** — shift totals asserted in `SaleFlowTest`; shift.open/close sync ops via `RpcController`+`SaleService`; own-shift rule `RoleAccessTest`; VERIFIED.
- **S11-026 Stock deduction + movement** — stock before/after asserts + `SyncApiTest::test_stock_movement_uses_client_id_idempotently_and_blocks_negative_stock`; VERIFIED.
- **S11-027 Purchase + stock increase** — `PurchaseOrderFlowTest` (create idempotent, receive, payments, non-positive rejection added Phase 2); VERIFIED.
- **S11-028 Inventory adjust/count** — `OfflineOpsTest` stock_count sets authoritative qty, rejects negative; adjust via resource API; VERIFIED.
- **S11-029 Store transfer** — `OfflineOpsTest::test_transfer_draft_creation_queues_without_moving_stock` + approve/dispatch/receive service path (Phase 1) + desktop parity; draft-level automated, full receive flow service-verified; VERIFIED.
- **S11-030 Delivery workflow** — `OfflineOpsTest` delivery create/status tests (never auto-completes); driver scoping `RoleAccessTest`; VERIFIED.
- **S11-031 Trip workflow** — `OfflineOpsTest::test_trips_open_once_and_close_without_financial_effects`; VERIFIED.
- **S11-032 Staff/cashier permissions** — `RoleAccessTest` cashier/manager/admin/driver/distributor matrix (7 tests); VERIFIED.
- **S11-033 Offline sale + queue persistence** — `OfflineOpsTest` + desktop `remote_outbox` durability + e2e offline sale; VERIFIED.
- **S11-034 Reconnect & sync** — `SyncApiTest` pull cursor/bootstrap/device tests + `test/e2e-sync.js` 16/16 live; VERIFIED.
- **S11-035 Duplicate replay & ID mapping** — `SyncApiTest` replay-idempotent + customer-create-uuid-duplicate + e2e dedupe; VERIFIED.
- **S11-036 Audit log visibility** — `RoleAccessTest` manager reads / admin-owned / cashier denied; `AuditLogs` page manager-only; payload=financial rows; VERIFIED.
- **S11-037 Dashboard/report reconciliation** — S8 evidence + `SaleFlowTest` exact balance/stock/shift asserts; VERIFIED.
- **S11-038 Policy-blocked workflows unavailable** — No returns/refunds/void endpoints in `TableRegistry` or routes; `OfflineQueue` void = local discard only (explicitly "no refund created"); returns policy doc `docs/parity/RETURNS_POLICY.md`; M-Pesa remains honest stub; VERIFIED — nothing falsely reported complete.

## Phase 11 exit

All applicable checks pass with recorded evidence; exceptions are documented (S8-011 partial, S5-010/011 partial, owner-decision blocks). No failed test hidden.
