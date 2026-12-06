# Lovable Handoff — Sapien Agro Suite Frontend

Self-contained handoff package. Clone this repository into Lovable and transform
the **presentation only**. Everything else — API paths, types, auth, permissions,
business logic, offline behavior — must be preserved exactly.

---

## 1. API contract

`docs/api/openapi.yaml` — OpenAPI 3.0.3, generated from the actual Laravel
routes (`backend/routes/api.php`), controllers, services, and validators.

Coverage:

- `POST /api/v1/auth/login`, `GET /auth/me`, `POST /auth/refresh`, `POST /auth/logout`
- `POST /api/v1/staff` (staff create; view/edit/activate/deactivate/password
  reset/delete go through the generic resource endpoints on `profiles`,
  `user_roles`)
- `POST /api/v1/rpc/{fn}` — all 14 canonical functions:
  `process_sale`, `apply_stock_movement`, `record_credit_payment`,
  `process_purchase`, `create_purchase_order`, `receive_purchase_order`,
  `approve_transfer`, `dispatch_transfer`, `receive_transfer`,
  `complete_delivery`, `enqueue_offline_action`, `has_role`, `adjust_stock`,
  `transfer_stock`
- Payments: `GET /payments/checkout-methods`, `POST /payments/config`,
  `POST /payments/stk/initiate`, `GET /payments/stk/{checkoutRequestId}`,
  `GET /payments/stats`, `GET /payments/reconcile`, `POST /payments/reverse`,
  and the unauthenticated provider callback `POST /payments/mpesa/callback`
- Offline sync: `POST /sync/device`, `GET /sync/state`, `GET /sync/pull`,
  `POST /sync/push`, `GET /sync/bootstrap`, `GET /sync/bootstrap/{table}`
- Generic resources `GET|POST|PATCH|DELETE /api/v1/{resource}` for all 32
  exposed tables (PostgREST-parity `select`/`eq[...]`/`order`/`limit`/`offset`
  semantics) — see the Resources section of the spec
- Lovable data bridge: `/api/bridge/v1/{manifest,exports/{table},batches/...}`

Error envelope: `{"message": string, "code": string, "errors"?: {...}}`.
All success responses are wrapped in `{"data": ...}`.

### Contract drift checks

The authoritative source is the Laravel backend. The frontend client
(`src/integrations/api/client.ts`) implements exactly this contract — do not
add endpoints or fields that are not in `openapi.yaml` or in
`backend/app/Support/TableRegistry.php` (table/column whitelist).

## 2. API base URL and authentication

- Base URL env var: **`VITE_API_URL`** — must include the `/api/v1` suffix.
  Example: `VITE_API_URL=http://127.0.0.1:8000/api/v1`
- Server-side functions use `API_URL` (falls back to `VITE_API_URL`).
- Auth: `POST {VITE_API_URL}/auth/login` with `{email, password}` returns
  `{data: {access_token, token_type: "bearer", expires_at, user, profile, roles}}`.
  The client stores the session in `localStorage` under `sapien.api.session`
  and sends `Authorization: Bearer <token>` on every request.
- Token TTL is 30 days; the client auto-refreshes via `POST /auth/refresh`
  (single-flight — do not call it concurrently).
- Roles gate UI and API: `super_admin`, `admin`, `manager`, `cashier`,
  `distributor`, `driver`. Manager+ = manager/admin/super_admin.
- There is **no** `/api/v1/setup/admin` endpoint on the Laravel backend.
  First-run admin is created by the seeder (see §3). The client's
  `setupAdmin` helper targets a legacy path and will 404 — do not rely on it.

## 3. Local Laravel API — startup

The Laravel backend is **not in this repository**. It lives in the sibling
`backend/` directory of the development monorepo
(`sapien-agro-suite/backend`). Canonical repo: the existing Sapien Laravel API
repository.

```bash
cd backend
composer install
cp .env.example .env          # then set APP_KEY etc.
php artisan key:generate
php artisan migrate           # sqlite by default (database/database.sqlite)
SEED_ADMIN_EMAIL=admin@sapien.local \
SEED_ADMIN_PASSWORD='choose-a-local-password' \
  php artisan db:seed
php artisan serve --host=127.0.0.1 --port=8000
```

- Host/port: **`http://127.0.0.1:8000`**, API under **`/api/v1`**.
- CORS is env-driven (`config/cors.php`): defaults allow
  `http://localhost:5173`, `:3000`, `:8080` and the patterns
  `https://*.lovable.app`, `https://*.lovableproject.com`. Override with
  `CORS_ALLOWED_ORIGINS` / `CORS_ALLOWED_ORIGIN_PATTERNS` in `backend/.env`.
