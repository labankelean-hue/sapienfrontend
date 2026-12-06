# Financial Reconciliation Audit — Credit Payment / Sales Outstanding Incident

Date: 2026-12-05. Mode: read-only inspection of live local DB
(`%APPDATA%/Sapien POS/data/sapien-pos.db`) and Laravel dev DB
(`backend/database/database.sqlite`). No records were modified.

## 1. Reported symptom

Credit payments recorded on the Credits page do not reduce the outstanding
credit shown on the Sales page.

## 2. Reproduction — exact records (desktop localapi DB)

Customer "kevo" `7892ab2b-4f27-47a6-89f0-22f69efda504` (credit_limit 300):

| Record | ID | Amount | sale_id | created_at |
|---|---|---|---|---|
| Credit sale | `91917914-0315-45fe-acaa-4494ee220ba9` (R-261204-2E3XTW) | total 3500, amount_paid 0, **balance_due 3500**, status `credit` | — | 21:17:20 |
| Credit payment #1 | `4e8fdcae-…` | 3500 cash | **null** | 21:17:56 |
| Credit payment #2 | `0a7e49ba-…` | 3500 cash | **null** | 21:18:36 |

Persisted state after both payments:

- `customers.current_balance` = **0** (3500 − 3500 = 0; second payment clamped
  by `Math.max(balance − amount, 0)` — the extra 3500 vanished silently).
- `sales.balance_due` = **3500**, `payment_status` = **`credit`** — unchanged,
  because both payments have `sale_id = null`.

`remote_outbox` shows both payments queued `pending` (device never linked —
`app_config` empty), distinct `op_id`s, status `done` in `sync_operations`.
**Nothing has synced to any remote; no remote records exist for this device.**

## 3. Root cause — CONFIRMED, two layers

### 3a. Write-path semantics (canonical, both backends identical)

`CreditService::record` (Laravel) and `creditRecord` (localapi) update
`sales.amount_paid/balance_due/payment_status` **only when `sale_id` is
present**. The Credits page (`src/pages/Credits.tsx:167`) submits
`{customer_id, amount, method, reference, notes}` — **never `sale_id`**.

Therefore:

- `customers.current_balance` → correct canonical ledger → Credits page,
  Dashboard "Pending credits"/"Active debtors", Reports credit tab all show 0.
- `sales.balance_due`/`payment_status` → stale snapshot → Sales page KPI
  "Outstanding credit" (Σ `balance_due` over loaded sales) and the sale
  detail "Balance on credit" show **3500 forever**; Reports sales-tab
  outstanding includes it too.

The two pages compute "outstanding credit" from **different canonical
fields**: customer ledger vs per-sale denormalized columns. Payments **are**
persisted correctly and **are** linked to the right customer — they are simply
unallocated at sale level because no allocation rule exists.

### 3b. Same defect on the Laravel dev DB (canonical, not desktop-specific)

| Sale | balance_due | Customer balance | Unlinked payments |
|---|---|---|---|
| R-261203-FZVPFM (3600, partial, paid 100) | 3500 | Kamau Farm = **0** | 3500 unlinked @12:07:50 (+100 linked @19:44) |
| R-261203-SJK7QX (80, credit) | 80 | Sync Test Customer = **0** | 5+3+2+70+70 unlinked |

Sales page will show 3580 "outstanding" while every customer-ledger consumer
shows 0. Defect is in the canonical service contract, identical on web,
desktop, and sync paths — parity is preserved; the rule itself is missing.

### 3c. Contributing verified defects found during trace

