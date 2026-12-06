# Data Integrity Gaps — Financial Source-of-Truth Audit

Statuses: CONFIRMED · FIXED · REGRESSION-TESTED · NOT REPRODUCED · NOT TESTED ·
BLOCKED · POLICY REQUIRED.

## Confirmed defects

| ID | Sev | Defect | Evidence | Status |
|---|---|---|---|---|
| DI-1 | **Critical** | Desktop `rpc/process_sale` never enqueued `remote_outbox` — every POS sale made through the RPC path (the normal online path) applied locally but could never sync to the remote server. Sales, stock effects, customer balances, and shift totals were device-local only. | Live DB: 4 sales `done` in `sync_operations`, 0 `remote_outbox` rows for `sale.create`; other op types queued fine. Code: `server.ts` `handleRpc` lacked the enqueue present in `/sync/push`. | **FIXED + REGRESSION-TESTED** — both entry paths (`/sync/push` + `rpc/process_sale`) now apply locally AND enqueue `remote_outbox` inside ONE `db.transaction` (atomic: a committed sale cannot lack its sync op); op_id generated once when absent (uuid; covered by HTTP parity test — sale without `_op_id` still enqueues a `sale.create` op with a uuid op_id) and carried in payload `_op_id` so retries/replays dedupe via `sync_operations`; rejected ops leave no outbox row. HTTP-level parity test covers rpc+push paths, replay idempotency, reject atomicity, absent-op_id generation. Packaged installer NOT yet rebuilt/tested — see RELEASE_GATE |
| DI-2 | **High** | Unlinked `credit_payments` (no `sale_id`) leave `sales.balance_due`/`payment_status` stale → Sales page + sales report show phantom outstanding while Credits/Dashboard/credit-report show the canonical customer ledger (0). Observed in production-like data on BOTH desktop and Laravel DBs. | Exact records in FINANCIAL_RECONCILIATION_AUDIT.md §2–3b; canonical code path identical both backends. | **CONFIRMED — presentation FIXED, allocation POLICY REQUIRED** (see DI-5). Sales page now shows canonical `customers.current_balance` outstanding as the headline metric, labels stored per-sale balances "sale-level (stored)", flags rows "unreconciled" for customers with unlinked payments, and shows the ledger-vs-stored gap; sale detail shows the authoritative ledger balance. Reports sales tab marks unreconciled rows + banner; stat relabeled "Outstanding (sale-level)". Helper `src/lib/credit-reconciliation.ts` + vitest regression for the exact reported pattern (sale 3500 + unlinked payments → ledger 0, stored 3500). No allocation invented; no records changed |
| DI-3 | High | Overpayment silently absorbed: any positive `credit_payment.amount` accepted; customer balance clamps at 0, excess disappears with no warning, no `credit` balance, no audit flag. Real duplicate 3500 payment exists in live data. | Live rows; `CreditService::record` has no amount-vs-balance check. | **POLICY REQUIRED** (reject? warn? hold as advance?) |
| DI-4 | High | `credit_limit` never enforced on credit sales — sale 3500 succeeded against limit 300. | `SaleService::process` has no limit check; live row. | **POLICY REQUIRED** (hard block vs warning vs manager override) |
| DI-5 | High | No canonical allocation rule for customer-level credit payments → per-sale receivables cannot be reconciled to the customer ledger. | No `sale_id` requirement in Credits UI; no allocation table/rule in any service. | **POLICY REQUIRED** — decision options below |
| DI-6 | Medium | Credit repayments bypass shift totals — cash/mpesa collected via Credits page never enters `expected_cash`/`total_cash`; cash-up variance will appear unexplained. | `CreditService::record` writes no `shifts` rows (both backends). | **POLICY REQUIRED** (allocate to open shift at payment time? which method bucket?) |
| DI-7 | Medium | PO cancel is a raw status PATCH with no canonical rule — can cancel a `received` PO, orphaning received stock records. | `Purchases.tsx` cancel mutation; `PurchaseService` has no cancel method. | CONFIRMED (carried E8) |
| DI-8 | Medium | Sales page per-sale list capped at 100 rows; stored-balance sum is now explicitly labeled "sale-level (stored)" and the headline outstanding uses the uncapped customer ledger, so the misleading-value risk is resolved; the row cap itself remains a display limit only. | `Sales.tsx` | FIXED (presentation); cap documented |
| DI-9 | Low | `sale_items`/`payments` embeds in Sales query can exceed PostgREST embed limits on large sales; detail modal relies on same snapshot. | code trace only | NOT TESTED |
| DI-10 | Info | `record_credit_payment` localapi RPC has no `_op_id` handling and no UI caller — dead parity path; `/sync/push` `credit_payment.create` is the real path. | grep: no `src/` callers | NOT APPLICABLE |

