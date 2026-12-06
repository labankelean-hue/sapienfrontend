# Sapien Sync — Architecture & Baseline Report

Status: Gates A–G implemented and verified (see END_TO_END_VERIFICATION.md).
Gates H–I partially done (benchmarks recorded; release packaging not run).
Scope: Laravel backend (`backend/`) ↔ Electron desktop (`pos-desktop/`).

## 1. What exists today (verified in code)

### Online side (Laravel 13, SQLite/MySQL-capable, Sanctum)

- `sync_changes` — append-only change feed. `seq` bigserial cursor, written by
  Eloquent observers (`App\Support\SyncLog`) inside the same DB transaction as
  the business write. Observed tables: all catalog, sales, purchase, logistics,
  ops tables (27 models). `data` = full row JSON; `action` = upsert|delete.
- `sync_operations` — idempotency ledger keyed by client `op_id` (UUID PK).
  `SyncService::executeOnce` claims the op inside the business transaction and
  stores the durable result; replays return `duplicate`.
- `SyncService::processOperation` — canonical handlers for 22 op types
  (customer/product/supplier/store create+update, profile.update, shift.open/
  close, sale.create, credit_payment.create, stock_movement.create,
  stock_count.create, purchase_order.create, purchase.create, transfer.create,
  delivery.create/status, trip.create/close). Updates honor
  `_base_updated_at` optimistic concurrency → `SyncConflictException`.
- `POST /api/v1/sync/push` — accepts `{device_id?, operations[≤100]}`, returns
  per-op `{status: accepted|duplicate|conflict|retryable|rejected}`.
- `GET /api/v1/sync/pull?cursor&limit` — seq-cursor pages, row-level filtering
  in `SyncController::canPull` (denies audit_logs, offline_queue; scopes
  profiles/user_roles/shifts by role).
- `GET /api/v1/sync/state` — max seq + server time.
- Canonical services: `SaleService`, `StockService`, `CreditService`,
  `PurchaseService`, `TransferService`, `DeliveryService`, `TripService` — all
  transactional, row-locked where needed, emit audit + feed entries.
- Tests: `tests/Feature/SyncApiTest.php` covers idempotent replay, rollback on
  rejection, conflicts, insufficient stock, pull cursors, tombstones, and
  per-user shift scoping.

### Desktop side (Electron, better-sqlite3, embedded HTTP API on 127.0.0.1)

- Local schema mirrors Laravel 1:1 (`src/localapi/schema.ts`, version 2),
  `PRAGMA foreign_keys = ON`, WAL.
- `remote_outbox` — durable outbound queue (`kind: op|resource|rpc`).
- `sync_changes` (local) — local change feed so the SPA uses the same API
  contract offline; also emits on every local write.
- `sync_operations` (local) — local op idempotency.
- `id_map` — local↔remote UUID mapping by natural key
  (sku/phone/code/name/plate_no).
- `bridge.ts` — 60 s `bridgeTick`: drain outbox → pull `/sync/pull` pages and
  apply inside one transaction per page; `remoteState()` exposes link/reach/
  pending/cursor; 72 h offline rule (warn 24 h).
- Credentials: remote URL/email/password stored in `app_config`, password
  encrypted via Electron `safeStorage`.
- `pushRemoteOp`/`pushRemoteRpc` — immediate push for remote-only op types
  (purchase_order, transfer, delivery.*, trip.*).

## 2. Confirmed defects (evidence)

