# Admin Page / Action Matrix — Sapien POS

Scope: every route and surface in the React SPA (`src/`), used identically in the
browser (against the Laravel API at `backend/`) and inside the Electron shell
(`pos-desktop/`, against the embedded localapi which mirrors the canonical
Laravel services). Route guards live in `src/app/App.tsx`; nav visibility in
`src/components/layout/AppShell.tsx`.

Status legend: `IMPLEMENTED` · `END-TO-END-TESTED` · `NOT TESTED` · `BLOCKED` ·
`POLICY REQUIRED` · `NOT APPLICABLE`.

"Canonical service" = the Laravel service that owns the business rule
(`backend/app/Services/*`). The localapi (`pos-desktop/src/localapi/services.ts`)
is a line-for-line port verified by `pos-desktop/test/parity.test.js`.

## 1. Route inventory

| Route | Page | Roles (route guard = nav) | Status |
|---|---|---|---|
| `/auth` | Auth (login + first-run admin setup) | public | END-TO-END-TESTED (AuthTest 7/7; packaged first-run verified in AUDIT.md §11) |
| `/download` | Desktop installer download page | public | IMPLEMENTED (manifest-driven, `src/lib/downloads.ts`) |
| `/dashboard` | Dashboard | admin, super_admin, manager, cashier* | IMPLEMENTED — see metric map |
| `/pos` | POS terminal | admin, super_admin, manager, cashier | END-TO-END-TESTED (parity tests + packaged E2E) |
| `/shifts` | Shifts | admin, super_admin, manager, cashier | IMPLEMENTED |
| `/sales` | Sales history | admin, super_admin, manager | IMPLEMENTED |
| `/record-sale` | Record Sale (paper-sale capture) | admin, super_admin | IMPLEMENTED — added in v1.0.2; uses `process_sale` + offline queue |
| `/credits` | Credit management | all authenticated | IMPLEMENTED |
| `/customers` | Customers | all authenticated | IMPLEMENTED |
| `/products` | Products | admin, super_admin, manager | IMPLEMENTED |
| `/inventory` | Stock + movement log | admin, super_admin, manager | IMPLEMENTED |
| `/stores` | Stores | admin, super_admin, manager | IMPLEMENTED |
| `/transfers` | Transfers | admin, super_admin, manager | IMPLEMENTED (remote-only lifecycle) |
| `/suppliers` | Suppliers | admin, super_admin, manager | IMPLEMENTED |
| `/supplier-dashboard` | Supplier dashboard | admin, super_admin, manager | IMPLEMENTED |
| `/purchases` | Purchase orders + purchases | admin, super_admin, manager | IMPLEMENTED |
| `/audit-logs` | Audit logs | admin, super_admin, manager | IMPLEMENTED |
| `/offline-queue` | Offline queue / conflicts | admin, super_admin, manager | IMPLEMENTED |
| `/distributor` | Distributor deliveries | admin, super_admin, distributor | IMPLEMENTED |
| `/driver` | Driver deliveries/trips | admin, super_admin, driver | IMPLEMENTED |
| `/staff` | Staff & roles | admin, super_admin | IMPLEMENTED |
| `/reports` | Reports (sales/inventory/credit) | admin, super_admin, manager | IMPLEMENTED |
| `/settings` | Settings | admin, super_admin | IMPLEMENTED |

\* `/dashboard` route guard is `SALES` (includes cashier) while nav hides it from
cashiers — a cashier who navigates directly sees the dashboard. Read-only, so
impact is low; noted in END_TO_END_GAPS.

Hidden/dead routes: none. `src/routes/` (TanStack) and `routeTree.gen.ts` are
unused leftovers of the original scaffold; the live router is
`src/app/App.tsx` (react-router-dom). `PagePlaceholder.tsx` is not referenced by
any page.

## 2. Page → action → write-path matrix

Legend for transport: `resource` = generic `/api/v1/{table}` CRUD (Laravel
`ResourceController` + `Authorizer`, or localapi `resources.ts` port);
`rpc` = `/api/v1/rpc/{fn}`; `op` = sync op via IndexedDB outbox →
`/api/v1/sync/push` → `SyncService`/`processOperation`; `direct` = plain
resource write that is also forwarded to remote when linked.