## Policy decisions required (blocking dependent fixes)

### DI-5 — Credit payment allocation (the reported incident)

Options (choose one; implementation follows the canonical service, both
backends, with parity tests):

1. **FIFO allocation** — unlinked payment auto-applies to the customer's open
   credit sales oldest-first; splits across sales when needed. Requires either
   multiple `credit_payments` rows (one per sale) or an allocation table.
   Pro: Sales page becomes self-consistent. Con: invents a business rule.
2. **User-selected sale(s)** — Credits UI lists the customer's open credit
   sales; staff picks allocation. Canonical `sale_id` already supported.
   Pro: explicit, auditable, no invented rule. Con: more UI work; partial
   coverage still possible.
3. **Customer-ledger-only canonical** — declare `customers.current_balance`
   the sole outstanding metric; change Sales page KPI to label/recompute from
   customer balances and treat `sales.balance_due` as informational.
   Pro: smallest change, matches MASTER_PLAN credit rule. Con: per-sale
   receivables remain approximate.

Until decided: the Sales page, sale detail, and Reports sales tab now present
stored per-sale balances explicitly labeled "unreconciled" wherever the
customer has unlinked payments, and headline outstanding uses the canonical
customer ledger — so screens agree on definitions. Per-sale receivables remain
approximate until an allocation rule exists.

### DI-3 — Overpayment

Reject `amount > balance`, clamp with warning, or accept as customer advance?
Current behavior silently discards the excess.

### DI-4 — Credit limit

Hard-block credit sale over `credit_limit`, warn-and-allow, or manager
approval? (Seed data already violates it.)

### DI-6 — Repayment → shift

Should cash/mpesa credit repayments post into the currently-open shift's
buckets? If yes: which shift (open at payment time?), and do bank_transfer/
card repayments hit `expected_cash`? Affects Z-report reconciliation.

## Historical data needing approved repair

See FINANCIAL_RECONCILIATION_AUDIT.md §6 — desktop duplicate 3500 payment +
stale sale balance; Laravel dev DB stale balances on FZVPFM/SJK7QX. No repairs
executed; snapshot+rollback plan documented there.

## Wider defect-pattern sweep (Phase 3 results)

| Pattern | Found? | Where |
|---|---|---|
| Denormalized balance columns updated by some writers only | YES | `sales.balance_due` (DI-2); `purchase_orders` received state ok; `customers.current_balance` consistent |
| Client-side recomputation of persisted totals | YES (by design) | dashboards/reports — documented in DASHBOARD_CANONICAL_METRICS.md; no server aggregates (E11) |
| Hardcoded/mock financial values | NO | none found in any page |
| Non-atomic multi-record writes | NO | all canonical writes are single transactions (verified in services + tests) |
| Missing idempotency | FIXED | op_id everywhere; DI-1 was a queueing gap, not idempotency |
| Offline sync loss/duplication | DI-1 fixed; remote rejection surfacing verified (G13) | — |
| API response vs persisted record mismatch | NO | rpc returns service result; resource API returns rows |
| Cache/query invalidation gaps | MINOR | Credits invalidates credit keys but not `["sales"]`; harmless while DI-2 unresolved, will matter after allocation fix — noted for implementation |