- Demo data: `db:seed` creates a branch, categories, suppliers, ~18 products
  with stock, customers, one store, one vehicle, and the admin user above.
- M-Pesa: STK Push requires `MPESA_CONSUMER_KEY/SECRET/SHORTCODE/PASSKEY/
  CALLBACK_URL/ENV` in `backend/.env`. Without them,
  `POST /payments/stk/initiate` returns `MPESA_NOT_CONFIGURED` (honest failure —
  keep it that way).

## 4. Screen/route inventory → API operations

| Screen (`src/pages/`) | Primary API usage |
|---|---|
| `Auth.tsx` | `POST /auth/login`, `POST /setup/admin` (legacy/unsupported) |
| `Dashboard.tsx`, `Reports.tsx` | `GET` on `sales`, `products`, `payments`; `GET /payments/stats`, `GET /payments/reconcile` |
| `POS.tsx`, `RecordSale.tsx` | `GET` `products`/`product_stock`/`customers`/`branches`/`shifts`/`payment_configs`; `POST /rpc/process_sale`; `POST /payments/stk/initiate` + `GET /payments/stk/{id}`; `GET /payments/checkout-methods` |
| `Sales.tsx` | `GET` `sales` (embeds `items`, `payments`, `customer`, `branch`) |
| `Credits.tsx` | `GET`/`POST` `customers`, `credit_payments`, `sales`; `POST /rpc/record_credit_payment` |
| `Customers.tsx` | `GET`/`POST`/`PATCH`/`DELETE` `customers` |
| `Products.tsx`, `Inventory.tsx` | `products`, `product_categories`, `product_stock`, `stock_movements`; `POST /rpc/apply_stock_movement`, `adjust_stock`, `transfer_stock` |
| `Purchases.tsx` | `suppliers`, `purchase_orders`, `purchases`, `purchase_items`, `purchase_payments`; `POST /rpc/process_purchase`, `create_purchase_order`, `receive_purchase_order` |
| `Suppliers.tsx`, `SupplierDashboard.tsx` | `suppliers`, `purchases`, `purchase_orders` |
| `Stores.tsx`, `Transfers.tsx` | `stores`, `transfers`, `transfer_items`, `product_stock`; `POST /rpc/approve_transfer`, `dispatch_transfer`, `receive_transfer` |
| `Shifts.tsx` | `shifts`, `sales`, `payments` |
| `Staff.tsx` | `profiles`, `user_roles`; `POST /staff` |
| `Settings.tsx` | `branches`, `payment_configs`, `profiles`; `POST /payments/config` |
| `AuditLogs.tsx` | `GET` `audit_logs` (admin+) |
| `OfflineQueue.tsx`, `BridgeSyncStatus.tsx` | `offline_queue`, `GET /sync/state`; bridge status env vars |
| `Driver.tsx`, `distributor/*` | `deliveries`, `trips`, `vehicles`, `sales`; `POST /rpc/complete_delivery`, `has_role` |
| `Download.tsx` | static `/downloads` (Electron installers) |

Route tree is generated — see `src/routeTree.gen.ts` and `src/app/App.tsx`.

## 5. UI transformation brief

Transform **visual presentation only**: layout, components, styling, copy,
icons, responsive behavior, loading/empty/error state visuals. Do **not**
change:

- API client (`src/integrations/api/client.ts`), `apiCall`, `supabase.from/rpc`
  call shapes, query keys, or mutation payloads
- Route paths and route guards (`src/lib/ProtectedRoute.tsx`, role checks)
- Auth flow, token storage key (`sapien.api.session`), refresh logic
- Offline sync engine (`src/lib/sync-engine.ts`, `offline-db.ts`,
  `offline-actions.ts`), outbox semantics, `_op_id` idempotency
- Financial rules: tender resolution, STK confirm-before-count, wholesale
  price/MOQ/pack enforcement, credit limits — all enforced server-side; the UI
  must keep surfacing server errors, not pre-judging them
- Print pipeline (`src/lib/print.ts`, `ReceiptPrint.tsx`, `InvoicePrint.tsx`,
  `/desktop/*` local-API endpoints served by the Electron shell)

## 6. Data / state-flow notes

- **Checkout**: cart → `POST /rpc/process_sale` with `_items`, `_payments[]`
  (split tender supported), `_branch_id`, `_shift_id`, `_sale_type`,
  `_channel` (retail|wholesale), `_discount`, `_tax`. Server computes totals;
  client must not invent totals. Wholesale: server-authoritative prices, tax=0.
