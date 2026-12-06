# Decision required — Sales returns, refunds, and voids (gap G8)

## Finding

No canonical implementation exists anywhere in the codebase:

- `backend/app/Services/SaleService.php` — only `process()` (create sale). No
  return, refund, or void method.
- `RpcController` match arms — no `return_sale` / `void_sale` / `refund_sale`.
- `SyncService` op types — no sale reversal op.
- `sales`/`sale_items`/`payments` migrations — no return quantities, refund
  amounts, or reversal links.
- `src/pages/Sales.tsx` — `payment_status` union includes `"void"` but it is a
  display-only status; no action sets it and nothing reverses stock/payments.
- `StockService::INBOUND` includes `return` and `customer_return` movement
  types, so the *stock* side has vocabulary for returns, but no service emits
  them for sales.

Per the parity spec, returns/refunds/voids must stay **unavailable** until this
policy is approved — implementing them now would invent accounting rules.

## Decisions needed

1. **Roles** — which roles may return / refund / void?
   Proposal: `manager`, `admin`, `super_admin` for voids and refunds;
   `cashier` may initiate returns pending manager approval (matches the
   `approval_status` pattern already used for stock movements).

2. **Partial vs full returns** — are line-level partial quantities allowed,
   or only whole-sale returns?

3. **Reason & approval** — is a reason mandatory? Does every return require
   approval, or only above a value threshold / for credit sales?

4. **Stock disposition** — do returned goods go back to sellable stock
   (`customer_return`/`return` inbound movement), or to a damaged/quarantine
   state? What if the original branch stock is now negative or the product was
   consumed/transferred?

5. **Money reversal** — for each original payment method:
   - cash: cash out of the drawer (which shift? original or current?)
   - mpesa/card/bank: reversal vs store credit vs manual refund record
   - credit sales: reduce `customers.current_balance` and
     `sales.balance_due`/`payment_status` — mirror `CreditService::record`
     semantics or a new reversal rule?
   - split payments: proportional or user-allocated reversal?

6. **Records affected** — new `sales_returns`/`return_items` tables vs
   negative-quantity `sale_items` vs status-only flag; effect on
   `sales.total`/`subtotal`, shift totals (`total_sales`, `total_cash`, …),
   customer statements, profit reports (reverse COGS at original cost?),
   audit log, and receipt reprint.

7. **Time limits & settled sales** — can a return be made days later? What
   about sales already synced to the remote server, or whose shift is closed?
   Conflict behavior when the sale exists remotely but the return is created
   offline (new op type needed in `SyncService`).

8. **Offline behavior** — returns touch stock + money + customer balance;
   safe offline only if the same atomic rules can run locally *and* the op
   syncs with idempotency. Recommend: returns require a linked server until
   proven otherwise.

## Decision checklist (approve each before implementation)

| # | Decision | Options | Current behavior | Consequence of each choice |
|---|----------|---------|------------------|----------------------------|
| 1 | Who may return/refund/void? | cashier / manager+ / admin only | Action unavailable everywhere | Wider roles = faster service, weaker control; manager+ = approval bottleneck |
| 2 | Partial returns? | line-level qty / whole-sale only | n/a | Partial = flexible but complex stock+money reversal; whole-sale = simpler, canonical-safe |
| 3 | Mandatory reason + approval? | always / threshold / never | n/a | Always = full audit trail; threshold = less friction; never = fastest, weakest control |
| 4 | Returned stock disposition? | back to sellable (`customer_return`) / quarantine / write-off | StockService knows `return`,`customer_return` inbound types | Sellable = simple; quarantine needs new state; write-off loses inventory value accuracy |
| 5 | Cash refund drawer? | original shift / current shift / no cash (store credit) | n/a | Original shift = accurate Z-report but may be closed; current shift = simple but skews totals; credit = no cash risk |
| 6 | M-Pesa/card/bank reversal? | auto-reverse / manual refund record / store credit | n/a | Auto = needs payment-gateway integration (none exists); manual = honest record; credit = simplest |
| 7 | Credit-sale returns? | reduce customer balance / refund cash / both | `CreditService::record` is the only balance rule | Reducing balance mirrors canonical credit logic; cash refund of unpaid sale = double-dip risk |
| 8 | Time limit / settled sales? | same-day / any-time / shift-open only | n/a | Same-day = simplest reconciliation; any-time = needs reversal of synced remote state |
| 9 | Offline returns? | allowed queued / require link | All money+stock ops are atomic locally | Queued = works offline but conflicts on sync; require-link = safe, less availability |
| 10 | Purchase returns? | mirror sale returns / separate approval / unavailable | No canonical rule; PurchaseService has no return path | Separate flow likely needed (supplier credit vs stock-out) |

## Current safe state

- Sales list shows `payment_status` including `void` as read-only.
- No UI action creates returns/refunds/voids; nothing can partially mutate a
  sale.
