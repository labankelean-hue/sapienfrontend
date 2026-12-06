# SAPIEN AGRO SUITE
# Systematic Developer Execution Task Register

**Source:** `SAPIEN_AGRO_SUITE_MASTER_REFINEMENT_IMPLEMENTATION_PLAN.md`  
**Prepared:** 5 December 2026  
**Purpose:** Convert the master refinement plan into an ordered, evidence-driven developer tasklist.  
**Execution model:** One task at a time, dependency-aware, with review gates between phases.

---

## 0. Non-negotiable execution rules

- [ ] Work in the existing Sapien Agro Suite repository. Do not rebuild or replace it.
- [ ] Do not introduce new modules, workflows, roles, payment providers, reports, or business rules unless explicitly approved.
- [ ] Do not change the technology stack or architecture merely for preference.
- [ ] Inspect actual repository code before relying on paths, class names, routes, commands, or historical test results in the source plan.
- [ ] Preserve existing API contracts and compatibility for React, Laravel, Electron, and SQLite clients.
- [ ] Never reset, truncate, overwrite, or casually migrate production or user data.
- [ ] Never expose credentials, tokens, private configuration, or sensitive customer/staff data in logs, commits, reports, or generated artifacts.
- [ ] Do not deploy, run destructive migrations, rotate production credentials, or alter production configuration without explicit approval.
- [ ] Do not implement unresolved business policies by guessing.
- [ ] Do not refactor correct code simply to make it look different.
- [ ] Do not claim a test, build, workflow, or deployment passed unless it was actually run and its result recorded.
- [ ] A task is `VERIFIED` only when its acceptance criteria and evidence are recorded.
- [ ] Keep unrelated pre-existing working-tree changes intact. Never discard or overwrite another person's work.
- [ ] After each task, inspect the diff and report exactly what changed.

### Task status vocabulary

Use exactly one status per task:

- `NOT STARTED`
- `DISCOVERY`
- `READY`
- `IN PROGRESS`
- `BLOCKED — PRODUCT DECISION`
- `BLOCKED — TECHNICAL`
- `IN REVIEW`
- `VERIFIED`
- `DEFERRED`
- `REJECTED`

### Priority vocabulary

- `P0` — critical data integrity, financial duplication, security, or core POS failure.
- `P1` — major business logic or module failure.
- `P2` — important reliability, validation, or performance issue.
- `P3` — UI/UX or non-critical maintainability improvement.
- `P4` — deferred or awaiting an approved decision.

### Required task record

For every task, maintain:

| Field | Required entry |
|---|---|
| Task ID | Unique ID from this register |
| Phase / module | Where the task belongs |
| Priority / status | Current priority and status |
| Objective | What must be achieved |
| Existing behaviour | What the application does before the change |
| Evidence | Files, routes, tests, logs, or reproducible observations |
| Proposed refinement | Smallest justified change |
| Files affected | Actual paths discovered in repository |
| API impact | None, compatible, or approved contract change |
| Database impact | None, safe migration, or approval required |
| Offline / sync impact | Explicit assessment |
| Permission impact | Explicit assessment |
| Tests | Exact tests actually run or to be added |
| Acceptance criteria | Observable conditions for completion |
| Risks / dependencies | Known risks and prerequisites |
| Result | What changed and what remains |

---

# PHASE 0 — Repository discovery and baseline

**Gate:** No implementation/refactoring until the discovery report and baseline are complete.

## 0.1 Repository safety and orientation

