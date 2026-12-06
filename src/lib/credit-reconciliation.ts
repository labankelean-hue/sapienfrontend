// Canonical credit reconciliation helpers.
//
// Canonical rule (see docs/parity/CANONICAL_SOURCE_OF_TRUTH.md):
//   customers.current_balance is the authoritative outstanding-debt ledger.
//   credit_payments with sale_id = NULL reduce that ledger but are NOT
//   allocated to any individual sale, so sales.balance_due / payment_status
//   remain a per-sale snapshot that can overstate what the customer owes.
//   Allocation policy is pending (POLICY REQUIRED) — these helpers only
//   *detect* the unreconciled state, never allocate.

export interface CreditPaymentLite {
  customer_id?: string | null;
  sale_id?: string | null;
  amount?: number | string | null;
}

export interface CustomerBalanceLite {
  id: string;
  current_balance?: number | string | null;
}

/** Ids of customers who have at least one credit payment not linked to a sale. */
export function customersWithUnallocatedPayments(
  payments: CreditPaymentLite[],
): Set<string> {
  const out = new Set<string>();
  for (const p of payments) {
    if (p.sale_id) continue;
    const cid = p.customer_id;
    if (cid) out.add(String(cid));
  }
  return out;
}

/** Canonical outstanding = sum of positive customer ledger balances. */
export function canonicalOutstanding(customers: CustomerBalanceLite[]): number {
  return customers.reduce((s, c) => s + Math.max(Number(c.current_balance ?? 0), 0), 0);
}

/** Stored per-sale balances summed — may exceed the ledger when payments are unallocated. */
export function storedSaleBalances(sales: { balance_due?: number | string | null }[]): number {
  return sales.reduce((s, r) => s + Math.max(Number(r.balance_due ?? 0), 0), 0);
}
