# S0-004 — Actual Top-Level and Module Directory Structure

**Date:** 5 December 2026 · Verified by direct `ls` — the tasklist/source-plan directory map was NOT assumed.

## Root layout (verified)

```
sapien-agro-suite/
├── src/                  React SPA source (react-router; TanStack remnants present)
│   ├── app/App.tsx       single entry component
│   ├── pages/            21 route pages + distributor/ subdir + offline-pages.test.ts
│   ├── components/       layout/, ui/ (shadcn-style kit), shared components
│   ├── lib/              auth, erp, offline-db, offline-actions, sync-engine,
│   │                     pricing, uuid, server-api, downloads, credit-reconciliation,
│   │                     mpesa.functions, staff.functions + tests
│   ├── hooks/            useSyncStatus, useRemoteReady, useWholesaleSales,
│   │                     useLowStockCount, useOpenShift, use-mobile
│   ├── integrations/     api/client.ts, supabase/, lovable/
│   ├── routes/           TanStack Start scaffold ($.tsx, __root.tsx, index.tsx) — DEAD
│   ├── pwa/register.ts   service-worker registration
│   ├── router.tsx        react-router setup
│   ├── server.ts, start.ts   TanStack Start server stubs — likely unused by SPA build
│   ├── routeTree.gen.ts  generated TanStack tree — stale relative to real routes
│   └── test/setup.ts     vitest setup
├── spa/                  vite.spa.config.ts root — SPA build entry shim + .env.production
├── backend/              Laravel 13 app (untracked in git)
│   ├── app/
│   │   ├── Http/Controllers/Controller.php
│   │   ├── Http/Controllers/Api/V1/   AuthController, ResourceController,
│   │   │                          RpcController, StaffController, SyncController
│   │   ├── Models/        30 models (see S0-014 scope)
│   │   ├── Services/      CreditService, DeliveryService, OfflineService,
│   │   │                  PurchaseService, SaleService, StaffService,
│   │   │                  StockService, SyncService, TransferService, TripService
│   │   │                  ⚠ NO ShiftService.php — shift logic location TBD (S0-013)
│   │   ├── Support/       ApiException, AuditLogger, Authorizer, SelectSpec,
│   │   │                  StockConflictException, SyncConflictException,
│   │   │                  SyncLog, TableRegistry
│   │   └── Providers/AppServiceProvider.php
│   ├── routes/           api.php, console.php, web.php
│   ├── database/         migrations/, seeders/, factories/ (S0-017 scope)
│   └── tests/            Feature/ + Unit/ (S0-019 scope)
├── pos-desktop/          Electron app v1.0.4 (untracked in git)
│   ├── src/main.ts       Electron main process
│   ├── src/preload.ts    window.sapienDesktop bridge
│   ├── src/localapi/     auth, bridge, relations, resources, schema,
│   │                     server, services, util — embedded /api/v1 + SQLite
│   ├── renderer/         built SPA served by local API (generated)
│   ├── scripts/          build-renderer.js, package-release.js, verify-release.js, smoke-test.js
│   ├── test/parity.test.js
│   └── release*/, dist-electron/   build outputs (untracked, gitignore candidates)
├── dist-spa/             deployed SPA bundle (tracked + new assets)
├── .output/              TanStack Start SSR build — NOT deployable (static host)
├── docs/                 MASTER_IMPLEMENTATION_PLAN, RELEASE, DISTRIBUTOR_POS,
│                         parity/ (12), sync/ (8), discovery/ (this series)
├── release-upload/       deploy scripts (WebDAV, SSH bridge, one-shot PHP)
├── sappen ssh acces/     SSH keys + helper scripts — SECRET-BEARING, unignored
├── supabase/             legacy Supabase scaffold + dump-all.sql + data-export/
├── .tools/               local PHP 8.4 runtime (machine-specific)
├── public/               .htaccess, desktop-bridge.js, static assets
└── Config/docs at root: package.json, vite.config.ts, vite.spa.config.ts,
    vitest.config.ts, tsconfig.json, eslint.config.js, .prettierrc,
    components.json, bunfig.toml, bun.lock + package-lock.json (dual PM evidence)
```

## Structural findings relevant to later tasks

1. **Two parallel front-end trees exist:** `src/` (react-router SPA — the live app) and `src/routes/`+`src/server.ts`+`src/start.ts`+`routeTree.gen.ts`+`spa/` (TanStack Start scaffold). `vite.spa.config.ts` builds the SPA; default `vite.config.ts` builds the SSR artifact that crashed production when mis-deployed. **S0-020/S0-021/S10-010 scope.**
2. **Backend is a thin generic API:** only 5 controllers; `ResourceController` (PostgREST-style table CRUD via `TableRegistry`/`SelectSpec`) + `RpcController` (typed ops like `process_sale`) + `SyncController`/`StaffController`/`AuthController`. Most "controllers" the tasklist expects per-module do NOT exist — business logic lives in `Services/` + `Support/`.
3. **No `ShiftService`** — tasklist S1-023 references it; shift logic must be located (likely inside `SaleService`/`RpcController`/`ResourceController`). Recorded as a tasklist-vs-repo discrepancy.
4. **Desktop mirrors backend:** `localapi/` implements the same `/api/v1` contract against SQLite — parity work must compare `localapi/services.ts`+`resources.ts` vs Laravel `Services/`+`ResourceController`.
5. `backend/storage/` shows 10 untracked files — check for logs/user data before any commit (S0-006/S9 scope).
