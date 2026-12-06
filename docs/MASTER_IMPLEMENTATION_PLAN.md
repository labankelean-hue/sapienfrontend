# Sapien Agro Suite — Master Implementation Plan

> Single source of truth for the whole product: what exists, what is being
> built, in what order, and how each piece is verified. This document
> consolidates `docs/parity/AUDIT.md`, `docs/parity/END_TO_END_GAPS.md`,
> `docs/parity/RETURNS_POLICY.md`, `docs/parity/DASHBOARD_CANONICAL_METRICS.md`,
> `docs/parity/ADMIN_PAGE_ACTION_MATRIX.md`, `docs/RELEASE.md`, and
> `QODER_TASK_ELECTRON_POS_PARITY.md`.

Last updated: 2026-12-05 (round-4 risk-first audit — see
`docs/parity/RISK_REGISTER.md` and `docs/parity/RELEASE_GATE.md`).

---

## 1. Product overview

Sapien is an offline-first point-of-sale / agro-retail suite:

| Component | Stack | Location | Role |
|---|---|---|---|
| Web SPA | React 19 + TanStack Router/Query + Tailwind v4 + Vite | `src/`, `spa/` | Browser POS, admin, reports |
| API | Laravel (PHP) | `backend/` | Canonical business logic, `/api/v1` |
| Desktop POS | Electron + embedded localapi (better-sqlite3) | `pos-desktop/` | Offline-first desktop app, same `/api/v1` contract |
| Schema/migrations | Supabase migrations + local SQLite schema mirror | `supabase/`, `pos-desktop/src/localapi/schema.ts` | DB definitions |
| Hosting | cPanel docroot `pos.pandatechs.co.ke` + WebDAV deploy | — | Production SPA + API + downloads |

**Canonical rule:** Laravel services in `backend/app/Services/*` are the
authoritative business logic. The desktop `localapi` mirrors them
(`pos-desktop/src/localapi/services.ts`) and is covered by parity tests so
online and offline behavior produce identical results.

### Key architectural facts

- Renderer talks to `API_BASE`. In Electron that resolves to the embedded
  localapi at `127.0.0.1`; in browser it is the Laravel server.
- localapi op model: `/sync/push` splits ops into `LOCAL_OP_TYPES` (applied to
  local SQLite, idempotent via `sync_operations.op_id`) and
  `REMOTE_ONLY_OP_TYPES` (forwarded via `remote_outbox` to Laravel).
- Every accepted LOCAL op is also enqueued in `remote_outbox` (G1 fix) and
  drains when the remote bridge links — idempotent on the Laravel side via
  `op_id`.
- Remote link state lives in `app_config`; the 72-hour offline rule pauses
  remote sync while local POS keeps working.
- `id_map` reconciles local↔remote UUIDs by natural keys; forwarded POSTs now
  carry `local_ids` so subsequent PATCH/DELETE target remote ids (G11 fix).
- No server-side aggregate endpoints exist — dashboards read canonical rows
  and aggregate client-side (documented in `DASHBOARD_CANONICAL_METRICS.md`).

---

## 2. Application inventory

### 2.1 Routes / pages (`src/pages`, react-router-dom, role-guarded)

| Route | Page | Roles |
|---|---|---|
| /auth | Auth (login, first-run admin setup) | public |
| /dashboard | KPI cards + charts | admin, super_admin, manager (guard also admits cashier — E12 cosmetic) |
| /pos | POS terminal (cart, split payments, credit) | + cashier |
| /shifts | Open/close shifts, reconciliation | + cashier |
| /sales | Sales history, detail, reprint | managers |
| /credits | Credit management, repayments | all authenticated |
| /customers | Customers CRUD | all authenticated |
| /products | Products CRUD | managers |
| /inventory | Stock levels + movements | managers |
| /stores | Stores/branches CRUD | managers |
| /transfers | Inter-branch transfers | managers |
| /suppliers | Suppliers CRUD | managers |
| /supplier-dashboard | Supplier PO view | managers |
| /purchases | Purchase orders + record purchase | managers |
| /audit-logs | Audit log viewer | managers |
| /offline-queue | Offline queue / conflicts | managers |
| /distributor | Distributor deliveries | + distributor |
| /driver | Driver trips/deliveries | + driver |
| /staff | Staff & roles | admin, super_admin |
| /reports | Sales / inventory / credit report tabs | managers |
| /settings | Profile, branches, categories, vehicles, device link | admin, super_admin |

