# Phase 7 — Synchronisation & Cross-Platform Parity (S7-001 … S7-017)

**Date:** 5 December 2026 · Evidence: `docs/sync/*` (9 docs), `pos-desktop/src/localapi/{bridge,schema,util,server,resources,services}.ts`, `backend/app/Services/SyncService.php`, test suites (75 phpunit incl. 5 sync tests, 27 desktop parity incl. 8 sync tests, 16/16 live e2e).

## Lifecycle & states (S7-001, S7-003, S7-004)

Documented in `docs/sync/SYNC_ARCHITECTURE.md` + `SYNC_PROTOCOL.md`: single coordinator `bridgeTick` → ordered lanes **bootstrap → push → pull**. Outbox states: `pending → pushed | failed`; cursors in `sync_cursors`; conflicts in `sync_conflicts`; remoteState exposes lastPush/Pull, openConflicts, deviceId, bootstrap state. Local accepted writes persist to `remote_outbox` (kind: `op`|`resource`|`rpc`) before returning success — durable SQLite (S6-009).

## Classification & idempotency (S7-002, S7-005)

- `LOCAL_OP_TYPES` (16) offline-writable; `REMOTE_ONLY_OP_TYPES` (6) forwarded/rejected — verified `services.ts` + S0-040.
- `op_id` uuid generated per op; server `sync_operations` ledger dedupes retries — e2e replay test proves exactly-once; batched `op` rows ≤20/request.

## Pull safety (S7-006, S7-007, S7-008, S7-009, S7-010)

- Pull = cursor pages (`sync_changes` seq > cursor), per-change `db.transaction` savepoints — one bad change isolated to `sync_conflicts`, feed never stalls (D4 fix verified by tests).
- `applyRemoteChange` upserts by remote id; remote→local FK rewrite via `id_map` + `rewriteForLocal` (D1/D2 fixes); repeated pulls idempotent (e2e echo-back test).
- `PULL_DENY` enforced in `bridge.ts:669` + `util.ts:70` — audit_logs/offline_queue/users/profiles/user_roles/api_tokens/app_config/remote_outbox/schema_meta/sync_* never pulled.
- `id_map` durable table (schema.ts:479, unique remote_id index); `local_ids` preserved through resource writes (server.ts:313) so later PATCH/DELETE resolve remote ids; missing mapping → safe failure recorded in sync_conflicts (traceable via /sync/conflicts API).

## Offline rule & local continuity (S7-011, S7-012)

`REMOTE_MAX_OFFLINE_HOURS = 72` unchanged (bridge.ts:12); remoteState warning ok/warning/expired/never; expired → sync paused, queue preserved (no retry hammering). Local POS unaffected — all LOCAL_OP_TYPES keep working offline (parity tests).

## Validation/permission/business parity (S7-013…S7-016)

- Laravel `Authorizer` ≡ desktop `authorize()` case-for-case (Phase 3 S3-012); service-level role checks identical.
- Validation mirrored: Phase 2 negative-amount guards added to BOTH `SaleService`/`PurchaseService` (PHP) and `localapi/services.ts` — parity tests cover cashier denials + financial invariants.
- Business outcomes: sale→items+payments+stock deltas atomic both engines; wholesale price enforcement server-side + local effectivePrice; credit balances identical semantics.
- Parity tests: 27/27 desktop (incl. 8 sync-engine tests) + phpunit sync suite — equivalent outcomes proven for supported ops.

## Failure scenarios (S7-017)

Reconnect → push backlog (batched, idempotent) → pull catch-up; interrupted sync resumes from `sync_cursors`; app restart preserves outbox/cursors/id_map; duplicate replay deduped by op_id; partial failure → per-change conflict records, feed continues. All covered by e2e-sync 16/16 + unit tests.

## Phase 7 exit

Push/pull/mapping/retry/parity all proven by repeatable automated tests against the real Laravel server. Known honest gaps (from sync report): raw REST `resource` writes lack server-side idempotency (R6 — catalog duplicates possible on retry); conflict-resolution UI absent (API exists). Both documented in `docs/sync/RISK_REGISTER.md`.
