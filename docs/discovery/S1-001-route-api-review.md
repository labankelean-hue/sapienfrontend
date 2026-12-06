# Phase 1.1 — Route and API Review (S1-001 … S1-007)

**Date:** 5 December 2026 · Review-only; no code changed. Evidence: `routes/api.php`, `php artisan route:list`, `ResourceController.php` (371 ln, fully read), `RpcController.php` (195 ln, fully read), service role checks, client `client.ts` write paths, existing tests.

## S1-001 — Grouping/naming/versioning/duplicates — PASS

- Single `v1` prefix group; 16 routes total. Literal routes (`auth/*`, `staff`, `sync/*`, `rpc/{fn}`) registered **before** the `{resource}` catch-all → no shadowing (Laravel matches in registration order).
- `{resource}` resolves through `TableRegistry::has()` → unknown resource = `404 NOT_FOUND` JSON (not HTML). No duplicate route names (routes unnamed — acceptable for this API style).
- `routes/web.php` (7 ln) + `routes/console.php` (56 ln) contain no API surface.

## S1-002 — Auth middleware on protected endpoints — PASS

- `auth:sanctum` + `throttle:240,1` wraps everything except `POST auth/login` (`throttle:10,1`). Verified via route:list middleware groups and live probes earlier (401 UNAUTHENTICATED).
- Sanctum token auth; token revocation via logout; `trustProxies(at:'*')` noted (acceptable behind cPanel proxy, revisit in S9).

## S1-003 — Permission enforcement per action — PASS (with notes)

| Surface | Enforcement |
|---|---|
| `{resource}` GET | `Authorizer::assertRead` + `applyReadScope` (row-level) |
| `{resource}` POST/PATCH/DELETE | `assertWrite` per row (insert/update/delete) before any write; audit-logged |
| `rpc/process_sale` | `SaleService`: STAFF+ role; channel/price-tier enforced server-side |
| `rpc/apply_stock_movement`, `adjust_stock`, `transfer_stock` | `guardManager` (MANAGERS+) |
| `rpc/record_credit_payment` | `CreditService::record` STAFF+ (`enforceRole`) |
| `rpc/process_purchase`, `create/receive_purchase_order` | `PurchaseService` MANAGERS+ |
| `rpc/approve/dispatch/receive_transfer` | `TransferService` MANAGERS+ |
| `rpc/complete_delivery` | `DeliveryService` manager-or-owner row rule |
| `rpc/enqueue_offline_action` | `OfflineService` own-or-admin |
| `rpc/has_role` | auth-only boolean (no sensitive data) |
| `POST staff` | `StaffService` ADMINS only |
| `sync/*` | `SyncService` per-op `assertWrite` on affected tables |

All service-level checks verified in source (SaleService:35, PurchaseService:31/308, TransferService:219, CreditService:23, StaffService:24, OfflineService:26, SyncService:153–372, TripService:42/75 via Authorizer).

## S1-004 — Methods/status codes vs client — PASS

- REST semantics correct: GET index, POST store (201), PATCH update, DELETE destroy; `rpc/{fn}` POST-only (enforced by `KeepRpcPostMethod` middleware).
- Error contract: `ApiException` → `{message, code, details/hint, status}` JSON — matches `client.ts` `toApiError` parsing (PGRST116-style codes preserved for compatibility).
- Client compatibility proven in production (web + desktop v1.0.4).

## S1-005 — Pagination/bounded responses — PASS with note

- `index`: `limit` default 1000, **hard cap 5000**; `offset` supported; no unbounded queries. No `total`/page envelope — client compensates with `limit=5000` pulls (observed in production traffic). Acceptable; document as contract.
- `update`/`destroy`/`store` have **no row cap** — see Finding F-API-1.

## S1-006 — Response contracts — DOCUMENTED

- Success: `{data: [...]}` or `{data: {...}|null}`; errors `{message, code, details?, hint?}` + HTTP status. Store returns 201; update/delete return `{data:null}` unless `select` given. RPC returns `{data: result}`.
- PostgREST-compatible query params: `select` (cols+embeds), `eq/neq/gt/gte/lt/lte/in/is/ilike/like[column]=value`, `order=col.dir`, `limit`, `offset`.

## S1-007 — Route-level tests — PASS (existing coverage)

- `ResourceApiTest` (8): embeds, filters, insert/update/delete roundtrip, date normalization.
- `RoleAccessTest` (7): role denials incl. row-level (own deliveries).
- `AuthTest` (6): login/refresh/logout/me.
- `SyncApiTest` (21): push/pull/bootstrap/device/idempotency.
- `WholesaleChannelTest` (8), `SaleFlowTest` (7), `OfflineOpsTest` (10), `PurchaseOrderFlowTest` (3), `SeederCredentialTest` (3).
- No routes changed → no new tests required this task.

## Findings

- **F-API-1 (P2, recorded not fixed):** `PATCH`/`DELETE /api/v1/{resource}` with **zero filter params updates/deletes ALL rows** in the table (PostgREST semantics; `applyFilters` adds no constraint when no `eq[]` etc. supplied). Every first-party client call includes `eq[...]` filters (verified: Products, Purchases, Staff, Suppliers, Distributor all filter by id). Authorizer still gates per-row, so only privileged roles can mass-mutate — but a buggy/malicious manager token could wipe a table. **Decision needed:** require ≥1 filter for update/delete (contract change — all known clients already comply) or accept as designed. → candidate S1 task / owner decision.
- **F-API-2 (P3):** `ilike`/`like` allow user-supplied `*`→`%` wildcards on whitelisted columns only — no injection (bound params + column whitelist); acceptable.
- **F-API-3 (P3):** `order` accepts only whitelisted columns, direction sanitized — safe.
- **F-API-4 (info):** `normalizeValue` handles ISO-8601→`Y-m-d H:i:s` for datetime columns — deliberate SQLite-compat fix, documented in code comment.

## Phase 1.1 exit

Route layer is small, consistent, authenticated, and permission-enforced at both controller and service level. One contract-level risk (F-API-1) escalated for decision; no defects requiring immediate code change.