Full traceability (page → handler → API → canonical service → records):
`docs/parity/AUDIT.md` §2 and `docs/parity/ADMIN_PAGE_ACTION_MATRIX.md`.

### 2.2 Offline capability classes

Every feature is classified as: **fully offline** · **offline read-only** ·
**offline write queued** · **requires remote link** · **blocked**.
Canonical matrix: `docs/parity/AUDIT.md` §4 and `END_TO_END_GAPS.md`.

---

## 3. Implementation phases

Phases are ordered by dependency and risk. Each phase lists deliverables and
its exit criteria. Do not start a phase until the previous phase's exit
criteria are met.

### Phase 0 — Foundation (COMPLETE)

- [x] Laravel API skeleton: auth, generic resource API, RPC controller
- [x] Canonical services: SaleService, PurchaseService, TransferService,
      DeliveryService, TripService, CreditService, StockService, ShiftService,
      SyncService, OfflineService, StaffService
- [x] React SPA with all pages, auth, role guards
- [x] Electron shell + embedded localapi + SQLite schema mirror
- [x] Remote bridge: outbox push, pull sync, id_map, 72-hour rule
- [x] IndexedDB renderer outbox (`src/lib/offline-actions.ts`, `offline-db.ts`)
- [x] cPanel deployment pipeline (`docs/RELEASE.md`)
- [x] Windows NSIS installer + manifest/SHA256 verification

### Phase 1 — Parity audit & critical sync fixes (COMPLETE)

- [x] Full route/action/metric traceability audit (`AUDIT.md`)
- [x] G1: LOCAL ops always enqueued to `remote_outbox` regardless of link state
- [x] G2: resource writes (PATCH/DELETE/POST) always queued, not dropped
- [x] G3: staff creation routed through `${API_BASE}/staff` (localapi + Laravel)
- [x] G4: `useRemoteReady` gate for remote-only RPCs
- [x] G5: localapi credit payments enforce STAFF role guard
- [x] G6: `purchase.create` op end-to-end (local + remote arm)
- [x] G7: stock movement direction rules unified
- [x] G9–G11: transfer items embed, audit_logs pull, id_map on forwarded POSTs
- [x] E1: backend test suite fixed (env-driven seed credentials) — 57/57
- [x] E2: localapi shift ops enforce Authorizer own-shift rule
- [x] E3: `enqueue_offline_action` arg names + permission parity

### Phase 2 — Policy decisions (IN PROGRESS — blockers)

These are not code tasks; each needs an explicit product decision before
implementation. See `RETURNS_POLICY.md` and `END_TO_END_GAPS.md`.

- [ ] **P2.1 Returns / refunds / voids policy (E5 / G8)** — decision checklist
      in `RETURNS_POLICY.md` §"Decisions needed": roles, partial vs full,
      reason/approval, stock disposition, money reversal per payment method.
      *Until approved: features stay unavailable.*
- [ ] **P2.2 Branch-level data isolation (E4)** — decide whether
      `profiles.branch_id` scoping is required for non-admin roles; if yes,
      implement read/write scoping in `Authorizer`, services, and localapi.
- [ ] **P2.3 Remote-authored financial rows (E9)** — policy for mapping
      remote user ids on pull for `shifts`/`sales`/`payments` (remote-staff
      mapping). Related to P2.1 decision #1.
- [ ] **P2.4 M-Pesa gateway (E6)** — choose Daraja (or other) integration or
      descope to manual confirmation. Currently `mpesa_status='stubbed'`.
- [ ] **P2.5 Expense Management module (E7)** — decide whether
      `DOCUMENT_9_EXPENSE_MANAGEMENT.md` (approvals, budgets, P&L) is in
      scope. Tables/models/resource endpoints exist; no service, page, or
      approval workflow.
- [ ] **P2.6 PO cancel rule (E8)** — restrict cancel to valid statuses or add
      `cancel_purchase_order` RPC; today any status can be PATCHed.
