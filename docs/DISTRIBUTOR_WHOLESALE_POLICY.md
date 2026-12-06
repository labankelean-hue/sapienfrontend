# Distributor Wholesale Policy — Decisions

Status: **DECIDED AND IMPLEMENTED** — all seven rules below are live, enforced
server-side (`SaleService`, `ResourceController`/`SyncService`) and mirrored
in the desktop local API (`pos-desktop/src/localapi/services.ts`) and the SPA
terminal. Client-side checks are UX only; the server is authoritative.

Related: `docs/DISTRIBUTOR_POS.md`, `docs/sync/CONFLICT_POLICY.md`,
`docs/sync/ENTITY_PARITY_MATRIX.md`.

Schema additions (migration `2026_12_06_100000_add_wholesale_policy_fields`):
`products.min_order_qty` (decimal, nullable) and
`customers.is_wholesale_account` (boolean, default false). Desktop schema v4
adds the same columns to the local SQLite mirror.

Schema additions (migration `2026_12_07_100000_add_wholesale_commerce_fields`):
`products.wholesale_pack_size` (decimal, nullable),
`products.wholesale_tiers` (JSON, nullable) and
`customers.wholesale_credit_limit` (decimal, nullable). Desktop schema v5
mirrors them (`wholesale_tiers` stored as JSON text).

---

## 1. Minimum order quantities (MOQ) — DECIDED: per-line minimum

**Implemented:** `products.min_order_qty` (null/0 = no minimum). Enforced per
sale line on the wholesale channel only, in `SaleService::process()`
(`WHOLESALE_MOQ_NOT_MET`, 422) and identically in the desktop
`processSale` so offline sales fail closed with the same outcome.

- Scope decision: **per line**, not per sale total; applies to cash and
  credit wholesale sales alike; cashiers and managers alike (it is a product
  rule, not a role rule).
- Terminal UX: product cards and cart lines show `min N`; adding a product
  seeds the MOQ as the initial quantity; quantity edits below the MOQ are
  blocked with a toast; checkout re-validates every line.
- Retail channel is completely unaffected (verified by test).

**Data implications:** one nullable column; rides the existing products
sync feed and bootstrap — no protocol change.

**Acceptance tests (all passing):** below-MOQ rejected server-side and
locally with no side effects; MOQ-met sale succeeds; retail ignores MOQ;
`min_order_qty` pulls to desktop and round-trips through product ops.

## 2. Pack-size enforcement — DECIDED: opt-in wholesale pack multiple

**Implemented:** `products.wholesale_pack_size` (null/0 = no constraint).
When set, a wholesale line quantity must be a whole multiple of it — enforced
in `SaleService` (`WHOLESALE_PACK_SIZE`, 422) and mirrored in the desktop
`processSale`. The terminal snaps quantities up to the next pack multiple,
shows a `pack N` badge on product cards, and blocks checkout otherwise.

- Retail `pack_size` is deliberately **not** reused: it describes retail
  packaging (e.g. "50 ml" packs) and existing wholesale flows sell sub-pack
  quantities, so overloading it would have broken current behavior. The
  wholesale rule is a separate, opt-in product field.
- `wholesale_price`/tier prices remain **per sale unit**; the pack rule only
  constrains quantities.

**Acceptance tests (all passing):** non-multiple rejected server-side and
locally with no side effects; pack-multiple sale succeeds; retail ignores
the rule; field round-trips through sync.

## 3. Wholesale customer eligibility — DECIDED: flagged accounts required

**Implemented:** `customers.is_wholesale_account` (default false).

- A wholesale sale that names a customer requires the flag — enforced in
  `SaleService` (`CUSTOMER_NOT_WHOLESALE_ELIGIBLE`, 422) and mirrored in the
  desktop `processSale`.
- **Walk-in wholesale sales (no customer) remain allowed** for cash sales —
  this preserves the existing counter-sale workflow.
- Credit wholesale sales already require a customer, so they implicitly
  require the flag.
- The terminal's customer picker lists only flagged accounts and explains
  the filter; the Customers page has a "Wholesale account" checkbox and a
  Wholesale badge.
- Retail sales are unaffected — any customer can buy retail.

**Acceptance tests (all passing):** non-eligible customer rejected with no
stock/sale side effects; eligible customer succeeds; flag change syncs
server→desktop and is enforced on the next sale; retail unaffected.

