# Phase 0.2 — Laravel Backend Inventory (S0-010 … S0-019)

**Date:** 5 December 2026 · Discovery only — no code changed.
**Evidence commands:** `php artisan route:list`, direct file inspection, grep inventories.

## S0-010 — Versions (VERIFIED)

- PHP requirement `^8.3` (composer.json); installed/production PHP **8.4.28**; Laravel **13.45.0** (`laravel/framework v13.45.0`), Sanctum **v4.5.0**. All models use `$guarded = []` (no `$fillable` anywhere — see S1-032 risk).

## S0-011/S0-012 — Routes & controllers (VERIFIED)

`php artisan route:list` confirms **16 API routes**, all under `/api/v1`:

| Route | Controller@action | Auth |
|---|---|---|
| `POST auth/login` | AuthController@login | public, `throttle:10,1` |
| `GET auth/me`, `POST auth/refresh`, `POST auth/logout` | AuthController | `auth:sanctum` + `throttle:240,1` |
| `POST staff` | StaffController@store | sanctum |
| `POST sync/device`, `GET sync/state`, `GET sync/pull`, `POST sync/push`, `GET sync/bootstrap`, `GET sync/bootstrap/{table}` | SyncController | sanctum |
| `POST rpc/{fn}` | RpcController (invokable) | sanctum |
| `GET/POST/PATCH/DELETE {resource}` | ResourceController@index/store/update/destroy | sanctum |

**Architecture:** the API is deliberately generic — PostgREST-style `{resource}` CRUD over whitelisted tables (`TableRegistry`/`SelectSpec` in `app/Support/`) plus typed operations via `rpc/{fn}` (e.g. `process_sale`). There are **no per-module REST controllers** — callers map to services through `RpcController` dispatch and `SyncService::processOperation`. `routes/web.php` (7 lines) and `routes/console.php` (56 lines: `inspire` + `sync:prune` + daily 03:30 schedule) inventoried. Only middleware: `KeepRpcPostMethod` (prepended globally) + `auth:sanctum` + throttle group; `trustProxies(at:'*')` in bootstrap/app.php.

## S0-013 — Services inventory (VERIFIED)

10 services in `app/Services/` (~1,900 LOC total):

| Service | Public methods | Responsibility |
|---|---|---|
| SaleService (283 ln) | `process` | canonical sale: header/items/payments/stock/shift/customer balance in `DB::transaction`; channel (retail/wholesale) + price-tier enforcement |
| SyncService (477 ln) | `executeOnce`, `processOperation` | op_id idempotency ledger (`sync_operations`), typed op dispatch, change-feed writes |
| PurchaseService (312 ln) | `process`, `createOrder`, `receiveOrder` | purchase orders → processing → stock |
| StockService (205 ln) | `apply`, `applyCount`, `transactionNo` | signed stock movements, counts |
| TransferService (223 ln) | `create`, `approve`, `dispatch`, `receive` | inter-store transfers |
| CreditService (81 ln) | `record` | credit repayments (role-enforced) |
| DeliveryService (184 ln) | `create`, `updateStatus`, `complete` | deliveries incl. payment collection on delivery |
| TripService (96 ln) | `open`, `close` | driver trips |
| StaffService (81 ln) | `create` | staff provisioning |
| OfflineService (41 ln) | `enqueue` | offline_queue writes |

**Shift logic:** no `ShiftService` exists (tasklist S1-023 references one — discrepancy). Shift open/close is handled inside `SaleService`/`RpcController` paths — locate precisely in S0-047 business-rule inventory.

## S0-014 — Models (VERIFIED, detail deferred to implementation tasks)

30 models in `app/Models/`: AuditLog, Branch, CreditPayment, Customer, Delivery, Expense, ExpenseCategory, OfflineQueue, Payment, Product, ProductCategory, ProductStock, Profile, Purchase, PurchaseItem, PurchaseOrder, PurchaseOrderItem, PurchasePayment, Sale, SaleItem, Shift, StockMovement, Store, Supplier, Transfer, TransferItem, Trip, User, UserRole, Vehicle.