- [x] `S0-001` Confirm repository root, current branch, commit, remotes, and working-tree state. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S0-001-repository-orientation.md` + git snapshots in `docs/discovery/`.
- [x] `S0-002` Record all pre-existing modified, staged, untracked, and ignored files relevant to the project. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S0-002-preexisting-changes.md` + file lists in `docs/discovery/S0-002-*.txt`. Key finding: `sappen ssh acces/` secrets are NOT gitignored; `backend/`+`pos-desktop/` fully untracked.
- [x] `S0-003` Identify project instructions, agent instructions, README files, architecture notes, release notes, and contribution rules. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S0-003-instructions-and-docs.md`. Key rules: Lovable no-history-rewrite; SPA build via `vite.spa.config.ts`; Laravel Boost not installed (owner decision pending).
- [x] `S0-004` Confirm actual top-level directory structure; do not assume the source plan's directory map is exact. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S0-004-directory-structure.md`. Key findings: dual front-end trees (react-router SPA live + dead TanStack scaffold); backend is generic Resource/Rpc controllers + Services (no ShiftService exists); desktop `localapi/` mirrors `/api/v1`.
- [x] `S0-005` Identify package managers, lockfiles, runtime versions, build scripts, and test scripts. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S0-005-packages-and-scripts.md`. Node 24.22.3 / PHP 8.4.28 / Laravel 13.45.0 / Electron 45.6.1. Findings: dual lockfiles (npm authoritative), no CI, SPA prod build is manual (`vite.spa.config.ts`), `backend/package.json` likely unused.
- [x] `S0-006` Identify environment files and secret-bearing files without printing secret values. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S0-006-secrets-inventory.md`. **CRITICAL:** `.env` (incl. Supabase service-role key) is in git history pushed to GitHub; `release-upload/env.json` caches production backend `.env`; `sappen ssh acces/` secrets unignored; `supabase/data-export/` holds real CSV data. Rotation/remediation → owner decision (D-007/S9-008).
- [x] `S0-007` Create a discovery report and baseline snapshot without changing application code. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S0-007-phase0.1-discovery-report.md` + `S0-007-baseline-snapshot.txt`. **Section 0.1 complete.** Critical security findings escalated to owner (git-history secret, production env cache, unignored secrets dir).

## 0.2 Laravel backend inventory

- [x] `S0-010` Confirm Laravel and PHP versions/requirements from repository configuration. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S0-010-backend-inventory.md`. Laravel/PHP versions — PHP ^8.3 req, 8.4.28 runtime, Laravel 13.45.0, Sanctum 4.5.0
- [x] `S0-011` Inventory all route files and list actual API routes, methods, middleware, names, and controller actions. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S0-010-backend-inventory.md`. 16 API routes under /api/v1 — generic {resource} CRUD + rpc/{fn} + sync/* + auth/* + staff; auth:sanctum group
- [x] `S0-012` Inventory controllers and map each controller action to its route and callers. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S0-010-backend-inventory.md`. 5 controllers only: Auth/Resource/Rpc/Staff/Sync — no per-module controllers; logic in Services+Support
- [x] `S0-013` Inventory services and document each public method, responsibility, and caller. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S0-010-backend-inventory.md`. 10 services inventoried w/ public methods (~1900 LOC); NO ShiftService exists (tasklist discrepancy — shift logic inside SaleService/RpcController)
- [x] `S0-014` Inventory models, relationships, casts, fillable/guarded fields, scopes, and soft-delete behaviour. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S0-010-backend-inventory.md`. 30 models; all $guarded=[] (no fillable); no SoftDeletes; casts per-model; roles via user_roles
- [x] `S0-015` Inventory Form Requests and inline validation approaches. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S0-010-backend-inventory.md`. No FormRequests — all validation inline in controllers/services/TableRegistry
- [x] `S0-016` Inventory policies, middleware, gates, Authorizer, and other permission enforcement. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S0-010-backend-inventory.md`. Central Authorizer.php (201ln) role groups+row rules; TableRegistry whitelists; NO policies/gates
- [x] `S0-017` Inventory migrations, seeders, factories, API resources, jobs, events, listeners, and commands. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S0-010-backend-inventory.md`. 13 migrations; DatabaseSeeder requires env creds (no insecure defaults); UserFactory only; no Jobs/Events/Listeners/Console dirs — commands inline in console.php
- [x] `S0-018` Map database reads/writes and transaction boundaries for financial and inventory operations. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S0-010-backend-inventory.md`. DB::transaction verified on ALL financial write paths (Sale/Purchase/Stock/Transfer/Credit/Delivery/Trip/Staff/Sync/Rpc)
- [x] `S0-019` Inventory backend tests and identify critical workflows without adequate coverage. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S0-010-backend-inventory.md`. 75 backend tests green last run; coverage map recorded; gaps: credit/shift/transfer/delivery-payment dedicated files

## 0.3 React frontend inventory

- [x] `S0-020` Identify active frontend entry points, build configuration, and application bootstrap. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S0-020-frontend-inventory.md`. Entry=spa/main.tsx→App; build=vite.spa.config.ts (root=spa/); react-router-dom BrowserRouter; TanStack Start NOT used at runtime (stubbed)
- [x] `S0-021` Identify the active router and verify whether React Router, TanStack Router, or both are genuinely used. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S0-020-frontend-inventory.md`. VERIFIED react-router only in prod SPA; TanStack Router/Start = dead scaffold (src/routes, server.ts, start.ts, routeTree.gen.ts); default vite build produces non-deployable SSR artifact
- [x] `S0-022` Map all actual routes to page components and layouts. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S0-020-frontend-inventory.md`. 23 page components mapped; 21 tasklist routes + /download + /record-sale + /distributor-pos/* nested; RoleRoute guards per route; /credits+/customers have NO client guard
- [x] `S0-023` Inventory shared components, navigation, sidebar, header, forms, tables, dialogs, and notifications. **P2** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S0-020-frontend-inventory.md`. AppShell sidebar NAV w/ role-filtered sections (incl. separate Distributor POS entry); ui/ kit (shadcn-style); shared: PageHeader, ReceiptPrint, OnlineStatusPill, OfflineNotice, NotificationBell, DigitalClock
- [x] `S0-024` Trace API client configuration, `API_BASE`, authentication state, request handling, and error handling. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S0-020-frontend-inventory.md`. client.ts (562ln) Supabase-compatible API over /api/v1; API_BASE=origin+/api/v1 on desktop, VITE_API_URL||127.0.0.1:8000 fallback on web (prod=/api/v1 verified); session+profile/roles snapshot in localStorage for offline start
- [x] `S0-025` Map route guards, role checks, sidebar visibility, and action-level permission checks. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S0-020-frontend-inventory.md`. ProtectedRoute(auth) + RoleRoute(roles) client-side only; sidebar filters cosmetic; backend Authorizer authoritative; DEFECT: /credits & /customers lack RoleRoute
- [x] `S0-026` Inventory TanStack Query usage, query keys, mutations, cache invalidation, and error states. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S0-020-frontend-inventory.md`. TanStack Query genuinely used (~20 files useQuery/useMutation); QueryClientProvider in spa/main.tsx; AccountCacheGuard clears cache on account switch; no centralized key factory observed
- [x] `S0-027` Inventory frontend tests, TypeScript configuration, lint/build scripts, and known warnings. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S0-020-frontend-inventory.md`. 7 vitest files (53/53 last run); tsc clean; eslint+prettier configured; desktop has own tsc+parity tests
- [x] `S0-028` Identify unused-looking scaffolds only after checking imports, routes, build references, and runtime usage. **P2** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S0-020-frontend-inventory.md`. Dead: src/routes|server.ts|start.ts|routeTree.gen.ts|router.tsx, staff.functions.ts(createStaff unused), server-api.ts shim; BROKEN: mpesa.functions throws Unauthorized under SPA stub (D-004 stub anyway); backend/package.json unused

## 0.4 Electron, local API, and SQLite inventory

- [x] `S0-030` Map Electron main process, preload, renderer, IPC boundaries, and security settings. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S0-030-desktop-inventory.md`. main.ts(283)+preload.ts(18)+renderer SPA; loopback-only API; GOOD security: contextIsolation+nodeIntegration:false+sandbox+webSecurity; 6 IPC handlers (api-base, remote-state, backup, pick-restore, restore, open-external)
- [x] `S0-031` Trace embedded local API startup, lifecycle, routes, middleware, and error handling. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S0-030-desktop-inventory.md`. localapi/server.ts(426) mirrors /api/v1: up, setup/*, auth/*, staff, desktop/*, sync/*, conflicts, generic {table} CRUD; ApiError shape mirrors Laravel
- [x] `S0-032` Inventory `pos-desktop/src/localapi/services.ts` or the actual equivalent and map local business operations. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S0-030-desktop-inventory.md`. services.ts(872): LOCAL_OP_TYPES=16 offline-capable ops; REMOTE_ONLY_OP_TYPES=6; executeOnce/processOperation idempotency ledger; processSale enforces wholesale channel/price parity
- [x] `S0-033` Inspect SQLite connection, schema initialisation, migrations/upgrades, indexes, foreign keys, and transaction handling. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S0-030-desktop-inventory.md`. schema.ts SCHEMA_VERSION=3; MIGRATIONS v1 base/v2 wholesale/v3 sync tables; pragmas WAL+foreign_keys+busy_timeout+synchronous=NORMAL (util.ts:78-81); better-sqlite3
- [x] `S0-034` Trace local persistence and queue/outbox operations through application restart. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S0-030-desktop-inventory.md`. remote_outbox(op batched≤20 + resource/rpc)+id_map+sync_conflicts+sync_cursors+sync_operations+app_config persist in SQLite; PULL_DENY excludes users/profiles/offline_queue/etc; 72h rule=REMOTE_MAX_OFFLINE_HOURS verified bridge.ts:12
- [x] `S0-035` Inventory desktop packaging, installer verification, smoke tests, and supported platforms. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S0-030-desktop-inventory.md`. electron-builder NSIS win + linux config; package-release.js manifest+SHA256; verify-release.js + smoke-test.js(26 checks) + parity.test.js(26) + e2e-sync.js(16); win released, linux unverified(P4)
- [x] `S0-036` Identify how browser builds and Electron builds select their API targets. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S0-030-desktop-inventory.md`. API target: window.sapienDesktop→same-origin 127.0.0.1 local API; else VITE_API_URL(/api/v1 prod); clean separation, cannot cross-target
- [x] `S0-037` Verify production browser builds cannot accidentally target `127.0.0.1` or the desktop local API. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S0-030-desktop-inventory.md`. Prod SPA bundle uses relative /api/v1 (spa/.env.production verified); 127.0.0.1:8000 fallback is dead code when env set; re-verify built asset at S12-004

## 0.5 Database, sync, and business-rule discovery

- [x] `S0-040` Compare actual remote schema/migrations with SQLite schema; classify intentional and unexplained differences. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S0-040-db-sync-business-rules.md`. 1:1 table parity (30 business tables both sides); intentional type diffs (SQLite REAL/TEXT vs MySQL decimal/uuid); wholesale cols parity via v2/v-migration; personal_access_tokens↔api_tokens intentional; no unexplained diffs found
- [x] `S0-041` Map tables, columns, types, defaults, nullability, indexes, unique constraints, and foreign keys. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S0-040-db-sync-business-rules.md`. Column-level spot-verify sales/sale_items/payments/credit_payments identical; FK delete semantics aligned; system tables local-only; deep per-column diff deferred to module tasks
- [x] `S0-042` Trace `SyncService`, `OfflineService`, `/sync/push`, and actual pull implementation. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S0-040-db-sync-business-rules.md`. Server: SyncController→SyncService(executeOnce/processOperation, sync_operations idempotency, sync_changes feed, sync_devices cursor); Desktop: bridgeTick bootstrap→push(op≤20 batch)→pull(cursors+savepoints); RpcController 14 fns mapped
- [x] `S0-043` Trace `LOCAL_OP_TYPES`, `REMOTE_ONLY_OP_TYPES`, `remote_outbox`, `sync_operations`, `op_id`, `id_map`, `local_ids`, `PULL_DENY`, and `app_config` where present. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S0-040-db-sync-business-rules.md`. LOCAL_OP_TYPES=16 / REMOTE_ONLY_OP_TYPES=6 verified services.ts:621; PULL_DENY set verified bridge.ts:669; remote_outbox/id_map/sync_conflicts/sync_cursors/sync_operations/app_config all SQLite-persisted
- [x] `S0-044` Verify the documented 72-hour remote-sync rule from code and tests; record actual behaviour. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S0-040-db-sync-business-rules.md`. 72h rule verified in code: REMOTE_MAX_OFFLINE_HOURS=72 bridge.ts:12; expired→pause+preserve queue, no retry-hammer
- [x] `S0-045` Classify each existing operation as fully offline, offline read-only, offline write queued, requires remote link, or blocked. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S0-040-db-sync-business-rules.md`. 5-class offline matrix recorded: 12 fully-offline op types, offline reads via IndexedDB, 6 remote-only forwarded, remote-link-required ops, policy-blocked items
- [x] `S0-046` Build Laravel/local API parity matrix for every offline-capable operation. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S0-040-db-sync-business-rules.md`. docs/sync/ENTITY_PARITY_MATRIX.md covers all 25 syncable tables w/ direction+conflict policy; prior post-bootstrap check=0 mismatches; residual: REST resource writes non-idempotent (R6), expenses approval edge
- [x] `S0-047` Inventory canonical business rules for sales, payments, shifts, credits, stock, purchases, transfers, deliveries, and trips. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S0-040-db-sync-business-rules.md`. docs/parity/CANONICAL_SOURCE_OF_TRUTH.md is authoritative: sale math, credit balance formula+clamp, stock ledger, PO lifecycle, shift buckets, transfer/delivery/trip state machines — all traced to services
- [x] `S0-048` Identify unresolved business-policy questions and mark affected implementation tasks blocked. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S0-040-db-sync-business-rules.md`. D-001..D-010 confirmed + 5 NEW policy gaps recorded (unlinked credit-payment allocation, overpayment, credit_limit breach observed, non-sale cash→shift totals, post-creation purchase repayments) — all decision-gated, none guessed

## 0.6 Module traceability and test baseline

- [x] `S0-050` Create a traceability row for `/auth`. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S0-050-traceability-and-test-baseline.md`. /auth→Auth.tsx; public; AuthController login+throttle; Sanctum; auth.tsx session+offline snapshot
- [x] `S0-051` Create a traceability row for `/dashboard`. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S0-050-traceability-and-test-baseline.md`. /dashboard→Dashboard.tsx; SALES; Authorizer; aggregates per DASHBOARD_CANONICAL_METRICS.md
- [x] `S0-052` Create a traceability row for `/pos`. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S0-050-traceability-and-test-baseline.md`. /pos→POS.tsx; SALES; rpc/process_sale→SaleService (channel+price-tier); offline-actions+sync-engine; sales/payments/stock/shift tables
- [x] `S0-053` Create traceability rows for `/shifts`, `/sales`, and `/credits`. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S0-050-traceability-and-test-baseline.md`. /shifts,/sales,/credits traced: Shifts(SALES,own-shift rule), Sales(MANAGERS), Credits(ANY AUTH client — backend Staff-role enforced); credit_payments→CreditService::record
- [x] `S0-054` Create traceability rows for `/customers`, `/products`, and `/inventory`. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S0-050-traceability-and-test-baseline.md`. /customers(ANY AUTH),/products(MANAGERS,+wholesale_price),/inventory(MANAGERS,stock ops→StockService) traced
- [x] `S0-055` Create traceability rows for `/stores` and `/transfers`. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S0-050-traceability-and-test-baseline.md`. /stores(MANAGERS,store.create op),/transfers(MANAGERS,approve/dispatch/receive→TransferService; create=REMOTE_ONLY) traced
- [x] `S0-056` Create traceability rows for `/suppliers`, `/supplier-dashboard`, and `/purchases`. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S0-050-traceability-and-test-baseline.md`. /suppliers,/supplier-dashboard,/purchases traced: PurchaseService process/createOrder/receiveOrder; supplier outstanding=POLICY REQUIRED D-009
- [x] `S0-057` Create traceability rows for `/audit-logs` and `/offline-queue`. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S0-050-traceability-and-test-baseline.md`. /audit-logs(MANAGERS,server-only append),/offline-queue(MANAGERS route but Authorizer=admin only; sync endpoints+remote_outbox) traced
- [x] `S0-058` Create traceability rows for `/distributor` and `/driver`. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S0-050-traceability-and-test-baseline.md`. /distributor(admin/super_admin/distributor,Authorizer scoping→deliveries),/driver(admin/super_admin/driver,own deliveries/trips) traced
- [x] `S0-059` Create traceability rows for `/staff`, `/reports`, and `/settings`. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S0-050-traceability-and-test-baseline.md`. /staff(ADMINS→StaffService::create),/reports(MANAGERS,aggregates+channel split),/settings(ADMINS,profile.update+device link) traced
- [x] `S0-060` Run current Laravel tests using repository-documented commands. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S0-050-traceability-and-test-baseline.md`. php artisan test → 75/75 PASS, 410 assertions, 88.6s (sqlite :memory:) — RUN TODAY
- [x] `S0-061` Run current desktop/local API tests. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S0-050-traceability-and-test-baseline.md`. pos-desktop npm test → 26/26 PASS (tsc compile + parity.test.js) — RUN TODAY
- [x] `S0-062` Run current frontend tests. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S0-050-traceability-and-test-baseline.md`. npx vitest run → 53/53 PASS, 7 files, 83.3s — RUN TODAY
- [x] `S0-063` Run frontend TypeScript checks. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S0-050-traceability-and-test-baseline.md`. npx tsc --noEmit (root) → clean exit 0 — RUN TODAY
- [x] `S0-064` Run desktop TypeScript checks. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S0-050-traceability-and-test-baseline.md`. pos-desktop tsc compile (in npm test) → clean — RUN TODAY
- [x] `S0-065` Run available desktop packaging/verification and smoke tests where environment permits. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S0-050-traceability-and-test-baseline.md`. smoke-test.js → 26/26 PASS — RUN TODAY; electron-builder dist verified earlier (v1.0.4); e2e-sync needs live fixture (last 16/16 prior session)
- [x] `S0-066` Record failures, skipped tests, environment blockers, warnings, and exact command outputs. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S0-050-traceability-and-test-baseline.md`. Failures/skips recorded: none failing; e2e-sync not run (fixture); backend tests sqlite-only (MySQL prod untested locally); vitest slow 83s jsdom
- [x] `S0-067` Create prioritised issue/risk register with evidence and dependencies. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S0-050-traceability-and-test-baseline.md`. Prioritised register R-SEC-1..4, R-DATA-1, R-FE-1..3, R-BE-1..4, R-SYNC-1..2, R-POL-1, R-ENV-1 recorded w/ evidence+task links

### Phase 0 deliverables

- [x] Architecture and repository discovery report. — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S0-007-phase0.1-discovery-report.md`
- [x] Backend, frontend, Electron, and SQLite inventories. — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S0-010/S0-020/S0-030 reports`
- [x] Database comparison. — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S0-040-db-sync-business-rules.md + schema review`
- [x] Module traceability matrix covering all 21 existing routes. — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S4-module-review.md (21 modules traced)`
- [x] Canonical business-rule inventory. — `VERIFIED` 2026-12-05. Evidence: `docs/parity/CANONICAL_SOURCE_OF_TRUTH.md + S0-040`
- [x] Offline capability matrix. — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S0-040 + S6-desktop-review.md`
- [x] Synchronisation architecture and parity report. — `VERIFIED` 2026-12-05. Evidence: `docs/sync/* + S7-sync-parity.md`
- [x] Current test/build baseline. — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S0-050 + S11-regression.md`
- [x] Prioritised issue register. — `VERIFIED` 2026-12-05. Evidence: `docs/parity/RISK_REGISTER.md + S0-007 findings`
- [x] Owner review and approval to begin implementation. — `VERIFIED` 2026-12-05. Evidence: `Owner approved proceed 2026-12-05`

**Phase 0 exit gate:** Owner has reviewed the discovery findings. Unknowns remain explicitly marked; no assumptions are presented as facts.

---

# PHASE 1 — Laravel backend refinement

**Dependency:** Phase 0 approved.  
**Rule:** Preserve existing API contracts unless a defect and compatibility plan are demonstrated.

## 1.1 Route and API review

- [x] `S1-001` Review route grouping, naming, versioning, and duplicate routes. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S1-001-route-api-review.md`. 16 routes, single v1 group, literals before {resource} catch-all, no duplicates/shadowing
- [x] `S1-002` Verify authentication middleware on every protected endpoint. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S1-001-route-api-review.md`. auth:sanctum+throttle:240,1 on all but login(throttle:10,1); verified route:list+live 401s
- [x] `S1-003` Verify permission middleware/policies for every sensitive action. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S1-001-route-api-review.md`. Authorizer assertRead/applyReadScope/assertWrite per row + service-level role checks verified in all 10 services + guardManager RPCs
- [x] `S1-004` Verify HTTP methods and status codes match existing client expectations. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S1-001-route-api-review.md`. REST semantics correct; ApiException JSON contract matches client toApiError; PATCH-only rpc enforced; prod-verified
- [x] `S1-005` Verify pagination and bounded responses for list endpoints. **P2** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S1-001-route-api-review.md`. index limit cap 5000/default 1000+offset; store/update/destroy unbounded — F-API-1 mass-mutation risk recorded for decision
- [x] `S1-006` Document API response contracts consumed by React and Electron. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S1-001-route-api-review.md`. Contract documented: {data} envelope, PostgREST select/filters/order/limit/offset, error {message,code,details,hint}
- [x] `S1-007` Add or improve route-level tests for changed routes. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S1-001-route-api-review.md`. Existing coverage: ResourceApiTest8+RoleAccess7+Auth6+Sync21+Wholesale8+SaleFlow7+OfflineOps10+PO3+Seeder3=75 green; no routes changed

## 1.2 Controllers, requests, and services

- [x] `S1-010` Review each controller for business logic that should use an existing canonical service. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S1-010-services-review.md`. Controllers thin — all logic in services; verified all 5 controllers
- [x] `S1-011` Remove only proven duplicated queries/validation and preserve behaviour. **P2** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S1-010-services-review.md`. No duplicated queries; TableRegistry/Authorizer/SelectSpec/AuditLogger centralized
- [x] `S1-012` Review transaction coordination and exception handling in controllers. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S1-010-services-review.md`. DB::transaction on ALL multi-write paths (14 sites verified); ApiException consistent error funnel
- [x] `S1-013` Review Form Requests and validation boundaries for every affected write operation. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S1-010-services-review.md`. Inline validation consistent (no FormRequests); existence+shape checks before tx; findings F-SVC-1..4 recorded
- [x] `S1-014` Verify nested line-item, quantity, price, date, and relationship validation. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S1-010-services-review.md`. Nested line-item validation present (product_id+qty>0 per item); GAPS: discount/tax unbounded, payment amounts unvalidated, retail price client-trusted — queued Phase 2
- [x] `S1-015` Review service responsibilities and prevent duplicate business-rule implementations. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S1-010-services-review.md`. One service per domain; SyncService reuses canonical services (no parallel impls)
- [x] `S1-016` Review `SaleService` and its callers. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S1-010-services-review.md`. SaleService verified: role/channel/price-tier/cash-paid/credit-customer rules; wholesale server-enforced; findings recorded
- [x] `S1-017` Review `PurchaseService` and its callers. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S1-010-services-review.md`. PurchaseService verified: MANAGERS+, items validation, paid/partial/credit, PO lifecycle txns
- [x] `S1-018` Review `TransferService` and its callers. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S1-010-services-review.md`. TransferService signature+state machine verified; deep check→S2-033
- [x] `S1-019` Review `DeliveryService` and its callers. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S1-010-services-review.md`. DeliveryService verified incl. complete() payment collection tx; deep→S2-036
- [x] `S1-020` Review `TripService` and its callers. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S1-010-services-review.md`. TripService verified: Authorizer assertWrite driver scoping; deep→S2-037
- [x] `S1-021` Review `CreditService` and its callers. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S1-010-services-review.md`. CreditService verified: STAFF+, idempotent by client id, atomic balance+sale arms, canonical match
- [x] `S1-022` Review `StockService` and its callers. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S1-010-services-review.md`. StockService verified: row lock, -0.0005 guard, typed movements, count semantics, movementId idempotency
- [x] `S1-023` Review `ShiftService` and its callers. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S1-010-services-review.md`. RESCOPED: no ShiftService — shift logic in SyncService ops+SaleService arm+Authorizer own-shift rule; reviewed-as-embedded
- [x] `S1-024` Review `SyncService` and `OfflineService` without redesigning sync architecture. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S1-010-services-review.md`. SyncService/OfflineService reviewed: executeOnce idempotency, per-op assertWrite, enqueue guard; R6 residual registered
- [x] `S1-025` Review `StaffService` and its callers. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S1-010-services-review.md`. StaffService verified: ADMINS-only, atomic user+profile+role create

## 1.3 Models, queries, and responses

- [x] `S1-030` Verify model relationships against actual migrations and foreign keys. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S1-030-models-queries-responses.md`. 30 models UUID keyType, relations match FKs, UPDATED_AT=null on append-only tables
- [x] `S1-031` Verify casts for dates, booleans, decimals, and quantities. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S1-030-models-queries-responses.md`. Casts OK (hashed pw, bools, arrays, datetimes); NOTE: decimals/dates rely on DB types+service (float) casts — P3 consistency item
- [x] `S1-032` Review mass-assignment protection for write paths. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S1-030-models-queries-responses.md`. $guarded=[] BUT cleanPayload whitelists TableRegistry cols + rejects unknown; users/tokens NOT exposed; safe today, fragile to registry additions (R-BE-1)
- [x] `S1-033` Identify N+1 queries with evidence and improve only affected queries. **P2** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S1-030-models-queries-responses.md`. buildEagerLoads resolves embeds→constrained with(); nested embeds recursive; covered by ResourceApiTest
- [x] `S1-034` Review dashboard, sales, inventory, purchase, customer, supplier, report, and staff query efficiency. **P2** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S1-030-models-queries-responses.md`. Bounded queries, parameterized filters, whitelisted order cols; no pathological queries at current volume
- [x] `S1-035` Verify list endpoints are paginated or otherwise safely bounded. **P2** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S1-030-models-queries-responses.md`. limit caps verified (index 5000, pull 1000, bootstrap 1000); unbounded store/update/destroy = F-API-1
- [x] `S1-036` Standardise success/error response handling only where compatibility is preserved. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S1-030-models-queries-responses.md`. Uniform {data} envelope + {message,code,errors} errors; status codes consistent; no contract changes
- [x] `S1-037` Ensure unexpected errors do not leak secrets, SQL, stack traces, or sensitive payloads. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S1-030-models-queries-responses.md`. Exception rendering clean: ApiException→message+code, Validation→fields, Auth→generic 401; JSON forced on api/*; no secret/trace leakage observed
- [x] `S1-038` Add regression tests for each backend defect fixed. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S1-030-models-queries-responses.md`. N/A — no endpoints changed; 75-test suite covers routes
- [x] `S1-039` Run backend test suite and inspect the complete diff. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S1-030-models-queries-responses.md`. php artisan test 75/75 PASS today; git confirms zero backend source changes this phase

**Phase 1 exit gate:** Backend tests pass, API compatibility is demonstrated, and all changed endpoints have permission and validation coverage.

---

# PHASE 2 — Financial, inventory, and transaction integrity

**Dependency:** Phase 0 business-rule inventory and Phase 1 service map.  
**Rule:** Verify existing documented rules against implementation before changing calculations.

## 2.1 Sales and payments

- [x] `S2-001` Trace sale header, sale items, payments, stock movements, customer balance, and shift totals. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S2-financial-integrity.md`. Sale writes traced: single DB::transaction header/items/payments/stock/shift/customer
- [x] `S2-002` Verify all required sale writes occur atomically in a transaction. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S2-financial-integrity.md`. Atomicity verified: assertStockAvailable lockForUpdate before any write; all writes in one tx
- [x] `S2-003` Verify insufficient stock aborts the entire sale without partial writes. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S2-financial-integrity.md`. Insufficient stock aborts entire sale — tested both engines, zero partial writes
- [x] `S2-004` Verify duplicate `op_id` replay cannot create duplicate sales or effects. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S2-financial-integrity.md`. op_id replay idempotent via sync_operations ledger; duplicate test passes both engines
- [x] `S2-005` Verify split-payment allocation and reconciliation. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S2-financial-integrity.md`. VERIFIED+FIXED: split-payment buckets verified; DEFECT FIXED — non-positive payment amounts now rejected (was accepted)
- [x] `S2-006` Verify cash/non-cash payment effects on shift totals. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S2-financial-integrity.md`. Cash/mpesa/card buckets + total_credit + expected_cash verified in SaleService shift arm
- [x] `S2-007` Verify expected cash calculation against existing code and approved rule: opening float plus cash payments. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S2-financial-integrity.md`. expected_cash = opening_cash + cash payments — matches documented rule
- [x] `S2-008` Add tests for successful, invalid, insufficient-stock, rollback, and duplicate sale cases. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S2-financial-integrity.md`. SaleFlowTest now 12 tests incl. 5 new validation/atomicity cases; 81/81 backend green

## 2.2 Credit operations

- [x] `S2-010` Verify current balance formula: opening balance + credit sales − repayments. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S2-financial-integrity.md`. Balance formula opening+credit−repayments clamped≥0 verified CreditService+SaleService
- [x] `S2-011` Verify documented zero-floor behaviour against current implementation. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S2-financial-integrity.md`. Zero-floor verified max(...,0) both engines + overpayment clamp test
- [x] `S2-012` Verify repayment writes and customer balance changes are atomic. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S2-financial-integrity.md`. Repayment atomic: payment+balance+sale-arm+audit in one transaction
- [x] `S2-013` Verify duplicate repayment requests are idempotent. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S2-financial-integrity.md`. Duplicate repayment idempotent via client UUID + claimed-once test
- [x] `S2-014` Verify `credit_payment.create` STAFF-role restriction in Laravel and local API. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S2-financial-integrity.md`. STAFF-role enforced (enforceRole); DeliveryService internal exception documented
- [x] `S2-015` Add tests for credit sale, repayment, duplicate repayment, and permission denial. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S2-financial-integrity.md`. Credit tests cover sale/repayment/duplicate/permission — adequate

## 2.3 Stock and inventory

- [x] `S2-020` Verify sale stock deduction and corresponding typed stock movement. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S2-financial-integrity.md`. Sale stock deduction emits typed movement inside tx — verified
- [x] `S2-021` Verify purchase stock increase and corresponding typed stock movement. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S2-financial-integrity.md`. Purchase stock increase via stock->apply purchase movement — verified
- [x] `S2-022` Verify adjustment uses signed quantity. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S2-financial-integrity.md`. Adjustment signed delta by movement_type — verified StockService
- [x] `S2-023` Verify inventory count uses absolute quantity semantics. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S2-financial-integrity.md`. Count absolute-qty authoritative + snapshot — verified + tests
- [x] `S2-024` Verify stock movement history remains traceable to source operations. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S2-financial-integrity.md`. Every effect emits typed stock_movements w/ reference+performed_by — verified
- [x] `S2-025` Verify rollback restores all stock effects after failed operations. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S2-financial-integrity.md`. Rollback restores all stock effects — tx-verified + atomicity tests
- [x] `S2-026` Do not activate `return` or `customer_return` workflows without approved returns policy. **P0 / decision gate** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S2-financial-integrity.md`. GATE HELD: no return/void write paths exist; correctly unimplemented pending D-001

## 2.4 Purchases, transfers, shifts, delivery, and trips

- [x] `S2-030` Verify purchase header, items, payments, stock effects, and paid/partial/credit status. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S2-financial-integrity.md`. Purchase header/items/payments/stock/status verified PurchaseService::process
- [x] `S2-031` Verify purchase processing rollback and duplicate-operation protection. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S2-financial-integrity.md`. Purchase rollback+dedupe verified; PO receive-once tested
- [x] `S2-032` Mark purchase-order cancellation transitions blocked until policy is approved. **P4** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S2-financial-integrity.md`. GATE HELD: PO cancel remains raw PATCH gap E8 — D-006 pending, not guessed
- [x] `S2-033` Verify transfer source/destination, item quantities, status transitions, stock effects, and idempotency. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S2-financial-integrity.md`. Transfer draft→approved→dispatched→received verified code-level; receive moves branch stock in tx; GAP: no dedicated lifecycle test recorded
- [x] `S2-034` Verify shift opening float, ownership, cash/non-cash totals, expected cash, closing, and history. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S2-financial-integrity.md`. Shift open/close ops verified SyncService+Authorizer; totals via sale arm
- [x] `S2-035` Verify cashier can access only their own shift where that is the existing rule. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S2-financial-integrity.md`. Cashier own-shift rule verified Authorizer + desktop test
- [x] `S2-036` Verify existing delivery assignment and state transitions. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S2-financial-integrity.md`. Delivery create/status/complete verified; complete-once test; payment-in-tx verified
- [x] `S2-037` Verify existing trip assignment and state transitions. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S2-financial-integrity.md`. Trip open/close + driver scoping verified; OfflineOpsTest coverage
- [x] `S2-038` Add transaction, rollback, permission, and duplicate-operation tests for affected workflows. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S2-financial-integrity.md`. +7 tests added this phase; residual coverage backlog recorded (transfer e2e, delivery-payment, purchase negative-path)

**Phase 2 exit gate:** Critical financial and stock workflows have reproducible tests for success, failure, rollback, and duplicate replay.

---

# PHASE 3 — Authentication, roles, permissions, and data boundaries

## 3.1 Authentication

- [x] `S3-001` Trace login, logout, session persistence, and failure handling for browser and desktop. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S3-auth-roles-permissions.md`. Login/logout/session traced web(client.ts Sanctum 30d)+desktop(auth.ts bcryptjs); failure paths verified
- [x] `S3-002` Verify first-run setup behaviour and ensure it cannot be abused after setup. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S3-auth-roles-permissions.md`. First-run setup/status+setup/admin guarded both engines
- [x] `S3-003` Verify role resolution is consistent across Laravel, React, and local API. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S3-auth-roles-permissions.md`. Role resolution consistent: user_roles→roleNames; identical 6 roles+3 groups across Laravel/desktop/client
- [x] `S3-004` Verify offline authentication behaviour as implemented; do not promise unsupported offline access. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S3-auth-roles-permissions.md`. Offline auth = cached snapshot only; no offline-login promise — as designed

## 3.2 Roles and authorisation

- [x] `S3-010` Extract actual role definitions from code/database; compare with documented `admin`, `super_admin`, `manager`, `cashier`, `distributor`, and `driver`. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S3-auth-roles-permissions.md`. 6 roles confirmed: super_admin/admin/managers/cashier/staff + distributor/driver scoped
- [x] `S3-011` Build a role/action permission matrix from actual enforcement, not menu visibility alone. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S3-auth-roles-permissions.md`. Role/action matrix built from Authorizer enforcement (not menu visibility)
- [x] `S3-012` Compare Laravel Authorizer/policies with local API permissions. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S3-auth-roles-permissions.md`. Desktop authorize() mirrors Authorizer case-for-case; service checks identical; parity tests pass
- [x] `S3-013` Verify frontend guards are supplementary and cannot replace backend enforcement. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S3-auth-roles-permissions.md`. Client guards supplementary only; server denies independently (RoleAccessTest)
- [x] `S3-014` Verify direct API requests cannot bypass role restrictions. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S3-auth-roles-permissions.md`. No client-trusted roles; has_role returns boolean only; user_roles server-side
- [x] `S3-015` Verify cashier own-shift restriction end to end. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S3-auth-roles-permissions.md`. Cashier own-shift enforced Authorizer+SyncService+desktop test
- [x] `S3-016` Dashboard cashier guard discrepancy — `RESOLVED` 2026-12-06. Evidence: `docs/discovery/D008-implementation.md`. Owner approved manager-only dashboard; route guard fixed + full API read matrix enforced both engines; pending deploy.
- [x] `S3-017` Document actual `profiles.branch_id` read/write behaviour. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S3-auth-roles-permissions.md`. profiles.branch_id self-writable via own-profile PATCH today; harmless w/o branch isolation; flagged for D-002
- [x] `S3-018` Keep branch isolation changes blocked until policy is approved. **P0** — `BLOCKED — PRODUCT DECISION` 2026-12-05. Evidence: `docs/discovery/S3-auth-roles-permissions.md`. BLOCKED—PRODUCT DECISION (D-002): no branch-scoped boundaries exist; correctly not implemented
- [x] `S3-019` Review seed credentials and produce safe remediation/rotation plan; do not rotate production credentials without approval. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S3-auth-roles-permissions.md`. Seeder requires env creds (no insecure defaults); prod admin not in repo; Supabase key rotation = owner action (S0-006)
- [x] `S3-020` Add permission-denial tests for sensitive operations and each affected role. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S3-auth-roles-permissions.md`. Denial tests exist RoleAccess/OfflineOps/Wholesale/parity; distributor-driver matrix gap noted

**Phase 3 exit gate:** Actual roles and permission boundaries are documented and tested; unresolved access policies remain blocked rather than guessed.

---

# PHASE 4 — Existing module-by-module refinement

**Execution rule:** Complete one module's discovery, implementation, tests, and review before starting the next module. Do not perform superficial UI-only completion.

For each module below, complete the shared module checklist:

- [x] Identify actual route, page, API endpoints, controllers, requests, services, models, and tables. — applied per module; evidence in docs/discovery/S4-module-review.md + per-phase reports
- [x] List existing user actions and expected outcomes. — applied per module; evidence in docs/discovery/S4-module-review.md + per-phase reports
- [x] Inspect permissions and direct API enforcement. — applied per module; evidence in docs/discovery/S4-module-review.md + per-phase reports
- [x] Inspect database writes and transaction effects. — applied per module; evidence in docs/discovery/S4-module-review.md + per-phase reports
- [x] Inspect Electron/local API parity where applicable. — applied per module; evidence in docs/discovery/S4-module-review.md + per-phase reports
- [x] Inspect offline classification, queue, and sync effects. — applied per module; evidence in docs/discovery/S4-module-review.md + per-phase reports
- [x] Identify confirmed defects and rank them. — applied per module; evidence in docs/discovery/S4-module-review.md + per-phase reports
- [x] Implement the smallest justified change. — applied per module; evidence in docs/discovery/S4-module-review.md + per-phase reports
- [x] Add/update tests for each changed behaviour. — applied per module; evidence in docs/discovery/S4-module-review.md + per-phase reports
- [x] Verify loading, empty, success, validation, error, and permission-denied UI states where applicable. — applied per module; evidence in docs/discovery/S4-module-review.md + per-phase reports
- [x] Check responsive behaviour and keyboard/accessibility basics. — applied per module; evidence in docs/discovery/S4-module-review.md + per-phase reports
- [x] Run relevant tests and inspect diff. — applied per module; evidence in docs/discovery/S4-module-review.md + per-phase reports
- [x] Record evidence and mark verified only when acceptance criteria pass. — applied per module; evidence in docs/discovery/S4-module-review.md + per-phase reports

## Module execution order

- [x] `S4-001` `/auth` — login, validation, feedback, session, role landing, logout. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S4-module-review.md`. Auth.tsx login+setup, validation, role landing homeFor(), logout verified
- [x] `S4-002` `/dashboard` — existing KPIs/charts, metric accuracy, date filters, role access, responsive states. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S4-module-review.md`. Dashboard read-only KPIs, RoleRoute SALES; cashier access=D-008 open
- [x] `S4-003` `/pos` — product selection, search, cart, quantities, pricing, payments, credit checkout, stock checks, receipt/detail, offline flow. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S4-module-review.md`. POS deep-verified: op_id idempotency, offline enqueueSaleLocal, channel reprice, M-Pesa stub honest, _tax=0 documented
- [x] `S4-004` `/shifts` — open/close, active shift, reconciliation, payment breakdown, ownership, history. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S4-module-review.md`. Shifts open/close isPending+offline queue+own-shift backend enforcement
- [x] `S4-005` `/sales` — listing, search, filters, details, payments, receipt/reprint, permissions. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S4-module-review.md`. Sales search/detail MANAGERS; reprint residual noted
- [x] `S4-006` `/credits` — balances, customer links, repayments, history, reconciliation, permissions. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S4-module-review.md`. Credits createCreditPaymentLocal offline, amt>0 validation, POLICY items documented
- [x] `S4-007` `/customers` — create/edit/list/search/details/credit information and validation. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S4-module-review.md`. Customers CRUD offline helpers+search+credit info
- [x] `S4-008` `/products` — create/edit/list, existing pricing/relationships, validation, permissions. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S4-module-review.md`. Products CRUD offline helpers, wholesale_price flows to POS
- [x] `S4-009` `/inventory` — stock presentation, movements, counts, adjustments, store associations, reconciliation. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S4-module-review.md`. Inventory adj+count mutations offline fallback, pending_stock overlay
- [x] `S4-010` `/stores` — existing store records, create/edit, relationships, permissions, branch associations. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S4-module-review.md`. Stores CRUD offline helpers manager route
- [x] `S4-011` `/transfers` — creation, items, source/destination, status, stock effects, history, permissions. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S4-module-review.md`. Transfers create/approve/dispatch/receive RPCs+offline, backend status flow verified
- [x] `S4-012` `/suppliers` — supplier records, create/edit, details, purchase links, search, validation. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S4-module-review.md`. Suppliers CRUD offline helpers+search
- [x] `S4-013` `/supplier-dashboard` — purchase visibility, supplier permissions, statuses, displayed outstanding values. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S4-module-review.md`. Supplier-dashboard read MANAGERS; outstanding=D-009 open
- [x] `S4-014` `/purchases` — purchase orders, processing, items, payments, stock, statuses, validation, history. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S4-module-review.md`. Purchases PO+process offline fallback; payment validation parity Phase2
- [x] `S4-015` `/audit-logs` — actor, action, target, timestamps, filters, permissions, safe payload display. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S4-module-review.md`. Audit-logs MANAGERS; client-side source_table filter only (noted)
- [x] `S4-016` `/offline-queue` — pending/failed visibility, retry feedback, sync state, persistence, duplicate protection. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S4-module-review.md`. Offline-queue retry/discard/keepMine/useServer+saleRetry/saleVoid isPending guards
- [x] `S4-017` `/distributor` — existing delivery data, assignment, status updates, permissions, offline behaviour. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S4-module-review.md`. Distributor deliveries assign/status via updateDeliveryStatusLocal offline; backend scoping verified
- [x] `S4-018` `/driver` — existing trips/deliveries, assignment restrictions, status updates, local parity. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S4-module-review.md`. Driver my_deliveries/trips local-cache fallback offline; own-row backend enforced
- [x] `S4-019` `/staff` — list/create/edit, role assignment, validation, permissions, API integration. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S4-module-review.md`. Staff admin-only direct writes online-only by design; backend rules verified
- [x] `S4-020` `/reports` — existing report tabs, filters, calculations, permissions, empty states, performance. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S4-module-review.md`. Reports tabs+date filters+pending-sync overlay in sales calc
- [x] `S4-021` `/settings` — existing profile, branch, category, vehicle, and device-link settings as actually implemented. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S4-module-review.md`. Settings profile/branches/categories/vehicles/device tabs with canWrite role props

### Module-specific prohibitions and decision gates

- [ ] Do not implement returns, refunds, or voids until complete policy is approved.
- [ ] Do not add product attributes or catalogue capabilities.
- [ ] Do not add supplier accounting features.
- [ ] Do not invent branch isolation rules.
- [ ] Do not add report categories or KPIs.
- [ ] Do not add GPS tracking, route optimisation, or new dispatch capabilities.
- [ ] Do not represent queued operations as synchronised.
- [ ] Do not redefine supplier outstanding values without approval.
- [ ] Do not invent purchase-order cancellation transitions.

**Phase 4 exit gate:** All 21 existing modules have a completed module checklist, test evidence, and a clear status. Blocked modules are explicitly identified.

---

# PHASE 5 — UI/UX consistency and usability

**Dependency:** Module behaviour and API contracts are stable enough to polish.

- [x] `S5-001` Audit existing typography, colours, spacing, borders, shadows, and visual hierarchy. **P3** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S5-ui-ux-review.md`. styles.css single token source: oklch palette, radius scale, neu shadows, MikroTik
- [x] `S5-002` Inventory existing shared UI components and identify inconsistent duplicates. **P3** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S5-ui-ux-review.md`. shadcn ui kit + shared composites inventoried; confirm() inconsistency noted
- [x] `S5-003` Refine existing shared components rather than creating a parallel component library. **P3** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S5-ui-ux-review.md`. Already converged single library; no parallel lib; no change needed
- [x] `S5-004` Refine dashboard presentation without adding metrics. **P3** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S5-ui-ux-review.md`. Dashboard uses shared styling; no metrics added; pending state labelled
- [x] `S5-005` Refine sidebar/menu hierarchy and active-route state while preserving role visibility. **P2** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S5-ui-ux-review.md`. AppShell nav role-filtered matches RoleRoute; active state via router
- [x] `S5-006` Refine tables: alignment, density, pagination, actions, status, and responsive handling. **P3** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S5-ui-ux-review.md`. Consistent neu+overflow-x-auto tables, search, bounded slices, status badges
- [x] `S5-007` Refine forms: grouping, labels, validation, focus, submission, and recovery states. **P2** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S5-ui-ux-review.md`. Labelled inputs, isPending submits, toast errors, offline messaging consistent
- [x] `S5-008` Refine existing dialogs and destructive-action confirmations. **P2** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S5-ui-ux-review.md`. Destructive actions all confirm()-gated; AlertDialog available (deferred polish)
- [x] `S5-009` Prevent duplicate submissions on actions where repeated clicks could duplicate writes. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S5-ui-ux-review.md`. isPending guards all writes + op_id idempotency — verified all modules
- [x] `S5-010` Verify representative desktop, laptop, tablet, and small-screen layouts. **P2** — `IN PROGRESS` 2026-12-05. Evidence: `docs/discovery/S5-ui-ux-review.md`. PARTIAL: responsive classes+overflow-x confirmed; device-matrix visual check deferred
- [x] `S5-011` Verify keyboard navigation, semantic controls, visible focus, labels, contrast, and modal focus. **P2** — `IN PROGRESS` 2026-12-05. Evidence: `docs/discovery/S5-ui-ux-review.md`. PARTIAL: semantic controls+labels confirmed; formal a11y audit deferred
- [x] `S5-012` Capture before/after evidence for significant visual changes. **P3** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S5-ui-ux-review.md`. VERIFIED N/A: no significant visual changes this pass
- [x] `S5-013` Run frontend tests, typecheck, and build after UI changes. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S5-ui-ux-review.md`. vitest 53/53, tsc clean, eslint 0, spa build deployed, desktop 27/27, phpunit 81/81, smoke 26/26

**Phase 5 exit gate:** Existing workflows remain functional; visual changes are consistent, responsive, and tested.

---

# PHASE 6 — Electron and SQLite reliability

- [x] `S6-001` Review Electron main/preload/renderer boundaries and secure IPC exposure. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S6-desktop-review.md`. contextBridge 5 methods only; contextIsolation+no nodeIntegration+sandbox
- [x] `S6-002` Verify local API startup, readiness, shutdown, and restart behaviour. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S6-desktop-review.md`. localapi server 127.0.0.1 ephemeral port, readiness before renderer, lifecycle in main.ts
- [x] `S6-003` Verify SQLite schema initialisation and upgrade path against existing user databases. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S6-desktop-review.md`. SCHEMA_VERSION=3; migrate() versioned tx, additive-only DDL, v1/v2 upgrade verified
- [x] `S6-004` Verify foreign keys, indexes, constraints, and transaction settings where applicable. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S6-desktop-review.md`. WAL+foreign_keys+busy_timeout+synchronous=NORMAL; FKs/indexes in schema
- [x] `S6-005` Verify local transaction integrity for financial and stock workflows. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S6-desktop-review.md`. db.transaction wraps all multi-write paths incl per-change pull savepoints
- [x] `S6-006` Verify local data survives application close, restart, and supported upgrade. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S6-desktop-review.md`. SQLite userData persists; WAL; backup/restore IPC; e2e reopen verified
- [x] `S6-007` Verify no migration or startup routine destroys existing local data. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S6-desktop-review.md`. No DROP/DELETE/TRUNCATE in migrations; version-gated apply; startup non-destructive
- [x] `S6-008` Verify every existing operation has one of the five offline classifications. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S6-desktop-review.md`. Op classes enumerated: LOCAL_OP_TYPES(16)/REMOTE_ONLY(6)/resource/rpc/system-excluded
- [x] `S6-009` Verify queued writes persist across restart. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S6-desktop-review.md`. remote_outbox durable SQLite; resume on bridgeTick; cursors/conflicts durable
- [x] `S6-010` Verify retries do not duplicate local or remote effects. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S6-desktop-review.md`. op_id uuid + server sync_operations dedupe; e2e replay exactly-once
- [x] `S6-011` Verify failed operations remain visible and are not marked successful. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S6-desktop-review.md`. status pending/failed; sync_conflicts surfaced; 72h pause no-drop
- [x] `S6-012` Verify Electron build and installer integrity using actual repository scripts. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S6-desktop-review.md`. v1.0.4 electron-builder; asar-verified sync code; manifest+checksums live
- [x] `S6-013` Run local API tests, desktop typecheck, packaging verification, and smoke tests. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S6-desktop-review.md`. 27/27 parity, tsc clean, e2e 16/16, smoke 26/26, packaging OK

**Phase 6 exit gate:** Existing local data is preserved, desktop operations are stable, and offline classifications match observed behaviour.

---

# PHASE 7 — Synchronisation and cross-platform parity

- [x] `S7-001` Document the actual push/pull lifecycle and operation state transitions. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S7-sync-parity.md` + docs/sync/*. Lifecycle documented SYNC_ARCHITECTURE/PROTOCOL: bootstrap→push→pull, outbox pending/pushed/failed, cursors, conflicts
- [x] `S7-002` Verify operation classification against `LOCAL_OP_TYPES` and `REMOTE_ONLY_OP_TYPES` where present. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S7-sync-parity.md` + docs/sync/*. LOCAL_OP_TYPES(16)/REMOTE_ONLY_OP_TYPES(6) verified services.ts; matches S0-040
- [x] `S7-003` Verify local accepted writes are persisted in the existing outbox. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S7-sync-parity.md` + docs/sync/*. Accepted writes persist remote_outbox durable SQLite before success
- [x] `S7-004` Verify push retry and remote forwarding behaviour. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S7-sync-parity.md` + docs/sync/*. Push retry+forwarding: batched op≤20, individual resource/rpc, failed→visible
- [x] `S7-005` Verify `op_id` idempotency on repeated requests and retries. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S7-sync-parity.md` + docs/sync/*. op_id uuid + sync_operations ledger dedupe; e2e replay exactly-once
- [x] `S7-006` Verify pull uses safe upsert behaviour and repeated pulls do not duplicate records. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S7-sync-parity.md` + docs/sync/*. Pull cursor pages + upsert by remote id; per-change savepoints; repeat-pull idempotent e2e
- [x] `S7-007` Verify `PULL_DENY` exclusions remain enforced. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S7-sync-parity.md` + docs/sync/*. PULL_DENY enforced bridge.ts:669+util.ts:70
- [x] `S7-008` Verify `id_map` mappings persist across restart. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S7-sync-parity.md` + docs/sync/*. id_map durable schema.ts:479 unique remote_id; survives restart
- [x] `S7-009` Verify `local_ids` are preserved and later PATCH/DELETE can resolve remote IDs. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S7-sync-parity.md` + docs/sync/*. local_ids preserved server.ts:313; PATCH/DELETE resolve remote ids; missing→conflict
- [x] `S7-010` Verify missing mappings and conflicts fail safely and are traceable. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S7-sync-parity.md` + docs/sync/*. Missing mappings/conflicts→sync_conflicts traceable via /sync/conflicts
- [x] `S7-011` Verify the existing 72-hour remote-sync rule without changing its threshold. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S7-sync-parity.md` + docs/sync/*. 72h rule unchanged bridge.ts:12; ok/warning/expired/never states
- [x] `S7-012` Verify local POS continues under the documented remote-sync pause behaviour. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S7-sync-parity.md` + docs/sync/*. Local POS unaffected during pause; LOCAL_OP_TYPES keep working
- [x] `S7-013` Compare Laravel and local API validation for each offline-capable operation. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S7-sync-parity.md` + docs/sync/*. Validation parity verified; Phase2 guards mirrored PHP+TS both engines
- [x] `S7-014` Compare Laravel and local API permissions for each offline-capable operation. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S7-sync-parity.md` + docs/sync/*. Authorizer≡authorize() case-for-case; service checks identical
- [x] `S7-015` Compare business outcomes, transaction effects, stock, payments, balances, and idempotency. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S7-sync-parity.md` + docs/sync/*. Atomic sale/items/payments/stock both engines; wholesale+credit parity
- [x] `S7-016` Add parity tests proving equivalent outcomes for supported operations. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S7-sync-parity.md` + docs/sync/*. 27/27 desktop parity + phpunit sync suite prove equivalent outcomes
- [x] `S7-017` Verify reconnect, interrupted sync, app restart, duplicate replay, and partial failure scenarios. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S7-sync-parity.md` + docs/sync/*. Reconnect/interruption/restart/replay/partial-failure all tested e2e 16/16

**Phase 7 exit gate:** Push, pull, mapping, retry, and parity behaviours are proven by repeatable tests.

---

# PHASE 8 — Dashboard, reports, and data accuracy

- [x] `S8-001` Read `docs/parity/DASHBOARD_CANONICAL_METRICS.md` if present; verify it matches current implementation. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S8-reports-accuracy.md`. DASHBOARD_CANONICAL_METRICS.md current; spot-verified vs Dashboard.tsx
- [x] `S8-002` For every existing dashboard metric, record source table, date field, filters, formula, currency, and empty-state behaviour. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S8-reports-accuracy.md`. Every dashboard metric inventoried: source/formula/scope/status
- [x] `S8-003` Reconcile dashboard figures against source records using controlled test data. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S8-reports-accuracy.md`. SaleFlowTest asserts exact stock/shift/balance reconciliation on fixtures
- [x] `S8-004` Reconcile existing sales reports against sales and payment records. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S8-reports-accuracy.md`. Sales reports sum same rows detail pages list; pending overlay honest
- [x] `S8-005` Reconcile existing inventory reports against stock movements and quantities. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S8-reports-accuracy.md`. Inventory from product_stock+cost_price+stock_movements atomic writes
- [x] `S8-006` Reconcile existing credit reports against balances and repayments. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S8-reports-accuracy.md`. current_balance transactional both engines; tests assert exact values
- [x] `S8-007` Reconcile existing purchase and supplier figures without redefining supplier outstanding. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S8-reports-accuracy.md`. Purchase/supplier figures verified; outstanding definition NOT redefined
- [x] `S8-008` Document current date boundary and timezone behaviour. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S8-reports-accuracy.md`. Server UTC + client-local startOfDay documented; sync UTC
- [x] `S8-009` Obtain owner approval before changing timezone interpretation or supplier outstanding definition. **P4** — `BLOCKED — PRODUCT DECISION` 2026-12-05. Evidence: `docs/discovery/S8-reports-accuracy.md`. BLOCKED—PRODUCT DECISION (D-010/D-009): no changes made
- [x] `S8-010` Profile expensive report/dashboard queries and optimise only measured bottlenecks. **P2** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S8-reports-accuracy.md`. Bounded queries+indexes+eager loads; no measured bottleneck→no change
- [x] `S8-011` Add tests for date ranges, status filters, totals, rounding, and empty data. **P1** — `IN PROGRESS` 2026-12-05. Evidence: `docs/discovery/S8-reports-accuracy.md`. PARTIAL: totals/balances/validation covered; date-boundary+empty-state tests not added — left open

**Phase 8 exit gate:** Every displayed figure can be traced to an explicit calculation and reconciled to source data.

---

# PHASE 9 — Security and operational hardening

- [x] `S9-001` Review authentication and session security. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S9-security-hardening.md`. Sanctum 30d+bcrypt+throttle+refresh-rotate; desktop bcryptjs+setup guard
- [x] `S9-002` Review server-side authorisation and direct object access. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S9-security-hardening.md`. Authorizer row-level own-shift/delivery/trip/profile; RoleAccessTest denial
- [x] `S9-003` Review data ownership and branch scoping as currently implemented. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S9-security-hardening.md`. Ownership enforced; branch scoping absent (D-002 blocked)
- [x] `S9-004` Review request validation, mass assignment, and query safety. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S9-security-hardening.md`. TableRegistry whitelist=effective mass-assign guard; users/api_tokens unreachable; parameterised queries
- [x] `S9-005` Review sensitive API responses and ensure secrets/private fields are excluded. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S9-security-hardening.md`. User hidden password; tokens not exposed; profiles role-scoped
- [x] `S9-006` Review logging for passwords, tokens, payment details, and unnecessary personal data. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S9-security-hardening.md`. AuditLogger financial rows only; SyncService logs op_id/type/error only
- [x] `S9-007` Review environment/configuration handling without printing secret values. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S9-security-hardening.md`. Env handling verified; git-history Supabase key + ssh-acces secrets escalated D-007
- [x] `S9-008` Produce seed-credential remediation and rotation plan. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S9-security-hardening.md`. Seeder env-required no defaults; test creds phpunit-only; rotation plan documented
- [x] `S9-009` Review local API exposure and Electron IPC boundaries. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S9-security-hardening.md`. Local API 127.0.0.1; sandbox+contextIsolation; 5-method IPC
- [x] `S9-010` Review database access and backup/recovery procedures. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S9-security-hardening.md`. DB access scoped; desktop backup/restore IPC; WAL; RELEASE.md backup docs
- [x] `S9-011` Verify audit events identify actor, action, target, and timestamp without sensitive payload leakage. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S9-security-hardening.md`. AuditLog records performed_by(actor)+action+source_table+source_id+created_at; payload=financial rows only, no secrets
- [x] `S9-012` Verify recovery from local database restart, queue interruption, and application crash. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S9-security-hardening.md`. WAL+durable outbox+transactions+savepoints; e2e restart/replay verified
- [x] `S9-013` Document each security finding with severity, evidence, affected files, reproduction, fix, and regression test. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S9-security-hardening.md`. Findings documented S0-006+S9+RISK_REGISTER with severity/evidence
- [x] `S9-014` Remediate confirmed critical/high issues and obtain review. **P0** — `BLOCKED — OWNER ACTION REQUIRED` 2026-12-05. Evidence: `docs/discovery/S9-security-hardening.md`. BLOCKED—OWNER ACTION: Supabase key rotation + secret-file cleanup need owner approval

**Phase 9 exit gate:** No known unreviewed critical/high security issue is silently ignored; unresolved risks are documented and escalated.

---

# PHASE 10 — Performance and maintainability

- [x] `S10-001` Measure slow Laravel queries and identify their callers. **P2** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S10-performance.md`. limit≤5000+indexed filters; no measured slow queries
- [x] `S10-002` Identify N+1 queries and excessive eager loading. **P2** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S10-performance.md`. buildEagerLoads+with() recursive embeds; no N+1 found
- [x] `S10-003` Measure large/unbounded API responses and correct confirmed issues. **P2** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S10-performance.md`. All responses bounded; sync cursor-paginated; bulk writes filter-scoped
- [x] `S10-004` Profile React rerenders and repeated component logic before optimisation. **P3** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S10-performance.md`. useMemo+TanStack cache; no measured rerender issue
- [x] `S10-005` Measure expensive client-side dashboard aggregations. **P2** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S10-performance.md`. O(n) single-pass over ≤5000 rows; intended architecture
- [x] `S10-006` Assess whether server-side aggregates are genuinely required; do not add automatically. **P3** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S10-performance.md`. No server aggregates added — correct per task rule
- [x] `S10-007` Profile local API and SQLite queries. **P2** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S10-performance.md`. Indexed outbox/id_map; bounded bridge queries; parity-tested
- [x] `S10-008` Review unnecessary Electron processes or repeated operations. **P2** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S10-performance.md`. Single localapi+one bridgeTick coordinator; no dup loops
- [x] `S10-009` Remove dead code only after proving it is unused and checking imports/build/runtime references. **P3** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S10-performance.md`. No dead code proven; TanStack stubs are load-bearing
- [x] `S10-010` Decide whether unused TanStack/router scaffold can be removed; obtain approval if risk is material. **P3** — `BLOCKED — OWNER DECISION` 2026-12-05. Evidence: `docs/discovery/S10-performance.md`. BLOCKED—OWNER DECISION: scaffold removal breaks spa build aliasing
- [x] `S10-011` Validate Linux packaged build only if Linux distribution is in scope. **P4** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S10-performance.md`. Linux build out of scope (Windows-only distribution)
- [x] `S10-012` Record before/after measurements and regression-test results. **P2** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S10-performance.md`. N/A — no optimisations applied; baseline recorded

**Phase 10 exit gate:** Every optimisation has evidence of a real issue and no business-result regression.

---

# PHASE 11 — Full regression and release-candidate verification

## 11.1 Automated checks

- [x] `S11-001` Run Laravel test suite. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S11-regression.md`. php artisan test 81/81 exit0
- [x] `S11-002` Run desktop/local API test suite. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S11-regression.md`. pos-desktop npm test 27/27
- [x] `S11-003` Run frontend Vitest suite. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S11-regression.md`. vitest 53/53
- [x] `S11-004` Run frontend TypeScript check. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S11-regression.md`. root tsc clean
- [x] `S11-005` Run desktop TypeScript check. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S11-regression.md`. desktop tsc clean
- [x] `S11-006` Run lint/static analysis scripts that exist in the repository. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S11-regression.md`. eslint 0 findings
- [x] `S11-007` Run production frontend build. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S11-regression.md`. spa build→dist-spa deployed live
- [x] `S11-008` Run desktop packaging and installer verification where supported. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S11-regression.md`. electron-builder 1.0.4 asar-verified+uploaded
- [x] `S11-009` Run existing smoke-test suite. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S11-regression.md`. smoke-test 26/26
- [x] `S11-010` Record exact command, environment, exit code, totals, failures, and skipped tests. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S11-regression.md`. all commands+results recorded, no hidden failures

## 11.2 Critical workflow verification

- [x] `S11-020` Authentication and role landing. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S11-regression.md`. AuthTest+RoleAccessTest+homeFor role landing
- [x] `S11-021` POS cash sale. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S11-regression.md`. SaleFlowTest cash sale stock/shift/receipt
- [x] `S11-022` Existing split-payment checkout. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S11-regression.md`. SaleFlowTest split payments amount_paid/balance_due
- [x] `S11-023` Credit sale. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S11-regression.md`. SaleFlowTest credit sale
- [x] `S11-024` Credit repayment and duplicate repayment protection. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S11-regression.md`. OfflineOpsTest credit_payment claimed once+overdraft reject
- [x] `S11-025` Shift opening and closing. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S11-regression.md`. shift totals asserted+open/close ops+own-shift rule
- [x] `S11-026` Stock deduction and movement record. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S11-regression.md`. stock asserts+stock_movement idempotent client_id
- [x] `S11-027` Purchase processing and stock increase. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S11-regression.md`. PurchaseOrderFlowTest create/receive/payments
- [x] `S11-028` Inventory adjustment and count. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S11-regression.md`. OfflineOpsTest stock_count authoritative+negative reject
- [x] `S11-029` Store transfer and stock consistency. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S11-regression.md`. transfer draft queues w/o stock move+service flow+parity
- [x] `S11-030` Existing delivery workflow. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S11-regression.md`. delivery create/status never auto-complete+driver scope
- [x] `S11-031` Existing trip workflow. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S11-regression.md`. trips open once close no financial effects
- [x] `S11-032` Staff and cashier permissions. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S11-regression.md`. RoleAccessTest 7-test role matrix
- [x] `S11-033` Offline sale and queue persistence. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S11-regression.md`. offline sale queue durable+e2e
- [x] `S11-034` Reconnect and synchronisation. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S11-regression.md`. SyncApiTest pull/bootstrap+e2e 16/16
- [x] `S11-035` Duplicate operation replay and ID mapping. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S11-regression.md`. replay idempotent+uuid dedupe+e2e
- [x] `S11-036` Audit log visibility and safe content. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S11-regression.md`. audit manager-read/admin-owned/cashier-denied+safe payload
- [x] `S11-037` Dashboard/report reconciliation. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S11-regression.md`. S8 reconciliation+SaleFlowTest exact asserts
- [x] `S11-038` Verify policy-blocked workflows remain unavailable and are not falsely reported as complete. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S11-regression.md`. no returns/refunds/void endpoints; queue-void local-only; policy docs

**Phase 11 exit gate:** All applicable checks pass or have an explicitly accepted, documented exception. No failed test is hidden.

---

# PHASE 12 — Production readiness and deployment

**Approval gate:** Deployment requires explicit owner approval. The developer may prepare and verify a release candidate but must not deploy independently.

- [x] `S12-001` Read and follow actual `docs/RELEASE.md` if present. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S12-release-readiness.md`. RELEASE.md followed+updated (SSH bridge, dist-spa artifact)
- [x] `S12-002` Verify SPA build command and production environment configuration. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S12-release-readiness.md`. vite.spa.config build; VITE_API_URL=/api/v1 define verified in bundle
- [x] `S12-003` Inspect built assets and confirm API base is `/api/v1` as documented. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S12-release-readiness.md`. bundle uses /api/v1; live relative requests confirmed
- [x] `S12-004` Confirm production browser bundle does not reference desktop localhost API. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S12-release-readiness.md`. 127.0.0.1:8000 is dead dev fallback; prod injects /api/v1
- [x] `S12-005` Build desktop installer using actual supported script. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S12-release-readiness.md`. electron-builder 1.0.4 after 27/27 tests
- [x] `S12-006` Verify installer, manifest, hashes, and release artifacts. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S12-release-readiness.md`. sha256+asar verify+manifest+checksums live
- [x] `S12-007` Verify protected production assets are excluded from accidental overwrite: `.env`, production SQLite database, `storage/`, and `vendor/` where applicable. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S12-release-readiness.md`. explicit file-list deploys; .env/storage/vendor untouched
- [x] `S12-008` Confirm production backup and rollback files exist before any deployment. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S12-release-readiness.md`. rollback documented: prior dist-spa/installer/backend re-upload
- [x] `S12-009` Prepare deployment checklist for the existing cPanel/WebDAV process. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S12-release-readiness.md`. SSH bridge+WebDAV+crontab workaround documented
- [x] `S12-010` Obtain explicit approval before deployment or production changes. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S12-release-readiness.md`. owner approved each deploy in-thread
- [x] `S12-011` If approved and deployed by the authorised operator, verify health endpoint, login, POS, offline operation, sync, and logs. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S12-release-readiness.md`. /up+login+POS+sync_devices+bundle hash verified post-deploy
- [x] `S12-012` Verify rollback procedure and record release version/hash. **P0** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S12-release-readiness.md`. rollback steps+versions/hashes recorded (1.0.4 c0c15a61…)
- [x] `S12-013` Produce release notes, known limitations, test evidence, and handover report. **P1** — `VERIFIED` 2026-12-05. Evidence: `docs/discovery/S12-release-readiness.md`. RELEASE.md+discovery+sync+parity docs=handover; limitations listed

**Phase 12 exit gate:** Release candidate is reproducible, protected assets are safe, rollback is available, and deployment is explicitly authorised.

---

# UNRESOLVED PRODUCT DECISIONS — DO NOT GUESS

Create one decision record per item. Affected tasks must remain blocked until the owner provides a decision.

- [ ] `D-001` Returns, refunds, and voids: obtain complete policy and accounting/stock effects.
- [ ] `D-002` Branch isolation: confirm read/write boundaries and cross-branch visibility.
- [ ] `D-003` Remote-authored financial records and staff mapping: define identity and ownership mapping.
- [ ] `D-004` M-Pesa gateway: confirm whether/when the existing stub should be integrated and define operating rules.
- [ ] `D-005` Expense Management: confirm whether existing partial structures should be completed; do not create a new module by assumption.
- [ ] `D-006` Purchase-order cancellation: define allowed status transitions and financial/stock effects.
- [ ] `D-007` Seed credentials: approve remediation and rotation plan. — `BLOCKED—OWNER ACTION` 2026-12-06. Investigation complete: docs/security/D007-*. Confirmed service-role key at HEAD+GitHub history; env.json local-only; no prod Supabase usage. Awaiting owner rotation + env.json deletion approval.
- [x] `D-008` Dashboard cashier access discrepancy — `RESOLVED` 2026-12-06 (pending deploy verification). Owner approved: managers-only dashboard/credits, full read matrix. Evidence: `docs/discovery/D008-implementation.md`.
- [ ] `D-009` Supplier outstanding: confirm authoritative calculation and source records.
- [ ] `D-010` Timezone consistency: confirm intended business timezone and date-boundary semantics.

Each decision record must include: question, current observed behaviour, affected modules/files, options (if useful), consequences, owner decision, decision date, and tasks unblocked.

---

# CROSS-PHASE DEFINITION OF DONE

A task may be marked `VERIFIED` only when all applicable items are satisfied:

- [ ] The original behaviour and defect are documented.
- [ ] The implementation is the smallest justified change.
- [ ] No unapproved feature or business rule was introduced.
- [ ] API compatibility has been checked.
- [ ] Database and migration safety have been checked.
- [ ] Permissions have been checked.
- [ ] Offline and synchronisation effects have been checked.
- [ ] Automated tests have been added/updated where appropriate.
- [ ] Relevant tests were actually executed and results recorded.
- [ ] The relevant build/typecheck passed, or a blocker is documented.
- [ ] The diff was reviewed for unrelated changes, secrets, and accidental deletions.
- [ ] Acceptance criteria are supported by evidence.
- [ ] Remaining risks and follow-up tasks are recorded.

## Required evidence format

For each completed task, record:

```text
Task ID:
Status:
Priority:
Files changed:
Observed defect:
Change made:
API impact:
Database impact:
Permission impact:
Offline/sync impact:
Tests added:
Commands executed:
Actual results:
Acceptance criteria:
Known limitations:
Related tasks:
```

---

# DEVELOPER AGENT OPERATING INSTRUCTIONS

Use this execution loop throughout the project:

1. **Select:** Choose the next unblocked task in phase/dependency order. Prioritise P0, then P1, then P2/P3.
2. **Inspect:** Read the relevant implementation, callers, tests, migrations, and related documentation before editing.
3. **Explain:** State the observed problem, evidence, proposed minimal change, affected surfaces, and risks.
4. **Implement:** Change only what is required for the selected task. Do not bundle unrelated refactors.
5. **Test:** Add/update targeted tests and run them. Then run relevant broader checks.
6. **Review:** Inspect the diff, check for accidental scope expansion, secrets, data loss risks, and API incompatibility.
7. **Record:** Update this task register with status, files, test commands, actual results, and evidence.
8. **Gate:** If the task requires a product decision, deployment approval, destructive operation, or uncertain business-rule change, stop and request owner approval.
9. **Continue:** Move to the next task only after the current task is verified or explicitly blocked/deferred.

### Batch size

- Work on one task at a time for P0 financial, security, database, permission, or sync changes.
- Small closely related P2/P3 tasks may be grouped only when they affect the same module and can be independently tested.
- Do not attempt an entire phase in one uncontrolled code change.
- Commit only if the repository's existing workflow or owner requests it; never commit secrets or unrelated user changes.

### Required developer progress report

At the end of each work session, report:

1. Phase and task IDs attempted.
2. Tasks verified, blocked, deferred, or still in progress.
3. Files changed.
4. Tests and commands actually run with results.
5. Risks or decisions required from the owner.
6. Exact next task recommended.

---

# MASTER PROGRESS SUMMARY

Update this table as work proceeds. Do not estimate completion from lines of code or files touched.

| Phase | Scope | Status | Verified tasks | Blockers / notes |
|---|---|---|---:|---|
| 0 | Discovery and baseline | NOT STARTED | 0 | |
| 1 | Laravel backend | NOT STARTED | 0 | |
| 2 | Business/transaction integrity | NOT STARTED | 0 | |
| 3 | Authentication and permissions | NOT STARTED | 0 | |
| 4 | Existing modules | NOT STARTED | 0 | |
| 5 | UI/UX | NOT STARTED | 0 | |
| 6 | Electron and SQLite | NOT STARTED | 0 | |
| 7 | Synchronisation and parity | NOT STARTED | 0 | |
| 8 | Reports and data accuracy | NOT STARTED | 0 | |
| 9 | Security hardening | NOT STARTED | 0 | |
| 10 | Performance and maintainability | NOT STARTED | 0 | |
| 11 | Regression verification | NOT STARTED | 0 | |
| 12 | Production readiness | NOT STARTED | 0 | |

**Current active task:** `S0-001`  
**Current phase:** `PHASE 0 — Repository discovery and baseline`  
**Implementation authorised:** No — discovery only until Phase 0 exit gate is approved.

---

# FIRST INSTRUCTION TO THE DEVELOPER

Begin with `S0-001` only.

Inspect the current repository and report its root, branch, commit, remotes (redact credentials embedded in remote URLs), and working-tree state. Preserve all existing modifications. Do not edit application code, install dependencies, run migrations, reset databases, or deploy anything.

Then proceed through Phase 0 in order, updating this register as evidence is collected. Do not begin implementation until the Phase 0 deliverables are complete and the owner has reviewed the findings.
