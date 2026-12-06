# End-to-End Verification

All verification used isolated resources: throwaway SQLite DBs
(`%TEMP%/sapien-e2e/server.sqlite`, per-run temp desktop profiles via
`openDb`), seed credentials `e2e@test.local`, no production data touched.

## Automated suites (all passing)

| Suite | Command | Result |
|---|---|---|
| Laravel feature tests | `cd backend && php artisan test` | **75/75 pass** (410 assertions) |
| Sync API tests | `php artisan test --filter=SyncApiTest` | 21/21 (incl. 5 new: device register, pull device cursor, bootstrap manifest/order, bootstrap pagination, snapshot→pull gap) |
| Desktop parity | `cd pos-desktop && npm test` | **26/26 pass** (incl. 8 new sync-engine tests) |
| TypeScript | `npx tsc --noEmit` / `npm run compile` | clean |

## Live end-to-end run (`pos-desktop/test/e2e-sync.js`)

Real Laravel server (`artisan serve` on isolated DB) ↔ real desktop
localapi (`openDb` on temp profile). **16/16 checks passed:**

- bootstrap completes; device registered server-side (`sync_devices` row)
- remote product/branch/stock/customers materialize locally; branch
  converges via natural-key `id_map`
- offline `sale.create` accepted locally → batched push → **exactly one**
  sale + one `sync_operations` row server-side; outbox marked `sent`
- op replay deduped server-side (no double apply)
- server-side customer create → pulled to desktop on next tick
- pushed sale echoes back through pull; `cashier_id` rewritten to local
  user — every local `sales.cashier_id` resolves (no FK stall)
- zero open conflicts

## Record parity

After bootstrap, `COUNT(*)` compared local vs server for **all 25
bootstrap tables: 0 mismatches** (customers 5/5, products 18/18, etc.).

## Defects found & fixed during verification

1. Pull stalled on user-FK rows → rewrite + shadow users (D1).
2. FK fields inside pulled rows not id-rewritten → `rewriteForLocal` (D2).
3. Dead `localNewer` guard → real skip + conflict (D3).
4. Single bad change stalled feed → per-change savepoint + `sync_conflicts` (D4).
5. No bootstrap → `/sync/bootstrap` + resumable client (D5).
6. `device_id` never set → generated, registered, sent on all calls (D6).
7. 1 op/request push → batched ≤20 (D7).
8. **Natural-key merge bug (found by parity check)**: `customers.phone`
   is non-unique server-side; duplicate-phone remote customers were merged
   into one local row and `id_map` thrashed. Fix: removed `customers`
   from `NATURAL_KEYS` + ambiguity guard in `findLocalByNatural`.

## Addendum — connectivity/state hardening (2026-12-06)

| Check | Result |
|---|---|
| `pos-desktop` `npm run compile` (tsc) | clean |
| `pos-desktop` `node test/parity.test.js` | **39/39 pass** (incl. new: backoff schedule, remoteState health fields, fake-Laravel bridge e2e with bootstrap→batched push→pull and 401→re-login→retry) |
| `backend` `php artisan test --compact` | **96/96 pass** (601 assertions) |
| Root `npx vitest run` | **66/66 pass** (8 files) |
| Root `npx tsc --noEmit` | clean |
| `pos-desktop` `npm run renderer` | SPA rebuilt + staged into `pos-desktop/renderer` |
| Live e2e `pos-desktop/test/e2e-sync.js` vs real `artisan serve` + isolated SQLite | **26/26 pass**; new `remoteState` fields verified live (`phase`, `lastSyncAt`, `failedRemoteOps`, `oldestPendingAgeMinutes`) |

Changes in this pass: adaptive bridge scheduler (60 s base → exponential
backoff ≤15 min with jitter, reset on contact), 401 → drop-token → single
re-login (validated via `/auth/me`) → retry, immediate-unreachable signal via
`last_remote_fail_at`, `bridge_phase`/`last_successful_sync_at`/
`last_bridge_error` tracking, bootstrap manifest `excluded` map, desktop-aware
status pill driven by `/desktop/remote-state`, and renderer `online` event →
`/desktop/sync-now`.

## Not yet verified (honest gaps)