- **No SoftDeletes anywhere.** All `$guarded = []`; casts exist per-model (e.g. Sale, User, StockMovement, Product).
- `User::roleNames()` resolves roles via `user_roles` table; roles observed in Authorizer: `super_admin`, `admin`, `manager`, `cashier`, `distributor`, `driver`.

## S0-015 — Validation (VERIFIED)

**No `app/Http/Requests/` directory, no FormRequest classes.** All validation is inline — in controllers (`RpcController` per-fn validators, `ResourceController` via `SelectSpec`/`TableRegistry` column whitelists) and inside services. This is a structural fact for S1-013/S1-014.

## S0-016 — Authorization (VERIFIED)

- `app/Support/Authorizer.php` (201 ln) — central role/row-level enforcement: role groups `ADMINS`/`MANAGERS`/`STAFF`; table-level rules (audit_logs manager+, offline_queue admin, profiles/user_roles restrictions); row-level rules (own shifts for cashiers, driver-owned deliveries/trips, distributor scoping).
- `TableRegistry.php` (193 ln) — whitelists syncable/REST-exposed tables + column lists.
- `AuditLogger`, `SyncLog`, `ApiException`, `StockConflictException`, `SyncConflictException` support classes.
- **No `app/Policies/`, no Gates** — Authorizer is the single enforcement point (plus service-level checks like SaleService wholesale price enforcement and CreditService role check).

## S0-017 — Migrations/seeders/factories/commands (VERIFIED)

- **13 migrations**: Laravel defaults (users/cache/jobs/tokens) + `create_core_tables`, `catalog`, `purchase`, `sales`, `logistics`, `ops`, `sync` (2026_12_03 batch) + `add_wholesale_channel` + `create_sync_devices` (2026_12_05).
- **Seeders:** `DatabaseSeeder` only — **requires `SEED_ADMIN_EMAIL`/`SEED_ADMIN_PASSWORD` env vars; throws if unset (no insecure defaults)** — good; test creds live only in `phpunit.xml` (`admin@sapien.local`/`Sapien@2026`, test env only).
- **Factories:** `UserFactory` only.
- **No `app/Console/`, `app/Jobs/`, `app/Events/`, `app/Listeners/`** — commands are inline closures in `routes/console.php` (`inspire`, `sync:prune`); schedule = `sync:prune` daily 03:30.
- No API resources (`app/Http/Resources` absent) — responses are raw arrays/JSON.

## S0-018 — Transaction boundaries (VERIFIED)

`DB::transaction` wraps every financial/inventory write: SaleService:130, PurchaseService:76/215/257, StockService:52/130, TransferService:82/163, CreditService:51, DeliveryService:162, TripService:81, StaffService:54, SyncService:57 (op idempotency), RpcController:168 (stock movement path). **Every canonical write path is transactional** — key evidence for Phase 2.

## S0-019 — Backend tests (VERIFIED)

11 PHP test files / **75 tests** (last full run green):

| File | Tests | Coverage area |
|---|---|---|
| SyncApiTest | 21 | sync push/pull/bootstrap/idempotency |
| OfflineOpsTest | 10 | offline queue ops |
| WholesaleChannelTest | 8 | retail/wholesale pricing, permissions |
| ResourceApiTest | 8 | generic resource CRUD + authz |
| RoleAccessTest | 7 | role enforcement |
| SaleFlowTest | 7 | sale processing |
| AuthTest | 6 | login/refresh/logout |
| PurchaseOrderFlowTest | 3 | PO lifecycle |
| SeederCredentialTest | 3 | seeder credential guard |
| ExampleTest ×2 | 2 | scaffold smoke |

**Gaps for Phase 2+:** no dedicated credit-repayment, shift open/close, transfer receive, or delivery-payment test files observed — verify coverage during S2 tasks before assuming.

## Phase 0.2 exit notes

- API surface is small and generic — Phase 1 route review (S1-001..007) is tractable.
- Authorization is centralized in `Authorizer` — single point to audit deeply in Phase 3.
- Validation is inline everywhere — S1-013/014 will need careful per-op review.
- `$guarded = []` on all models + generic `{resource}` writes = mass-assignment relies entirely on `TableRegistry` column whitelists — verify whitelist completeness in S1-032.
