# Distributor / Wholesale POS

A separate terminal and workspace for bulk sales at wholesale prices. It is
**not** a mode inside the retail POS — it has its own routes, navigation entry,
layout, and identity (`Wholesale` badge, amber accent alongside the Sapien
design system).

## Routes

| Route | Page | Roles |
|---|---|---|
| `/distributor-pos` | → `/distributor-pos/terminal` | admin, super_admin, manager, cashier |
| `/distributor-pos/terminal` | Wholesale POS terminal | same |
| `/distributor-pos/dashboard` | Wholesale metrics | admin, super_admin, manager |
| `/distributor-pos/sales` | Wholesale sales history + receipt detail | admin, super_admin, manager |
| `/distributor-pos/pricing` | Wholesale price management + bulk update | admin, super_admin, manager |
| `/distributor-pos/reports` | Wholesale reports | admin, super_admin, manager |
| `/distributor-pos/settings` | Access rules + setup status | admin, super_admin |

The pre-existing `/distributor` page (delivery logistics) is unchanged and is
now labelled **Delivery Hub** in navigation to disambiguate it from the
wholesale workspace. The retail POS (`/pos`, labelled **Retail POS**) is
unchanged; it retains its pre-existing retail/wholesale channel selector.

## Pricing rules

- `products.wholesale_price` is the distributor price. The terminal refuses to
  add products without one — it never falls back to retail price.
- Wholesale unit prices are **server-authoritative**: `SaleService` rejects any
  client-supplied price that differs from `wholesale_price` (falling back to
  `selling_price` only when no wholesale price exists — documented POLICY).
  The desktop local API applies the same check before committing offline.
- Sales are classified by `sales.channel = 'wholesale'` and
  `sale_items.price_tier = 'wholesale'`; unit prices are snapshotted at sale
  time and never repriced later.
- Price edits go through `product.update` ops → canonical `ResourceController`
  → `AuditLogger`, so every change records actor, timestamp and before/after
  values (visible in Audit Logs).

## Offline behaviour

- Wholesale sales use the same `sale.create` outbox op, shift, stock,
  payment, receipt and sync pipeline as retail — no second queue.
- If the server-side wholesale price changed while offline, the push is
  rejected with `WHOLESALE_PRICE_MISMATCH` and recorded as a sync conflict —
  never silently repriced.
- Dashboard/sales/reports read canonical `sales` rows (`channel='wholesale'`)
  with the same local-DB fallback as other pages; queued sales are shown as
  "pending sync".

## Wholesale business rules (decided — see `docs/DISTRIBUTOR_WHOLESALE_POLICY.md`)

- **MOQ**: `products.min_order_qty` enforced per sale line, server + desktop.
- **Pack size**: `products.wholesale_pack_size` (opt-in) — wholesale
  quantities must be whole multiples when set.
- **Eligibility**: wholesale sales with a customer require
  `customers.is_wholesale_account`; walk-in sales remain allowed.
- **Volume tiers**: `products.wholesale_tiers` — highest `min_qty` tier met
  by the line quantity supplies the unit price; flat `wholesale_price` is
  the fallback.
- **Credit**: `customers.wholesale_credit_limit` overrides the shared
  `credit_limit` for wholesale credit sales; blank falls back to shared.
- **Tax**: wholesale is untaxed — `_tax` must be 0 (server-enforced).
- **Reasons**: optional `reason` on price updates → `audit_logs.reason`.
