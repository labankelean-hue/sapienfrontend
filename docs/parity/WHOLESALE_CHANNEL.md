# Wholesale / Distributor Channel — Implementation Notes

## What was built

A distinct **wholesale** sale channel layered on the existing canonical sale
pipeline (`process_sale` RPC / `sale.create` sync op → `SaleService` /
localapi `processSale`). No parallel sales system was created.

### Schema (Laravel migration `2026_12_05_000000_add_wholesale_channel`)

| Column | Table | Notes |
|---|---|---|
| `wholesale_price` | `products` | nullable decimal; `NULL` → wholesale falls back to `selling_price` |
| `channel` | `sales` | `'retail'` (default) or `'wholesale'`; indexed |
| `price_tier` | `sale_items` | `'retail'`/`'wholesale'` per line; `unit_price` already recorded the price used |

Existing rows default to `retail` — nothing is repriced or reclassified.

### Pricing rules (server-authoritative)

- `SaleService::process` accepts `_channel`/`channel` (`retail` default).
- For `channel=wholesale`, every item's `unit_price` must equal
  `products.wholesale_price ?? products.selling_price` (±0.005), else
  `422 WHOLESALE_PRICE_MISMATCH` — **before** any sale/stock/payment write.
- The same check runs in the desktop localapi (`processSale`) so offline
  devices reject bad prices before queueing, and the remote re-validates on
  push (defense in depth).
- `sale_type` (cash/credit) is unchanged — channel and payment terms are
  orthogonal.

### Authorization

- Selling wholesale: `Authorizer::STAFF` (cashier, manager, admin,
  super_admin) — same gate as any sale.
- Setting `products.wholesale_price`: product writes already require
  `MANAGERS` via `assertWrite` (REST PATCH, `product.create`/`product.update`
  sync ops, desktop localapi). Cashiers cannot change prices or edit the
  field; the terminal also locks line-price editing on the wholesale channel.
- Channel itself is not a privilege escalation: choosing wholesale can only
  ever produce the configured wholesale price, which the server enforces.

### Frontend

- `src/lib/pricing.ts` — `effectivePrice()` / `hasWholesalePrice()`.
- POS terminal: Retail/Wholesale segmented toggle; product cards show the
  applicable price (wholesale shown with retail struck through when different);
  cart lines reprice on channel switch; wholesale line prices are locked;
  checkout modal shows a WHOLESALE badge; `_channel` sent in payload; receipt
  prints `Channel: WHOLESALE`.
- Record Sale (admin backfill): same channel selector and price locking.
- Products page: Wholesale price field (manager-gated page already) + column.
- Sales list/detail: WSL badge; Reports sales tab: Channel column, CSV
  `Channel` field, retail/wholesale revenue split line.
- Pending (unsynced) sales carry `channel` through `getPendingSales`.

### Offline / sync

- Web outbox payload `_channel` → `/sync/push` → `SyncService` →
  `SaleService` — idempotency (`_op_id`/`sync_operations`) unchanged.
- Desktop: `remote_outbox` carries `_channel`; local SQLite gained
  `products.wholesale_price`, `sales.channel`, `sale_items.price_tier`
  (schema migration v2); pull is column-generic so remote rows flow through.
- `cleanProduct` (sync) and localapi product pick-lists include
  `wholesale_price`.

## POLICY REQUIRED (explicitly not implemented)

- Quantity-break / volume-tier pricing.
- Per-customer or per-distributor price lists.
- Customer eligibility rules for the wholesale channel (any staff may sell
  wholesale today).
- Wholesale-specific tax treatment (tax stays client-supplied, default 0).
- Wholesale credit terms distinct from normal credit sales.
- Exceptional/negotiated wholesale prices — currently rejected; needs an
  authorized override policy if required.

## Verification

- `backend php artisan test` — 70/70 (8 new `WholesaleChannelTest` cases:
  channel/tier/price persistence, mismatch rejection with zero side effects,
  fallback price, invalid channel, retail default, cashier wholesale +
  idempotent replay, cashier denied product price write, manager allowed).
- `pos-desktop npm test` — 18/18 (4 new wholesale parity cases).
- `vitest` — 53/53; `tsc --noEmit` clean (root + pos-desktop).

## Deployment status

**Deployed 2026-12-05:**
- Production migration applied via one-shot `run-migrate.php` (since deleted);
  columns verified (`products.wholesale_price`, `sales.channel`,
  `sale_items.price_tier` all `ok`).
- `SaleService.php` + `SyncService.php` uploaded to `/sapien-api/app/Services/`.
- SPA bundle `index-Bjb9XoA3.js` deployed and verified serving over HTTPS.
- Desktop installer `SapienPOS-Setup-1.0.3-x64.exe` (132,609,145 B,
  SHA-256 `ec98acc354d2…aeb5`) uploaded to `/downloads/` with manifest +
  SHA256SUMS; asar-verified to contain wholesale code; schema migration v2
  runs on first launch of existing installs.

Note: HTTPS listener remains intermittently congested (host-side); files
verified via WebDAV + partial HTTPS fetches.