### Dashboard (`/dashboard`)
Read-only. Queries: `sales` (today + 7d), `sale_items` (7d), `product_stock`
(+`products` embed), `customers`. All metrics computed client-side — see
DASHBOARD_CANONICAL_METRICS.md. No mutations. Status: IMPLEMENTED.

### POS (`/pos`)
| Action | Path | Canonical rule | Status |
|---|---|---|---|
| Complete sale (cash/credit, split payments) | `rpc process_sale` online; op `sale.create` offline | `SaleService::process` | END-TO-END-TESTED |
| New customer inline | op `customer.create` | `SyncService::createCustomer` / `CustomerService` rules via `Authorizer` | IMPLEMENTED |
| Suspended carts | local IndexedDB only | n/a (cart recovery, no financial effect) | NOT APPLICABLE |
| Print receipt | `ReceiptPrint` + `window.print` | n/a | IMPLEMENTED |
| M-Pesa STK push | `initiateMpesaStk` server fn | `payments.mpesa_status` recorded as `stubbed` — no gateway | POLICY REQUIRED (see gaps) |

### Shifts (`/shifts`)
| Action | Path | Canonical rule | Status |
|---|---|---|---|
| Open shift | op `shift.open` | `SyncService::openShift` + `Authorizer` shifts rule (own shift or manager) — **local guard added this round** | IMPLEMENTED |
| Close shift | op `shift.close` | `SyncService::closeShift` + same guard — **local guard added this round** | IMPLEMENTED |
| Cashier filter (admin view) | client-side | n/a | IMPLEMENTED |

### Sales (`/sales`)
| Action | Path | Canonical rule | Status |
|---|---|---|---|
| List/detail/reprint | resource reads `sales`,`sale_items`,`payments`,`customers`,`branches` | read scope via `Authorizer::canRead` | IMPLEMENTED |
| Return / refund / void | **no action exposed** | no canonical rule exists | POLICY REQUIRED (`RETURNS_POLICY.md`) |

### Record Sale (`/record-sale`)
| Action | Path | Canonical rule | Status |
|---|---|---|---|
| Record paper sale (branch selector, customer, items, payments) | `rpc process_sale` online w/ 20 s timeout; op `sale.create` via `enqueueSaleLocal` on network failure/offline | `SaleService::process` (identical to POS) | IMPLEMENTED (added v1.0.2; not yet covered by a dedicated UI E2E — backend rule is END-TO-END-TESTED via SaleFlowTest) |
| Print receipt | `ReceiptPrint` | n/a | IMPLEMENTED |

### Credits (`/credits`)
| Action | Path | Canonical rule | Status |
|---|---|---|---|
| Record repayment | op `credit_payment.create` → `rpc record_credit_payment` | `CreditService::record` (STAFF; idempotent by payment id; floors balance at 0; updates `sales.amount_paid/balance_due/payment_status`) | END-TO-END-TESTED (parity test 3) |

### Customers (`/customers`)
| Action | Path | Canonical rule | Status |
|---|---|---|---|
| Create / edit / delete | ops `customer.create/update/delete` | `SyncService` customer ops + `Authorizer` (insert STAFF, update MANAGER, delete ADMIN) | IMPLEMENTED |

### Products (`/products`)
| Action | Path | Canonical rule | Status |
|---|---|---|---|
| Create / edit | ops `product.create/update` | `SyncService` product ops (SKU uniqueness, `_base_updated_at` conflict) | IMPLEMENTED |
| Delete | resource DELETE `products` | `Authorizer` products = MANAGER | IMPLEMENTED (online only on desktop; forwards when linked) |

### Inventory (`/inventory`)
| Action | Path | Canonical rule | Status |
|---|---|---|---|
| Stock adjustment | op `stock_movement.create` → `rpc apply_stock_movement`/`adjust_stock` | `StockService::apply` (MANAGER; negative-stock guard; signed `adjustment`) | END-TO-END-TESTED |
| Physical count | op `stock_count.create` | `StockService::applyCount` (authoritative counted qty, delta movement) | END-TO-END-TESTED |
| Movement log | resource reads | sign rules match `StockService::INBOUND` | IMPLEMENTED |

### Stores (`/stores`)
| Action | Path | Canonical rule | Status |
|---|---|---|---|
| Create store | op `store.create` (REMOTE_ONLY on desktop) | `SyncService::createStore` / `Authorizer` stores = MANAGER | IMPLEMENTED |

