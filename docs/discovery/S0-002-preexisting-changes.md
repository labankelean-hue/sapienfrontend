# S0-002 — Pre-existing Working-Tree Change Inventory

**Date:** 5 December 2026 · **Scope:** Record only — nothing modified, staged, or deleted.
**Raw snapshots:** `docs/discovery/S0-002-{modified,deleted,untracked}-files.txt` (63 / 5 / 574 entries)

## Summary

| Category | Count | Notes |
|---|---|---|
| Staged | 1 | `D .env` — root env file removed from index, kept on disk |
| Modified (unstaged) | 62 | See breakdown below |
| Deleted (unstaged) | 5 | See below |
| Untracked files | 574 | See breakdown below |
| Submodules | 0 | none |

## Staged changes

- `D .env` — the ONLY staged change. Root `.env` (Supabase keys + `VITE_API_URL`) was `git rm --cached`'d; file remains on disk and is now covered by `.gitignore`. **Uncommitted** — the deletion is not yet in any commit.

## Modified tracked files (62)

**Build/config:** `.gitignore`, `package.json`, `package-lock.json`, `vite.config.ts`, `spa/index.html`, `spa/tanstack-start-stub.ts`, `src/routeTree.gen.ts`, `src/router.tsx`, `src/styles.css`, `dist-spa.zip`, `dist-spa/index.html`, `dist-spa/sw.js`, `dist-spa/workbox-5cb67add.js`

**Shared components:** `NotificationBell`, `OnlineStatusPill`, `PageHeader`, `PagePlaceholder`, `ReceiptPrint`, `layout/AppShell`, all of `components/ui/*` (badge, button, card, dialog, input, select, table, textarea)

**Hooks/libs/integrations:** `useLowStockCount`, `useOpenShift`, `integrations/supabase/{auth-attacher,client}`, `lib/{auth,erp,mpesa.functions,offline-db,staff.functions}`

**Pages (all 21 route pages touched):** AuditLogs, Auth, Credits, Customers, Dashboard, Distributor, Driver, Inventory, OfflineQueue, POS, Products, Purchases, Reports, Sales, Settings, Shifts, Staff, Stores, SupplierDashboard, Suppliers, Transfers

Interpretation: this is the accumulated in-progress feature work — offline/sync engine integration, wholesale channel UI, distributor pages, receipt printing, UI kit adoption — consistent with the deployed v1.0.4 state. **None of it is committed.**

## Deleted files (5, unstaged)

- `src/hooks/useOfflineSync.ts`, `src/hooks/useOnlineStatus.ts` — superseded by `useSyncStatus`/`useRemoteReady`/`sync-engine` (untracked replacements exist)
- `dist-spa/assets/{client.server-CRCUMKo7.js,index-BCPvwuQy.css,index-pZQlvvGK.js}` — stale build artifacts replaced by current bundle

## Untracked files (574) by area

| Area | Files | Content |
|---|---|---|
| `pos-desktop/` | 207 | Entire Electron app source (`src/`, `renderer/`, `scripts/`, `test/`, configs) **plus build output**: `release/` (87), `release-verify/` (77), `dist-electron/` (10) — generated artifacts, candidates for `.gitignore` |
| `backend/` | 133 | Entire Laravel app: `app/` (56), `database/` (16), `tests/` (12), `config/` (11), `storage/` (10), `routes/`, `public/`, `bootstrap/`, composer files, `artisan`. `backend/.gitignore` correctly excludes `vendor/`, `.env` |
| `.tools/` | 85 | Local PHP runtime binaries — machine-specific, should never be committed |
| `release-upload/` | 49 | Deploy scripts (`cp-upload.sh`, `deploy-backend-ssh.sh`, `run-migrate*.php`, etc.) |
| `docs/` | 34 | `parity/` (12), `sync/` (8), `RELEASE.md`, `MASTER_IMPLEMENTATION_PLAN.md`, `distributor/` docs, `DISTRIBUTOR_POS.md`, plus this `discovery/` series |
| `src/` | 30 | New sync/offline/wholesale libs + tests, `integrations/api/client.ts`, `pages/distributor/*` (7 files), `RecordSale.tsx`, `Download.tsx`, `test/setup.ts` |
| `supabase/` | 17 | Legacy Supabase scaffold + `dump-all.sql`, `data-export/` — **may contain data; review before any commit** |
| `sappen ssh acces/` | 7 | `Sapien.ppk`, `sapien_deploy_key{,.pub}`, `password.txt`, `cpanel.txt`, `ppk-to-openssh.cjs`, `sapien-ssh.sh` — **SECRET-BEARING, NOT gitignored** |
| `dist-spa/` | 4 | New untracked bundle assets (current deployed build outputs alongside tracked ones) |
| `public/` | 2 | `.htaccess`, `desktop-bridge.js` |
| Root misc | 8 | `vitest.config.ts`, `make-zip.cjs`, `SAPIEN_AGRO_SUITE_DEVELOPER_EXECUTION_TASKLIST.md`, `QODER_TASK_ELECTRON_POS_PARITY.md`, `nul`, `probe-*.json`, `res2.jsonl`, `sapien-api.zip` |

## Ignore-coverage gaps (verified via `git check-ignore`)

| Path | Ignored? | Risk |
|---|---|---|
| `.env`, `backend/.env`, `pos-desktop/node_modules`, `.output` | YES | covered |
| **`sappen ssh acces/*` (all 7 files incl. private keys + passwords)** | **NO** | HIGH — one `git add -A` commits private keys and plaintext passwords |
| `pos-desktop/release*/`, `dist-electron/` | NO | MEDIUM — build artifacts would bloat repo |
| `.tools/` (local PHP) | NO | MEDIUM — 85 machine-specific binaries |
| `sapien-api.zip`, `dist-spa.zip`, `*.log`, `probe-*.json`, `res2.jsonl`, `nul` | logs covered; zips/json/nul NOT | LOW-MEDIUM — artifacts |
| `supabase/dump-all.sql`, `data-export/` | NO | review before commit — may hold data |

## Preservation statement

All listed changes pre-date this task. S0-002 created only the three snapshot `.txt` files under `docs/discovery/` and this report. No application file was touched.

## Follow-ups (not actioned — discovery only)

- Recommend adding ignore rules for `sappen ssh acces/`, `.tools/`, `pos-desktop/{release,release-verify,dist-electron}/`, stray artifacts — **requires owner approval** since it modifies `.gitignore`.
- Owner decision needed: whether to commit `backend/`, `pos-desktop/` source, `docs/`, `release-upload/` to git (currently the only copy is this working tree + production server).
