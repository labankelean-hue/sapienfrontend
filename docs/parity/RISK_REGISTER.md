# Risk Register — Sapien POS

Round-4 risk-first audit (2026-12-05). Baseline: branch `main`, dirty working
tree (v1.0.2 release work — preserved untouched). Test evidence this round:
`php artisan test` 57/57, `pos-desktop npm test` 10/10, `vitest --maxWorkers=2`
40/40, `tsc --noEmit` clean (root + pos-desktop).

Severity: Critical / High / Medium / Low. Status uses the mission legend:
`IMPLEMENTED` · `END-TO-END-TESTED` · `NOT TESTED` · `BLOCKED` ·
`POLICY REQUIRED` · `NOT APPLICABLE`.

## R1 — Financial / data integrity

| ID | Risk | Sev | Likelihood | Impact | Scenario | Status | Mitigation / evidence |
|---|---|---|---|---|---|---|---|
| R1.1 | Returns/refunds/voids have no canonical rule; `sales.payment_status='void'` is display-only | High | n/a (feature absent) | Wrong stock/money if ad-hoc voiding is attempted outside the app | Staff "cancel" a sale in DB directly → stock & balances diverge | POLICY REQUIRED | `RETURNS_POLICY.md` decision checklist awaits owner approval; no UI exposes the action |
| R1.2 | PO cancel is a raw status PATCH with no validation | Medium | Medium | Cancelling a `received` PO orphans received stock records; no audit trail | Manager PATCHes status on any PO | OPEN — needs canonical rule or status guard | Recommend restricting to `ordered`/`partially_received` or a `cancel_purchase_order` RPC (E8) |
| R1.3 | M-Pesa payments recorded with `mpesa_status='stubbed'`; no gateway | Medium | n/a | Reported M-Pesa collections never verified against a provider | Cashier selects mpesa, money never arrives | POLICY REQUIRED | Choose Daraja integration or descope to manual confirmation (E6) |
| R1.4 | Client-side aggregation caps (500–5000 rows) can silently truncate dashboard/report totals | Low→Med at scale | Low now | Understated revenue/profit on very large datasets | >5000 sales/day | OPEN — enhancement | Add `/reports/*` aggregate endpoints when volume justifies (E11) |
| R1.5 | "Today"/date ranges use browser TZ against UTC `created_at` | Low | Medium | Boundary-day figures differ from branch-local expectation | Sale at 23:30 UTC shows on wrong day | DOCUMENTED | Standardize on branch TZ if multi-TZ matters (E14) |

## R2 — Authorization / isolation

| ID | Risk | Sev | Likelihood | Impact | Scenario | Status | Mitigation / evidence |
|---|---|---|---|---|---|---|---|
| R2.1 | No branch-level data isolation — any manager can read/write any branch by supplying its id | High (if multi-branch) | Medium | Cross-branch data exposure/corruption | Manager of branch A edits branch B stock | POLICY REQUIRED | `Authorizer` has role + row rules but zero `branch_id` checks (verified this round). Single-tenant deployment today. Decision needed (E4) |
| R2.2 | Seed/admin credential defaults + **tracked root `.env` containing `SUPABASE_SERVICE_ROLE_KEY` (in git history + Lovable sync)** + `seed-import.php` hardcoded gate key & shared user password + plaintext creds inside `sapien-api.zip` | High | n/a (exposure exists) | Credential compromise of admin account / Supabase service role (bypasses RLS) | Repo/history/Lovable leak (`.env` key); `sapien-api.zip` + working tree (admin creds); seeded users all share one known password | **CODE FIXED 2026-12-05 — OWNER ROTATION STILL REQUIRED** | Seeder now throws without `SEED_ADMIN_EMAIL`/`SEED_ADMIN_PASSWORD` (tested); `.env` untracked + gitignored; `seed-import.php` requires `SEED_IMPORT_KEY`/`SEED_USER_PASSWORD` from Laravel `.env`. `backend/` was never git-tracked, so admin creds are NOT in git history — but they live in `sapien-api.zip` and any server copies. **Rotation/revocation is an owner action; history rewrite is forbidden (Lovable).** See END_TO_END_GAPS round 5 |
| R2.3 | `/dashboard` route guard admits cashier (nav hides it) | Low | Low | Cashier sees read-only dashboard via direct URL | Cosmetic inconsistency only; data is same-scope reads | OPEN — cosmetic | Align guard to MANAGERS or accept (E12) |

## R3 — Offline / sync integrity

