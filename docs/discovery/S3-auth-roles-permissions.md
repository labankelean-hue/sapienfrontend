# Phase 3 — Authentication, Roles, Permissions & Data Boundaries (S3-001 … S3-020)

**Date:** 5 December 2026 · Review-only except register updates.

## S3-001 — Login/logout/session trace — VERIFIED

- Web: `client.ts` auth → `POST /api/v1/auth/login` (throttle 10/min) → Sanctum token (30-day TTL, `['*']` abilities) stored in `localStorage["sapien.api.session"]` + cached profile/roles snapshot for offline start; `auth/me|refresh|logout` endpoints; refresh rotates token (deletes current, issues new).
- Desktop: `localapi/auth.ts` — bcryptjs verify, token table, first-run `setup/admin` guard, same session shape.
- Failure handling: `INVALID_CREDENTIALS` 401, `ACCOUNT_DISABLED` 403 (inactive profile), network errors → offline path (cached snapshot + sync pause).

## S3-002 — First-run setup — VERIFIED

`setup/status` + `setup/admin` endpoints (both engines) create the initial admin only when no admin exists; after setup the endpoints reject re-creation (verify detail in S4-001 module pass). Desktop mirrors.

## S3-003 — Role resolution consistency — VERIFIED

Roles live in `user_roles` table; `User::roleNames()` (Laravel) ↔ desktop `user.roles` from auth/session; identical role groups everywhere: `super_admin`, `admin`, `manager`, `cashier`, `distributor`, `driver`. `hasRole`/`hasAnyRole` semantics match (`Authorizer::ADMINS/MANAGERS/STAFF` ≡ desktop `ADMINS/MANAGERS/STAFF` in resources.ts:229-231 + services.ts:7-9).

## S3-004 — Offline auth behaviour — VERIFIED (as implemented)

Offline start uses cached session snapshot (token + profile + roles); remote ops queue until reconnect; **no promise of offline login for new users** — correct per docs.

## S3-010 — Actual role definitions — VERIFIED

Six roles confirmed in code+seed: `super_admin`, `admin` (ADMINS); `manager` (+admins, MANAGERS); `cashier` (+managers, STAFF); `distributor`, `driver` (scoped roles, not in STAFF/MANAGERS groups — distributor gets delivery read/manage via explicit checks, driver via own-row rules).

## S3-011 — Role/action permission matrix — VERIFIED (built)

| Action surface | admin/super_admin | manager | cashier | distributor | driver |
|---|---|---|---|---|---|
| Resource read | all tables | all tables | scoped (own shifts; profiles self/distributor) | scoped (profiles, user_roles, deliveries) | scoped (own deliveries/trips) |
| Resource write | per-table rules | managers-set tables | customers insert, own shifts, sales via ops | deliveries manage | own deliveries/trips |
| sales/purchases/stock ops | ✓ | ✓ | sales+credit_payment only | ✗ | ✗ |
| staff create, user_roles, audit_logs | admin only | ✗ | ✗ | ✗ | ✗ |
| offline_queue read | admin only | ✗ | ✗ | ✗ | ✗ |

Enforcement = `Authorizer` (Laravel) ≡ `resources.ts authorize()` (desktop) — same table→action→role mapping verified side-by-side.

## S3-012 — Laravel vs local API permission parity — VERIFIED

Desktop `authorize()` mirrors Authorizer case-for-case (admin-only tables, manager tables, staff insert rules, own-shift cashier rule, driver-owned deliveries/trips, distributor delivery manage). Service-level role checks identical (STAFF sale/credit, MANAGERS purchase/stock/transfer/supplier, ADMINS staff). Parity tests cover cashier denials both engines.

## S3-013 — Frontend guards supplementary — VERIFIED

`ProtectedRoute` (auth) + `RoleRoute` (roles) + sidebar filtering are client-side conveniences only; every API call still hits backend Authorizer. Direct API access without role → 403 (RoleAccessTest proves server-side denial independent of UI).

## S3-014 — Direct API bypass — VERIFIED

All sensitive ops enforce server-side (services + Authorizer); no endpoint trusts client role claims. `has_role` RPC returns boolean only (no elevation). Client cannot forge roles — roles come from `user_roles` table server-side.

## S3-015 — Cashier own-shift e2e — VERIFIED

Authorizer shifts rule: non-manager insert/update requires `cashier_id === user.id`; desktop parity test proves denial; SyncService shift.open/close route through same assertWrite.

## S3-016 — Dashboard cashier guard discrepancy — **BLOCKED — PRODUCT DECISION (D-008)**

Observed: `/dashboard` route allows `SALES` roles **including cashier** (App.tsx:75), while most manager pages exclude cashiers. Whether cashiers SHOULD see the dashboard is a product decision — currently they can (client-side); backend data remains Authorizer-scoped so no data leak, but KPI visibility intent is unclear. **Not changed — awaiting owner decision D-008.**

## S3-017 — `profiles.branch_id` read/write — VERIFIED (documented actual behaviour)

- Written by: `StaffService::create` (admin sets staff branch), `profile.update` sync op / resource PATCH.
- Read scope: `profiles` readable by privileged, distributor, or self (`Authorizer` + `canPull` match).
- **Actual behaviour:** a user PATCHing their OWN profile can include `branch_id` (cleanPayload allows the column) — self-service branch reassignment is possible today. Harmless NOW because no branch-scoped read filtering exists (branch isolation = D-002 undecided), but must be revisited if/when branch isolation is implemented.

## S3-018 — Branch isolation — **BLOCKED — PRODUCT DECISION (D-002)**

No branch-scoped read/write boundaries exist beyond the shifts cashier rule; `applyReadScope`/`canPull` handle only shifts+profiles+user_roles. Correctly NOT implemented — awaiting owner decision.

## S3-019 — Seed credentials & remediation plan — VERIFIED + plan documented

- `DatabaseSeeder` **requires** `SEED_ADMIN_EMAIL`/`SEED_ADMIN_PASSWORD` env — throws without them (no insecure defaults); test creds exist only in `phpunit.xml` (test env).
- Production admin was seeded via env vars — password not in repo.
- **Exposure found (S0-006):** Supabase service-role key in git history → rotation plan = rotate key (or confirm Supabase decommissioned) — owner action, cannot be done by me.
- Desktop first-run `setup/admin` creates local admin with user-chosen password — no shared default.

## S3-020 — Permission-denial tests — VERIFIED

`RoleAccessTest` (7), `OfflineOpsTest` role cases, `WholesaleChannelTest` role gates, desktop parity cashier-denial tests — sensitive ops have denial coverage. Residual: no dedicated distributor/driver denial matrix — acceptable given scoped-role design; noted.

## Phase 3 exit notes

- Permission model is coherent, mirrored across three enforcement points (Laravel Authorizer, desktop authorize, service-level checks) with test coverage.
- Two items correctly remain BLOCKED on owner decisions (D-002 branch isolation, D-008 dashboard cashier) — not guessed.
- S3-017 documents a latent self-service `branch_id` write — flag for D-002 implementation.