- **STK Push**: `POST /payments/stk/initiate` → poll
  `GET /payments/stk/{checkout_request_id}` until `success|failed|cancelled`.
  Only `success` + amount match may be attached to a sale as
  `method: "mpesa_stk"` + `checkout_request_id`. Pending/failed never counts
  as money. The provider callback `POST /payments/mpesa/callback` is
  unauthenticated and idempotent.
- **Till/Paybill**: manual-confirmation channels. Enabled/configured via
  `payment_configs` (manager+). A sale tender of `mpesa_till`/`mpesa_paybill`
  requires a non-empty `reference` (transaction id). Reconciliation:
  `GET /payments/reconcile`.
- **Invoices**: canonical `invoices` table exposed via resource API; printed
  via `InvoicePrint.tsx` / `ReceiptPrint.tsx`.
- **Printing**: browser print for web; `/api/v1/desktop/print-*` endpoints are
  served by the **Electron local API** (`pos-desktop/src/localapi/server.ts`),
  not Laravel — they only exist inside the desktop shell.
- **Staff**: create via `POST /staff`; profile/role edits via `profiles` /
  `user_roles` resources; `is_active` toggles activation; deletes are
  role-guarded and audited.
- **Offline**: `sync/bootstrap` → `sync/bootstrap/{table}` pages → live
  `sync/pull?cursor=`; writes go to IndexedDB outbox (`offline-db.ts`) and are
  pushed via `sync/push` (max 100 ops) or `rpc/process_sale` with `_op_id`.
  Outcomes: `accepted | duplicate | conflict | rejected | retryable` —
  `retryable`/`conflict` must stay pending; `duplicate` is success.
- **Desktop mode**: when `window.sapienDesktop` exists, the renderer is served
  by the embedded local API and calls are same-origin — keep that branch in
  `client.ts` untouched.

## 7. Environment variables

See `.env.example` — placeholders only, no secrets. Minimum for API mode:

```
VITE_API_URL=http://127.0.0.1:8000/api/v1
```

## 8. Verification

```bash
npm install
npm run lint
npm run test        # vitest — includes offline/sync/pricing unit tests
npm run build       # vite build (TanStack Start + PWA)
npm run dev         # then open http://localhost:5173 and log in
```

Backend checks (in `backend/`):

```bash
php artisan test    # PHPUnit suite
php artisan route:list --path=api/v1
```

Live verification already performed on 2026-12-06 (see §9 results).

## 9. Lovable instructions — READ CAREFULLY

1. Clone **this repository** (the frontend). The Laravel backend is separate;
   you do not need it to transform UI, but you DO need a reachable API for a
   live preview (see connectivity note below).
2. Task: **transform presentation only** — visual design, layout, components,
   styling, responsive behavior, empty/loading/error visuals. Preserve all
   behavior listed in §5 verbatim.
3. Keep `VITE_API_URL` configurable via environment; never hardcode a token,
   never embed secrets, never mock API responses.
4. Keep all routes, guards, permission checks, offline sync, idempotency, and
   financial flows intact.

### ⚠️ API connectivity for Lovable preview

Lovable's cloud preview **cannot reach `http://127.0.0.1:8000`** on a
developer's machine. Verified: the API binds to localhost only and is not
exposed. To give Lovable live API access you must either:

- Run an approved tunnel (e.g. `cloudflared tunnel --url http://127.0.0.1:8000`
  or ngrok) and set `VITE_API_URL=https://<tunnel>/api/v1`, adding the tunnel
  origin to `CORS_ALLOWED_ORIGINS` in `backend/.env`; **or**
- Deploy the Laravel API to a staging host and point `VITE_API_URL` at it —
  **never** production.

Do not claim localhost is reachable from Lovable's environment. Do not expose
the API publicly without explicit authorization.

### Verified results (2026-12-06, local)

- `php artisan serve --host=127.0.0.1 --port=8000` → API live.
- `POST /api/v1/auth/login` (seeded admin) → 200 + bearer token.
- `GET /api/v1/products?limit=2` with token → 200 seeded rows.
- CORS preflight `OPTIONS /api/v1/products` from `Origin: http://localhost:5173`
  → `Access-Control-Allow-Origin: http://localhost:5173`.
- CORS preflight from `Origin: https://abc123.lovable.app` →
  `Access-Control-Allow-Origin: https://abc123.lovable.app` (pattern match).
- Migrations: all pending migrations applied; `db:seed` completed with demo data.
