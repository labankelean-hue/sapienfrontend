# D-008 — Cashier Dashboard Access: Resolution

**Date:** 6 December 2026 · Owner decisions received via approval prompt · Implemented + tested.

## Owner decisions (approved)

1. **Dashboard → managers only** (admin/super_admin/manager). Cashier redirected to `/pos` via existing `homeFor()` mechanism.
2. **Full backend read matrix** — direct API requests cannot bypass frontend restrictions.
3. **`/credits` → managers only** (was completely unguarded; cashiers record repayments via backend ops but lose the page).

## Changes implemented

### Frontend (`src/`)

- `src/app/App.tsx`
  - `/dashboard`: `RoleRoute roles={SALES}` → `roles={MANAGERS}` — cashier now redirected to `/pos`.
  - `/credits`: added `RoleRoute roles={MANAGERS}` (was unguarded).
  - `/customers`: added `RoleRoute roles={SALES}` (was unguarded; cashier keeps access for walk-in/credit-sale customer creation).
- `src/components/layout/AppShell.tsx`
  - Credits nav item → `roles: [admin, super_admin, manager]`.
  - Customers nav item → `roles: [admin, super_admin, manager, cashier]` (previously visible to all roles incl. driver/distributor).
- Ran `prettier --write` on both files (they had pre-existing CRLF/format drift; now lint-clean).

### Backend (`backend/`)

- `app/Support/Authorizer.php`
  - `canRead()`: managers unchanged (all tables). Non-managers now get explicit matrix:
    - **cashier**: `products`, `product_categories`, `product_stock`, `customers`, `branches`, `sales` (own), `shifts` (own), `profiles`/`user_roles`/`offline_queue` (self-scoped)
    - **distributor**: catalogue reads + `deliveries`, `trips`, `vehicles`
    - **driver**: `deliveries`, `trips`, `vehicles` only
    - **everyone else**: `default => false` — `audit_logs`, `sale_items`, `payments`, `credit_payments`, `stock_movements`, `purchases*`, `suppliers`, `stores`, `transfers*`, `expenses*` are now manager+ only.
  - `applyReadScope()`: added `sales`/`shifts` → `cashier_id = user` for non-manager cashiers; `deliveries`/`trips` → `driver_id = user` for drivers who aren't distributors/managers.
- `app/Http/Controllers/Api/V1/SyncController.php`
  - `canPull()`: `sales` → own `cashier_id` for cashiers; `deliveries`/`trips` → own `driver_id` for drivers (distributors/managers unrestricted).
  - `applyPullScope()`: matching query-level scopes for bootstrap/pull pages.
  - Effect: server no longer pushes other cashiers' sales or other drivers' deliveries/trips to restricted devices.

### Desktop (`pos-desktop/`)

- `src/localapi/resources.ts`
  - `canReadTable()`: mirrors the new Laravel `canRead` matrix exactly.
  - `scopedWhere()`: mirrors own-row scoping (`cashier_id` for sales/shifts, `driver_id` for deliveries/trips).
- `test/parity.test.js`: +5 read-scope parity tests (cashier/driver/distributor/manager matrices + scopedWhere params).

## What did NOT change (verified)

- All **write** rules untouched — cashier can still `process_sale`, record credit payments (insert), open/close own shifts, create customers.
- Embedded relations unaffected: POS receipt fetch (`sales` + `sale_items`/`payments` embeds) resolves inside the parent read — own-sale receipts still work for cashiers.
- POS required reads preserved: products, categories, stock, customers, branches, own shift, own sales.
- Sync push path unchanged; pull now delivers only role-appropriate rows.
- Distributor delivery hub: `deliveries` embed of `sales(receipt_no,total)` will show empty receipt fields for the `distributor` role (sales rows no longer sync to them) — deliveries' own fields (address/status) unaffected. Documented trade-off of the approved matrix.

## Test evidence (all actually run)

| Suite | Before | After |
|---|---|---|
| `php artisan test` | 81/81 | **85/85** (+4 new RoleAccessTest cases: cashier scope+denials, driver scope, distributor scope, manager unrestricted) |
| `pos-desktop npm test` (tsc + parity) | 27/27 | **32/32** (+5 read-scope parity tests) |
| `npx vitest run` | 53/53 | **53/53** |
| `npx tsc --noEmit` (root) | clean | clean |
| `npx eslint` (touched files) | — | clean (prettier applied) |
| `pos-desktop/scripts/smoke-test.js` | 26/26 | **26/26** |
| `vite build -c vite.spa.config.ts` | green | green → `dist-spa/index-CX7gJL0U.js` |

## Access matrix now enforced (summary)

| Surface | admin/super_admin | manager | cashier | distributor | driver |
|---|---|---|---|---|---|
| `/dashboard` | ✓ | ✓ | ✗→/pos | ✗ | ✗ |
| `/credits` | ✓ | ✓ | ✗ | ✗ | ✗ |
| `/customers` | ✓ | ✓ | ✓ | ✗(page) / ✓(API read) | ✗ |
| API `sales`,`shifts` | all | all | **own** | ✗ | ✗ |
| API `deliveries`,`trips` | all | all | ✗ | all | **own** |
| API catalogue (`products`,`product_stock`,`customers`,`branches`,`product_categories`) | all | all | ✓ | ✓ | ✗ |
| API `vehicles` | all | all | ✗ | ✓ | ✓ |
| API financial/stock-history (`sale_items`,`payments`,`credit_payments`,`stock_movements`,`purchases*`,`suppliers`,`stores`,`transfers*`,`expenses*`,`audit_logs`) | all | all | ✗ | ✗ | ✗ |

## Remaining notes

- **Data-at-rest on devices:** offline-first sync still stores pulled rows locally; enforcement is at the API/query layer (a cashier cannot *query* denied tables via localapi, and the server no longer sends them). Full per-role pull minimisation for catalogue data was not in scope.
- **Deployment not performed** — backend files (`Authorizer.php`, `SyncController.php`) + new SPA bundle + desktop parity tests are ready; deploy requires owner approval per S12 gate. Desktop installer rebuild also pending approval if desired.
- D-008 register entry updated to reflect resolution pending deploy verification.