- Electron-shell run (safeStorage path) — localapi verified headless;
  `setCrypto` falls back to base64 without Electron.
- Multi-device concurrent pull/push conflict scenarios beyond unit tests.
- `sync:prune` command exercised only via code review (no scheduled run).
- Large-dataset performance (seeded set is small; see
  PERFORMANCE_BENCHMARKS.md for methodology).
- Wholesale/returns flows e2e (covered by parity unit tests only).

## Addendum — Sync Hardening Closure / Zero Silent Loss (2026-12-06, phase 2)

Focused isolated tests for the remaining correctness gaps. No architecture
changes; two small defect fixes resulted (below).

### Defects found & fixed this pass

1. **False "synced" on failed pull** — a `409 INVALID_CURSOR` (or any non-200
   pull response) is an HTTP answer, so the tick counted it as contact and
   could set `last_successful_sync_at` even though the pull never completed.
   Fix: `TickStats.pullFailed` now gates the `synced` computation
   (`pos-desktop/src/localapi/bridge.ts`).
2. **Cursor below retention floor silently skipped changes** — `SyncService::pull`
   only rejected `cursor > maxSeq`. A device offline past `sync:prune` retention
   (and past the 90-day active-device window that pins the floor) would resume
   with a cursor beneath the lowest retained `seq` and silently miss the pruned
   range — no 409, no re-bootstrap. Fix: pull now returns `409 INVALID_CURSOR`
   when `cursor < min(seq)` and `min(seq) > 1` (min>1 is only reachable after
   pruning; seq is a contiguous autoincrement). The desktop's existing
   INVALID_CURSOR → `resetBootstrap()` path performs full recovery.
   Regression test: `test_pull_rejects_cursor_below_retained_floor`.
3. **Same-second reachability flapping** — `last_remote_contact` /
   `last_remote_fail_at` were second-precision, so a failure in the same second
   as the last contact compared equal and `reachable` could not flip false.
   Both timestamps now carry millisecond precision.

### Crash-boundary & recovery tests (`pos-desktop/test/sync-hardening.test.js`, 29/29)

Fake Laravel-shaped HTTP server + isolated temp SQLite. Verified:

- Outage mid-queue: pending op survives a dead API, drains automatically on
  recovery; `reachable` flips false/true correctly.
- **Lost ack**: server applies op then drops the response → op stays pending,
  retry returns `duplicate`, server saw it twice but ledger dedupes → `sent`.
- Pull page containing a poison change (unknown table): good change applied,
  bad change → `sync_conflicts` row, cursor advances past the recorded seq.
- Pull transport failure: cursor untouched.
- `409 INVALID_CURSOR` → `bootstrap_state=pending` → automatic re-bootstrap,
  no duplicated rows, cursor restored.
- Pending local stock survives remote absolute upsert (pending `sale.create`
  deduction merged: remote 10 → local 8; pending `stock_count` absolute wins: 7).
- Server-rejected `sale.create`: op preserved `failed` + `sync_conflicts`,
  stock effect reversed via compensating `stock_movements` row
  (`reference='reversal:{op_id}'`), idempotent on re-run, local sale row kept.
- Two-device conflict: device B's `stock_count` on the same (product, branch)
  rejected as `conflict` → preserved `failed` + visible `openConflicts`,
  local stock untouched.
- Generic CRUD writes to `product_stock`/`stock_movements` denied for admin.

### Large bootstrap (`pos-desktop/test/large-bootstrap.test.js`, 7/7)

Dataset: **14,001 rows** — 5,000 products, 2,000 customers, 5,000
product_stock, 2,000 stock_movements, 1 branch; 29 keyset pages @ ≤500 rows.

- Max page payload: **93.8 KiB**; page size bounded at 500 by contract.
- **Measured limit**: `bootstrapStep` returns after the first mid-table page,
  so effective throughput is **1 page (≤500 rows) per tick** — the nominal
  `BOOTSTRAP_PAGES_PER_TICK=10` only applies across table boundaries. At the
  60 s cadence, ~14k rows ≈ 29 ticks ≈ 30 min first-install bootstrap; per-page
  local apply measured ~1–9 s (single-transaction-per-row). This is a
  throughput limitation, not data loss — checkpoint is durable per page.
