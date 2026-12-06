# S0-005 — Package Managers, Lockfiles, Runtimes, and Scripts

**Date:** 5 December 2026 · Verified against actual files.

## Components and package management

| Component | PM evidence | Lockfile(s) | Package manifest |
|---|---|---|---|
| Root SPA (`src/`, `spa/`) | **npm** (`package-lock.json`, 481 KB) — `bun.lock` + `bunfig.toml` also present (Lovable scaffold leftover; no script or doc invokes bun) | both exist → **S0-005 finding: dual lockfiles, npm is authoritative in practice** | `package.json` — name `tanstack_start_ts` (scaffold name, not renamed) |
| `backend/` (Laravel) | Composer | `composer.lock` | `composer.json` — `laravel/laravel`, PHP `^8.3`, `laravel/framework ^13.17` |
| `pos-desktop/` (Electron) | npm | `package-lock.json` | `package.json` v1.0.4 — deps: `better-sqlite3@13.2.0`, `bcryptjs@3.0.3`; dev: `electron@45.6.1`, `electron-builder@26.18.0`, `typescript@^5.9.3` |
| `backend/` frontend bits | npm (optional) | none committed | `backend/package.json` — vite/tailwind devDeps only; `backend/vite.config.js` exists but no lockfile — **likely unused scaffold; verify before relying on it (S0-028)** |

## Verified runtime/tool versions (this machine)

- Node.js **v24.22.3** · npm (bundled) · PHP CLI **8.4.28** (NTS) · Composer **2.11.2**
- `backend/artisan --version` → **Laravel Framework 13.45.0** (composer.lock: `laravel/framework v13.45.0`, `laravel/sanctum v4.5.0`)
- Production server PHP: **8.4.28** (verified via SSH earlier); both domains now pinned to `ea-php84` in `.htaccess`
- OS: Windows (Git Bash shell); pos-desktop builds target Windows NSIS (`dist:win`)

## Build / test / verify scripts (actual)

**Root `package.json`:**
- `dev` → `vite dev` (TanStack Start dev server — NOT the SPA prod path)
- `build` → `vite build` (SSR/TanStack artifact → `.output/` — **must not be deployed to static host**; caused the "Invariant failed" incident)
- `build:dev`, `preview`, `test` → `vitest run`, `lint` → `eslint .`, `format` → `prettier --write .`
- **No script for the SPA prod build** — it is manual: `npx vite build --config vite.spa.config.ts` → `dist-spa/` (per `docs/RELEASE.md`)

**`vite.spa.config.ts` (verified):** root=`spa/`, publicDir=`public/`, aliases stub out `@tanstack/react-start` imports, mounts react-router-dom `App` directly, includes VitePWA.

**`vitest.config.ts`:** jsdom env, setup `src/test/setup.ts`, includes `src/**/*.test.ts`.

**`pos-desktop/package.json`:**
- `compile` → `tsc -p tsconfig.json` · `renderer` → `node scripts/build-renderer.js` (bundles SPA into `renderer/`)
- `build` → compile+renderer · `test` → compile + `node test/parity.test.js` · `start` → build + `electron .`
- `dist`/`dist:win`/`dist:linux` → build + electron-builder + `scripts/package-release.js`
- `verify` → `node scripts/verify-release.js` · smoke test = `node scripts/smoke-test.js` (26 checks per RELEASE.md)

**`backend/composer.json` scripts:** `test` → `php artisan test` (with config:clear); `setup`, `dev` (`php artisan dev`).

**`backend/package.json` scripts:** `build`/`dev` → vite — almost certainly unused for the API (API is pure PHP); flag for S0-028.

## CI / automation

- **No `.github/workflows/`** — no CI. All verification is local/manual.
- Deploy automation lives in `release-upload/` (shell scripts) + SSH bridge (`sappen ssh acces/sapien-ssh.sh`) — untracked.

## Gaps / risks

- Dual root lockfiles (`package-lock.json` + `bun.lock`) — risk of divergent installs; recommend declaring npm authoritative (owner decision if removing bun.lock).
- `nul` file at root = accidental Windows redirect artifact (`> nul` in bash creates a literal file).
- `backend/package.json`+`vite.config.js` appear to be unused Laravel-skeleton leftovers.
- No pinned Node version file (`.nvmrc`/`engines`) — Node 24 is what works locally.
