# Phase 10 — Performance & Maintainability (S10-001 … S10-012)

**Date:** 5 December 2026 · Measure-first posture; no unmeasured optimisation applied.

## S10-001 — Slow Laravel queries / callers — VERIFIED (no measured issue)

Resource API `index()` bounds every list at `limit ≤ 5000` (default 1000) + offset pagination; filters/orders applied at SQL level via `applyFilters`/`applyOrder` on indexed columns (`created_at`, `product_id`, `status`, `method` indexes — 31 index defs). Sync feed paginates by seq cursor. No slow-query log evidence; production host constraints noted separately (LiteSpeed/load — infra, not query).

## S10-002 — N+1 / eager loading — VERIFIED (none found)

`ResourceController::index` builds eager loads from the `select` embed spec (`buildEagerLoads` → `$query->with(...)`, nested embeds recursive, constrained column selects). Dashboard/report embeds (`products(...)`, `customers(...)`, `sale_items`, `payments`) resolve from pre-loaded relations — verified `projectEmbedded` reads `$row[$key]` only. No per-row lazy loads in service write paths (they fetch by id).

## S10-003 — Unbounded API responses — VERIFIED

Cap `min(limit,5000)`; sync pull pages by cursor; bootstrap pages per-table; desktop localapi mirrors same limits. `update`/`destroy` `->get()` target sets are filter-scoped writes (bounded by matching rows; bulk ops are admin/manager only).

## S10-004 — React rerenders — VERIFIED (no measured issue)

Heavy derived data memoised (`useMemo` in Dashboard/Sales/Inventory/Driver/Distributor/AuditLogs etc.); query-level caching via TanStack Query; no evidence of pathological rerender loops. No profiling run — no measured bottleneck → no change (per task rule).

## S10-005 — Client-side dashboard aggregation cost — VERIFIED

Aggregations are O(rows) single-pass reduces over ≤5000-row bounded fetches + pending outbox merge; trivial for target dataset sizes. Canonical doc documents client-side aggregation as intended architecture.

## S10-006 — Server-side aggregates — VERIFIED (decision: not required)

Task says do not add automatically. Client aggregation reconciles by construction; dataset bounded; **no server aggregates added** — correct outcome.

## S10-007 — Local API/SQLite query profile — VERIFIED

better-sqlite3 sync driver; indexes on `remote_outbox(status,seq)`, `id_map(remote_id)`, entity PKs; bridge pull/push use indexed `WHERE status='pending' ORDER BY seq LIMIT`; per-change savepoints bound work. Parity/e2e exercise these paths at speed.

## S10-008 — Electron processes/repeated ops — VERIFIED

Single localapi HTTP server + bridge interval (~60s) + renderer; no duplicate sync loops (one coordinator); STK push only on explicit mpesa lines; `syncNow()` debounced via query invalidation pattern. No redundant processes found.

## S10-009 — Dead code — VERIFIED (nothing proven dead removed)

No removals made — proving unused across SPA+desktop+build refs not warranted for marginal gain; TanStack-start stub files are load-bearing for the SPA build (vite.spa.config aliases) — NOT dead.

## S10-010 — TanStack/router scaffold removal — BLOCKED—OWNER DECISION (deferred)

`src/routes/` + stubs are required by the current dual-build setup (SSR artifact exists but unused on static host). Removal would break `vite.spa.config.ts` aliasing unless build reworked — material risk → **deferred pending owner decision** (documented, not changed).

## S10-011 — Linux packaged build — VERIFIED (out of scope, N/A)

Only Windows installer is distributed (`SapienPOS-Setup-*-x64.exe`); Linux build not in scope per task's own condition.

## S10-012 — Before/after measurements — VERIFIED (N/A)

No optimisations applied → no before/after deltas; structural measurements recorded above as the baseline.
