# S0-001 — Repository Safety and Orientation

**Date:** 5 December 2026
**Scope:** Discovery only. No application code changed.
**Status:** COMPLETE — evidence recorded below.

## Repository identity

| Item | Value |
|---|---|
| Repository root | `C:\Users\Laban\Desktop\sapien-agro-suite` |
| Current branch | `main` |
| HEAD commit | `969277e` — "Update @lovable.dev/vite-tanstack-config to 2.28.0" (2026-12-03, gpt-engineer-app[bot]) |
| Remote | `origin` → `https://github.com/technologyupdates003-arch/sapien-agro-suite.git` |
| Sync state | `main...origin/main` — 0 ahead / 0 behind (as of discovery) |
| Stashes | none |

## Working-tree state (pre-existing, NOT created by this task)

`git status --porcelain`: **111 entries** — 58 modified, 47 untracked (top-level collapsed), 6 deleted.

Full porcelain snapshot saved to:
- `docs/discovery/S0-001-git-status.txt`
- `docs/discovery/S0-001-working-tree-porcelain.txt`
- `docs/discovery/S0-001-git-log.txt` (last 20 commits)

### Notable pre-existing changes (must be preserved)

- **`D .env` (staged deletion)** — root `.env` was `git rm --cached`'d; file still on disk (766 B, contains Supabase URL/project/publishable/service-role keys and `VITE_API_URL`). `.gitignore` already covers `.env`. **Secret-bearing file exists locally; verify it was never committed in history (S0-006 follow-up).**
- **58 modified tracked files** — nearly every page under `src/pages/`, all `src/components/ui/*`, `src/lib/*`, `src/router.tsx`, `vite.config.ts`, `package.json`, `dist-spa/*` build output, `spa/` scaffold. These are the accumulated feature work (offline sync, wholesale channel, distributor/driver pages, UI kit).
- **6 deletions** — `src/hooks/useOfflineSync.ts`, `src/hooks/useOnlineStatus.ts` (superseded by sync-engine hooks), 3 stale `dist-spa/assets/*` bundles, plus staged `.env`.
- **Untracked top-level dirs (entire sub-projects not in git):**
  - `backend/` — Laravel 13 app (133 files untracked; `backend/` is NOT in `.gitignore` but was never committed)
  - `pos-desktop/` — Electron app v1.0.4 (207 files untracked; same situation)
  - `docs/` — 29 files incl. `parity/` and `sync/` audit docs (untracked)
  - `release-upload/` — deployment scripts (49 files)
  - `sappen ssh acces/` — **contains `Sapien.ppk` private key, `sapien_deploy_key` private key, `password.txt`, `cpanel.txt`** — secret-bearing, untracked
  - `supabase/` — legacy Supabase scaffold/dump (17 files)
  - `.tools/` — local PHP binaries (85 files)
  - `src/` new untracked files — sync-engine, offline-actions, pricing, uuid libs + tests, `pages/distributor/`, `pages/RecordSale.tsx`, `pages/Download.tsx`
- **Stray artifacts:** `nul` (54 B text file, accidental `> nul` redirect on Windows), `probe-*.json`, `res2.jsonl`, `sapien-api.zip` (18 MB), `dist-spa.zip`, `backend-serve*.log`, `vite-dev*.log`.

## Top-level structure (actual, verified)

```
sapien-agro-suite/
├── src/            React SPA (react-router; TanStack Start scaffold partially remains)
├── spa/            TanStack Start stub/scaffold remnants
├── backend/        Laravel 13 API (PHP ^8.3, Composer)
├── pos-desktop/    Electron + embedded local API + SQLite (v1.0.4)
├── dist-spa/       Production SPA build output (deployed artifact)
├── .output/        TanStack Start SSR build output (NOT deployable to static host)
├── docs/           parity/, sync/, RELEASE.md, MASTER_IMPLEMENTATION_PLAN.md
├── release-upload/ cPanel/WebDAV/SSH deploy scripts
├── sappen ssh acces/  SSH keys + PuTTY ppk + helper scripts  [SECRET-BEARING]
├── supabase/       legacy Supabase files
├── .tools/         local PHP runtime
└── public/         static assets incl. .htaccess, desktop-bridge.js
```

