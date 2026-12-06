# Entity Parity Matrix — Online ↔ Desktop

Legend: S2D = server→desktop, D2S = desktop→server, B = bidirectional,
— = not synced, n/a = server-only.

| Entity (table) | Direction | Desktop write path | Server write path | Mutable? | Conflict policy | Notes |
|---|---|---|---|---|---|---|
| branches | B | resource REST + pull | resource REST + feed | yes | remote wins on pull; local edits push raw | natural key `name` |
| product_categories | B | resource REST + pull | resource REST + feed | yes | same | natural key `name` |
| suppliers | B | `supplier.create/update` op + resource | SyncService + feed | yes | `_base_updated_at` → conflict | natural key `code` |
| products | B | `product.create/update` op + resource | SyncService + feed | yes | `_base_updated_at` → conflict | natural key `sku` |
| product_stock | B (derived) | local stock engine + feed | StockService + feed | derived | server recomputes on push | qty is derived; never hand-edited |
| stock_movements | B | `stock_movement.create`, `stock_count.create` ops | StockService (idempotent by movement id) | immutable event | idempotent replay | ledger |
| purchase_orders | B | `purchase_order.create` op (remote-only locally → forwarded) | PurchaseService::createOrder | yes (status flow) | server authoritative | |
| purchase_order_items | S2D | pull only | via purchase service | child rows | — | FK → purchase_orders, products |
| purchases | B | `purchase.create` op | PurchaseService::process | immutable receipt | idempotent | |
| purchase_items | S2D | pull only | via purchase service | child rows | — | FK → purchases |
| purchase_payments | B | via purchase.create payload / resource | PurchaseService | immutable | — | |
| customers | B | `customer.create/update/delete` ops | SyncService | yes | `_base_updated_at` → conflict; delete = tombstone | no natural key — `phone` is not unique server-side (duplicate-phone rows were wrongly merged before fix) |
| shifts | B | `shift.open/close` ops | SyncService | yes (open→closed) | server row wins on pull | cashier_id user-FK (D1) |
| sales | B | `sale.create` op (local tx + outbox atomic) | SaleService::process | immutable event | idempotent by op_id; insufficient stock → conflict | ledger; receipt_no unique |
| sale_items | S2D + via sale.create | pull + embedded in op | via SaleService | immutable | — | FK → sales, products |
| payments | S2D + via ops | pull + embedded | via services | immutable | — | FK → sales |
| credit_payments | B | `credit_payment.create` op / `record_credit_payment` rpc | CreditService::record | immutable | idempotent | |
| vehicles | B | resource REST | resource REST + feed | yes | — | natural key `plate_no` |
| deliveries | B | `delivery.*` remote-only ops → forwarded | DeliveryService | yes (status) | server authoritative | |
| trips | B | `trip.create/close` remote-only ops | TripService | yes | — | driver_id user-FK (D1) |
| stores | B | `store.create` op + resource | SyncService + feed | yes | — | natural key `code` |
| transfers | B | `transfer.create` remote-only op | TransferService | yes (status flow) | server authoritative | |
| transfer_items | S2D | pull only | via transfer service | child rows | — | |
| expense_categories | B | resource REST | resource REST + feed | yes | — | |
| expenses | B | resource REST (local) → forwarded | resource REST + feed | approval workflow | **POLICY REQUIRED**: approval_status mutated server-side; pull overwrite could clobber local pending edits |
| audit_logs | — (server-only) | local device audit only | system-managed, write denied | append-only | n/a | intentionally excluded from pull (sensitive) |
| offline_queue | — | local enqueue_offline_action rpc | OfflineService | pending actions | n/a | excluded from pull |
| users / profiles / user_roles | — | device-local auth | server auth | n/a | n/a | **cannot sync** — separate identity domains (D1) |
| api_tokens, app_config, sync_*, remote_outbox, id_map, schema_meta | — | local system tables | server system tables | n/a | n/a | never synced |

## History & retention

- `sync_changes` is the full change history; no retention yet (D9).
- Bootstrap (being added) provides full authorized snapshot per table;
  required operational history = all rows in synced tables (no date cutoff).
- audit_logs: server-side history retained server-side only.