### Transfers (`/transfers`)
| Action | Path | Canonical rule | Status |
|---|---|---|---|
| Create draft | op `transfer.create` (REMOTE_ONLY) | `TransferService::create` | IMPLEMENTED |
| Approve / Dispatch / Receive | `rpc approve_transfer`/`dispatch_transfer`/`receive_transfer` | `TransferService` state machine draft→approved→dispatched→received; stock moves on receive for branch-linked stores | IMPLEMENTED (remote-only; gated by `useRemoteReady`) |

### Suppliers (`/suppliers`)
| Action | Path | Canonical rule | Status |
|---|---|---|---|
| Create / edit | ops `supplier.create/update` | `SyncService` supplier ops + `Authorizer` | IMPLEMENTED |
| Delete | resource DELETE `suppliers` | `Authorizer` suppliers = MANAGER | IMPLEMENTED (online only) |

### Supplier Dashboard (`/supplier-dashboard`)
Read-only: `suppliers` + `purchase_orders` per supplier; outstanding = Σ PO `total` where `payment_type=credit AND status<>cancelled`. IMPLEMENTED.

### Purchases (`/purchases`)
| Action | Path | Canonical rule | Status |
|---|---|---|---|
| New PO | op `purchase_order.create` (REMOTE_ONLY) | `PurchaseService::createOrder` | IMPLEMENTED |
| Record purchase (direct, split payments) | op `purchase.create` | `PurchaseService::process` | END-TO-END-TESTED (parity tests 4–5; remote round-trip in AUDIT.md §11) |
| Receive PO | `rpc receive_purchase_order` | `PurchaseService::receiveOrder` state machine; stock-in once | IMPLEMENTED (remote-only) |
| Cancel PO | resource PATCH `purchase_orders.status` | **raw status update — no canonical cancel rule** (PO cancel does not restock; documented) | IMPLEMENTED (see gaps) |

### Audit Logs (`/audit-logs`)
Read-only `audit_logs` (MANAGER+). IMPLEMENTED.

### Offline Queue (`/offline-queue`)
| Action | Path | Status |
|---|---|---|
| Sync now / retry / discard | `syncEngine.syncNow`, `retryOperation`, `discardOperation` (IndexedDB outbox) | IMPLEMENTED |
| Resolve conflicts (keep local / use server / retry sale / void sale) | `resolveConflict*` in `src/lib/sync-engine.ts` | IMPLEMENTED — note "void sale" here discards the queued op, it does NOT void a synced sale (returns policy still pending) |

### Distributor (`/distributor`)
| Action | Path | Canonical rule | Status |
|---|---|---|---|
| Create delivery | op `delivery.create` (REMOTE_ONLY) | `DeliveryService::create` | IMPLEMENTED |
| Assign driver/vehicle | resource PATCH `deliveries` (forwards when linked) | `Authorizer` deliveries | IMPLEMENTED |
| Dispatch / cancel | op `delivery.status` (REMOTE_ONLY) | `DeliveryService::updateStatus` state machine; `delivered` blocked online-only | IMPLEMENTED |

### Driver (`/driver`)
| Action | Path | Canonical rule | Status |
|---|---|---|---|
| Start / end trip | ops `trip.create`/`trip.close` (REMOTE_ONLY) | `TripService::open/close` (one open trip per driver) | IMPLEMENTED |
| Dispatch delivery | op `delivery.status` | `DeliveryService::updateStatus` | IMPLEMENTED |
| Complete delivery (POD + collection) | `rpc complete_delivery` | `DeliveryService::complete` + `CreditService` for `amount_collected` | IMPLEMENTED (remote-only, gated) |

### Staff (`/staff`)
| Action | Path | Canonical rule | Status |
|---|---|---|---|
| Add staff | `POST /api/v1/staff` → `StaffService::create` (localapi `staffCreate` on desktop) | ADMINS only; creates user+profile+role | IMPLEMENTED |
| Toggle role / active / branch | resource writes `user_roles`/`profiles` | `Authorizer` (admin for roles; own profile else admin) | IMPLEMENTED (online only on desktop) |

