# Owner Decision Records — Sapien Agro Suite Refinement

Each record captures an unresolved product/owner decision. **Affected tasks remain blocked; nothing below has been guessed or implemented.**

---

## D-001 — Returns, refunds & voids policy — BLOCKED

- **Question:** What is the complete policy for returns, refunds, and voids — including accounting effects (credit back to customer balance? cash refund?) and stock effects (restock to which branch/store? at what cost)?
- **Current state:** No returns/refunds/void endpoints exist in `TableRegistry`, routes, or services. `OfflineQueue` "void" discards a queued op locally and explicitly creates no refund. `docs/parity/RETURNS_POLICY.md` exists as prior analysis.
- **Blocks:** any return/refund/void implementation; S11-038 stays verified only as "unavailable, not misreported".
- **Needed from owner:** full policy + accounting/stock rules.

## D-002 — Branch isolation — BLOCKED

- **Question:** Confirm intended read/write boundaries and cross-branch visibility. Should a cashier/manager at branch A see branch B's stock, sales, shifts?
- **Current state:** `profiles.branch_id`, `branches` on transactions exist but **no branch-scoped filtering** anywhere (verified S3-018). `profiles.branch_id` is self-writable via own-profile PATCH (S3-017) — harmless today, must be locked down if isolation is introduced.
- **Blocks:** S3-018, S9-003 (partial), any branch-scoping implementation.
- **Needed from owner:** isolation rules per role.

## D-003 — Remote-authored financial records & staff mapping — BLOCKED

- **Question:** How are financial records authored on one device and synced to another attributed? Is `performed_by`/cashier identity the local user id, and how do remote users map (shadow users in `users` table)?
- **Current state:** Sync pull creates non-loginable shadow users for FK integrity (D1 fix); attribution uses op payload user ids.
- **Needed from owner:** identity/ownership mapping rules for remote-authored records.

## D-004 — M-Pesa gateway — BLOCKED

- **Question:** Confirm whether/when the existing stub should be integrated with a real Daraja gateway, and define operating rules (callbacks, reconciliation, failure handling).
- **Current state:** `mpesa.functions.ts` is a stub — checks `MPESA_*` env, throws "credentials not configured"; POS records `mpesa_status: 'stubbed'`/`'initiated'` honestly. Web SPA path always fails gracefully (toast warning, sale proceeds).
- **Needed from owner:** go/no-go + credentials + callback URL + reconciliation policy.

## D-005 — Expense Management — BLOCKED

- **Question:** `expenses` + `expense_categories` tables and partial UI structures exist — complete them or leave partial? Do not create a new module by assumption.
- **Current state:** tables in `TableRegistry`; `Settings`/partial structures exist; no dedicated expense workflow verified end-to-end.
- **Needed from owner:** complete vs leave-partial decision.

## D-006 — Purchase-order cancellation transitions — BLOCKED

- **Question:** Define allowed PO cancellation status transitions and their financial/stock effects (e.g., can a received PO be cancelled? refund expectations?).
- **Current state:** PO statuses draft→sent→partial→received implemented; **no cancel transition exists** — not invented.
- **Needed from owner:** transition table + side effects.

## D-007 — Seed credentials / exposed secrets — BLOCKED—OWNER ACTION (investigation complete 2026-12-06)

- **Question:** Approve credential rotation plan. **Supabase service-role key is in git history and pushed to GitHub** (S0-006); `release-upload/env.json` contains cached prod env; `sappen ssh acces/` holds private keys + plaintext passwords (now gitignored, still on disk).
- **Current state:** gitignore protections added. **Investigation complete** — see `docs/security/D007-EXPOSURE-INVESTIGATION.md`, `D007-ROTATION-PROCEDURE.md`, `D007-REMEDIATION-RESULT.md`. Confirmed: service-role key at HEAD+history on GitHub; env.json is local-only (never committed, unreferenced); no production system uses Supabase (only unused Lovable SSR path). History rewrite prohibited (Lovable rule) — **revocation/rotation is the fix**.
- **Needed from owner:** (1) Supabase project `ehhfeuolzronnwktmqlw` still needed? rotate key or delete project; (2) approve deletion of `release-upload/env.json`; (3) decide on proactive rotation of prod DB/mail/AWS secrets; (4) update Lovable env vars if key rotated.
- **Closure:** after owner rotation + approvals, I run regression baseline and mark VERIFIED.

## D-008 — Dashboard cashier access — RESOLVED 2026-12-06 (pending deploy)

- **Decision (owner-approved):** dashboard → managers only; full backend read matrix enforced; /credits → managers only; /customers guarded to SALES.
- **Implemented:** App.tsx route guards (dashboard/credits/customers), AppShell nav roles, Authorizer canRead+applyReadScope, SyncController canPull+applyPullScope, desktop canReadTable+scopedWhere — all mirrored. Evidence: docs/discovery/D008-dashboard-access-investigation.md + D008-implementation.md. Tests: phpunit 85/85, desktop 32/32, vitest 53/53, smoke 26/26, builds green.
- **Remaining:** production deploy of backend+SPA+desktop pending owner approval (S12 gate).


## D-009 — Supplier outstanding calculation — BLOCKED

- **Question:** Confirm authoritative calculation and source records for supplier outstanding balance (purchases.total − purchase_payments? PO-based? partial receipts?).
- **Current state:** existing definition left untouched (S8-007); dashboard displays current values.
- **Needed from owner:** confirm formula + sources.

## D-010 — Timezone consistency — BLOCKED

- **Question:** Confirm intended business timezone (server UTC vs client-local `startOfDay`) and date-boundary semantics for reports/dashboards.
- **Current state:** server `APP_TIMEZONE=UTC`; client aggregates use browser-local day boundaries; `sync_changes` UTC. Mixed but consistent per layer (S8-008).
- **Needed from owner:** single business timezone decision (e.g., Africa/Nairobi) if changes desired.

---

## Status summary

| ID | Status | Owner action needed |
|---|---|---|
| D-001 | BLOCKED | Returns/refunds/voids policy |
| D-002 | BLOCKED | Branch isolation rules |
| D-003 | BLOCKED | Remote-authored record mapping |
| D-004 | BLOCKED | M-Pesa integration decision |
| D-005 | BLOCKED | Expense module decision |
| D-006 | BLOCKED | PO cancellation transitions |
| D-007 | BLOCKED—ACTION | Rotate exposed secrets |
| D-008 | RESOLVED (pending deploy) | Manager-only dashboard+credits; API read matrix enforced |
| D-009 | BLOCKED | Supplier outstanding formula |
| D-010 | BLOCKED | Business timezone |
