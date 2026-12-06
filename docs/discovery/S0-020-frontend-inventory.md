# Phase 0.3 — React Frontend Inventory (S0-020 … S0-028)

**Date:** 5 December 2026 · Discovery only.

## S0-020/021 — Entry points & active router (VERIFIED)

- **Live entry:** `spa/main.tsx` → mounts `@/app/App` inside `QueryClientProvider` + `registerAppServiceWorker()` (`src/pwa/register.ts`). Built by `vite.spa.config.ts` (root=`spa/`, publicDir=`public/`).
- **Active router: `react-router-dom`** (`BrowserRouter`/`Routes`/`Route` in `src/app/App.tsx`, 132 ln). `src/router.tsx` (23 ln) is a thin leftover.
- **TanStack Router/Start: NOT used at runtime in the SPA build** — `vite.spa.config.ts` aliases `@tanstack/react-start` and `/server` to `spa/tanstack-start-stub.ts` (passthrough stubs: `createServerFn` returns handler as-is, `getRequest()` → `null`). `src/routes/` (3 files), `src/server.ts`, `src/start.ts`, `routeTree.gen.ts`, `src/integrations/lovable/` are **dead scaffold** for the deployed app. Default `vite.config.ts` still builds the SSR variant → `.output/` (must not be deployed — caused prior incident).
- `src/integrations/supabase/` still imported (`client.ts` re-exports a Supabase-*compatible* API over Laravel — naming is historical, see S0-024).

## S0-022 — Route map (VERIFIED, `src/app/App.tsx`)

Public: `/auth`, `/download`. Everything else inside `ProtectedRoute` + `AppShell` layout:

| Route | Component | RoleRoute guard |
|---|---|---|
| `/` → `/dashboard` | Navigate | — |
| `/dashboard` | Dashboard | SALES (admin/super_admin/manager/cashier) |
| `/pos` | POS | SALES |
| `/distributor-pos/*` | DistributorLayout → terminal/dashboard/sales/pricing/reports/settings | DISTRIBUTOR_POS (=SALES) outer; inner pages MANAGERS/ADMINS |
| `/shifts` | Shifts | SALES |
| `/sales` | Sales | MANAGERS |
| `/record-sale` | RecordSale | ADMINS |
| `/products`, `/inventory`, `/stores`, `/transfers`, `/suppliers`, `/supplier-dashboard`, `/purchases`, `/audit-logs`, `/offline-queue`, `/reports` | respective pages | MANAGERS |
| `/staff`, `/settings`, `/distributor-pos/settings` | Staff/Settings/DistributorSettings | ADMINS |
| `/credits`, `/customers` | Credits/Customers | **none — any authenticated role** |
| `/distributor` | Distributor | admin/super_admin/distributor |
| `/driver` | Driver | admin/super_admin/driver |
| `*` | → `/dashboard` | — |

That's **23 page components** across 21 tasklist routes + `/download`, `/record-sale`, `/distributor-pos/*`. Role landing: `homeFor()` → managers→dashboard, cashier→pos, distributor→/distributor, driver→/driver, else→/customers.

## S0-023 — Shared components (VERIFIED)

- `components/layout/AppShell.tsx` (273 ln) — sidebar NAV config with per-item `roles` filtering via `hasAnyRole`; sections: Sales (Dashboard/Retail POS/**Distributor POS**/Shifts/Sales/Record Sale), Inventory (Products/Stock/Stores/Transfers/Suppliers/Supplier Dashboard/Purchases/Audit Logs/Offline Queue), Logistics (Delivery Hub/Driver), Admin (Staff/Reports/Settings). **Note: `/distributor-pos` IS a distinct sidebar entry — separate from the Retail/Wholesale toggle inside `/pos`.**
- `components/ui/*` — full shadcn-style kit (badge, button, card, dialog, input, select, table, textarea, sonner toaster, etc.)
- Shared: `PageHeader`, `PagePlaceholder`, `ReceiptPrint`, `NotificationBell`, `OnlineStatusPill`, `OfflineNotice`, `DigitalClock`
- Hooks: `useSyncStatus`, `useRemoteReady`, `useWholesaleSales`, `useLowStockCount`, `useOpenShift`, `use-mobile`

## S0-024 — API client & auth state (VERIFIED — key file `src/integrations/api/client.ts`, 562 ln)