- [ ] **P2.7 Committed seed credentials (E10/E20–E22)** — *code side DONE
      2026-12-05*: seeder requires explicit env credentials (tested), root
      `.env` untracked + gitignored, `seed-import.php` credentialized.
      **Still owner-blocked**: rotate/revoke (a) seeded admin password,
      (b) Supabase service-role key exposed in git history/Lovable repo,
      (c) shared `seed-import.php` password used by ALL seeded users,
      (d) confirm test password `Sapien@2026` was never live; delete any
      `seed-import.php` copy left on the production docroot.

Round-4 verification (2026-12-05): all Phase-2 items re-confirmed in code —
`Authorizer` has no `branch_id` checks (E4), no returns/void RPCs exist (E5),
`mpesa_status='stubbed'` (E6), no expense page/service (E7), PO cancel is an
unvalidated resource PATCH (E8), `users`/`profiles`/`user_roles` remain in
localapi `PULL_DENY` (E9). Baseline suites re-run green: 57/57 Laravel,
10/10 localapi, 40/40 vitest, tsc clean.

### Phase 3 — Feature completion (depends on Phase 2 decisions)

- [ ] **F1 Returns/voids implementation** — canonical `SaleService` methods
      (`return_sale`, `void_sale`), RPC + sync-op arms, stock reversal
      movements, payment reversal/refund records, UI actions on Sales page
      gated by approved roles. Mirror in localapi + parity tests.
- [ ] **F2 Purchase returns & standalone purchase payments (G6 residual)** —
      needs canonical rules; same pattern as F1.
- [ ] **F3 Expense Management module** — if approved: ExpenseService,
      approvals workflow, budget tracking, P&L reporting, web + desktop parity.
- [ ] **F4 M-Pesa integration** — STK push via chosen gateway, webhook/status
      reconciliation, offline queueing semantics, receipt linkage.
- [ ] **F5 PO lifecycle hardening** — canonical cancel/receive validation,
      partially-received handling.
- [ ] **F6 Branch isolation** — if approved: authorizer + service + localapi
      scoping, migration for branch ownership checks.
- [ ] **F7 Remote staff mapping** — id_map extension or users pull policy so
      remote-authored sales/shifts reconcile on desktop.

### Phase 4 — Scale & polish (LOW priority, schedule by need)

- [ ] **S1 Server-side aggregates** — `/reports/*` endpoints when client-side
      aggregation (500–5000 row caps) becomes a correctness issue (E11).
- [ ] **S2 Dashboard guard alignment** — cashier direct-URL access is
      read-only but inconsistent with nav (E12, cosmetic).
- [ ] **S3 Supplier outstanding definition** — confirm open-credit-PO-value
      semantics or build supplier-balance ledger (E13).
- [ ] **S4 Timezone standardization** — client-TZ aggregation vs
      branch/server timezone (E14).
- [ ] **S5 Cleanup** — unused TanStack scaffold (`src/routes/`, `spa/`
      stubs, `routeTree.gen.ts`) (E16); consolidate to one router.
- [ ] **S6 Linux packaged build** — `dist:linux` exists but never built/tested;
      needs Linux CI or machine.

---

## 4. Canonical business rules (do not reinvent)

These rules are implemented in `backend/app/Services/*` and mirrored in
`pos-desktop/src/localapi/services.ts`. Any new feature must follow them and
add a parity test.

- **Sales**: atomic sale header + items + payments + stock movements +
  customer balance + shift totals in one transaction; insufficient stock
  aborts the whole sale; `op_id` idempotency on replay.
- **Payments**: split payments allocate across cash/mpesa/card; shift buckets
  reconcile; `expected_cash = opening + cash payments`.
- **Credit**: `customers.current_balance` = opening + credit sales −
  repayments, clamped ≥ 0; `credit_payment.create` enforces STAFF role.
- **Stock**: every sale/purchase/adjustment/count emits a typed
  `stock_movements` row; `inventory_count` sets absolute qty; signed
  adjustments; INBOUND vocabulary includes `return`/`customer_return` (unused
  until F1).
- **Purchases**: `purchase.create` mirrors `PurchaseService::process` —
  purchases + items + payments + `purchase` stock movements, split payments,
  paid/partial/credit status.