- **Crash resume verified**: DB closed after tick 1 (500 products applied),
  reopened, resumed to completion — exact counts, zero omissions/duplicates.
- Snapshot→pull handoff: `remote_cursor` = `snapshot_cursor` (500000), pull
  lane resumes from it.

### Retention & cursor recovery (verified live on throwaway SQLite)

`php artisan migrate` + seeded `sync_changes`/`sync_devices` on an isolated DB:

- Device with `last_pull_seq = NULL` (registered, never pulled) →
  `sync:prune` refuses: "Active devices have never completed a pull; nothing
  pruned."
- With `last_pull_seq = 15`: pruned exactly the 10 rows `seq<15 AND
  changed_at>30d`; rows `seq>=15` and recent rows retained.
- `sync:prune` **is** scheduled (`console.php`: daily 03:30) — earlier doc
  statement that it was unscheduled was stale.
- Below-floor cursor → 409 → desktop re-bootstrap (new server guard +
  desktop path tested in hardening suite).

### safeStorage — VERIFIED with real Electron

`pos-desktop/test/safe-storage-probe.js` launches the actual
`electron.exe` v45.6.1 against a disposable `userData` dir (real profile
untouched): `isEncryptionAvailable()=true`, encrypt→decrypt roundtrip OK on
win32 (DPAPI). Note: Electron 45 deprecates the sync `encryptString`/
`decryptString` APIs in favor of `*Async` variants — current code works but
should migrate before a future Electron removes them. Also note the existing
fallback: when safeStorage is unavailable the credential is stored as plain
base64 (obfuscation only) — pre-existing behavior, flagged as a risk.

### Commands actually run

| Command | Result |
|---|---|
| `pos-desktop`: `npm run compile` | clean |
| `pos-desktop`: `node test/parity.test.js` | **45/45** |
| `pos-desktop`: `node test/sync-hardening.test.js` | **29/29** |
| `pos-desktop`: `node test/large-bootstrap.test.js` | **7/7** (~104 s) |
| `pos-desktop`: `node test/safe-storage-probe.js` | VERIFIED |
| `backend`: `php artisan test --compact` | **109/109** (660 assertions) |
| `backend`: `php artisan sync:prune` on isolated sqlite | behavior verified above |

### Policy decisions (resolved 2026-12-06, user-approved)

- **Offline session**: keep current behavior — no invented expiry; stored
  device credential used until the server rejects it; 401 → re-login
  (`/auth/me`-validated); 72 h window stays advisory.
- **Server-rejected sale**: local sale kept (no void status exists);
  compensating stock reversal applied; rejection stays an open conflict.
- **Conflicts**: type-specific auto-resolution implemented in
  `recordConflict` — see CONFLICT_POLICY.md "Resolution policy (decided)".

### Remaining POLICY REQUIRED / unresolved risks

- Multi-user devices, single-tenant-per-install, shadow-user display names,
  REST resource-write idempotency, conflicts review UI (see
  CONFLICT_POLICY.md / SYNC_ARCHITECTURE.md §4).
- `stock_count.create` rejected ops do not trigger reversal (absolute count
  stays local-authoritative) — matches `pendingStockEffects` semantics.
- Bootstrap throughput (~500 rows/tick effective) may need raising for very
  large catalogs; raising it is a latency/UX tradeoff, not a correctness fix.
- safeStorage sync API deprecation; base64 fallback when OS encryption
  unavailable.
- cPanel-specific limits: verified against `artisan serve` (PHP built-in
  server) on isolated SQLite — **not** real cPanel/Apache/php-fpm. Request
  size/time limits, concurrent-request behavior, and MariaDB (vs SQLite)
  performance are untested against production hosting.

### Live e2e (re-run this pass)

`pos-desktop/test/e2e-sync.js` vs real `artisan serve` + isolated seeded
SQLite: **43/43 pass** (run twice — before and after the conflict-policy
change). Covers bootstrap→push→pull, idempotent replay, wholesale drift
conflict preservation, tier/pack/MOQ/credit-limit enforcement round-trips.
