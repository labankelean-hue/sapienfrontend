# S0-006 — Environment and Secret-Bearing File Inventory

**Date:** 5 December 2026 · **Method:** filenames, key names, and git history only — **no secret values read into this report or printed**.

## Env files found

| Path | Tracked? | Contents (key names only) | Risk |
|---|---|---|---|
| `.env` (root) | **was committed** — staged deletion pending | `SUPABASE_PROJECT_ID`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `VITE_SUPABASE_*`, `VITE_API_URL` | **HIGH — see history finding** |
| `backend/.env` | untracked (backend/ untracked; also covered by `backend/.gitignore`) | Laravel keys: `APP_KEY`, `DB_*`, `REDIS_PASSWORD`, `MAIL_*`, `AWS_*` etc. | on disk only; do not commit |
| `backend/.env.example` | untracked (part of backend/) | template, empty values | safe |
| `spa/.env.production` | untracked? (under src tree — verify) | `VITE_API_URL` only | low — but confirm value is `/api/v1` not localhost (S0-037) |

## Private keys / credentials on disk

| Path | Type |
|---|---|
| `sappen ssh acces/Sapien.ppk` | PuTTY PPK v3 private key (Argon2id-encrypted) |
| `sappen ssh acces/sapien_deploy_key` | ed25519 **unencrypted** private key (created this session for deploys) |
| `sappen ssh acces/password.txt` | plaintext password (1 line) |
| `sappen ssh acces/cpanel.txt` | cPanel connection details (5 lines — host/port/user refs) |
| `sappen ssh acces/ppk-to-openssh.cjs`, `sapien-ssh.sh` | helper scripts (reference key paths, no embedded secrets) |

## ⚠ Critical findings

### F1 — `.env` secrets are in git history AND pushed to GitHub

`git log --all -- .env` shows the root `.env` was committed in `1d38c5c` (2026-07-16), modified in `9f43fb1`, `8b75ef9`. The file contained **`SUPABASE_SERVICE_ROLE_KEY`** — a privileged key. The remote `origin` is `github.com/technologyupdates003-arch/sapien-agro-suite`. The staged `D .env` only stops FUTURE tracking; **history still contains the secret**. Whether the GitHub repo is public or private is unverified — either way the key should be considered exposed → feeds decision records **D-007 / S9-008 / S3-019** (credential rotation). Removing from history would rewrite pushed commits — **forbidden by Lovable rule** unless owner approves a different strategy (e.g., rotate the key, which is the correct fix anyway).

### F2 — `release-upload/env.json` caches the PRODUCTION backend `.env`

1440-byte JSON (cPanel Fileman UAPI response) containing `data.path=/home/pandatechsco/sapien-api/.env` and `data.content` = full production env file (~1101 chars — APP_KEY, DB password, etc.). Untracked, so not committed, but it is a **plaintext copy of live production secrets** sitting in the working tree. Recommend secure deletion once confirmed no longer needed (owner approval — it may be intentionally kept as backup).

### F3 — `supabase/data-export/` contains CSV data dumps

`branches.csv`, `customers.csv`, `payments.csv`, `products.csv`, `profiles.csv`, `product_stock.csv`, `expense_categories.csv`, `product_categories.csv`, `_row_counts.csv` + `dump-all.sql` — real business data (customers/payments). Untracked; must NOT be committed; also a data-residency consideration.

### F4 — `sappen ssh acces/` is NOT gitignored

Verified via `git check-ignore` (exit 1 — no match). One `git add -A` would commit the ppk, unencrypted ed25519 deploy key, and plaintext passwords. Compounds F1-style exposure. Recommend `.gitignore` entry (needs owner approval to modify).

## Negative findings (checked, absent)

- No `.pem`, `.keystore`, `.p12`, `.pfx`, `id_rsa*` outside `sappen ssh acces/` and `.tools/`
- No `.dev.vars`, `.npmrc` with tokens, `auth.json`, or `*.keystore` in project dirs
- `backend/storage/*.key` — Laravel gitignore covers it; verify no real key committed (S9-007 scope)

## Recommendations (all require owner approval — none actioned)

1. **Rotate `SUPABASE_SERVICE_ROLE_KEY`** (and audit whether Supabase is still used at all — the app migrated to Laravel API; the key may be dead weight).
2. Delete or vault `release-upload/env.json` after confirming it's not needed.
3. Add `.gitignore` rules: `sappen ssh acces/`, `release-upload/env.json`, `supabase/data-export/`, `supabase/dump-all.sql`, `.tools/`, `pos-desktop/{release,release-verify,dist-electron}/`.
4. Do NOT attempt git-history rewrite (Lovable constraint); rotation is the remediation.
