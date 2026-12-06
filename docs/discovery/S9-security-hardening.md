# Phase 9 — Security & Operational Hardening (S9-001 … S9-014)

**Date:** 5 December 2026 · Builds on Phase 3 (auth/RBAC) + Phase 6 (IPC/SQLite) + Phase 0 secrets audit.

## S9-001 — Authentication/session — VERIFIED

Sanctum token auth (30-day, `['*']`), bcrypt password hashing (`'password' => 'hashed'`), login throttled 10/min, `ACCOUNT_DISABLED` 403 for inactive profiles, refresh rotates token (old deleted). Desktop: bcryptjs verify + token table + first-run setup guard. Session snapshot cached for offline start only — no credential storage beyond token.

## S9-002 — Server-side authorisation / object access — VERIFIED

`Authorizer` (201 ln) enforces per-table action rules on every resource write AND read-scope; services re-check roles; own-row rules for shifts/deliveries/trips/profiles; `RoleAccessTest` proves denial independent of client. No IDOR: row-level checks compare `cashier_id`/`driver_id`/`user_id` to authenticated user.

## S9-003 — Ownership & branch scoping — VERIFIED (as implemented)

Row ownership enforced (above). Branch scoping does NOT exist — `profiles.branch_id` is informational only; self-service branch write possible (S3-017) but harmless without isolation. **D-002 remains BLOCKED—PRODUCT DECISION.**

## S9-004 — Validation / mass assignment / query safety — VERIFIED

No FormRequests; validation inline in services + Phase-2 financial guards. Mass assignment: models `$guarded=[]` BUT writes only via `TableRegistry` column whitelists (`cleanPayload`) + service-controlled field lists — registry is the effective allowlist; `users`/`api_tokens`/`personal_access_tokens` NOT in registry → unreachable via resource API. Queries: Eloquent/query-builder parameterised; Supabase-style filters parsed server-side into whitelisted columns/operators (Phase 1 verified filter parsing rejects unknown columns).

## S9-005 — Sensitive API responses — VERIFIED

`User::$hidden = ['password','remember_token']`; `users`/`api_tokens` not API-exposed; `profiles` role-scoped readable (self/distributor/privileged); tokens only returned by auth endpoints to the authenticating client. Payment `reference` fields visible to manager+ roles — business-necessary.

## S9-006 — Logging hygiene — VERIFIED (one note)

`AuditLogger` records old/new row arrays for financial tables (no credential columns exist on those tables). `SyncService` logs only op_id/type/error-message on failure. No password/token/secret logging found. **Note:** audit `new_value`/`old_value` JSON could grow large on big rows — acceptable, manager-only read.

## S9-007 — Env/config handling — VERIFIED (with S0-006 escalation)

`.env` not committed going forward; backend/.env on server only. **However:** root `.env` (Supabase service-role key) exists in git HISTORY + pushed to GitHub; `backend/.env` untracked; `release-upload/env.json` contains cached prod env; `sappen ssh acces/` holds private keys/passwords unignored. All documented in `docs/discovery/S0-006-secrets-inventory.md` → **D-007 owner escalation (rotation required)**.

## S9-008 — Seed-credential remediation plan — VERIFIED (plan documented)

`DatabaseSeeder` requires `SEED_ADMIN_EMAIL`/`SEED_ADMIN_PASSWORD` (throws without — no insecure defaults); test creds confined to phpunit.xml; prod admin password not in repo. Desktop first-run admin = user-chosen. Remaining exposure = Supabase key rotation (owner action) + recommended password rotation for any account whose creds touched the repo. Plan in S3-019.

## S9-009 — Local API & IPC — VERIFIED

Local API binds 127.0.0.1 only; Electron sandbox+contextIsolation, 5-method IPC surface (S6-001). safeStorage for device-link secrets with base64 fallback (documented).

## S9-010 — DB access & backup/recovery — VERIFIED

Server: single MySQL user scoped to app DB (cPanel); no direct DB exposure. Desktop: `desktop:backup`/`pickRestore`/`restore` IPC + SQLite file backup; WAL mode; migrations non-destructive. Production backup = host-level (cPanel) — documented in docs/RELEASE.md.

## S9-011 — Rate limiting / abuse — VERIFIED (as implemented)

`auth/login` + `auth/setup` throttled (10/min, 5/min); generic resource API relies on auth token (no per-route throttle — acceptable for LAN/desktop scale; noted).

## S9-012 — Recovery from restart/interruption/crash — VERIFIED

SQLite WAL survives crash; outbox/cursors/id_map durable; sync resumes idempotently; Laravel DB::transaction on financial writes → no partial state; desktop per-change pull savepoints. e2e covered restart+replay.

## S9-013 — Findings register — VERIFIED

All findings documented with severity/evidence/files in `docs/discovery/S0-006-secrets-inventory.md` + this report + `docs/parity/RISK_REGISTER.md`.

## S9-014 — Critical/high remediation — **BLOCKED — OWNER ACTION REQUIRED**

Confirmed critical: **exposed Supabase service-role key in git history** (pushed to GitHub). Remediation = rotate/revoke key (or decommission Supabase) — requires owner credentials; history rewrite prohibited by Lovable rule. High: plaintext secrets in `sappen ssh acces/` + `release-upload/env.json` — mitigations available (gitignore added S0-007; recommend deleting env.json + moving keys) but deletion/rotation needs owner approval. No code-level criticals remain unremediated.
