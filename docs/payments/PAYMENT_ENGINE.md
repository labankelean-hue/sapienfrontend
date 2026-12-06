# Canonical Payment Engine — M-Pesa Till / Paybill / STK Push / Cash

Single source of truth for every shilling received: the `payments` ledger,
written inside the sale transaction by `PaymentService::resolveTender`
(backend) and its mirror in `pos-desktop/src/localapi/services.ts`.

## Money-received invariant

Only `payments.status = 'confirmed'` rows count as received money.
`pending`, `failed`, `cancelled`, `reversed` never do — shift drawer totals,
payment statistics and reconciliation all filter on `status='confirmed'`.

| Method | Confirmation | Status set by |
|---|---|---|
| `cash`, `card`, `bank_transfer`, `credit`, `other`, `cheque`, `bank_deposit` | manual | sale transaction |
| `mpesa_till`, `mpesa_paybill` | manual (cashier attests handset txn + enters reference) | sale transaction |
| `mpesa_stk` | provider (Daraja callback / status query, amount-verified) | callback → `stk_requests` → consumed by sale |
| `mpesa` (legacy) | ambiguous — `confirmed` only if `mpesa_status` is `confirmed`/`success`, else `pending` | sale transaction |

## Configuration (`payment_configs`)

One row per `(scope_key, method)`; `scope_key='default'` or a branch uuid
(branch row overrides default). Methods: `cash`, `mpesa_till`,
`mpesa_paybill`, `mpesa_stk`.

- `mpesa_till`/`mpesa_paybill`/`mpesa_stk` are **config-required**: no enabled
  row with a `destination_account` → checkout rejects the method
  (`PAYMENT_METHOD_NOT_CONFIGURED` / `PAYMENT_METHOD_DISABLED` /
  `PAYMENT_DESTINATION_MISSING`). Never a silent default route.
- `mode='provider'` is only valid for `mpesa_stk`. Till/Paybill are
  manual-confirmation channels — there is no verified provider API for
  confirming them, so the cashier-supplied transaction reference is recorded
  as `confirmation='manual'` with `confirmed_by`/`confirmed_at` audit fields.
- STK credentials live exclusively in env (`MPESA_CONSUMER_KEY`,
  `MPESA_CONSUMER_SECRET`, `MPESA_SHORTCODE`, `MPESA_PASSKEY`,
  `MPESA_CALLBACK_URL`, `MPESA_ENV`) — never in DB, API responses, or the
  desktop bundle. `GET /payments/checkout-methods` returns public identifiers
  only.

Writes: `POST /api/v1/payments/config` (manager+) →
`PaymentConfigService::save` validates and upserts. The `payment_configs`
table syncs to desktops (BOOTSTRAP_ORDER + change feed) so offline checkout
enforces identical rules; desktop generic writes are manager-only.

## Checkout flow

- **Cash / manual channels**: work fully offline. Till/Paybill require the
  handset transaction reference (`PAYMENT_REFERENCE_REQUIRED` otherwise).
- **STK Push**: `POST /payments/stk/initiate` → pending `stk_requests` row →
  POS polls `GET /payments/stk/{checkoutRequestId}` (provider query, never
  re-charges) until `success`/`failed`/`cancelled`/timeout (~90 s). Only a
  `success` row may be attached as `checkout_request_id` on the sale payment.
  Offline carts containing STK lines are rejected up front.
- **Sale commit**: `SaleService::process` resolves every tender inside the
  sale transaction — config checks, STK consume (`status='success'`,
  amount match ±0.004, `consumed_payment_id` set once), idempotency key
  (`{op_id}:p{n}` unless supplied; `payments.idempotency_key` UNIQUE).
  The whole sale rolls back if any tender is invalid.

## STK callback

`POST /api/v1/payments/mpesa/callback` (unauthenticated, throttled). Finds the
request by `CheckoutRequestID`; only a `pending` row can transition
(atomic `UPDATE ... WHERE status='pending'`), so duplicate/out-of-order
callbacks are no-ops. `ResultCode=0` requires the callback `Amount` to match
the requested amount — mismatch marks the request `failed`
(`AMOUNT_MISMATCH`). `ResultCode=1032` → `cancelled`, other non-zero →
`failed`. Unknown checkout ids are acknowledged without leaking.

## Reversals

`POST /api/v1/payments/reverse` (manager+, audited via `audit_logs`).
Original row is never deleted or overwritten: it is marked `reversed`
(only when fully refunded) and a negative-amount `method='refund'` row with
`reversal_of=<payment id>` is inserted — stats net correctly via SUM.
Partial refunds keep the original `confirmed`. Refund ≤ eligible paid
amount (`REFUND_EXCEEDS_PAID`); already-reversed payments rejected.
Provider-side M-Pesa reversals arrive as callbacks and follow the same
idempotent transition rules.

## Statistics & reconciliation

- `GET /api/v1/payments/stats?from&to&branch_id&cashier_id` (manager+) —
  grouped by method/status/provider/destination/confirmation from canonical
  rows only.
- `GET /api/v1/payments/reconcile` (manager+) — Till/Paybill/legacy M-Pesa
  confirmed payments with references, destinations, confirmer, timestamps.
  This is a *listing for manual matching* — no bank feeds, no fabricated
  statement entries.
- Reports → "Payments" tab renders both (online only; 403 shown to
  non-managers).

## Offline / sync

`payment_configs` + `stk_requests` are in `BOOTSTRAP_ORDER` and the change
feed; `payments` new columns ride the existing change feed. Offline cash and
manual Till/Paybill queue through `remote_outbox` with stable op ids —
replay cannot double-post (`sync_operations` ledger + `idempotency_key`
UNIQUE). `stk_requests` generic writes are denied on both engines (written
only by the payment service / provider callback).

## Provider honesty

STK Push is implemented against the documented Safaricom Daraja API
(`MpesaService`, `src/lib/mpesa.functions.ts` for the legacy path). **Live
verification requires real merchant credentials + a publicly reachable
`MPESA_CALLBACK_URL`** — neither exists in this environment, so end-to-end
Daraja confirmation is test-covered via `Http::fake`-style callback payloads
and unit tests, not a real transaction. Till/Paybill "provider mode" does
not exist — they are manual-confirmation channels by design.
