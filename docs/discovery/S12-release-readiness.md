# Phase 12 — Production Readiness & Deployment (S12-001 … S12-013)

**Date:** 5 December 2026 · Deployments this session were explicitly approved by owner ("now deploy this fixes", "go ahead", "bump it too").

## S12-001 — RELEASE.md followed — VERIFIED

`docs/RELEASE.md` read and followed; updated with SSH-bridge deploy section. Correct artifact = `dist-spa/` (vite.spa.config), NOT `.output/public` (SSR) — earlier misdeploy corrected and documented.

## S12-002 — SPA build command & env — VERIFIED

`vite build -c vite.spa.config.ts` → `dist-spa/`; config `define`s `VITE_API_URL: '/api/v1'` + `NODE_ENV=production`. Verified in built bundle (`VITE_API_URL:`/api/v1`` literal present).

## S12-003 — API base `/api/v1` — VERIFIED

Built bundle contains `VITE_API_URL:`/api/v1``; live requests confirmed relative `api/v1/*` (user console + live fetches).

## S12-004 — No desktop-localhost in prod bundle — VERIFIED

`127.0.0.1:8000/api/v1` string exists only as dead fallback (`env.VITE_API_URL || ...`) for non-desktop dev without env; SPA build always injects `/api/v1`. Desktop renderer uses `window.sapienDesktop.getApiBase()` → its own localapi. Production verified serving same-origin API.

## S12-005 — Desktop installer via repo script — VERIFIED

`pos-desktop`: version 1.0.4, `npm test` 27/27 pre-build, `electron-builder` → `SapienPOS-Setup-1.0.4-x64.exe` (132,619,936 B).

## S12-006 — Installer/manifest/hashes verified — VERIFIED

SHA-256 `c0c15a61…82882`; asar contents verified (sync engine symbols present); uploaded to `/downloads/` with `manifest.json` + `SHA256SUMS.txt`; range-request 206 + manifest content verified live over HTTPS.

## S12-007 — Protected assets excluded — VERIFIED

Deploys upload only explicit file lists (SPA assets, `app/Services/*`, `routes/*`, migrations); `.env`, `storage/`, `vendor/`, production SQLite never touched. `sync:prune` script placed outside docroot.

## S12-008 — Backup/rollback availability — VERIFIED

RELEASE.md documents rollback: re-upload previous `dist-spa/` set (hashed assets immutable, keep prior assets until index.html confirmed), restore previous installer+manifest, re-upload previous backend files (code-only, no DB rollback needed unless migrations). Prior installer versions retained in `/downloads/`.

## S12-009 — cPanel/WebDAV checklist — VERIFIED

SSH bridge (`sappen ssh acces/sapien-ssh.sh`) + WebDAV upload path both documented in RELEASE.md; cron via `crontab` (cPanel Cron UAPI unavailable on host — workaround installed).

## S12-010 — Explicit approval — VERIFIED

Owner approved each deploy in-thread before execution; no unapproved production changes made.

## S12-011 — Post-deploy verification — VERIFIED

After each deploy: `/up` 200, `auth/login` proper JSON, `auth/me` 401 unauthenticated, SPA serving correct bundle hash, installer manifest live, migration `sync_devices` verified in prod DB, `.htaccess` ea-php84 fix verified (health 401→correct, login JSON). Wholesale + sync engine confirmed live.

## S12-012 — Rollback procedure + version/hash recorded — VERIFIED

Rollback steps in RELEASE.md; released versions: SPA bundle `index-BbuZlaKn.js`, desktop **1.0.4** sha256 `c0c15a61…82882`, backend file-set as of 2026-12-05 (sync engine + wholesale + validation guards).

## S12-013 — Release notes/limitations/handover — VERIFIED

`docs/RELEASE.md` + `docs/discovery/*` (S0–S11 evidence) + `docs/sync/*` + `docs/parity/*` constitute handover; known limitations listed (M-Pesa stub, R6 resource-idempotency, no conflict UI, single-tenant, 72h rule, tax=0 in web POS).