- `API_BASE` resolution: **desktop** (`window.sapienDesktop` present) → `window.location.origin + /api/v1` (same-origin local API, works offline); **web** → `env.VITE_API_URL || http://127.0.0.1:8000/api/v1`. Production SPA build sets `spa/.env.production: VITE_API_URL="/api/v1"` (relative — verified). **Fallback `127.0.0.1:8000` exists but is overridden in prod builds — S0-037 check: prod bundle contains `/api/v1`; confirm no `127.0.0.1` literal ships (S12-004 gate).**
- Session: `localStorage["sapien.api.session"]` — access_token + cached `profile`/`roles` snapshot (`saveAuthSnapshot`) enabling offline start; `getStoredSession` exported.
- Supabase-compatible surface: `supabase.from(table).select()...` query-builder chains reimplemented over REST (`/api/v1/{resource}` with PostgREST-style `select`/`eq`/`gte` params), `auth` sign-in/out/refresh against `/api/v1/auth/*`.
- Error type `ApiError {message, code, details, hint, status}`.
- **`src/lib/server-api.ts` is a server-function shim**: `apiBaseUrl()` falls back to `http://127.0.0.1:8000/api/v1`; `assertAuthenticated()` depends on `getRequest()` — **stubbed to `null` in SPA build ⇒ always throws "Unauthorized"**. Used only by `lib/mpesa.functions.ts` + `lib/staff.functions.ts` (see defects below).

## S0-025 — Guards & permission checks (VERIFIED)

- `ProtectedRoute` — auth gate only (loading spinner → redirect `/auth`).
- `RoleRoute` — client-side role redirect to `homeFor()`; **supplementary only — backend `Authorizer` is authoritative** (S3-013 will verify enforcement parity).
- Sidebar items filtered by `hasAnyRole` — cosmetic, matches route guards.
- **Discrepancy noted:** `/credits` and `/customers` routes have NO `RoleRoute` — accessible to any authenticated role client-side; backend Authorizer decides actual data access (driver/distributor scoping). Record for S0-046/S3-011.

## S0-026 — TanStack Query usage (VERIFIED)

- `@tanstack/react-query` **is genuinely used** (QueryClientProvider in `spa/main.tsx`; `useQuery` in ~20 page/hook files; `useMutation` in POS/distributor flows; `AccountCacheGuard` in App.tsx clears entire query cache on account change — good isolation).
- Query keys are per-page inline (no centralized key factory observed yet — S0-026 detail deferred to module tasks).

## S0-027 — Tests / TS / lint (VERIFIED)

- **Vitest:** `vitest.config.ts` (jsdom, `src/test/setup.ts`, include `src/**/*.test.ts`) — **7 test files**: `credit-reconciliation`, `downloads`, `offline-actions`, `offline-db`, `remote-ready`, `sync-engine`, `offline-pages` (+ `src/test/setup.ts`). Last run: **53/53 pass** (prior session).
- **TypeScript:** root `tsconfig.json`; `tsc --noEmit` clean at last check.
- **Lint:** `eslint.config.js` + `npm run lint` exists (not re-run this session); prettier configured.
- Desktop has own tsconfig + `npm run compile`.

## S0-028 — Unused-looking scaffolds (VERIFIED after import checks)

| Item | Verdict |
|---|---|
| `src/routes/`, `src/server.ts`, `src/start.ts`, `routeTree.gen.ts`, `src/router.tsx`, `spa/tanstack-start-stub.ts` usage | **Dead in SPA build** — only needed by SSR build; removal = S10-010 decision |
| `src/lib/server-api.ts` + `lib/staff.functions.ts` (`createStaff`) | **Dead/broken** — `createStaff` has zero importers; `assertAuthenticated` can't work under SPA stub anyway |
| `src/lib/mpesa.functions.ts` (`initiateMpesaStk`) | **Imported by POS.tsx + DistributorPos.tsx** — in SPA build it throws "Unauthorized" immediately (getRequest stub → null). M-Pesa is unconfigured/stubbed anyway (D-004) — **defect recorded, fix deferred pending D-004** |
| `src/integrations/supabase/types.ts` | Generated Supabase types — likely stale vs Laravel schema; check usage before removal |
| `src/integrations/lovable/` | Lovable error-reporting hook — check if referenced |
| `backend/package.json`+`vite.config.js` | Unused Laravel-skeleton vite config (API is pure PHP) |

## Phase 0.3 exit notes

- Frontend is a **single react-router SPA** with a Supabase-*shaped* client over the Laravel API — the "Supabase" naming is vestigial; real backend is `/api/v1`. (Supabase itself may be fully decommissioned — the `.env` service-role key exposure may be moot → strengthens rotation recommendation.)
- Offline architecture: `offline-db.ts` (742 ln, IndexedDB via `idb`), `offline-actions.ts` (1104 ln), `sync-engine.ts` (956 ln) — detailed trace deferred to S0-042/043.
- Defects logged for later phases: M-Pesa server-fn broken in SPA build; `/credits`+`/customers` missing client role guards; dead `staff.functions.ts`.