### Reports (`/reports`)
Read-only, 3 tabs (sales / inventory / credit), date-range filter on sales tab,
CSV export client-side. All figures client-aggregated from canonical rows —
see metric map. IMPLEMENTED.

### Settings (`/settings`)
| Action | Path | Canonical rule | Status |
|---|---|---|---|
| Save profile | op `profile.update` | own profile only (`Authorizer` profiles) | IMPLEMENTED |
| Add/delete branch | resource writes `branches` | `Authorizer` branches = ADMIN | IMPLEMENTED (online only) |
| Add/delete category | resource writes `product_categories` | MANAGER | IMPLEMENTED (online only) |
| Vehicles panel | resource writes `vehicles` | MANAGER | IMPLEMENTED |
| Link/unlink/sync-now/backup/restore (desktop) | localapi `/desktop/*`, `db.backup` | device-local | IMPLEMENTED |

## 3. Backend endpoint inventory (Laravel, `backend/routes/api.php`)

| Endpoint | Controller → Service | Auth | Status |
|---|---|---|---|
| `POST /auth/login` `GET /auth/me` `POST /auth/refresh` `POST /auth/logout` | `AuthController` | sanctum / throttle | END-TO-END-TESTED (AuthTest) |
| `POST /staff` | `StaffController` → `StaffService::create` | sanctum, ADMINS in service | IMPLEMENTED |
| `GET /sync/state` `GET /sync/pull` `POST /sync/push` | `SyncController` → `SyncService` | sanctum | END-TO-END-TESTED (SyncApiTest 16 tests, OfflineOpsTest 10) |
| `POST /rpc/process_sale` | `RpcController` → `SaleService::process` | sanctum, STAFF | END-TO-END-TESTED (SaleFlowTest) |
| `POST /rpc/apply_stock_movement` `adjust_stock` `transfer_stock` | → `StockService` | sanctum, MANAGER | IMPLEMENTED |
| `POST /rpc/record_credit_payment` | → `CreditService::record` | sanctum, STAFF | END-TO-END-TESTED |
| `POST /rpc/process_purchase` `create_purchase_order` `receive_purchase_order` | → `PurchaseService` | sanctum, MANAGER | END-TO-END-TESTED (PurchaseOrderFlowTest) |
| `POST /rpc/approve_transfer` `dispatch_transfer` `receive_transfer` | → `TransferService` | sanctum, MANAGER | IMPLEMENTED |
| `POST /rpc/complete_delivery` | → `DeliveryService::complete` | sanctum | END-TO-END-TESTED |
| `POST /rpc/enqueue_offline_action` | → `OfflineService::enqueue` | sanctum | IMPLEMENTED |
| `POST /rpc/has_role` | read `user_roles` | sanctum | IMPLEMENTED |
| `GET/POST/PATCH/DELETE /{resource}` ×33 tables | `ResourceController` + `Authorizer` | sanctum | END-TO-END-TESTED (ResourceApiTest, RoleAccessTest) |

localapi mirrors: auth, `/setup/*`, `/staff`, `/sync/*`, `/rpc/*`, `/{resource}`
CRUD, `/desktop/*` — see `pos-desktop/src/localapi/server.ts`.

## 4. Role model

Roles actually defined: `super_admin`, `admin`, `manager`, `cashier`,
`distributor`, `driver` (`backend/app/Support/Authorizer.php`, mirrored in
`resources.ts` and `services.ts`). Enforcement is server-side
(`Authorizer::assertWrite` / localapi `authorize`); nav/route guards are
cosmetic only — verified by `RoleAccessTest` (7 tests) and localapi resource
guards.

## 5. Not implemented / out of scope surfaces

- **Expenses module**: `expenses` + `expense_categories` tables, models, and
  resource endpoints exist, but there is **no UI page** and no `ExpenseService`.
  `DOCUMENT_9_EXPENSE_MANAGEMENT.md` is an unimplemented spec → see
  END_TO_END_GAPS (scope decision required).
- **Returns/refunds/voids**: no canonical rule, no UI → POLICY REQUIRED.
- **Aggregate/report endpoints**: none exist; all dashboards/reports aggregate
  client-side → see DASHBOARD_CANONICAL_METRICS.md.
- **M-Pesa**: `mpesa_status='stubbed'`; no payment gateway → POLICY REQUIRED.
