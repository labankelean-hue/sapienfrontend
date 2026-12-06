# Controller-Layer Refactor — Evidence Report

Scope: Laravel `backend/` HTTP controllers + Electron `pos-desktop` localapi
handlers. Goal: thin entry points delegating to application services.

## Inventory & responsibility matrix

### Laravel (`backend/app/Http/Controllers/Api/V1/`)

| Controller | Routes | Was doing | Now |
|---|---|---|---|
| `AuthController` | login/me/refresh/logout | Token issuance + session payload — cohesive transport concern | Unchanged (already thin) |
| `ResourceController` | `/{resource}` CRUD | Generic PostgREST-style transport: filter/order/select parsing, projection, eager loads, audit. Query-shaping is intrinsic to a generic endpoint; no business rules | Unchanged — documented as acceptable transport+persistence boundary |
| `RpcController` | `rpc/{fn}` | **Violated**: `adjustStock`/`transferStock` contained store→branch resolution, multi-step stock workflows, transaction, response shaping | Delegates to `StockService::adjustForStore`/`transferBetweenStores`; keeps only role guard + dispatch |
| `StaffController` | `staff` | Already delegated to `StaffService` | Unchanged |
| `SyncController` | `sync/*` | **Violated**: device upsert/touch/pull-cursor logic, `canPull`/`applyPullScope` row rules, bootstrap ordering/pagination inline | Thin: validation + response mapping only; all orchestration moved to `SyncService` |

### Electron (`pos-desktop/src/localapi/`)

| Module | Role | Was doing | Now |
|---|---|---|---|
| `server.ts` | HTTP transport + auth gate | **Violated**: `handleRpc` contained adjust/transfer store workflows, offline-queue insert, sale op-apply+remote-enqueue transaction; `/sync/push` contained the full op loop; `/sync/pull` contained inline row-scope rules | Transport only: body parsing, auth, routing, response codes. Delegates to services/bridge |
| `services.ts` | Business operations | Already the service layer | Added `stockAdjustForStore`, `stockTransferStores`, `offlineEnqueue` (mirroring Laravel `StockService`/`OfflineService`) |
| `bridge.ts` | Remote sync engine | `pushRemoteOp` only | Added `applyLocalOpWithRemote` (shared local-apply + remote-outbox enqueue in one tx) and `pushOperations` (batch classification/execution) |
| `resources.ts` | Query engine + authz | `canReadTable`/`scopedWhere` | Added `canPullRow` — row-level pull-feed rules mirroring Laravel `SyncService::canPull` |
| `auth.ts`, `relations.ts`, `schema.ts`, `util.ts` | Auth, relations, DDL, helpers | Infrastructure | Unchanged |

## Business logic moved

- Laravel: store-based stock adjust/transfer workflows → `StockService`;
  device registry, pull feed, cursor recording, bootstrap manifest/pages,
  row-level pull scoping → `SyncService` (`BOOTSTRAP_ORDER` moved with them).
- Desktop: identical store workflows + offline enqueue → `services.ts`;
  push batch pipeline → `bridge.ts`; pull row rules → `resources.ts::canPullRow`.

## Contract preservation

- All RPC names, response shapes, error codes, and status codes unchanged
  (`adjust_stock`/`transfer_stock` still return `{success,new_quantity|movement_no,...}`;
  `enqueue_offline_action` still returns `{id}`; sync endpoints identical).
- `sync/pull` 409 keeps `max_seq` hint (checked in controller before delegating).
- Desktop `enqueue_offline_action` returns `{id}` while Laravel returns the
  bare id string — **pre-existing intentional difference** (each renderer
  consumes its own local API), classified INTENTIONAL, unchanged.

## Parity fix found during refactor

Desktop `/sync/pull` row filter previously scoped only
profiles/user_roles/shifts and did **not** scope `sales` (cashier) or
`deliveries`/`trips` (driver) — diverging from Laravel `canPull` after D-008.
`canPullRow` now mirrors Laravel exactly; covered by new parity tests.

## Tests added

- `backend/tests/Feature/OfflineOpsTest.php`: `store_stock_rpc_adjusts_and_transfers_via_store_branches`
  (adjust_stock + transfer_stock via `/api/v1/rpc/*`, stock + movement assertions).
- `pos-desktop/test/parity.test.js`: +4 tests — `stockAdjustForStore`,
  `stockTransferStores` (atomic pair), `offlineEnqueue`, `canPullRow` matrix.

## Regression results (all executed)

| Suite | Result |
|---|---|
| `php artisan test` | **86/86** (520 assertions; was 85, +1 new) |
| `pos-desktop npm test` (compile + parity) | **36/36** (was 32, +4 new) |
| `npx vitest run` | 53/53 |
| `npx tsc --noEmit` (root SPA) | clean |
| `npx tsc --noEmit` (pos-desktop) | clean |
| `php -l` on all touched PHP | clean |

## Pre-existing issue (not refactor-introduced)

`npx eslint` reports ~22k `prettier/prettier` CRLF/quote findings across the
**entire** working tree — including files untouched by this refactor
(e.g. `pos-desktop/src/localapi/util.ts`, `auth.ts`). The repo working tree is
CRLF while prettier expects LF; pos-desktop has no lint script. This is an
environment/line-ending condition predating the refactor; new code matches
sibling file style. Recommend a one-time `eslint --fix`/line-ending decision
as a separate owner-approved cleanup — not done here to avoid a 20k-line diff.

## Intentionally retained in entry points

- Laravel `ResourceController` query-shaping (generic CRUD transport).
- `AuthController` token issuance/session payload (auth transport concern).
- `SyncController` cursor/`max_seq` 409 contract and request validation.
- Desktop `server.ts` body parsing, auth gate, `maybeForwardResource`
  outbox enqueue (transport concern), RPC dispatch table.
- Desktop `handleRpc` `has_role` (trivial lookup) and remote-RPC forwarding.

## POLICY REQUIRED / residual risk

- None new. `adjust_stock`/`transfer_stock`/`enqueue_offline_action` remain
  legacy-parity RPCs; canonical paths are the typed sync ops.
- Desktop localapi has no FormRequest equivalent — validation stays inline in
  services (existing convention, consistent across platforms).
- Laravel Boost v2.11.1 installed per owner instruction; guidelines+skills
  generated under `backend/.claude/` and `backend/.kiro/` (untracked dir).
