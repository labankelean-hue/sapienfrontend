# End-to-End Gaps Register — Sapien POS Admin Audit

Round 3 audit (this document) supersedes/extends `AUDIT.md` (rounds 1–2,
Electron parity). Severity: Critical / High / Medium / Low / Info.

## Fixed in this round

| ID | Sev | Gap | Root cause | Fix | Verification |
|---|---|---|---|---|---|
| E1 | High | **Backend test suite entirely failing** — 55/57 tests errored | `DatabaseSeeder` was changed to a real personal email/password; every feature test seeds then looks up `admin@sapien.local`/`Sapien@2026` which no longer exists | `DatabaseSeeder` admin credentials now come from `SEED_ADMIN_EMAIL`/`SEED_ADMIN_PASSWORD` env (defaults preserve current production values); `phpunit.xml` sets the test credentials; `ExampleTest` sets `session.driver=array` (phpunit `<env>` cannot override `.env` for `SESSION_DRIVER` because Laravel prefers `$_SERVER`) and `withoutVite()` (no `public/build` manifest in repo) | `php artisan test`: **57/57 PASS** (was 2/57) |
| E2 | High | **localapi `shift.open`/`shift.close` ops bypassed the Authorizer shifts rule** — a cashier could open/close shifts for other cashiers locally (canonical `SyncService` calls `assertWrite('shifts')`; remote push would reject, leaving divergent local state) | `applyOp` shift arms never called `authorize()` | Added `authorize(ctx,'shifts','insert'|'update',…)` mirroring `Authorizer` (non-manager ⇒ own `cashier_id` only) | New parity test "cashier cannot open or close a shift owned by another user": **10/10 PASS** |
| E3 | Medium | **localapi `enqueue_offline_action` RPC diverged from `OfflineService::enqueue`** — ignored `_`-prefixed args (so `action_type` was always `'unknown'`), forced `user_id`=caller (admins couldn't queue for others), and didn't require action_type/payload | Hand-ported before canonical arg names settled | Now accepts `_action_type`/`_user_id`/`_payload`/`_device_id` (+non-underscore), requires action_type & payload (422), enforces own-user unless admin — identical to `OfflineService` | tsc clean; parity suite green |

## Open gaps

| ID | Sev | Gap | Status | Needed decision / blocker |
|---|---|---|---|---|
| E4 | High | **No branch-level isolation.** `Authorizer` enforces roles and a few row rules (own profile/shift/queue) but nothing verifies `payload.branch_id`/`store.branch_id` against `profiles.branch_id`. Any manager can read/write any branch's data by supplying its id; there is no tenant concept at all (single-tenant deployment). | BLOCKED — POLICY REQUIRED | Decide whether branch scoping is a real requirement. If yes: add branch-ownership check in `Authorizer::assertWrite`/services for non-admin roles, plus read scoping on branch-owned tables. Affects web + localapi + sync. |
| E5 | High | **Returns / refunds / voids have no canonical rule anywhere** (SaleService, RpcController, SyncService, schema, both UIs). `sales.payment_status` includes `void` as display-only. | POLICY REQUIRED | `docs/parity/RETURNS_POLICY.md` — 10-row decision checklist awaits approval. |
| E6 | Medium | **M-Pesa is stubbed** — `payments.mpesa_status='stubbed'`; `initiateMpesaStk` server fn exists but no gateway integration. | POLICY REQUIRED | Choose gateway (Daraja/etc.) or descope M-Pesa to manual confirmation. |
| E7 | Medium | **Expense Management module unimplemented.** `expenses`/`expense_categories` tables, models, and generic resource endpoints exist (MANAGER write), but there is no page, no `ExpenseService`, no approval workflow — while `DOCUMENT_9_EXPENSE_MANAGEMENT.md` specifies a full module (approvals, budgets, P&L). | NOT IMPLEMENTED — scope decision | Confirm whether Document 9 is in scope for this release; if yes it is a feature build, not a wiring fix. |
| E8 | Medium | **PO cancel is a raw status PATCH**, not a canonical service call. `PurchaseService` has no cancel rule; cancelling an `ordered` PO is allowed from any status via generic update (MANAGER). No restock/ledger effect because receive never ran — acceptable, but unvalidated (e.g. cancelling a `received` PO would orphan received stock records). | IMPLEMENTED (documented) | Recommend restricting cancel to `ordered`/`partially_received`? Actually received stock already moved — needs policy. Add validation or a `cancel_purchase_order` RPC. |
| E9 | Medium | **Remote-authored shifts/sales can't pull to desktop** (carried from AUDIT.md G14): remote user ids fail local `users` FK on pull for `shifts`/`sales`/`payments`/etc. Catalog/purchase/sync data unaffected. | BLOCKED — POLICY REQUIRED | Needs remote-staff mapping policy (related to RETURNS_POLICY decision #1). |
| E10 | Medium | **Committed credentials in `DatabaseSeeder`** — a real personal email + password remain as env *defaults* (production behavior preserved). They are still in git history. | OPEN — security | Rotate the password; set `SEED_ADMIN_EMAIL`/`SEED_ADMIN_PASSWORD` in production env and remove defaults, or move seeding behind an explicit installer step. |
| E11 | Low | **No server-side aggregates.** Dashboards/reports cap at page limits (500–5000 rows) and aggregate client-side; fine at current scale, will silently truncate on very large datasets. | OPEN — enhancement | Add `/reports/*` aggregate endpoints when data volume justifies. |
| E12 | Low | **`/dashboard` route guard includes cashier** while nav hides it — direct URL shows read-only dashboard to cashiers. Data is same-scope reads; cosmetic inconsistency. | OPEN — cosmetic | Align guard to `MANAGERS` or accept. |
| E13 | Low | **Supplier "outstanding" is open credit-PO value**, not a supplier-balance ledger (no such table exists). | DOCUMENTED | Confirm definition is acceptable (see metric map §7). |
| E14 | Low | **Client-side aggregation timezone** — "today"/date ranges use browser TZ against UTC `created_at`; boundary-day figures can differ from server-local expectations. | DOCUMENTED | Standardize on branch timezone if multi-TZ deployments matter. |
| E15 | Info | **`enqueue_offline_action` has no caller in `src/`** — the IndexedDB outbox + `/sync/push` is the real offline path; the RPC exists for parity only. | NOT APPLICABLE | None. |
| E16 | Info | **Unused TanStack scaffold** (`src/routes/`, `routeTree.gen.ts`, `spa/` stubs) alongside the live react-router app. | NOT APPLICABLE | Cleanup candidate; no runtime effect. |

## Carried-forward status from AUDIT.md (unchanged, still valid)

- G8 returns/refunds/voids → now tracked as E5 (POLICY REQUIRED).
- G14 remote-authored financial rows → E9.
- Packaged-app E2E (installer, first-run, offline persistence, remote sync
  round-trip, id_map, outbox failure surfacing) → verified in AUDIT.md §11;
  not re-run this round.
- Linux packaged build → NOT TESTED (no Linux environment).

## Round-4 credit-reconciliation findings (see DATA_INTEGRITY_GAPS.md)

- **DI-1 (Critical, FIXED + REGRESSION-TESTED)**: desktop `rpc/process_sale`
  bypassed `remote_outbox` — POS sales never synced to remote. Fixed in
  `localapi/server.ts`; HTTP-level parity test proves exactly-once queueing.
- **DI-2 (High, CONFIRMED → POLICY REQUIRED)**: unlinked credit payments
  leave `sales.balance_due`/`payment_status` stale; Sales page shows phantom
  outstanding vs canonical customer ledger. Verified on live desktop AND
  Laravel dev data. Root cause = missing allocation rule (DI-5).
- **DI-3/4/6 (High/Medium, POLICY REQUIRED)**: overpayment silently clamped,
  `credit_limit` unenforced, repayments bypass shift totals.
- **DI-7**: PO cancel raw PATCH (carried E8). **DI-8**: Sales KPI 100-row cap.
- Historical repairs documented read-only in
  FINANCIAL_RECONCILIATION_AUDIT.md §6 — none executed.

## Verification summary (this round)

| Suite | Command | Result |
|---|---|---|
| Laravel feature tests | `cd backend && php artisan test` | **62/62 PASS** (346 assertions; +2 SaleFlowTest credit-reconciliation tests) |
| localapi parity/invariants | `cd pos-desktop && npm test` | **13/13 PASS** (incl. shift-guard, credit-allocation semantics, rpc→remote_outbox regression) |
| Frontend unit tests | `npx vitest run --maxWorkers=2` | **40/40 PASS** (5 files) |
| Typecheck | `npx tsc --noEmit` (root), `tsc -p tsconfig.json` (pos-desktop via npm test) | clean |

Note: `npm test` (vitest defaults) intermittently fails to spawn fork workers
under memory pressure on this machine; `--maxWorkers=2` is reliable. All 40
tests pass either way when workers start.

---

## Round 4 — risk-first completion audit (2026-12-05)

Baseline re-verified on the v1.0.2 working tree (uncommitted release work,
preserved). New artifacts: `RISK_REGISTER.md`, `RELEASE_GATE.md`.

### Verified this round (code-level confirmation)

- **E4 branch isolation — CONFIRMED OPEN.** `Authorizer` (`app/Support/`)
  enforces roles + row rules (own profile/shift/queue, driver deliveries) but
  contains zero `branch_id` checks. Single-tenant today; POLICY REQUIRED if
  multi-branch isolation is in scope.
- **E5 returns — CONFIRMED POLICY REQUIRED.** No `return_sale`/`void_sale`/
  `refund` in `SaleService`, `RpcController` match arms, `SyncService` ops, or
  localapi. `sales.payment_status='void'` remains display-only.
- **E6 M-Pesa — CONFIRMED STUBBED.** `SaleService` writes
  `payments.mpesa_status='stubbed'`; `initiateMpesaStk` has no gateway.
- **E7 expenses — CONFIRMED NO UI/SERVICE.** `Expense`/`ExpenseCategory`
  models + resource endpoints exist; no page, no `ExpenseService`.
- **E8 PO cancel — CONFIRMED RAW PATCH.** `PurchaseService` has
  `process/createOrder/receiveOrder` only; `receiveOrder` does guard
  `status==='cancelled'`, but cancel itself is an unvalidated resource PATCH.
- **E9 remote staff mapping — CONFIRMED BLOCKED.** `users`, `profiles`,
  `user_roles` remain in localapi `PULL_DENY`; remote-authored financial rows
  still cannot pull (FK constraint).
- **E10 seed credentials — CONFIRMED OPEN.** `DatabaseSeeder` still ships a
  real personal email + password as env *defaults* (`SEED_ADMIN_EMAIL`/
  `SEED_ADMIN_PASSWORD`); values remain in git history. Owner rotation
  required — cannot be fixed in code alone.

### New findings this round

| ID | Sev | Finding | Status |
|---|---|---|---|
| E17 | Low | `/record-sale` (v1.0.2, ADMINS) and `/download` were missing from `AUDIT.md`'s route table; `/record-sale` was also missing from the action matrix | FIXED — matrix updated this round; AUDIT.md is a point-in-time artifact, superseded by the matrix |
| E18 | Medium | v1.0.2 packaged runtime not re-verified (first-run, offline persistence, sync round-trip) after SPA/sync-engine changes | OPEN — see RELEASE_GATE Gate D, R4.1 |
| E19 | Low | `npm run lint` executed: repo-wide run does not terminate in reasonable time (eslint flat config lacks ignores for `backend/`, `pos-desktop/`, `spa/` non-TS assets); scoped `npx eslint src` reports ~13.8k problems — overwhelmingly prettier CRLF/formatting (pre-existing), 69 `no-explicit-any`, 8 react-refresh warnings, **zero functional-rule failures** | OPEN — hygiene; needs dedicated formatting pass + eslint ignore scoping before lint can gate releases |

### Verification summary (round 4)

| Suite | Command | Result |
|---|---|---|
| Laravel feature tests | `cd backend && php artisan test` | **57/57 PASS** (330 assertions, ~129 s) |
| localapi parity/invariants | `cd pos-desktop && npm test` | **10/10 PASS** |
| Frontend unit tests | `npx vitest run --maxWorkers=2` | **40/40 PASS** (5 files) |
| Typecheck | `npx tsc --noEmit` (root), pos-desktop `tsc` | clean |

---

## Round 5 — release-blocker closure + v1.0.2 packaged verification (2026-12-05)

### Credential exposure — code fixes applied

| Finding | Evidence | Fix | Status |
|---|---|---|---|
| E20 seed admin defaults | `DatabaseSeeder` shipped real personal email/password as env defaults | Defaults removed; seeder now throws `RuntimeException` unless `SEED_ADMIN_EMAIL`+`SEED_ADMIN_PASSWORD` are explicitly set | FIXED (code) — `SeederCredentialTest` 3/3 proves rejection of missing/empty creds and env-only admin creation. **Exposure scope corrected:** `backend/` is untracked — the values were never in git history; they existed in the working tree and in `sapien-api.zip` (its `database/seeders/DatabaseSeeder.php` predates the env change and contains the literals) → delete/quarantine that zip locally and any copy on the server |
| E21 tracked `.env` with `SUPABASE_SERVICE_ROLE_KEY` | `git ls-files` showed root `.env` tracked (backend/.env already ignored); service-role key bypasses Supabase RLS; key IS in git history (commits `1d38c5c`, `9f43fb1`, `8b75ef9`) and synced to Lovable | `.env`+`.env.*` added to `.gitignore`; `git rm --cached .env` staged (file kept on disk) | FIXED going forward — **key remains in git history + Lovable-synced repo → owner must rotate the Supabase service-role key** |
| E22 `seed-import.php` hardcoded gate key + shared password for ALL seeded users | `release-upload/seed-import.php` (untracked) contained literal key and `password_hash(<shared>)` applied to every imported user | Both now read from Laravel `.env` (`SEED_IMPORT_KEY`, `SEED_USER_PASSWORD`); script refuses to run without them | FIXED locally — **if this script (or its old version) still exists on the production docroot it must be deleted and every seeded user's password considered compromised** |
| E23 PII/credential-adjacent files | `release-upload/probe.json`, `seed-data/profiles.csv`, `supabase/data-export/profiles.csv` contain real names/phones/emails (untracked) | Not modified (needed for seed ops) | OPEN — owner should purge after migration completes; contains no passwords but is PII |

Secret hygiene verified: no tracked file contains the exposed values
(repo-wide grep clean); `app.asar` and `dist-spa` bundles contain zero
`SERVICE_ROLE` references; `client.server.ts` reads env only and is
unimported/dead code. `backend/API.md` + `phpunit.xml` + feature tests use
`admin@sapien.local`/`Sapien@2026` — test-only fixtures; **owner must confirm
this password was never a live production credential**.

### v1.0.2 packaged runtime — verified

Environment: Windows, `pos-desktop/release/win-unpacked/Sapien POS.exe`
(v1.0.2), isolated `%APPDATA%\Sapien POS` profile (real userData moved aside
and restored; app relaunched on real data afterwards). Note: Electron apps
must be launched with `ELECTRON_RUN_AS_NODE` unset (it is set in agent
shells and silently exits the exe).

| Check | Result |
|---|---|
| Artifact provenance | Runtime-verified build sha256 `4d62ee59…`; shipping artifact now `c6667914…5227a` (adds connectivity fix; asar-verified) = manifest.json = SHA256SUMS.txt; earlier `ce04cb19…4676` superseded |
| First-run | `setup/status`→`needs_setup:true`; `setup/admin` created super_admin + branch; bad login rejected |
| Offline sale path | `shift.open` + `sale.create` via `/sync/push` ops → accepted; receipt `R-261204-BXGGXZ`, total 300, split cash 200 + mpesa 100 (`mpesa_status=stubbed` — E6 confirmed live) |
| Idempotency | op replay → `status:"duplicate"`, same sale_id, stock applied once |
| Reconciliation | stock 20→18; payments 2 rows sum=300; shift total_sales=300, total_cash=200, total_mpesa=100, expected_cash=700 (500+200) |
| Restart persistence | force-kill + relaunch → sale/stock/shift intact; new login token issued; `pendingRemoteOps:4` preserved while unlinked |
| Remote link | `linked:false, configured:false` — all writes correctly queued, none claimed remote |

Residual: NSIS installer clean-machine run and Linux build remain NOT TESTED.

---

## Round 6 — credit-incident closure (2026-12-05)

Safe engineering items closed; only explicitly policy-blocked decisions remain.

### Fixed this round

| Item | Change | Verification |
|---|---|---|
| DI-1 atomicity | `localapi/server.ts`: `/sync/push` LOCAL_OP_TYPES branch and `rpc/process_sale` now run `processOperation` + `remote_outbox` enqueue inside ONE `db.transaction` — a committed local sale can never lack its sync op; `op_id` generated once when absent and stable in payload `_op_id`; rejected ops leave no outbox row | `pos-desktop npm test` **13/13** — HTTP-level test proves rpc+push paths enqueue exactly once, replay returns `duplicate` with no second outbox row/stock effect, underpaid-sale rejection writes nothing |
| DI-2 presentation | New `src/lib/credit-reconciliation.ts` (canonical ledger vs stored sale balances, unallocated-payment detection — never allocates). `Sales.tsx`: headline "Outstanding — customer ledger" = Σ `customers.current_balance`; "Sale-level balances (stored)" shown separately; gap banner when unlinked payments exist; per-row "unreconciled" marker; sale detail shows authoritative ledger balance. `Reports.tsx` sales tab: `customer_id` selected, unallocated-customer banner, per-row marker, stat relabeled "Outstanding (sale-level)" | `npx tsc --noEmit` clean; vitest **45/45** incl. 3 new helper tests reproducing the exact incident pattern (sale 3500 + unlinked payments → ledger 0 / stored 3500 flagged) |

### Status separation (per closure spec)

| Item | Status |
|---|---|
| DI-1 code fix | FIXED |
| DI-1 regression verification | REGRESSION-TESTED (isolated HTTP runtime, not packaged app) |
| Packaged Windows verification of DI-1 fix | **TESTED (win-unpacked)** — `SapienPOS-Setup-1.0.2-x64.exe` sha256 `c6667914…` (132,607,743 B; supersedes `4d62ee59…`); same isolated-profile smoke evidence (sale → `remote_outbox` `sale.create` pending; replay → same `sale_id`, single row; `pendingRemoteOps=4`) plus asar-verified `REMOTE_CONTACT_FRESH_MINUTES` connectivity fix. NSIS installer execution on clean machine remains NOT TESTED |
| Sales-page presentation correction | FIXED |
| Payment-allocation policy (DI-5) + DI-3/4/6/7 | POLICY REQUIRED — decisions recorded in DATA_INTEGRITY_GAPS.md, unchanged |
| Historical data repair (duplicate 3500 payment, stale balance_due) | NOT EXECUTED — awaiting explicit approval; read-only report + rollback plan in FINANCIAL_RECONCILIATION_AUDIT.md §6 |

### Verification summary (round 6)

| Suite | Command | Result |
|---|---|---|
| Laravel feature tests | `cd backend && php artisan test` | **62/62 PASS** (346 assertions) |
| localapi parity/invariants | `cd pos-desktop && npm test` | **14/14 PASS** |
| Frontend unit tests | `npx vitest run --maxWorkers=2` | **53/53 PASS** (7 files) |
| Typecheck | `npx tsc --noEmit` (root), pos-desktop `tsc` | clean |

---

## Round 7 — production connectivity incident (2026-12-05)

Live incident at `pos.pandatechs.co.ke`: app shell loads (service worker), all
`/api/v1/*` calls and `/manifest.webmanifest` time out, staff creation blocked,
while the desktop app showed "Connected". Full write-up:
`PRODUCTION_CONNECTIVITY_INCIDENT.md`; signal definitions:
`CONNECTIVITY_STATE_MATRIX.md`.

### Root cause

**Infrastructure, not code:** host `169.58.230.169` accepts no TCP connections
on 80/443/2078 from two independent networks (agent + webfetch); ICMP
partially answers. cPanel/VPS-level outage — owner/provider action required.
App-level contributors found and fixed locally:

| Gap | Before | After |
|---|---|---|
| G-C1 desktop false "Connected" | `remoteState.reachable` = `remote_auth_expired !== '1'` — transport failures never cleared it; stale up to 72 h | `reachable` requires `last_remote_contact` ≤ 10 min (`REMOTE_CONTACT_FRESH_MINUTES`) and not auth-expired — **in tree, ships with next installer** |
| G-C2 web staff gate | `useRemoteReady` = `navigator.onLine` — true while API host down | `remoteApiReady(engineStatus)`: online + reachable + `health==="ok"` + !authExpired — **DEPLOYED** (bundle `index-CHMNcCxF.js`) |
| G-C3 desktop remote gate | ignored `reachable` entirely | requires `data.reachable` (fresh contact) too — same installer dependency as G-C1 |
| G-C4 page queries | `QueryBuilder.execute()` / staff submit have no timeout — hang ~20 s+ | **OPEN** — proposed AbortController timeouts, not yet implemented |
| G-C5 manifest | not precached/runtime-cached → times out with host | cosmetic; OPEN optional precache |

CSP `unsafe-eval`/`visualizer.js` warning: `visualizer.js` is absent from all
build artifacts — browser-extension injected; no CSP change made.

### Regression coverage added

- `src/lib/remote-ready.test.ts` — 7 pure cases (timeout, unhealthy,
  auth_required, unknown, offline, expired, recovery).
- `src/lib/sync-engine.test.ts` — engine-level timeout→unreachable→
  `remoteApiReady false` (with `navigator.onLine` still true) → recovery→true.
- `pos-desktop/test/parity.test.js` — `remoteState` freshness matrix.

### Verification

| Suite | Result |
|---|---|---|
| `npx vitest run` (connectivity files) | 23/23 PASS (incl. offline-pages) |
| `npx tsc --noEmit` (root) | clean |
| `cd pos-desktop && npm test` | **14/14 PASS** (was 13) |

### Deployment status (updated post-deploy)

- **Web SPA: DEPLOYED** — `dist-spa` rebuilt (`vite.spa.config.ts`,
  `VITE_API_URL=/api/v1`) and uploaded via WebDAV; docroot `index.html`
  verified referencing `assets/index-CHMNcCxF.js`. Live-browser check pending
  host stability.
- **Desktop installer: NOT yet rebuilt** — G-C1/G-C3 fixes are in the working
  tree only; installed desktops keep the stale-"Connected" defect until a new
  `npm run dist:win` build ships.

### Outstanding

- **BLOCKING (owner):** keep `169.58.230.169` services healthy via hosting
  panel; host HTTP/HTTPS remained intermittent at deploy time. Then verify
  `/up` → 200 and `/api/v1/profiles` → 401 JSON in a clean browser profile.
- Rebuild + publish desktop installer for the `remoteState.reachable` fix.