| # | Finding | Evidence | Status |
|---|---|---|---|
| C1 | **Desktop `rpc/process_sale` bypassed `remote_outbox`** — POS sales applied locally with `op_id` idempotency but were never queued for the remote server. The 4 real sales have `sync_operations` rows `done` but **zero** `remote_outbox` rows; all other op types queued correctly. | `remote_outbox` seq 1–6 contain shift/product/stock/customer/2×credit_payment — no `sale.create`; `server.ts` `handleRpc` lacked the enqueue that `/sync/push` has | **FIXED** — `handleRpc` now routes every `process_sale` through `processOperation` (generating `op_id` when absent) and enqueues `remote_outbox` on accepted/duplicate; regression test added (parity.test.js #12) |
| C2 | **Duplicate payment recorded** — two identical 3500 cash payments 40 s apart, distinct op_ids, both `done`. Submit button is `disabled` while pending, so this was two separate submissions (likely a user retry — the toast says "posts only when the server accepts it"). Overpayment is silently absorbed by the ≥0 clamp. | credit_payments rows above | CONFIRMED — needs data decision (see §6); no code fix possible without an overpayment/dedup policy → POLICY REQUIRED |
| C3 | **`credit_limit` not enforced** — credit sale of 3500 against limit 300 succeeded. `SaleService::process` never checks `customers.credit_limit`. | sale 91917914 vs customer row | POLICY REQUIRED (hard limit vs warning?) |
| C4 | **Repayment cash bypasses shift totals** — `CreditService::record` writes no `shifts` row; 3500 cash collected never enters `expected_cash`/`total_cash`. Z-report will understate cash vs drawer. | CreditService/CreditService port — no shift arm | POLICY REQUIRED (which shift/bucket?) |
| C5 | Sales page "Outstanding credit" KPI sums only the **last 100 loaded sales** — understates when history exceeds the page; also mixes cash sales (balance_due=0, harmless). | `Sales.tsx:51,124` | DOCUMENTED (E11-class scale limit) |

## 4. Canonical rule status

- Customer ledger (`customers.current_balance`) — canonical, correct,
  consistent across all writers/readers/sync. REGRESSION-TESTED.
- Per-sale outstanding (`sales.balance_due`/`payment_status`) — canonical
  only for sale-linked payments; **no approved rule allocates unlinked
  customer payments to sales**. POLICY REQUIRED.
- Overpayment, credit-limit enforcement, repayment→shift allocation —
  POLICY REQUIRED (no rules exist; none invented).

## 5. Affected consumers (all verified by code trace)

| Consumer | Field used | Shows after the incident |
|---|---|---|
| Sales page KPI "Outstanding credit" | Σ `sales.balance_due` | 3500 (wrong vs ledger 0) |
| Sales detail "Balance on credit" | `sales.balance_due` | 3500 |
| Reports → Sales tab outstanding | Σ `sales.balance_due` in range | includes phantom 3500 |
| Credits page outstanding | Σ `customers.current_balance` | 0 ✓ |
| Dashboard "Pending credits"/"Active debtors" | customer balances | 0 ✓ |
| Reports → Credit tab | `customers.current_balance` | 0 ✓ |
| Shifts expected cash | shift totals | missing +3500 cash (C4) |

## 6. Proposed data reconciliation — READ-ONLY REPORT, NOT EXECUTED

Requires explicit approval; nothing below has been run.

### Desktop DB (`sapien-pos.db`)

| Record | Proposed action | Before → After | Risk |
|---|---|---|---|
| credit_payment `0a7e49ba-…` (2nd 3500) | Mark as duplicate/void pending owner confirmation — likely erroneous double-entry | amount 3500 → excluded from ledger | Medium — if the customer really paid twice, removing it corrupts the ledger; owner must confirm whether cash was collected twice |
| sale `91917914-…` | Once allocation policy is decided, recompute `balance_due`/`payment_status` from allocated payments | 3500/`credit` → per policy | Blocked on POLICY REQUIRED |
| `customers.current_balance` | Recompute after duplicate resolution | currently 0 (already consistent with one payment) | Low |

### Laravel dev DB

| Record | Note |
|---|---|
| sale `01a23d6f-…` FZVPFM balance_due 3500 vs customer 0 | Same staleness; dev/test data — repair only after policy decision |
| sale `01a23db7-…` SJK7QX balance_due 80 vs customer 0 | Test data (Sync Test Customer); payments 150 > 80 owed — overpayment clamp already absorbed excess |

Rollback plan for any approved repair: all proposed changes are single-column
updates/deletes on identified UUIDs; snapshot the affected rows
(`SELECT * … WHERE id IN (…)`) to a timestamped JSON file before applying;
restore = re-`UPDATE` from snapshot. No schema changes required.

## 7. Regression tests added

| Test | Location | Proves |
|---|---|---|
| `test_unlinked_credit_payment_updates_customer_balance_only` | `backend/tests/Feature/SaleFlowTest.php` | Canonical: unlinked payment → customer balance only, sale untouched |
| `test_multiple_linked_payments_fully_clear_credit_sale` | same | Two partial linked payments → `paid`, balance_due 0, amount_paid = total |
| `customer-level credit payment (no sale_id) reduces balance only` | `pos-desktop/test/parity.test.js` | Same canonical behavior in localapi port |
| `overpayment clamps customer balance at zero (canonical)` | same | Clamp semantics documented |
| `rpc+push process_sale/sale.create queue remote_outbox atomically; replay idempotent; rejects leave no outbox row` | `pos-desktop/test/parity.test.js` | C1 fix hardened: HTTP-level proof both entry paths enqueue exactly once, inside the same transaction as the local apply |
| `credit-reconciliation helpers` (3 tests) | `src/lib/credit-reconciliation.test.ts` | Exact reported pattern: credit sale + unlinked payments → ledger 0 vs stored balance 3500 flagged, never allocated |

## 8. Test results

- `cd pos-desktop && npm test` → **14/14 PASS**
- `cd backend && php artisan test` → **62/62 PASS** (346 assertions)
- `npx vitest run` → **53/53 PASS** (7 files, incl. credit-reconciliation tests)
- `npx tsc --noEmit` (root) + pos-desktop `tsc` → clean

## 9. Round-6 closure status

- DI-1 code fix: **FIXED + REGRESSION-TESTED** — atomic local-apply +
  outbox-enqueue on both entry paths; HTTP parity test additionally covers
  absent `_op_id` (server generates a uuid, still enqueues). Packaged
  win-unpacked smoke-verified (see END_TO_END_GAPS round-6 status); NSIS
  installer execution on a clean machine remains NOT TESTED.
- Sales-page presentation: **FIXED** — canonical ledger is the headline
  outstanding metric; stored per-sale balances labeled and flagged
  "unreconciled"; sale detail shows authoritative ledger balance; Reports
  sales tab marked consistently. No allocation rule invented.
- Payment-allocation policy (DI-5), overpayment (DI-3), credit limit (DI-4),
  repayment→shift (DI-6), PO cancel (DI-7): **POLICY REQUIRED** — unchanged.
- Historical repairs (§6): **NOT EXECUTED** — awaiting explicit approval.
