# Sync Protocol — wire reference (v1)

Base: `{server}/api/v1` (Laravel) and `http://127.0.0.1:{port}/api/v1`
(desktop local API). Auth: `Authorization: Bearer <token>`.

## Endpoints — server (Laravel)

| Method | Path | Purpose |
|---|---|---|
| POST | `/auth/login` | email+password → Sanctum token (30 d) |
| POST | `/sync/device` | register/refresh device `{device_id, name?}` |
| GET | `/sync/state` | `{user_id, cursor, server_time}` |
| GET | `/sync/pull?cursor&limit&device_id` | change feed page |
| POST | `/sync/push` | `{device_id?, operations[≤100]}` → per-op results |
| GET | `/sync/bootstrap` | `{snapshot_cursor, tables[]}` manifest |
| GET | `/sync/bootstrap/{table}?after&limit&device_id` | keyset page of rows |

Op `status` values: `accepted`, `duplicate`, `conflict` (carries `server`
record), `retryable`, `rejected` (carries `code`).

Change row: `{seq, table, action: upsert|delete, id, data, changed_at}`.
Bootstrap row: raw table row (same shape as `data`).

Cursor semantics: `seq` is a monotonic bigserial — never timestamps.
`cursor > max_seq` → `409 INVALID_CURSOR` → client must re-bootstrap
(desktop does this automatically).

## Endpoints — desktop local API (consumed by the SPA, unchanged contract)

| Method | Path | Purpose |
|---|---|---|
| GET | `/sync/state` | local feed cursor |
| GET | `/sync/pull` | local change feed (SPA offline reads) |
| POST | `/sync/push` | local op intake → local apply + remote_outbox |
| GET | `/sync/conflicts` | open sync conflicts |
| POST | `/sync/conflicts/resolve` | `{ids:[...]}` mark resolved |
| GET | `/desktop/remote-state` | link/reach/bootstrap/pending/conflict health |
| POST | `/desktop/link` `/desktop/unlink` | manage remote link |
| POST | `/desktop/sync-now` | kick bridge tick |
| POST | `/desktop/bootstrap` | force full re-bootstrap |

## Desktop → server payload rules

- Op ids MUST be UUIDs (`operations.*.op_id: uuid` validated server-side).
- `op` outbox rows are batched ≤20 per `/sync/push` call (server max 100).
- `resource`/`rpc` outbox rows are sent individually; `resource` writes are
  raw PostgREST calls and are NOT server-idempotent (known gap, R6).
- Outbound ids: local UUIDs are rewritten to remote ids via `id_map`;
  user-reference fields map to the remote user id of the linking account.

## Server → desktop payload rules

- `users`, `profiles`, `user_roles`, `audit_logs`, `offline_queue` and all
  `sync_*`/system tables are never sent.
- FK columns (`*_id`) are rewritten remote→local via `id_map`; the three
  hard `users` FKs (`sales.cashier_id`, `shifts.cashier_id`,
  `trips.driver_id`) additionally map the linking remote user to the local
  link user and materialize non-loginable shadow users for other remote
  staff ids.
- Deletes arrive as tombstones (`action=delete`, `data=null`) and are hard
  deletes locally (local FKs cascade as defined in schema.ts).

## Health model (no single "online" flag)

`remoteState()` returns: `linked`, `reachable` (fresh contact ≤10 min),
`authExpired`, `warning` (ok|warning|expired|never, 72 h rule),
`pendingRemoteOps`, `remoteCursor`, `deviceId`, `bootstrap`
(done|pending|running|failed) + `bootstrapTable`, `lastPushAt`,
`lastPullAt`, `openConflicts`.
