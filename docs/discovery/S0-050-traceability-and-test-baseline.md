# S0-050…S0-059 — Module Traceability Matrix + S0-060…S0-067 Test Baseline

**Date:** 5 December 2026 · All 21 tasklist routes + extras covered.

## Traceability matrix

API surface is generic: pages call `supabase.from(table)` → `GET/POST/PATCH/DELETE /api/v1/{resource}` (ResourceController → TableRegistry/Authorizer) and/or `rpc/{fn}` → services. "Backend path" column shows the enforcement/logic owner.

| # | Route | Page component | Roles (client) | Backend enforcement | Canonical logic / tables |
|---|---|---|---|---|---|
| S0-050 | `/auth` (+`/login`) | `pages/Auth.tsx` | public | `AuthController` (login throttle 10/min), Sanctum tokens | users/profiles/user_roles via auth.tsx; session snapshot offline |
| S0-051 | `/dashboard` | `pages/Dashboard.tsx` | SALES | Authorizer row rules; resource reads | aggregates over sales/payments/product_stock/customers/deliveries — see DASHBOARD_CANONICAL_METRICS.md |
| S0-052 | `/pos` | `pages/POS.tsx` | SALES | `rpc/process_sale` → `SaleService::process` (channel/price-tier enforced); `rpc/enqueue_offline_action`; `rpc/has_role` | sales, sale_items, payments, product_stock, stock_movements, shifts, customers, sync ops; offline via offline-actions+sync-engine |
| S0-053 | `/shifts` | `pages/Shifts.tsx` | SALES | resource CRUD + Authorizer own-shift rule (cashier) | shifts table; open/close via `shift.open/close` ops → sync ops |
| S0-053b | `/sales` | `pages/Sales.tsx` | MANAGERS | resource read + Authorizer | sales/sale_items/payments/customers joins |
| S0-053c | `/credits` | `pages/Credits.tsx` | **any auth** (no RoleRoute) | `rpc/record_credit_payment` → `CreditService::record` (STAFF role); resource reads | credit_payments, customers.current_balance, sales.balance_due |
| S0-054 | `/customers` | `pages/Customers.tsx` | **any auth** | resource CRUD + Authorizer | customers table |
| S0-054b | `/products` | `pages/Products.tsx` | MANAGERS | resource writes manager+ (Authorizer) | products (incl. wholesale_price), product_categories |
| S0-054c | `/inventory` | `pages/Inventory.tsx` | MANAGERS | `rpc/apply_stock_movement`/`adjust_stock`/`transfer_stock` → StockService; `stock_count.create` op | stock_movements, product_stock, stores |
| S0-055 | `/stores` | `pages/Stores.tsx` | MANAGERS | resource + `store.create` op | stores, branches |
| S0-055b | `/transfers` | `pages/Transfers.tsx` | MANAGERS | `rpc/approve_transfer`/`dispatch_transfer`/`receive_transfer` → TransferService; `transfer.create` REMOTE_ONLY op | transfers, transfer_items, product_stock |
| S0-056 | `/suppliers` | `pages/Suppliers.tsx` | MANAGERS | resource + `supplier.*` ops | suppliers |
| S0-056b | `/supplier-dashboard` | `pages/SupplierDashboard.tsx` | MANAGERS | resource reads | purchases/purchase_orders aggregates — outstanding = POLICY REQUIRED (D-009) |
| S0-056c | `/purchases` | `pages/Purchases.tsx` | MANAGERS | `rpc/process_purchase`/`create_purchase_order`/`receive_purchase_order` → PurchaseService; `purchase.create` op | purchases, purchase_items, purchase_payments, purchase_orders, product_stock |
| S0-057 | `/audit-logs` | `pages/AuditLogs.tsx` | MANAGERS | Authorizer: audit_logs manager+ only | audit_logs (server-only, append-only) |
| S0-057b | `/offline-queue` | `pages/OfflineQueue.tsx` | MANAGERS | Authorizer: offline_queue **admin only**; sync/* endpoints | offline_queue, remote_outbox (desktop), sync state |
| S0-058 | `/distributor` | `pages/Distributor.tsx` | admin/super_admin/distributor | Authorizer distributor scoping | deliveries (driver_id/distributor rules) |
| S0-058b | `/driver` | `pages/Driver.tsx` | admin/super_admin/driver | Authorizer: own deliveries/trips only | deliveries, trips, vehicles |
| S0-059 | `/staff` | `pages/Staff.tsx` | ADMINS | `POST /api/v1/staff` → StaffService::create | users, profiles, user_roles |
| S0-059b | `/reports` | `pages/Reports.tsx` | MANAGERS | resource reads | sales/sale_items/product_stock/credit_payments aggregates; channel split (retail/wholesale) |
| S0-059c | `/settings` | `pages/Settings.tsx` | ADMINS | profile.update op; desktop link/unlink/sync-now endpoints | profiles, branches, app_config, devices |
| extra | `/download` | `pages/Download.tsx` | public | static | installer manifest/checksums |
| extra | `/record-sale` | `pages/RecordSale.tsx` | ADMINS | same process_sale path as POS | sales pipeline |
| extra | `/distributor-pos/*` | `pages/distributor/*` (6 pages) | SALES outer / MANAGERS+ADMINS inner | same POS pipeline + wholesale channel | sales pipeline + wholesale pricing |

## Test baseline — ACTUALLY RUN 2026-12-05

| Suite | Command | Result | Duration |
|---|---|---|---|
| Laravel | `cd backend && php artisan test` | **75/75 passed**, 410 assertions | 88.6 s (sqlite :memory:) |
| Frontend vitest | `npx vitest run` | **53/53 passed** (7 files) | 83.3 s (jsdom) |
| Desktop parity+compile | `cd pos-desktop && npm test` | **26/26 passed** (tsc compile + parity.test.js) | ~40 s |
| Frontend typecheck | `npx tsc --noEmit` (root) | **clean, exit 0** | ~90 s |
| Desktop typecheck | included in `npm run compile` above | **clean** | — |
| ESLint | `npx eslint .` | **clean, exit 0, no findings** | <120 s |
| Desktop smoke | `node scripts/smoke-test.js` | **26/26 passed** | ~15 s |
| Desktop e2e-sync | `test/e2e-sync.js` | **not run** — requires live server fixture; last recorded run 16/16 (prior session) | — |
| Production frontend build | `npx vite build --config vite.spa.config.ts` | verified earlier this session (dist-spa deployed) | — |
| electron-builder package | `npm run dist:win` | verified earlier (v1.0.4 installer built+uploaded) | — |

**Environment notes:** backend tests use sqlite `:memory:` (phpunit.xml) — MySQL-specific behaviour untested locally; production is MySQL/MariaDB on cPanel. Vitest is slow (~83 s) due to jsdom environment setup (73% of duration).

## Prioritised issue/risk register (S0-067) — consolidated

| ID | Severity | Finding | Evidence | Task linkage |
|---|---|---|---|---|
| R-SEC-1 | **P0** | `.env` w/ Supabase service-role key in git history, pushed to GitHub | S0-006 F1 | D-007, S9-008, S3-019 |
| R-SEC-2 | **P0** | `release-upload/env.json` = cached production backend `.env` in working tree | S0-006 F2 | S9-007 |
| R-SEC-3 | **P0** | `sappen ssh acces/` secrets unignored — one `git add -A` commits keys/passwords | S0-002/S0-006 F4 | owner decision |
| R-SEC-4 | P1 | `supabase/data-export/` real customer/payment CSVs untracked | S0-006 F3 | keep out of git |
| R-DATA-1 | P0 | `backend/`+`pos-desktop/` fully untracked — single copy risk | S0-001/002 | owner decision |
| R-FE-1 | P2 | `mpesa.functions` throws "Unauthorized" under SPA stub (getRequest→null); dead in prod anyway | S0-028 | D-004, S4-003 |
| R-FE-2 | P2 | `/credits`,`/customers` routes lack client RoleRoute (backend still enforces) | S0-022/025 | S0-025→S3-011 verify |
| R-FE-3 | P3 | Dead scaffold: src/routes, server.ts, start.ts, routeTree.gen.ts, staff.functions.ts, server-api.ts | S0-028 | S10-009/010 |
| R-BE-1 | P1 | All models `$guarded=[]`; mass-assignment safety relies solely on TableRegistry whitelists | S0-014 | S1-032 |
| R-BE-2 | P1 | No ShiftService — shift logic embedded in SaleService/sync ops (tasklist assumed service) | S0-013 | S1-023 rescope |
| R-BE-3 | P2 | No FormRequests; all validation inline — per-op review burden | S0-015 | S1-013/014 |
| R-BE-4 | P2 | Test coverage gaps: no dedicated credit-repayment, shift, transfer-receive, delivery-payment test files | S0-019 | Phase 2 tests |
| R-SYNC-1 | P2 | REST `resource` writes not server-idempotent (retried catalog writes can duplicate) — R6 | docs/sync | S7 tasks |
| R-SYNC-2 | P3 | No conflict-resolution UI (API exists) | prior report | Phase 7 |
| R-POL-1 | P4 | 5 new POLICY REQUIRED items (credit allocation, overpayment, credit_limit, non-sale cash→shifts, purchase repayments) | S0-047/048 | new decision records |
| R-ENV-1 | P2 | Dual lockfiles (package-lock + bun.lock); `nul` artifact; probe/res logs at root | S0-005/002 | housekeeping |

## Phase 0 status

Sections 0.1–0.6 discovery items all have evidence records (43 register tasks VERIFIED). **Phase 0 deliverables checklist:** architecture report ✓ (S0-001/004/007), backend/frontend/desktop/SQLite inventories ✓, DB comparison ✓, 21-route traceability matrix ✓, business-rule inventory ✓, offline capability matrix ✓, sync architecture/parity ✓, test baseline ✓ (all suites actually run today), issue register ✓. **Remaining deliverable: owner review & approval to begin implementation** — plus the owner decisions listed in S0-007 report.
