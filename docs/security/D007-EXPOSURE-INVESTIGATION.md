# D-007 — Exposure Investigation

**Date:** 6 December 2026 · Read-only investigation. No secret values reproduced anywhere in this document.

## 1. Exposure summary

| # | Asset | Where exposed | Severity | In git history / GitHub? |
|---|---|---|---|---|
| 1 | `SUPABASE_SERVICE_ROLE_KEY` (+ publishable key, URL, project id) | Root `.env`, commits `1d38c5c`, `9f43fb1`, `8b75ef9`; **still present at HEAD** (`git ls-tree HEAD` shows `.env`; index shows staged deletion `D `) | **CRITICAL** — service-role bypasses all RLS | **YES — pushed to GitHub** |
| 2 | Full production backend `.env` (DB_PASSWORD, MAIL_PASSWORD, AWS_SECRET_ACCESS_KEY, APP_*, MAIL_*, AWS_* — 40+ keys) | `release-upload/env.json` (WebDAV file-read response cache, `data.content` field) | **HIGH if file leaves this machine** — live prod credentials | **NO — never committed** (`git log --all --full-history` empty); local disk only |
| 3 | Supabase **anon** JWT + `supabase.co` URL | Old committed bundle `dist-spa/assets/index-pZQlvvGK.js` (tracked at HEAD) | **LOW** — anon keys are public-by-design (RLS-gated); stale bundle | YES (historical bundle) |
| 4 | `sappen ssh acces/` (Sapien.ppk, deploy key, password.txt, cpanel.txt) | Local working tree only | HIGH locally | **NO — untracked + gitignored** (verified `git check-ignore`) |
| 5 | `backend/.env` | Local working tree only | HIGH locally | **NO — untracked + gitignored** |

## 2. Confirmed exposure detail

### `.env` / Supabase service-role key

- `git log --all -- .env` → commits `1d38c5c` (publishable only), `9f43fb1`, `8b75ef9` (both contain `SUPABASE_SERVICE_ROLE_KEY`).
- `.env` is **still tracked at HEAD** — the earlier "staged deletion" removed it from the index but HEAD and all pushed history retain it. Remote `origin/main` is in sync (0 ahead/behind) → **the key is publicly visible on GitHub** in current HEAD and history.
- Current on-disk `.env` (766 B, modified Dec 3) still contains the same key names.

### `release-upload/env.json`

- Contains a cached WebDAV response whose `data.content` is the **entire production `backend/.env`** — including `DB_PASSWORD`, `MAIL_PASSWORD`, `AWS_SECRET_ACCESS_KEY`, `APP_KEY`-adjacent Laravel secrets (key names verified; values not reproduced).
- Untracked, gitignored (line 30 of `.gitignore`), **not in git history** — exposure is local-only unless the file is shared/synced.

### Other committed-secret sweep (section 6 of mission)

- `git grep` across HEAD for `AKIA*`, `-----BEGIN * PRIVATE KEY`, `sk_live`, `ghp_*`, `xox*`, `eyJhbGciOi` JWTs, `password="..."`:
  - Supabase migration `service_role` hits = SQL `GRANT ... TO service_role` — **false positives**.
  - `dist-spa/assets/client.server-CRCUMKo7.js` contains only the env var **name** `SUPABASE_SERVICE_ROLE_KEY` — **false positive** (895-byte stub).
  - Only true positives: `.env` (above) and the anon JWT in the old bundle.
- `supabase/` tracked files = `config.toml` (project_id only — not secret) + migrations. `data-export/` and `dump-all.sql` are **untracked**.

## 3. Supabase dependency assessment