- **Permissions**: `Authorizer` role matrix enforced identically in Laravel
  services and localapi (incl. own-shift rule for cashiers, E2).
- **Sync**: ops carry stable idempotency keys (`op_id`); resource writes carry
  `local_ids` → `id_map`; remote pull upserts idempotently; PULL_DENY tables
  excluded.

---

## 5. Verification strategy

Every change must pass the relevant suite before merge:

| Suite | Command | Current baseline |
|---|---|---|
| Laravel feature tests | `cd backend && php artisan test` | 57/57 PASS |
| localapi parity + invariants | `cd pos-desktop && npm test` | 10/10 PASS |
| Frontend unit tests | `npx vitest run --maxWorkers=2` | 40/40 PASS |
| Typecheck | `npx tsc --noEmit` (root); `tsc` (pos-desktop) | clean |
| Windows package | `cd pos-desktop && npm run dist:win && npm run verify` | builds OK |
| API smoke | `node pos-desktop/scripts/smoke-test.js` | 26 checks |

Notes:
- `npm test` vitest can fail to spawn workers under memory pressure; use
  `--maxWorkers=2`.
- Packaged-app E2E (installer on clean machine, first-run wizard, offline
  persistence round-trip, restart persistence) was verified once in AUDIT.md
  §11 — re-run after any localapi/schema change.
- New business rules require: canonical service method → localapi mirror →
  parity test row → sync-op arm (if offline-capable) → UI action.

---

## 6. Release & deployment

Full procedure: `docs/RELEASE.md`. Summary:

1. `npx vite build --config vite.spa.config.ts` → `dist-spa/`
2. Verify bundle API base is `/api/v1` (never `127.0.0.1:8000`)
3. `cd pos-desktop && npm run dist:win` → `release/SapienPOS-Setup-<ver>-x64.exe` + manifest
4. Deploy SPA + downloads + changed Laravel files to cPanel via WebDAV
   (`https://pandatechs.co.ke:2078`)
5. Post-deploy curl checks: bundle hash, manifest, installer SHA256,
   `/api/v1/health`
6. Never overwrite `sapien-api/.env`, sqlite DB, `storage/`, `vendor/` unless
   required; rollback = re-upload previous files.

---

## 7. Open risk register (summary)

| ID | Severity | Item | Blocking? |
|---|---|---|---|
| E5/G8 | High | Returns/refunds/voids — no canonical rule | Policy decision required |
| E4 | High | No branch-level isolation | Policy decision required |
| E9 | Medium | Remote-authored financial rows can't pull | Policy decision required |
| E6 | Medium | M-Pesa stubbed | Gateway decision required |
| E7 | Medium | Expense module unimplemented | Scope decision required |
| E8 | Medium | PO cancel unvalidated | Needs canonical rule |
| E10/E20–22 | High | Credential exposure (seeder defaults, tracked `.env` service-role key, seed-import shared password) | Code fixed; **owner rotation required — still release-blocking** |
| E11–E14 | Low | Aggregates, guard, supplier balance, TZ | Enhancement backlog |
| E16 | Info | Unused TanStack scaffold | Cleanup |
| E17 | Low | `/record-sale` + `/download` missing from audit route table | Fixed — matrix updated |
| E18 | Medium | v1.0.2 packaged runtime not re-verified | Re-verify before next desktop release |
| E19 | Low | Lint not run in round 4 | Run `npm run lint` pre-release |

See `docs/parity/RISK_REGISTER.md` for the full scored register and
`docs/parity/RELEASE_GATE.md` for the go/no-go checklist.

---

## 8. Definition of done (per feature)

A feature is "done" only when:

1. Canonical Laravel rule exists and is tested (`php artisan test`).
2. localapi mirror exists with identical behavior (`pos-desktop npm test`).
3. Sync path defined: LOCAL op (idempotent) or REMOTE_ONLY with outbox +
   remote arm; resource writes carry `local_ids`→`id_map`.
4. UI action exists on web + desktop, gated by `useRemoteReady` where
   remote-only, with correct loading/empty/error states.
5. Metric dictionary updated (`DASHBOARD_CANONICAL_METRICS.md`) if any
   displayed figure changes.
6. Offline capability class recorded in the capability matrix.
7. All suites green; packaged build smoke-tested if desktop-touching.
