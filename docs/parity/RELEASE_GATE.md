# Release Gate — Financial Data-Integrity Audit (2026-12-05)

## Verdict: **CONDITIONAL GO** — one critical sync defect fixed and
regression-tested; one high-severity accounting ambiguity remains
policy-blocked and must be decided before claiming credit reconciliation is
correct.

## Gate items

| # | Item | Status | Evidence |
|---|---|---|---|
| 1 | Reported credit discrepancy root-caused | CONFIRMED | FINANCIAL_RECONCILIATION_AUDIT.md — unlinked `credit_payments` never update `sales.balance_due`; customer ledger is correct |
| 2 | Recorded payments persisted & linked correctly | CONFIRMED YES | Live DB rows: payments exist, correct `customer_id`, `sale_id=null` by UI design; customer balance reconciles exactly |
| 3 | Canonical credit rule identified | CONFIRMED | `customers.current_balance` ledger is canonical (MASTER_PLAN §4); per-sale allocation has NO approved rule → POLICY REQUIRED |
| 4 | Critical sync defect (desktop sales never reached remote) | FIXED + REGRESSION-TESTED + **PACKAGED-VERIFIED** | `handleRpc process_sale` + `/sync/push` apply locally and enqueue `remote_outbox` in ONE transaction; HTTP parity test proves exactly-once queueing/replay/reject atomicity. Rebuilt installer `SapienPOS-Setup-1.0.2-x64.exe` (sha256 `c6667914…`, 126.5 MB — also carries the connectivity `reachable`-freshness fix; supersedes `4d62ee59…`) and smoke-tested `win-unpacked` on isolated profile (`SAPIEN_USER_DATA_DIR`): `rpc/process_sale` credit sale → `remote_outbox` seq=op `sale.create` pending, replay returned same `sale_id` with a single sale row, `pendingRemoteOps=4`. NSIS installer itself not executed on a clean machine |
| 5 | All consumers use consistent definitions | **PRESENTATION FIXED / RULE PENDING** | Sales page headline outstanding = canonical `customers.current_balance`; stored per-sale balances labeled "sale-level (stored)" and flagged "unreconciled" for customers with unlinked payments; Reports sales tab marked likewise. True per-sale allocation still awaits DI-5 |
| 6 | Overpayment / credit-limit / repayment→shift rules | POLICY REQUIRED | No canonical rules exist; current behavior silently clamps/ignores |
| 7 | Historical inconsistent records | DOCUMENTED, NOT REPAIRED | §6 reconciliation report with snapshot+rollback plan; awaits approval |
| 8 | Test suites | PASS | Laravel **62/62** · localapi parity **14/14** (incl. rpc+push outbox atomicity, replay, reject, absent-`_op_id` generation) · vitest **53/53** (7 files, incl. credit-reconciliation helper tests) · tsc clean both trees |

## Must-fix-before-release (code)

- None outstanding from this audit. DI-1 (the only code-level critical)
  is fixed with a regression test.

## Must-decide-before-release (policy — no code can substitute)

1. **DI-5 credit allocation** — Sales page no longer misrepresents the debt
   (ledger is headline, stored balances flagged unreconciled), but per-sale
   receivables stay approximate until FIFO / user-selected / ledger-only is
   chosen.
2. **DI-3 overpayment** — real duplicate payment exists in live data; decide
   reject/warn/advance and how to treat the recorded duplicate.
3. **DI-4 credit limit** — decide enforcement or formally descope.
4. **DI-6 repayment→shift** — decide whetherCredits-page cash affects
   expected cash, else Z-reports will keep showing unexplained variance.

## Data-repair approval required

- Desktop DB: duplicate `credit_payment 0a7e49ba-…` (3500) and stale
  `sales.balance_due` on `91917914-…`.
- Laravel dev DB: stale `balance_due` on FZVPFM (3500) and SJK7QX (80).
- All are pending POLICY REQUIRED + explicit approval; snapshot/rollback plan
  in FINANCIAL_RECONCILIATION_AUDIT.md §6.

## Release recommendation

- **Web/browser mode**: credit ledger is correct; only the per-sale
  outstanding display is stale for unlinked payments → ship with documented
  limitation or hold for DI-5 decision (small decision, large UX impact).
- **Electron/desktop mode**: DI-1 fix verified end-to-end in the rebuilt
  packaged runtime (isolated profile, unlinked — ops correctly queued pending
  remote). `release/SapienPOS-Setup-1.0.2-x64.exe` is the shipping artifact;
  the NSIS installer has not been executed on a clean machine (win-unpacked
  binary was tested directly).
- Do **not** run data repairs without the approvals listed above.