## Package managers / runtimes / scripts

| Component | Manager | Lockfile | Key scripts |
|---|---|---|---|
| Root SPA | npm (package-lock.json) + bun.lock present | both exist — **ambiguous; package-lock is authoritative in practice** | `dev`, `build` (vite SSR config), `test` (vitest), `lint`, `format` |
| SPA prod build | `vite.spa.config.ts` → `dist-spa/` | — | invoked manually / via deploy docs |
| `backend/` | Composer | `composer.lock` | `composer test` → `php artisan test`; `setup`, `dev` |
| `pos-desktop/` | npm | `package-lock.json` | `compile` (tsc), `renderer`, `build`, `test` (tsc + parity.test.js), `dist`/`dist:win` (electron-builder), `verify` |

Runtimes on this machine: Node v24.22.3, PHP 8.4.28 CLI, Composer 2.11.2.
Backend composer.json requires PHP `^8.3`, `laravel/framework ^13.17`.

## Instruction / documentation files

- `AGENTS.md` (root) — Lovable integration warning: do not rewrite pushed git history.
- `backend/AGENTS.md`, `backend/CLAUDE.md`, `backend/README.md`, `backend/API.md`
- `pos-desktop/README.md`, `src/routes/README.md`
- `docs/RELEASE.md` — deployment runbook (WebDAV + SSH bridge)
- `docs/MASTER_IMPLEMENTATION_PLAN.md` — original master plan
- `docs/parity/*` (12 docs), `docs/sync/*` (8 docs) — prior audit evidence
- `SAPIEN_AGRO_SUITE_DEVELOPER_EXECUTION_TASKLIST.md` — this register (untracked)
- `QODER_TASK_ELECTRON_POS_PARITY.md`, `DOCUMENT_9_EXPENSE_MANAGEMENT.md`, `MIGRATION_INSTRUCTIONS.md`, `.lovable/plan.md`
- **Note:** tasklist cites `SAPIEN_AGRO_SUITE_MASTER_REFINEMENT_IMPLEMENTATION_PLAN.md` as source — that exact filename is NOT in the repo; closest match is `docs/MASTER_IMPLEMENTATION_PLAN.md`.

## Environment / secret-bearing files (names only — no values read or recorded)

| Path | Contents (keys only) |
|---|---|
| `.env` (root, on disk, untracked-by-ignore, staged deletion) | `SUPABASE_PROJECT_ID`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `VITE_*`, `VITE_API_URL` |
| `backend/.env` | Laravel env (APP_KEY, DB creds — values not inspected) |
| `backend/.env.example` | template (safe) |
| `sappen ssh acces/` | `Sapien.ppk`, `sapien_deploy_key`, `sapien_deploy_key.pub`, `password.txt`, `cpanel.txt`, `ppk-to-openssh.cjs`, `sapien-ssh.sh` |
| `pos-desktop/` | no `.env` found at top level |

## Preservation directive

All 111 working-tree entries pre-date this task. Nothing was modified, staged, or deleted by S0-001. The only files created are under `docs/discovery/` (evidence snapshots) and this report.

## Risks / follow-ups for later tasks

- `backend/` and `pos-desktop/` are entirely untracked — a `git clean` or fresh clone would lose them. Consider committing (owner decision) before any risky git operation.
- `.env` staged deletion is uncommitted; service-role key may exist in git history — needs S0-006 verification.
- `sappen ssh acces/` secrets are untracked but present on disk; ensure `.gitignore` intent covers them if ever staged.
- Dual package managers (bun.lock + package-lock.json) at root — flag for S0-005.
