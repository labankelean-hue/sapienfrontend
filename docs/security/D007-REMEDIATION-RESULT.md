# D-007 — Remediation Result

**Date:** 6 December 2026 · Status: **INVESTIGATION COMPLETE — OWNER ACTIONS PENDING**

## Investigated ✅

- Full git history sweep for `.env`, `env.json`, key/cert/password patterns across all commits.
- `release-upload/env.json` tracked-status and history checked (`git log --all --full-history`).
- Supabase dependency traced across SPA, desktop, Laravel backend, deploy/release scripts, CI.
- Additional committed-secret audit (section 6) across HEAD tree.
- Working-tree state re-verified: 58 modified / 6 deleted / 38 untracked entries — **unchanged** from Phase 12 baseline; nothing touched.

## Confirmed ✅

1. `SUPABASE_SERVICE_ROLE_KEY` is in `.env` at **HEAD and pushed history** (commits `1d38c5c`, `9f43fb1`, `8b75ef9`) — publicly exposed on GitHub. **Critical.**
2. `release-upload/env.json` contains the full production backend `.env` — **local-only** (never committed, gitignored, unreferenced by any script).
3. Old committed SPA bundle embeds a Supabase **anon** JWT — low severity (public-by-design).
4. `sappen ssh acces/` and `backend/.env` secrets are **untracked + gitignored** — not on GitHub.
5. **No production system uses Supabase** — SPA build stubs the integration; Laravel API and desktop app have zero references. Only the unused Lovable SSR path consumes the service-role key.

## Implemented ✅

- `docs/security/D007-EXPOSURE-INVESTIGATION.md` — full evidence.
- `docs/security/D007-ROTATION-PROCEDURE.md` — owner step-by-step (rotate/revoke, env.json cleanup, verification, regression).
- `.gitignore` already covers `.env`, `.env.*`, `release-upload/env.json`, `backend/.env`, `sappen ssh acces/` (verified via `git check-ignore`).
- This file + `DECISION-RECORDS.md` + register updates.

## Tested — pending owner approvals ⏳

Regression suites NOT yet re-run — nothing in the repo changed that affects them (docs-only additions). Will run full baseline after owner completes rotation/cleanup approvals, per mission §7.

## Owner action required 🔴

1. **Supabase project `ehhfeuolzronnwktmqlw`**: confirm still needed? Then **rotate service-role key or delete project** (procedure §A). This is the only action that actually closes the GitHub exposure — history rewrite is neither required nor permitted.
2. **Approve deletion of `release-upload/env.json`** (procedure §B — verified safe: untracked, unreferenced).
3. **Decide** whether prod `DB_PASSWORD`/`MAIL_PASSWORD`/`AWS_SECRET_ACCESS_KEY` need proactive rotation (they exist in plaintext on this machine only).
4. **Lovable env vars**: if Supabase key rotated, update `VITE_SUPABASE_*`/`SUPABASE_*` in Lovable project settings — or remove if decommissioned.

## Not yet verified ⚪

- Whether the exposed service-role key is still **valid** (requires Supabase dashboard/API check — owner).
- Whether the Supabase project holds any data still needed (owner knowledge; `supabase/data-export/` exists locally).
- Post-rotation regression run (scheduled after approvals).

## Honest bottom line

The investigation is done and the closure path is fully prepared. **I cannot revoke the key for you** — it lives in your Supabase account. Once you rotate/revoke it (15 min in the dashboard) and approve the `env.json` deletion, I will run the full regression baseline and mark D-007 VERIFIED.
