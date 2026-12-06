# Sync Contract (v1)

Protocol between Electron desktop (`pos-desktop`) and Laravel backend
(`backend`). Both sides are versioned independently; see Compatibility.

## Authentication

- `POST /api/v1/auth/login` {email,password} → `{data:{access_token,
  expires_at, user}}`. Sanctum bearer token, 30-day TTL. Desktop stores the
  token in `app_config` (`remote_token`) and re-logins on expiry.
- Every sync endpoint requires `Authorization: Bearer <token>` +
  `auth:sanctum` + throttle 240/min.

## Device identity

- Desktop generates `device_id` (UUID) once, persists in `app_config`.
- `POST /api/v1/sync/device` `{device_id, name?}` registers/updates the
  device for the authenticated user (upsert on `(user_id, device_id)`).
- `device_id` is sent on `/sync/push` (body), `/sync/pull` and
  `/sync/bootstrap*` (query). Server records `last_seen_at` and
  `last_pull_seq` for retention decisions. Enforcement of "registered
  devices only" is **POLICY REQUIRED** — currently advisory.

## Push — `POST /api/v1/sync/push`

Request: `{device_id?, operations: [{op_id: uuid, type: string,
payload: object}]}` — max 100 ops per call.

Response: `{data:{results:[{op_id, type, status, result?, error?, code?,
server?}]}}` where status ∈ `accepted | duplicate | conflict | retryable |
rejected`.

- Exactly-once: `sync_operations.op_id` claim inside the business
  transaction; replay returns stored result as `duplicate`.
- `conflict` carries `server` record for `_base_updated_at` mismatches and
  stock shortages (`INSUFFICIENT_STOCK`). Client must preserve the op and
  surface the conflict — never auto-retry a conflict as-is.
- `retryable` = transient; client retries with backoff, op is never dropped.
- Op types: see `SyncService::processOperation` (22 types). Unknown type →
  `rejected/UNKNOWN_OPERATION`.

## Pull — `GET /api/v1/sync/pull?cursor=<seq>&limit=<1..1000>&device_id=<uuid>`

Response: `{data:{cursor, has_more, changes:[{seq, table, action, id, data,
changed_at}]}}`.

- `cursor` = last consumed `sync_changes.seq`. Monotonic bigserial — never
  timestamp-based; safe under concurrent commits.
- `cursor > max_seq` → `409 INVALID_CURSOR` (client must re-bootstrap).
- `action` = `upsert|delete`; `data` = full row snapshot (null on delete =
  tombstone).
- Row-level authorization identical to resource reads (`canPull`):
  audit_logs/offline_queue never sent; profiles/user_roles/shifts scoped by
  role. The cursor still advances past filtered rows.
- When `device_id` is present, server updates `sync_devices.last_pull_seq`.

## Bootstrap — snapshot + catch-up

1. `GET /api/v1/sync/bootstrap` → `{data:{snapshot_cursor, tables:[...]}}`.
   `snapshot_cursor` = `sync_changes` max seq at manifest time. `tables` =
   FK-safe ordered list of syncable tables for this user.
2. `GET /api/v1/sync/bootstrap/{table}?after=<id>&limit=<1..1000>` →
   `{data:{rows:[...], next_after, done}}`. Keyset pagination on `id`
   (UUID) ordered ascending; same authorization/scope as pull.
3. Client applies rows in table order, FK-safe, per-page transactions,
   checkpointing `after` per table. Rows inserted/updated/deleted during
   bootstrap have `seq > snapshot_cursor` and are delivered by the normal
   pull afterwards — no gap, no overlap hazard (upserts are idempotent).
4. Bootstrap completes when every table reports `done`; client then sets
   `remote_cursor = snapshot_cursor` and resumes incremental pull.

Excluded from bootstrap (same as pull deny + system tables): users,
profiles, user_roles, audit_logs, offline_queue, api_tokens, app_config,
sync_operations, sync_changes, remote_outbox, id_map, schema_meta.

## Compatibility

- Desktop schema_version (SQLite `schema_meta`) and server migrations are
  independent; the sync protocol is v1.
- Unknown op types / unknown payload fields: server `Arr::only` whitelists
  payload columns — unknown fields are dropped server-side **only inside
  typed ops**; raw resource writes reject unknown columns (422). Desktop
  must not rely on silent field drops.
- Older desktops keep working: new endpoints are additive; pull/push
  contracts unchanged.
