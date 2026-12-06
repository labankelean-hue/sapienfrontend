# Lovable Data Bridge — Integration Guide

The Sapien POS (Laravel/MariaDB) exposes a protected, versioned, read-only
export API that a Lovable destination pulls from. MariaDB is never exposed
directly; only the approved table/field manifest leaves the system.

- **Contract (machine-readable):** `docs/sync/BRIDGE_API_CONTRACT.json`
- **Base URL:** `https://<sapien-pos-host>/api/bridge/v1`
- **Kill switch:** `BRIDGE_ENABLED=false` disables all bridge endpoints.

## 1. Credentials (placeholders — configure as secrets)

The POS side issues a Sanctum token for a dedicated bridge user (manager+
role required). On the POS server:

```php
$user = App\Models\User::where('email', 'bridge@<destination>.example')->first();
$token = $user->createToken('lovable-bridge')->plainTextToken;
```

On the Lovable side, store these as environment secrets — never commit them:

| Variable | Value |
| --- | --- |
| `SAPIEN_BRIDGE_BASE_URL` | `https://<sapien-pos-host>/api/bridge/v1` |
| `SAPIEN_BRIDGE_TOKEN` | `<sanctum-token>` |

Every request sends `Authorization: Bearer $SAPIEN_BRIDGE_TOKEN`.

## 2. Export flow

1. `GET /manifest` — fetch the approved tables in FK-safe order, their
   exportable `fields`, `cursor_column`, and batch `limits`. Cache it, but
   re-fetch periodically; `contract_version` changes are breaking.
2. For each table **in manifest order** (parents before children):
   - `GET /exports/{table}?limit=<n>` with no `cursor` for the first batch.
   - Persist `cursor_out` after every batch; pass it back as `cursor` until
     `has_more` is `false`.
   - Upsert every row by `id` into your destination tables.
   - `POST /batches/{batch_id}/ack` with `ack_status: "applied"` (or
     `"received"` once stored, `"failed"` + `detail` on error).
3. Incremental sync: keep each table's final `cursor_out` and poll
   `GET /exports/{table}?cursor=<cursor_out>` on a schedule. New and updated
   rows arrive in the same batch/ack format.

## 3. Resumability & idempotency

- **Resume:** store `cursor_out` per table durably (destination DB). If the
  process dies mid-table, restart from the last stored cursor — rows are
  keyset-paginated so nothing is skipped or duplicated.
- **Idempotent issue:** send a unique `request_id` (or `Idempotency-Key`
  header) per batch request. Replays return the identical stored batch with
  `replayed: true` — safe to retry after timeouts.
- **Idempotent ack:** repeating the same `ack_status` is a no-op
  (`replayed: true`). `received → applied` is allowed; `failed` may be
  retried; `applied` is terminal (409 afterwards).
- **Batch status:** `GET /batches/{batch_id}` returns status without rows.

## 4. Consistency notes & limitations

- Deletes are hard deletes — **no tombstones**. Run periodic full re-exports
  (drop stored cursors) for reconciliation.
- `mutation_tracking` per table: `updated_at` tables re-export on update;
  `created_at`-only tables are effectively append-only (in-place updates are
  not detected); `none` (e.g. `expense_categories`, `transfer_items`) are
  snapshot tables — re-export them fully on each sync.
- Rows written while an export is in flight are captured by later polls as
  long as their cursor value sorts after the last exported position.
- The destination should treat batches as at-least-once and rely on upsert
  by `id` for deduplication.

## 5. Error handling

| HTTP | `code` | Meaning | Action |
| --- | --- | --- | --- |
| 401 | `UNAUTHENTICATED` | Missing/invalid token | Check `SAPIEN_BRIDGE_TOKEN` |
| 403 | `FORBIDDEN` | Token user lacks manager+ role | Ask POS admin to fix role |
| 404 | `NOT_FOUND` | Table not in manifest / bridge disabled / unknown batch | Re-fetch manifest |
| 409 | `INVALID_CURSOR` / `BATCH_ALREADY_ACKED` | Stale cursor; terminal ack | Restart table export / stop acking |
| 422 | `VALIDATION_ERROR` | Bad ack body | Fix request |
| 429 | — | Rate limited (120 req/min) | Back off and retry |

## 6. Security notes

- Only manifest-approved tables/fields are emitted; credentials, sessions,
  tokens, `national_id`, `bank_details`, `device_info`, audit logs and sync
  internals are excluded (see contract `field_exclusions`).
- The bridge is read-only — it cannot mutate POS data.
- All batch issues and acknowledgements are written to `audit_logs`.
- Rotate the Sanctum token like any credential; revoke via
  `$user->tokens()->where('name','lovable-bridge')->delete()`.
