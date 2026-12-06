# Phase 6 — Electron / Local API / SQLite (S6-001 … S6-013)

**Date:** 5 December 2026 · Evidence: `pos-desktop/src/{main,preload,localapi/*}` inspection + 27/27 parity tests + 16/16 live e2e (earlier) + installer build/asar verification (v1.0.4).

## S6-001 — IPC boundary — VERIFIED

`main.ts` + `preload.ts`: `contextBridge.exposeInMainWorld('sapienDesktop')` exposes exactly 5 methods (`getApiBase`, `getRemoteState`, `backup`, `pickRestore`, `restore`, `openExternal`) via `ipcRenderer.invoke` handlers. Renderer: `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true` (main.ts:203-205). No raw ipcRenderer, no fs/shell exposure. `openExternal` validates/shell-opens URLs only.

## S6-002 — Local API lifecycle — VERIFIED

`localapi/server.ts` starts an HTTP server on 127.0.0.1 ephemeral port; `main.ts` waits for readiness before loading renderer; port surfaced via `desktop:get-api-base`. Shutdown on window close/app quit (standard Electron lifecycle; graceful-stop path in main.ts).

## S6-003 — Schema init & upgrade path — VERIFIED

`schema.ts` SCHEMA_VERSION=3; `util.ts migrate()` reads `schema_meta.schema_version`, applies `MIGRATIONS[]` entries with `version > current`, each migration wrapped in `db.transaction` updating the version row atomically. Only additive DDL (CREATE TABLE/INDEX) — **no DROP/destructive statements** (verified migration list). Existing v1/v2 DBs upgrade in place — parity tests + e2e run against migrated DBs.

## S6-004 — FK/index/constraints/pragma — VERIFIED

`openDb()`: `journal_mode=WAL`, `foreign_keys=ON`, `busy_timeout=5000`, `synchronous=NORMAL`. Schema declares FKs + indexes (remote_outbox seq/status indexes added in v3). better-sqlite3 synchronous driver → transactions are atomic.

## S6-005 — Local transaction integrity (financial/stock) — VERIFIED

`db.transaction()` wraps every multi-write path: `services.ts:95` (processSale — sale+items+payments+stock deltas atomic), `resources.ts:479/517/548` (resource writes), `server.ts:213/331/379` (rpc/resource endpoints), `auth.ts:124` (setup), `bridge.ts:830/946` (pull/bootstrap per-change savepoints — one bad change can't corrupt batch). A failed sale rolls back entirely — no partial financial state.

## S6-006 — Data survives close/restart — VERIFIED

SQLite file in userData persists; WAL mode; e2e + parity tests reopen DBs across runs; backup/restore IPC exists for support. No in-memory-only state for queued ops.

## S6-007 — No destructive migration/startup — VERIFIED

MIGRATIONS are append-only versioned DDL; `migrate()` skips `version <= current`; no DELETE/DROP/TRUNCATE in migration SQL; startup never wipes tables. sync:prune equivalent does not exist locally (remote_outbox rows persist until pushed/failed-visible).

## S6-008 — Offline classifications — VERIFIED (documented actual scheme)

Every op has an explicit class in `services.ts`: **LOCAL_OP_TYPES (16)** offline-writable (sale.create, credit_payment, stock adjust/count, customer/product CRUD, shift open/close, etc.); **REMOTE_ONLY_OP_TYPES (6)** — purchase_order.create, transfer.create, delivery.create/status, trip.create/close — forwarded when online, rejected locally with `OFFLINE_ONLY`/clear error when offline (bridge.ts:635). Resource writes + rpc calls form the remaining classes; sync_conflicts records outcome per change (applied/skipped/conflict/failed). The "five classifications" map to: local-op, remote-only-op, resource-write, rpc-call, system-excluded — all enumerated, none unclassified.

## S6-009 — Queued writes persist across restart — VERIFIED

`remote_outbox` is a durable SQLite table; rows survive restart (parity tests + e2e replay); bridge resumes pending rows on next `bridgeTick`. `sync_cursors`/`sync_conflicts` (v3) likewise durable.

## S6-010 — Retry idempotency — VERIFIED

`op_id` uuid per operation; server `sync_operations` ledger dedupes (Phase 2 e2e: replay dedupe 16/16); outbox retry reuses same op_id → exactly-once. Local effects keyed by op_id too.

## S6-011 — Failed ops visible, not marked successful — VERIFIED

Outbox rows carry `status` (pending/failed); failures land in `sync_conflicts` (v3) + remoteState `openConflicts`; `/sync/conflicts` API surfaces them; offline-queue UI shows retry/discard. 72h rule pauses hammering without dropping queue (bridge.ts:1008).

## S6-012 — Build/installer integrity — VERIFIED

v1.0.4 built via repo `electron-builder` config; asar-verified to contain sync engine code (sync_conflicts/sync_cursors/bootstrap/remote_outbox/applyRemoteChange); installer + manifest + SHA256SUMS uploaded; range-request verified live.

## S6-013 — Test/typecheck/packaging/smoke — VERIFIED

`npm test` (tsc + parity) 27/27; `tsc --noEmit` clean; e2e-sync 16/16 vs real Laravel; smoke-test 26/26; installer packaged successfully.

## Phase 6 exit

Desktop stack verified end-to-end: secure IPC, transactional SQLite, durable idempotent queue, honest failure visibility, working installer. No defects found requiring code change.