| Consumer | References | Classification |
|---|---|---|
| `src/integrations/api/client.ts` `supabase` export | All pages/hooks import `supabase` — but this is the **Laravel `/api/v1` wrapper**, not Supabase | ACTIVE (as Laravel client; Supabase itself INACTIVE) |
| `src/lib/auth.tsx` | `import type { Session, User } from "@supabase/supabase-js"` — **types only**; auth calls go to Laravel client | INACTIVE (types only) |
| `src/integrations/supabase/*` (client, client.server, auth-middleware, auth-attacher, previewAuthStorage, types) | Real `@supabase/supabase-js` usage; `client.server.ts` consumes `SUPABASE_SERVICE_ROLE_KEY`/`VITE_SUPABASE_SERVICE_ROLE_KEY` | **LEGACY — Lovable SSR/server-functions path only** |
| `src/integrations/lovable/index.ts`, `src/start.ts` | Wire the above into TanStack Start server functions | LEGACY (same path) |
| `spa/tanstack-start-stub.ts` + `vite.spa.config.ts` aliases | **Stub out** `@tanstack/react-start` and supabase auth-middleware/attacher in the deployed SPA build | Confirms INACTIVE in production bundle |
| `pos-desktop/` | Zero supabase references | INACTIVE |
| `backend/` (Laravel) | Zero supabase references — own MySQL + Sanctum | INACTIVE |
| `supabase/` dir (config.toml, migrations) | Legacy Supabase CLI project files | LEGACY |
| Lovable platform env (preview/dev) | May still hold `VITE_SUPABASE_*` for Lovable previews | **UNKNOWN — owner must confirm** |

**Conclusion:** Nothing in the deployed SPA, desktop app, or Laravel API calls Supabase. The only consumer of the service-role key is the unused Lovable SSR path. Whether the Supabase **project** itself is still needed (Lovable preview environment, other projects) cannot be proven from the repo → **UNKNOWN, owner clarification required before revocation.**

## 4. Potential impact

- If the Supabase project `ehhfeuolzronnwktmqlw` still exists and the service-role key is valid: **full read/write bypass of all Row-Level Security** on every table in that project — including any customer/staff data remaining there. The key has been public on GitHub since commit `9f43fb1`.
- `release-upload/env.json`: if ever synced/shared, exposes **production MySQL password, mail password, AWS secret** — independent of Supabase. Local-only today.
- Old anon JWT: minimal (public-by-design, RLS-gated) but indicates the project ref.

## 5. Required owner actions

1. **Confirm Supabase project status** — is project `ehhfeuolzronnwktmqlw` still needed (Lovable preview/dev or other use)? If yes, which env vars must keep working?
2. **Revoke/rotate `SUPABASE_SERVICE_ROLE_KEY`** in Supabase Dashboard → Settings → API (or delete the project if fully decommissioned). Rotation does NOT remove it from git history — revocation is the actual fix.
3. **Decide on `release-upload/env.json`** — approve deletion (contains live prod secrets; untracked so no history issue).
4. **Judgement call:** `env.json` proves prod `DB_PASSWORD`/`MAIL_PASSWORD`/`AWS_SECRET_ACCESS_KEY` values exist in a plaintext cache on this machine. If that file (or this machine's sync/backup) is ever exposed, those credentials need rotation too — owner decision whether to rotate proactively.
5. Optionally rotate the committed **anon JWT** is unnecessary (public by design) unless project policies are weakened.

## 6. Recommended remediation (prepared, awaiting approval)

- Revoke/rotate service-role key (owner, Supabase dashboard).
- Delete `release-upload/env.json` after confirming no release script reads it (verified: no script references it — see §7 of rotation doc).
- Keep `.env` deleted from index (already staged `D `); the on-disk `.env` can be kept locally for dev or emptied of the service-role key.
- Do NOT rewrite git history (Lovable rule + not required once key revoked).
- After revocation: verify Lovable preview still works or remove `VITE_SUPABASE_*` from Lovable env if decommissioned.

## 7. Verification procedures (post-rotation)

- Old key test: `curl -H "apikey: <old>" -H "Authorization: Bearer <old>" https://ehhfeuolzronnwktmqlw.supabase.co/rest/v1/` → expect 401 (owner runs; do not paste key).
- App regression: phpunit 81/81, desktop 27/27, vitest 53/53, smoke 26/26, tsc×2, eslint, SPA build — none touch Supabase, so all should remain green (baseline recorded in `docs/discovery/S11-regression.md`).
- Production: `/up` 200, login JSON, POS load — unaffected (Laravel API only).
