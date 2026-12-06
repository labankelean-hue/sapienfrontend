# Sapien POS — Release & Deployment

## Targets

| Piece | Host | Path |
|---|---|---|
| Web SPA (React) | cPanel — `pos.pandatechs.co.ke` | `/home/pandatechsco/public_html/pos.pandatechs.co.ke/` |
| Downloads (`/downloads/*`) | same docroot | `…/pos.pandatechs.co.ke/downloads/` |
| Laravel API (`/api/*`) | same docroot, front controller `api/index.php` → app at `/home/pandatechsco/sapien-api` | — |

The SPA and API are same-origin, so `VITE_API_URL="/api/v1"` (see `spa/.env.production`).
**Never** build the production SPA with `VITE_API_URL=http://127.0.0.1:8000/api/v1`
(that value is only for local `vite dev` via the project-root `.env`).

## Build

Prerequisites: Node.js (repo uses npm; `node_modules` already installed), PHP not needed for SPA/desktop builds.

```sh
# 1. Production SPA → dist-spa/  (vite.spa.config.ts, root=spa/, envDir=spa/)
npx vite build --config vite.spa.config.ts

# 2. Verify the bundle points at the relative API, not localhost:
grep -o 'VITE_API_URL:`[^`]*`' dist-spa/assets/*.js   # expect: /api/v1

# 3. Windows installer (run on Windows) → pos-desktop/release/
cd pos-desktop
npm run dist:win        # tsc + SPA rebuild + electron-builder NSIS + manifest/SHA256
npm run verify          # verifies manifest, sizes, sha256, version consistency
node scripts/smoke-test.js   # 26-check local API integration test
```

Outputs: `pos-desktop/release/SapienPOS-Setup-<ver>-x64.exe`, `manifest.json`, `SHA256SUMS.txt`.
Data lives in `%APPDATA%/Sapien POS/data` and survives uninstall.

## Deploy (SSH bridge — preferred for backend)

A permanent SSH bridge lives in `sappen ssh acces/`:

- `sapien_deploy_key` — dedicated ed25519 key (no passphrase), installed in
  the server's `~/.ssh/authorized_keys` (added 2026-12-05).
- `sapien-ssh.sh` — source it for `sapien_ssh`, `sapien_push`,
  `sapien_pull`, `sapien_artisan`, `sapien_push_backend`, `sapien_plink`
  (password-auth fallback via plink).
- `release-upload/deploy-backend-ssh.sh` — push backend files and/or run
  migrations, e.g.:
  `bash release-upload/deploy-backend-ssh.sh app/Services/SaleService.php`
  `bash release-upload/deploy-backend-ssh.sh --migrate`

Server: `pandatechsco@169.58.230.169:6622` (shared IP, `server.noc75.com`),
Laravel app at `~/sapien-api`, PHP CLI 8.4. Cron: `schedule:run` every minute
via user crontab → `sync:prune` daily 03:30.

Note: the original `Sapien.ppk` could not be used non-interactively — it uses
Argon2id KDF and plink/puttygen can't take a passphrase from a script. The
deploy key replaces it for automation; the ppk still works in PuTTY GUI.

## Deploy (cPanel)

Channel used: **Web Disk (WebDAV)** on `https://pandatechs.co.ke:2078` with the
cPanel account credentials (`curl -u user:pass -T file <url>`). FTP port 21 is
closed. Alternative: cPanel UAPI `Fileman::upload_files` (`POST
/<cpsess>/execute/Fileman/upload_files?dir=<abs path>&overwrite=1`, multipart
field `file-1`) after `POST /login/` — see `release-upload/cp-upload.sh`, which
re-authenticates when the session rotates. Note `upload_files` uses the file
basename, so upload into the target directory explicitly (e.g. `assets/`).

```sh
DAV='https://pandatechs.co.ke:2078'
DOCROOT="$DAV/public_html/pos.pandatechs.co.ke"
AUTH='pandatechsco:<cpanel-password>'

# SPA — upload each file from dist-spa/ (includes .htaccess, assets/*)
curl -u "$AUTH" -T dist-spa/index.html "$DOCROOT/index.html"
# … repeat for .htaccess, manifest.webmanifest, favicon.png, sapien-logo.png,
#    desktop-bridge.js, sw.js, workbox-*.js, assets/*

# Downloads — manifest.json, SHA256SUMS.txt, SapienPOS-Setup-*-x64.exe
curl -u "$AUTH" -T pos-desktop/release/manifest.json "$DOCROOT/downloads/manifest.json"
curl -u "$AUTH" -T pos-desktop/release/SHA256SUMS.txt "$DOCROOT/downloads/SHA256SUMS.txt"
curl -u "$AUTH" -T pos-desktop/release/SapienPOS-Setup-<ver>-x64.exe \
     "$DOCROOT/downloads/SapienPOS-Setup-<ver>-x64.exe"

# Laravel backend changes (only when app/ routes/config/database change):
curl -u "$AUTH" -T backend/app/Services/SyncService.php \
     "$DAV/sapien-api/app/Services/SyncService.php"
curl -u "$AUTH" -T backend/bootstrap/app.php "$DAV/sapien-api/bootstrap/app.php"
```

Do **not** overwrite `sapien-api/.env`, `sapien-api/database/database.sqlite`,
`storage/`, or `vendor/` unless a dependency/migration change requires it.

## Verify after deploy

```sh
curl -s https://pos.pandatechs.co.ke/auth | grep -o 'assets/[^"]*'   # new bundle hash
curl -s https://pos.pandatechs.co.ke/downloads/manifest.json          # app_version + sha256
curl -sI https://pos.pandatechs.co.ke/downloads/SapienPOS-Setup-<ver>-x64.exe
sha256sum SapienPOS-Setup-<ver>-x64.exe   # must equal manifest sha256
curl -s https://pos.pandatechs.co.ke/api/v1/health                    # {"message":"Unauthenticated."} = API up
```

Open `/auth` in a browser: network tab must show calls to
`/api/v1/...` on the same origin — never `127.0.0.1` or `localhost`.

## Current release

- **App version:** 1.0.7 (`pos-desktop/package.json`)
- **Artifact:** `SapienPOS-Setup-1.0.7-x64.exe`
- **Size:** 132,628,843 bytes (~126.5 MB)
- **SHA-256:** `48b4f79cf4249748e28851da0c9e1ca57e2481a54460a5824664c16cdb91f7b6`
- **Download:** https://pos.pandatechs.co.ke/downloads/SapienPOS-Setup-1.0.7-x64.exe
  (manifest: https://pos.pandatechs.co.ke/downloads/manifest.json)
- **SPA bundle:** `dist-spa/assets/index-C7vzelI2.js` deployed to docroot.
- **Migrations applied (batch 4):** `2026_12_06_000000_create_bridge_export_batches_table`,
  `2026_12_06_100000_add_wholesale_policy_fields`,
  `2026_12_07_100000_add_wholesale_commerce_fields`.

Included in the 2026-12-06 overnight release: D-008 role access control
(manager/cashier/driver/distributor read+write scoping, server+desktop),
controller-layer refactor (thin SyncController/RpcController, StockService +
SyncService orchestration), canonical stock enforcement (generic REST writes
to `product_stock`/`stock_movements` denied, pending-offline stock merge on
pull, rejected-op stock/financial reversal, stock_count snapshot restore,
branch-linked transfer receive guard), wholesale channel (MOQ, pack size,
volume tiers, dedicated credit limit, untaxed), Lovable bridge export API
(`/api/bridge/v1/*`, `BRIDGE_ENABLED` flag), and sync hardening (conflict
status policy, cursor floor 409, pull failure gating).

Included fixes: production SPA calls same-origin `/api/v1` (was `127.0.0.1:8000`
→ "Failed to fetch" online), sync engine invalidates credit query keys (credit
payments no longer appear to record twice), admin-only **Record Sale** page
(`/record-sale`) for capturing paper sales, `.htaccess` SPA fallback ships in
`public/` so every build includes it, desktop `process_sale` enqueues
`remote_outbox` atomically (DI-1 — desktop sales now sync to the server),
connectivity truthfulness (`remoteState.reachable` requires fresh remote
contact ≤10 min — no more false "Connected" while the server is down),
Sales page distinguishes canonical customer-ledger outstanding from stored
per-sale balances ("unreconciled" markers, no allocation invented).

See `pos-desktop/release/manifest.json` and `docs/parity/` for audit artifacts.

## Rollback

- SPA: re-upload the previous `dist-spa/` file set (hashed assets are immutable;
  keep prior `assets/` files until the new `index.html` is confirmed live).
- Downloads: keep the previous `SapienPOS-Setup-*-x64.exe` in `downloads/` and
  restore the previous `manifest.json`/`SHA256SUMS.txt`.
- Laravel: re-upload the previous file versions over `sapien-api/` (no DB
  rollback needed for code-only changes; run `php artisan migrate` only if
  migrations were part of the release).
