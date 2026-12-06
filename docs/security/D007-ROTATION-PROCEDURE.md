# D-007 — Owner-Led Credential Rotation Procedure

**Audience:** owner only. **No credential values may be pasted into chat, docs, commits, screenshots, or terminal output.**

## A. Supabase service-role key (critical — in git history + GitHub)

### A1. Identify the project
- Supabase Dashboard → project ref **`ehhfeuolzronnwktmqlw`** (from `supabase/config.toml` `project_id` and the committed anon JWT `ref` claim — project ref is not a secret).

### A2. Determine whether the credential is still valid / needed
- Dashboard → Project Settings → API → confirm the project exists and note which keys are active.
- Decide: is this project still used (Lovable preview/dev, other apps)? The Sapien production app does **not** use it (Laravel API + desktop SQLite verified). If nothing uses it → consider **pausing/deleting the project** instead of rotating (strongest closure).

### A3. Revoke or rotate
- **Option A (project still needed):** API settings → legacy/anon/service keys → **roll/rotate the service-role key** (Supabase issues a new `service_role` JWT; the old one is invalidated). Publishable/anon key may remain (public by design) unless you want a full key roll.
- **Option B (project unused):** Project Settings → General → **Pause or Delete project**. Deletion is irreversible — export first if any data matters (`supabase/data-export/` exists locally untracked).

### A4. Update legitimate secret stores
- Lovable project env vars (if the Lovable SSR path is ever used): update `VITE_SUPABASE_SERVICE_ROLE_KEY` / `SUPABASE_*` to the new values — **via Lovable's env UI, never in code**.
- Local `.env` on this machine: update or delete the `SUPABASE_SERVICE_ROLE_KEY` line (file is gitignored; keep only if local dev needs it).
- No other store references it (verified: backend, pos-desktop, release scripts have zero Supabase references).

### A5. Restart affected services
- None required for Sapien production (no Supabase consumer). If Lovable preview is used, it picks up new env on next deploy/preview restart.

### A6. Verify functionality
- Run regression baseline (see §C) — expected all green since nothing in the app calls Supabase.
- If Lovable preview is in use, load it once to confirm server functions still work with the new key.

### A7. Confirm old credential is dead
- In a terminal **without echoing the key into chat**: call the REST endpoint with the OLD key → expect HTTP 401. Example shape (fill key locally, never share output):
  `curl -s -o /dev/null -w "%{http_code}" -H "apikey: $OLD_KEY" -H "Authorization: Bearer $OLD_KEY" https://ehhfeuolzronnwktmqlw.supabase.co/rest/v1/`
  → `401` = revoked. `200`/`401`-less response = still valid → escalate.

### A8. Record completion
- Note date + action taken (rotated / project deleted) in `docs/security/D007-REMEDIATION-RESULT.md` — **no key values**.

## B. `release-upload/env.json` cleanup (owner approval required)

Pre-checks already done (verified):
- File is **untracked + gitignored**, **absent from all git history**, and **no script/doc references it** → deleting it breaks nothing.
- It contains the live production `backend/.env` — treat its contents as exposed-on-this-machine.

Procedure once approved:
1. `del "release-upload\env.json"` (or move to an encrypted vault if you want to keep the values).
2. Confirm `git status` shows no tracked change (it's untracked — nothing to commit).
3. Optional hardening: rotate production `DB_PASSWORD`/`MAIL_PASSWORD`/`AWS_SECRET_ACCESS_KEY` **only if** you believe this file (or this PC's sync/backup) was ever exposed — otherwise current values remain valid and are still in use by the live backend `.env` on the server (do NOT rotate those without a maintenance window — the live app uses them).
4. Note: deleting the file does not affect the server's real `.env` at `/home/pandatechsco/sapien-api/.env` — that stays untouched.

## C. Regression verification (I run this after your approvals)

Baseline to match (`docs/discovery/S11-regression.md`):
- `php artisan test` → 81/81
- `pos-desktop npm test` → 27/27
- `npx vitest run` → 53/53
- `node smoke-test.js` → 26/26
- `tsc --noEmit` root + desktop → clean; `eslint .` → 0
- `vite.spa.config.ts` build → green
- Production: `GET /up` 200, `POST /api/v1/auth/login` JSON, POS loads

None of these touch Supabase, so expected result = identical baseline.

## D. What I need from you (decision checklist)

- [ ] Supabase project `ehhfeuolzronnwktmqlw`: still needed, or decommission?
- [ ] Rotate service-role key / delete project — done when?
- [ ] Approve deletion of `release-upload/env.json`?
- [ ] Rotate prod DB/mail/AWS secrets too, or accept local-only exposure?