## 4. Volume-based pricing — DECIDED: per-product quantity tiers

**Implemented:** `products.wholesale_tiers` — a JSON array of
`{"min_qty": N, "unit_price": P}` entries managed on the Pricing page
(per-product tier editor; validated for positive qty, non-negative price,
unique thresholds). For each wholesale line, `SaleService::wholesaleUnitPrice()`
selects the tier with the highest `min_qty` the line quantity meets; below
all tiers the flat `wholesale_price` applies, then the `selling_price`
fallback (unchanged legacy behavior). The same computation is mirrored in
the desktop `processSale`, and the client-sent `unit_price` must still match
the server-computed price (`WHOLESALE_PRICE_MISMATCH`).

- `sale_items.price_tier` remains the channel label `'wholesale'`; the
  applied price itself is preserved in the `unit_price` snapshot, and the
  tier is deterministic from quantity + the product's tier table.
- Tiers ride the existing products sync feed (JSON column serializes through
  `sync_changes` automatically); the desktop stores them as JSON text.
- The terminal shows tier prices on product cards, reprices cart lines when
  quantities cross a threshold, and blocks checkout on any mismatch.

**Acceptance tests (all passing):** tier boundaries select the correct
price; wrong price for the quantity rejected; tier price snapshotted on
the sale line; field pulls to desktop and round-trips through product ops.

## 5. Wholesale credit terms — DECIDED: dedicated credit limit

**Implemented:** `customers.wholesale_credit_limit` (decimal, nullable),
editable on the Customers page for wholesale accounts.

- For wholesale **credit** sales, the effective ceiling is
  `wholesale_credit_limit` when set, otherwise the shared `credit_limit`
  (previous behavior). Exceeding it is rejected with
  `WHOLESALE_CREDIT_LIMIT_EXCEEDED` (422) in `SaleService` and mirrored in
  the desktop — checked as `current_balance + new balance_due > limit`.
- A null/zero limit means no ceiling (unchanged legacy behavior).
- Retail credit sales are never subject to the wholesale rule.
- Balances still flow through the canonical `customers.current_balance` /
  `credit_payments` ledger — the dedicated limit only changes the ceiling,
  not the accounting.

**Acceptance tests (all passing):** dedicated limit overrides a larger
shared limit; shared limit applies when no dedicated value is set; unlimited
when neither is set; retail credit unaffected; enforcement identical
server-side and offline.

## 6. Wholesale tax treatment — DECIDED: untaxed

**Implemented:** wholesale sales are untaxed. `_tax`/`tax` must be `0` on the
wholesale channel — enforced in `SaleService`
(`WHOLESALE_TAX_NOT_ALLOWED`, 422) and mirrored in the desktop. The terminal
always sends `_tax: 0` for wholesale. Retail tax handling is unchanged.

If wholesale ever becomes taxable, tax must be computed server-side from a
rate — the client can never be trusted to declare it (reserved hook, not
built).

**Acceptance tests (all passing):** `_tax > 0` rejected locally and
server-side; untaxed wholesale sale totals reconcile.

## 7. Mandatory price-change reasons — DECIDED: optional reason passthrough

**Implemented:** optional, not mandatory.

- `reason` (or `_reason`) on product/customer write payloads is extracted
  before column whitelisting and persisted to the existing
  `audit_logs.reason` column via `AuditLogger` — in both
  `ResourceController` (REST) and `SyncService` (sync ops).
- The Pricing page has an optional "Change reason" field applied to
  single-row saves and bulk updates.
- Because it is optional, existing integrations that do not send a reason
  keep working; audit entries still record actor, timestamp and
  before/after values regardless.

**Data implications:** none — `audit_logs.reason` already existed.

**Acceptance tests (all passing):** PATCH with `reason` produces an
`audit_logs` row containing the reason, actor and new values (verified
server-side in `WholesaleChannelTest` and end-to-end in `e2e-sync.js`).

---

## Cross-cutting notes

- Every rule is enforced server-side; client checks are UX only. Offline
  sales that violate a rule are rejected locally with the same error code
  the server would return, so they never reach the outbox.
- Rules preserve idempotency (`sync_operations` op_id ledger) and the
  wholesale price-snapshot guarantee; no second sync queue was introduced.
- Historical sales are untouched — all rules apply at sale-creation time
  only.