| # | Defect | Evidence | Impact |
|---|--------|----------|--------|
| D1 | **Pull stalls permanently on any remote sale/shift/trip** | `sales.cashier_id`, `shifts.cashier_id`, `trips.driver_id` are `NOT NULL REFERENCES users(id)` (schema.ts); `users`/`profiles`/`user_roles` are in `PULL_DENY` and never synced; pulled `data` keeps remote user UUIDs; `foreign_keys = ON`. First remote row with a user FK aborts the whole page transaction; cursor never advances. | Sync deadlocks once server-side sales exist. |
| D2 | **FK columns inside pulled rows are not id-rewritten** | `pullRemoteChanges` maps only the row's own `id` via `id_map`/natural key; `customer_id`, `product_id`, `branch_id`, etc. keep remote UUIDs. If a local row exists under a different local id, FK points nowhere → same stall as D1. | Data corruption or stall for pre-linked local data. |
| D3 | **`localNewer` guard is a no-op** | bridge.ts ~L526: result computed, then an empty `if` block — remote writes always overwrite local rows regardless of `updated_at`. | Silent overwrite of pending local edits (violates conflict policy). |
| D4 | **One bad change kills the whole pull page** | Single `try/catch` around the page loop rethrows → transaction rolls back → cursor stuck → infinite retry of the same page. | One malformed/unauthorized row blocks all sync. |
| D5 | **No bootstrap / initial load** | On link, pull starts at server `cursor=0` of `sync_changes`, which only contains changes since the feed existed. Historical rows never arrive. | Fresh installs get an empty POS. |
| D6 | **`device_id` never initialized** | `getConfig(db,'device_id')` read in bridge.ts; nothing ever writes it. | Push `device_id` always null; no device identity. |
| D7 | **Push is one HTTP request per operation** | `sendOne` wraps a single op per `/sync/push` call although the API accepts 100. | ~N requests per drain; poor reconnect performance. |
| D8 | **No server-side device registry or cursor tracking** | `device_id` accepted but never persisted; no way to know which devices are alive for retention. | Cannot safely prune `sync_changes`. |
| D9 | **No retention for `sync_changes`** | Table grows forever; also no cursor-expiry path. | Unbounded growth; long-offline devices eventually pull huge backlogs. |
| D10 | **Conflict/failure records not surfaced** | `remote_outbox.status='failed'` rows exist but no conflict table, no UI/API surface, no retry path. | Failed ops are invisible; spec requires preserved+actionable conflicts. |
| D11 | **Remote-only ops bypass idempotent ledger?** | `pushRemoteOp` does use `/sync/push` → `sync_operations` — OK. But `kind='rpc'`/`kind='resource'` outbox rows have generated `op_id`s (`METHOD:table:timestamp`) that are NOT idempotent on the server (raw REST writes). | Retried resource writes can duplicate rows (e.g., re-POST insert). |
| D12 | **72 h rule pauses sync silently** | `bridgeTick` returns early when `warning==='expired'`; queue preserved but user gets no recovery path beyond waiting for contact. | Spec wants durable recovery; acceptable as policy but must be surfaced. |

## 3. Coverage matrix (summary — full detail in ENTITY_PARITY_MATRIX.md)

- Server→desktop feed covers 27 observed tables; desktop applies all except
  `PULL_DENY` (users, profiles, user_roles, audit_logs, offline_queue, system
  tables). `audit_logs` is intentionally not pulled (sensitive); local audit is
  device-local.
- Desktop→server push covers 22 typed ops + raw resource writes for catalog
  CRUD not in the op set.
- Missing entirely: bootstrap/snapshot, device registration, change-feed
  retention, conflict surface, batched push, pull-side id rewriting.

## 4. Policy questions

Decisions taken 2026-12-06: offline session keeps current behavior (no
invented expiry/revocation — server rejection drives re-login); rejected
sales keep the local row with compensating stock reversal; sync conflicts
use the type-specific rules in CONFLICT_POLICY.md.

Still open:

1. **Multi-user devices**: desktop `users` are device-local; remote staff
   identities cannot be represented. Current workaround maps the linking user.
   Decision needed: shadow users vs. single-operator assumption.
2. **Branch scoping**: server has `branch_id` but no tenant concept; pull
   returns all rows the user can read. Confirm single-tenant-per-install is
   the intended deployment.
3. **72 h offline limit**: product rule — keep, but define UX for expiry.
4. **Audit logs**: confirm audit history stays server-side only.
5. **Resource (raw REST) writes**: catalog creates/updates forwarded as raw
   REST bypass op idempotency — decide whether to migrate them to typed ops.

## 5. Environment notes

- Backend: PHP 8.4 CLI + Composer available; SQLite dev DB; tests use
  in-memory SQLite (`php artisan test`).
- Desktop: `npm run compile` (tsc → dist-electron), `npm test` →
  `test/parity.test.js` (node, better-sqlite3, no Electron needed for localapi).
- `SAPIEN_USER_DATA_DIR` env var isolates the desktop profile for testing.
- Repo has unrelated uncommitted changes; nothing was committed.
