# Phase 0.4 — Electron, Local API, and SQLite Inventory (S0-030 … S0-037)

**Date:** 5 December 2026 · Discovery only. All paths under `pos-desktop/` (~5,400 LOC TS + scripts/tests).

## S0-030 — Electron main/preload/renderer/IPC/security (VERIFIED)

- `src/main.ts` (283 ln): creates `BrowserWindow` (min 1024×700), starts embedded HTTP API on **`127.0.0.1` only** (verified `listen(port,'127.0.0.1')` — not exposed to LAN), serves built `renderer/` SPA same-origin, runs `startBridgeLoop()` (sync tick throttled to 60 s), IPC handlers: `desktop:get-api-base`, `get-remote-state`, `backup`, `pick-restore`, `restore`, `open-external` (shell.openExternal). DB path under Electron `userData`; WAL sidecars cleaned on DB replace (line ~176).
- `src/preload.ts` (18 ln): `contextBridge.exposeInMainWorld('sapienDesktop', …)` — narrow API only.
- **Security settings verified good:** `contextIsolation:true`, `nodeIntegration:false`, `sandbox:true`, `webSecurity:true`, `allowRunningInsecureContent:false`. No `webSecurity:false`, no remote content loaded (only `http://127.0.0.1:{port}/`).
- Renderer = the same SPA bundle built by `scripts/build-renderer.js` into `pos-desktop/renderer/` — detects desktop via `window.sapienDesktop` (`client.ts` IS_DESKTOP).

## S0-031 — Embedded local API (VERIFIED, `src/localapi/server.ts` 426 ln)

- Node `http` server implementing the **same `/api/v1` contract** as Laravel: `/up`, `setup/status`, `setup/admin` (first-run), `auth/{login,me,refresh,logout}`, `staff` POST, `desktop/{remote-state,link,unlink,sync-now,bootstrap}`, `sync/{state,pull,push,conflicts,conflicts/resolve}`, `rpc`-equivalent via `services.applyOp`, and generic `/api/v1/{table}` resource CRUD (PostgREST-style select/filters/embeds via `resources.ts`+`relations.ts`).
- Auth: `localapi/auth.ts` — bcryptjs password verify, token table, first-run setup guard.
- Error handling: `ApiError` type with status/code/details — mirrors Laravel `ApiException` shape.

## S0-032 — Local business operations (VERIFIED, `services.ts` 872 ln)

- `LOCAL_OP_TYPES` (16): customer.create/update/delete, product.create/update, profile.update, shift.open/close, sale.create, credit_payment.create, stock_movement.create, stock_count.create, supplier.create/update, store.create, purchase.create.
- `REMOTE_ONLY_OP_TYPES` (6): purchase_order.create, transfer.create, delivery.create/status, trip.create/close — **classified remote-only, not offline-writable**.
- `executeOnce`/`processOperation` — local `sync_operations` idempotency ledger mirroring server semantics (duplicate/accepted/rejected/conflict/retryable outcomes).
- `processSale` enforces channel/price-tier (wholesale) parity with Laravel `SaleService`.

## S0-033 — SQLite schema/migrations/transactions (VERIFIED, `schema.ts` 568 ln, `util.ts`)

- `SCHEMA_VERSION = 3`; `MIGRATIONS[]` array — v1 base schema, v2 wholesale columns (`products.wholesale_price`, `sales.channel`, `sale_items.price_tier`), v3 sync tables (`sync_conflicts`, `sync_cursors`, outbox indexes). Applied via `PRAGMA user_version` mechanism (verify detail in S6-003).
- Pragmas (`util.ts:78-81`): `journal_mode=WAL`, `foreign_keys=ON`, `busy_timeout=5000`, `synchronous=NORMAL` — correct settings.
- `openDb` uses `better-sqlite3` (synchronous); `db.transaction()` used for writes (verify per-op in S6-005).

## S0-034 — Outbox/queue persistence (VERIFIED, `bridge.ts` 1,094 ln)

- `remote_outbox` table: kinds `op` (batched ≤20/req) + `resource`/`rpc` individual; statuses pending/sent/failed; `attempts`, `last_error`, `sent_at`. Persists in SQLite → survives restart (S6-009 verify).
- `id_map` (local↔remote UUID mapping, unique remote index), `sync_conflicts` (durable, open/resolved), `sync_cursors` (stream checkpoints), `sync_operations` (op idempotency), `app_config`/`schema_meta` KV.
- `PULL_DENY` set: offline_queue, users, profiles, user_roles, api_tokens, app_config, remote_outbox, schema_meta, sync_operations, sync_changes — never pulled.
- **72-hour rule verified in code:** `REMOTE_MAX_OFFLINE_HOURS = 72` (`bridge.ts:12`); `remoteState` computes `hoursRemaining`, `warning: ok|warning|expired|never`; expired → sync paused, queue preserved, no hammering (`bridge.ts:1065`).

## S0-035 — Packaging/installer/verification (VERIFIED)

- `electron-builder.yml`: Windows NSIS target, `artifactName: SapienPOS-Setup-${version}-${arch}.${exe}`, plus Linux target config; `scripts/package-release.js` emits manifest+SHA256SUMS.
- Scripts: `build-renderer.js`, `package-release.js`, `verify-release.js` (manifest/size/sha256/version checks), `smoke-test.js` (26-check local API integration), `test-download-server.js`.
- Tests: `test/parity.test.js` (588 ln, node:test — 26 tests last run) + `test/e2e-sync.js` (222 ln, live-server e2e — 16 checks).
- Platforms: Windows (built/released); Linux config exists but unverified (S10-011 = P4 deferred).

## S0-036/037 — API target selection & prod-safety (VERIFIED)

- **Selection logic** (`client.ts`): `window.sapienDesktop` present → same-origin `/api/v1` (local API); else `VITE_API_URL` → prod `/api/v1`. Desktop renderer is loaded from `http://127.0.0.1:{apiPort}/` so same-origin hits the embedded API — **cannot accidentally target remote or vice versa**.
- **Prod browser bundle:** `vite.spa.config.ts` + `spa/.env.production` (`VITE_API_URL="/api/v1"`) — verified earlier that deployed bundle references `/api/v1`; literal `127.0.0.1:8000` fallback exists in source but is dead code when env is set (S12-004 will re-verify built asset).
- `server-api.ts`'s `127.0.0.1:8000` fallback is only reachable via server-fn stubs (already logged broken/dead — S0-028).

## Phase 0.4 exit notes

- Desktop security posture is genuinely good (sandboxed renderer, narrow preload, loopback-only API).
- SQLite pragmas and migration versioning are sound; v3 covers sync tables.
- Offline classification sets verified in code — feeds S0-045 matrix.
- 72 h rule is real code, not just docs.
- Remaining deep-dives deferred to Phase 6/7 tasks (per-op transaction checks, upgrade-path test on real user DBs, safeStorage path).
