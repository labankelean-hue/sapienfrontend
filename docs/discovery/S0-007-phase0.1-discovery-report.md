# S0-007 — Phase 0.1 Discovery Report & Baseline Snapshot

**Date:** 5 December 2026 · **Gate item:** completes section 0.1 (Repository safety and orientation).
**Constraint honored:** no application code changed; only `docs/discovery/*` files created.

## Discovery report index

| Task | Report | Status |
|---|---|---|
| S0-001 repo orientation | `S0-001-repository-orientation.md` + git snapshots | VERIFIED |
| S0-002 pre-existing changes | `S0-002-preexisting-changes.md` + file lists | VERIFIED |
| S0-003 instructions/docs | `S0-003-instructions-and-docs.md` | VERIFIED |
| S0-004 directory structure | `S0-004-directory-structure.md` | VERIFIED |
| S0-005 packages/scripts | `S0-005-packages-and-scripts.md` | VERIFIED |
| S0-006 secrets inventory | `S0-006-secrets-inventory.md` | VERIFIED — **critical findings** |
| S0-007 this report | `S0-007-baseline-snapshot.txt` | VERIFIED |

## Baseline snapshot (see `.txt` for raw data)

- **Git:** `main` @ `969277e`, in sync with `origin/main`, 0 stashes; 156 tracked / 583 untracked files; 111 porcelain entries (58 M, 6 D, 47 ?? collapsed).
- **Toolchain:** Node v24.22.3 / npm 11.19.1 / PHP 8.4.28 / Composer 2.11.2 / git 2.56.1 / Laravel 13.45.0 / Electron 45.6.1.
- **Code sizes:** 134 TS/TSX files in `src/`; 56 PHP files in `backend/app/`; 13 migrations; 10 `pos-desktop/src` TS files; 8 JS/TS test files + 11 backend PHP test files.
- **Production:** `pos.pandatechs.co.ke` on cPanel (WebDAV :2078 / SSH :6622 bridge) — PHP handler pinned `ea-php84` on both domains (fixed this session).

## Consolidated findings for owner review

### Security (P0 — needs decisions, not silent fixes)

1. **Git history contains `.env` with `SUPABASE_SERVICE_ROLE_KEY`**, pushed to GitHub. Staged deletion doesn't purge history. → D-007 / S9-008 / S3-019. Remediation = rotate key (history rewrite forbidden by Lovable rule).
2. **`release-upload/env.json`** = cached copy of production `backend/.env` (~1101 chars of live secrets) in working tree.
3. **`sappen ssh acces/`** holds ppk + unencrypted ed25519 deploy key + plaintext passwords — **not gitignored**.
4. **`supabase/data-export/`** = real customer/payment CSV dumps — untracked, must stay out of git.

### Structural

5. `backend/` + `pos-desktop/` **entirely untracked** — only copies are this disk + production server. Owner decision: commit them?
6. Dual front-end trees: live react-router SPA vs dead TanStack Start scaffold (`src/routes/`, `server.ts`, `start.ts`, `.output/`).
7. Backend = 5 generic controllers + 10 services; **no `ShiftService`** despite tasklist reference — locate shift logic in S0-013.
8. `backend/package.json`/`vite.config.js` likely unused skeleton.
9. `.lovable/plan.md` describes the original offline design (IndexedDB queue) — superseded by sync engine but useful intent reference.

### Process

10. No CI; verification is local (`vitest`, `php artisan test`, `parity.test.js`, `verify-release.js`, `smoke-test.js`).
11. Laravel Boost requested by `backend/AGENTS.md` but not installed — deferred pending owner decision (adds dev deps).
12. Tasklist cites `SAPIEN_AGRO_SUITE_MASTER_REFINEMENT_IMPLEMENTATION_PLAN.md` — absent; `docs/MASTER_IMPLEMENTATION_PLAN.md` presumed equivalent.

## Phase 0.1 exit assessment

All seven S0-001..S0-007 items have evidence-backed records. **No application code was changed.** Section 0.1 is ready to hand to owner review; sections 0.2–0.6 (backend/frontend/desktop/sync inventories + test baseline) remain `NOT STARTED` and are the next dependency-ordered work.

**Owner decisions needed before/alongside Phase 0 continuation:**
- D-007 seed/credential rotation plan (Supabase service-role key exposed in git history)
- Whether to gitignore `sappen ssh acces/`, `.tools/`, `pos-desktop/release*/`, `supabase/data-export/`, `release-upload/env.json`
- Whether to commit `backend/` + `pos-desktop/` + `docs/` to git
- Whether to install Laravel Boost per `backend/AGENTS.md`