| ID | Risk | Sev | Likelihood | Impact | Scenario | Status | Mitigation / evidence |
|---|---|---|---|---|---|---|---|
| R3.1 | Remote-authored sales/shifts/payments can't pull to desktop (`users` in `PULL_DENY`; remote user ids fail local FK) | Medium | Medium | Desktop shows stale financial data for remote-created records | Sale made on web never appears on linked desktop | BLOCKED — POLICY REQUIRED | Needs remote-staff identity mapping policy (E9); related to returns-policy decision #1 |
| R3.2 | Pre-G1 stranded ops not backfilled | Low | Low | Old un-synced local ops on ancient installs never reach remote | Only installer demo rows existed — verified none genuine | RESOLVED (verified) | AUDIT.md §6: live DB inspection found only 2 `inst-*` seed ops; nothing to replay |
| R3.3 | Ops applied before G1 fix on other installs | Low | Low | Same as R3.1 class | Unknown fleet state | OPEN — needs fleet audit | Any production desktop install created before the G1 fix may hold unsynced ops; audit `%APPDATA%/Sapien POS/data` per install |
| R3.4 | Duplicate financial effects on sync retry | Low | Low | Double-counted sales/payments | Network flapping during push | MITIGATED — tested | `op_id` idempotency in `sync_operations` + remote `SyncService`; parity tests cover replay; remote round-trip verified in AUDIT.md §11 |
| R3.5 | Resource writes dropped when unlinked (pre-G2 installs) | Low | Low | Staff/settings edits lost | Same fleet concern as R3.3 | MITIGATED going forward | G2 fix queues all resource writes; same fleet-audit caveat |

## R4 — Verification coverage gaps

| ID | Risk | Sev | Status | Evidence / gap |
|---|---|---|---|---|
| R4.1 | Packaged-app E2E partially verified (installer on clean machine, offline persistence round-trip, restart persistence) | Medium | **VERIFIED on v1.0.2 win-unpacked, 2026-12-05** — first-run setup, login, product/stock create, shift.open, offline `sale.create` op, split payment, replay idempotency (`duplicate`), reconciliation (stock 20→18, shift cash/mpesa/expected=700, 1 sale), restart persistence, 4 pending remote ops preserved | IMPLEMENTED — residual: NSIS installer clean-machine run + Linux still untested (R4.2) | Isolated `%APPDATA%\Sapien POS` profile (real userData preserved); drove localapi over `127.0.0.1:47831` — see RELEASE_GATE Gate D |
| R4.2 | Linux packaged build never produced | Low | NOT TESTED | `dist:linux` config exists; requires Linux env/CI |
| R4.3 | Remote `purchase.create` arm never exercised against live Laravel | Medium | NOT TESTED (live) | Compiles; unit-level remote path covered by SyncApiTest; live round-trip pending |
| R4.4 | `/record-sale` page has no dedicated UI E2E | Low | IMPLEMENTED | Backend rule identical to POS (`process_sale`, END-TO-END-TESTED); page itself new in v1.0.2, untested in packaged app |
| R4.5 | Expense Management module absent (spec exists) | Medium | POLICY REQUIRED | Tables/models/resource endpoints exist; no service/page/approval workflow. Scope decision (E7) |

## R5 — Process / release

| ID | Risk | Sev | Status | Notes |
|---|---|---|---|---|
| R5.1 | Deploy requires manual WebDAV file-by-file upload; no CI/CD | Medium | OPEN — accepted ops risk | `docs/RELEASE.md` + `release-upload/cp-upload.sh`; rollback documented |
| R5.2 | `.env` modified in working tree; secrets handling relies on `.gitignore` | Medium | OPEN | `.env` is git-ignored; verify it never enters history (contains Supabase keys — publishable key is low-risk, service-role key must stay server-side) |
| R5.3 | Lovable-connected repo: no history rewrites allowed | Info | CONSTRAINT | AGENTS.md rule — no force-push/rebase of pushed commits |

## Release-blocking summary

**Blocking (must resolve or get explicit owner risk-acceptance):**
- R2.2 credential exposure — **unchanged residual risk; owner decision
  pending.** Round-6 constraint: no credential values were modified,
  rotated, reset, or revoked, and no history changes were made. Code-side
  fixes from round 5 remain (seeder requires env creds, `.env` untracked,
  `seed-import.php` requires env-supplied key/password). Still-exposed
  scope: (a) seeded admin password, (b) Supabase service-role key in git
  history + Lovable-synced repo, (c) shared password used by
  `seed-import.php` for ALL production users (highest blast radius),
  (d) unconfirmed status of the test password documented in
  `backend/API.md`/`phpunit.xml`. **Blocks release until the owner
  explicitly accepts or remediates — recorded as pending decision, not
  as authorization to rotate.**
- R2.1 branch isolation — only if multi-branch isolation is a real requirement
- R1.1 returns policy — blocks the returns feature, not the current release
  (feature is absent, not broken)
- ~~R4.1 packaged v1.0.2 runtime re-verification~~ — **DONE 2026-12-05**
  (see RELEASE_GATE Gate D). Residual: clean-machine NSIS install + Linux.

**Accepted/documented, non-blocking:** R1.4, R1.5, R2.3, R3.3–R3.5 (with
fleet-audit caveat), R4.2–R4.5, R5.x.
