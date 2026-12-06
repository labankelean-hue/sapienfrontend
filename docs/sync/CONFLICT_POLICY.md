# Conflict Policy

## Principles

- Ledger events (sales, payments, stock movements, purchases, shifts,
  credit payments) are **immutable/idempotent operations** — never
  last-write-wins. Exactly-once via `op_id` on both sides.
- Mutable catalog/settings rows use **optimistic concurrency**
  (`_base_updated_at`) on push; mismatches return `conflict` + server row.
- Nothing is silently discarded: every unresolved divergence lands in
  `sync_conflicts` (desktop) or `remote_outbox.status='failed'` +
  `sync_conflicts` (push side), both inspectable via
  `GET /api/v1/sync/conflicts`.

## By direction

### Push (desktop → server)

| Outcome | Handling |
|---|---|
| `accepted`/`duplicate` | Outbox row → `sent`. |
| `conflict` | Outbox row → `failed`; conflict recorded with the server record for merge/retry. Client must NOT auto-retry unchanged — fix payload or accept server state first. |
| `rejected` | Outbox row → `failed` + conflict record (validation/authorization). |
| `retryable` | Attempts++ ; retried on later ticks with the batch. Never dropped. |

### Pull (server → desktop)

| Situation | Handling |
|---|---|
| Remote row older than local (`updated_at` compare) | Remote write **skipped**, conflict recorded (`remote_older_than_local`) — local pending edit wins locally; the push lane carries it upstream where server-side concurrency decides. |
| Apply failure (FK violation, bad payload, etc.) | Change skipped for this row only, conflict recorded with full payload; cursor still advances (evidence preserved). |
| Delete tombstone | Hard delete locally; children rely on feed order + local FK cascades. |

### Identity

- Natural-key merging only for server-UNIQUE keys (branches.name,
  categories.name, products.sku, suppliers.code, stores.code,
  vehicles.plate_no). Ambiguous local matches are never merged.
- `customers.phone` is NOT a merge key (non-unique) — independent creations
  on both sides remain distinct records.
- User references: linking remote user → local link user; other remote
  staff → non-loginable shadow `users` rows (FK integrity, no access).

## Resolution policy (decided 2026-12-06 — type-specific rules)

`recordConflict` assigns the initial status deterministically by conflict
type; manual review remains available via `GET /api/v1/sync/conflicts` +
`POST /api/v1/sync/conflicts/resolve`.

| Conflict type | Initial status | Rationale |
|---|---|---|
| pull/bootstrap, table has no local schema | `resolved` | Structurally unappliable — the cursor already advanced; payload retained for audit. |
| pull/bootstrap, `remote_older_than_local` | `resolved` | Local copy wins by rule; remote row preserved in payload. |
| pull/bootstrap apply failure on a real table | `open` | Genuine divergence — needs review. |
| push `conflict`/`rejected`/HTTP failure | `open` | Server rejected business work — never auto-dismissed. Rejected stock-affecting ops (`sale.create`, `purchase.create`, `stock_movement.create`) already get a compensating stock reversal at push time; the business row is kept. |

Related decisions (same date):

- **Offline session**: no invented expiry — the stored device credential is
  used until the server rejects it; 401 → re-login via `/auth/me`-validated
  token. The 72 h offline window remains an advisory warning only.
- **Server-rejected sale**: the local sale row is kept (no void status
  exists in the schema); its stock effect is reversed via a compensating
  `stock_movements` row (`reference='reversal:{op_id}'`, idempotent) and the
  rejection stays an open push conflict for review.

## POLICY REQUIRED (unresolved)

1. UI for reviewing/resolving `sync_conflicts` (API exists; no screen yet).
2. Auto-retry policy for `conflict` ops after local data is corrected.
3. Whether raw REST `resource` writes should be migrated to typed ops for
   server-side idempotency (currently retried writes can duplicate).
4. Shadow-user display names (currently `Remote user <id8>`).
