import { describe, expect, it } from "vitest";
import {
  canonicalOutstanding,
  customersWithUnallocatedPayments,
  storedSaleBalances,
} from "./credit-reconciliation";

// Regression coverage for the reported incident: a credit sale followed by
// customer-level (unlinked) repayments. The customer ledger reaches zero while
// sales.balance_due snapshots remain unchanged — the helpers must surface that
// divergence without allocating payments to any sale.
describe("credit reconciliation helpers", () => {
  it("flags customers with sale-unlinked repayments", () => {
    const payments = [
      { customer_id: "c1", sale_id: null, amount: 3500 },
      { customer_id: "c1", sale_id: null, amount: 3500 }, // duplicate submission
      { customer_id: "c2", sale_id: "s9", amount: 100 }, // linked — does not flag alone
      { customer_id: "c3", sale_id: null, amount: 50 },
      { customer_id: null, sale_id: null, amount: 10 }, // malformed — ignored
    ];
    const unallocated = customersWithUnallocatedPayments(payments);
    expect(unallocated.has("c1")).toBe(true);
    expect(unallocated.has("c2")).toBe(false);
    expect(unallocated.has("c3")).toBe(true);
    expect(unallocated.size).toBe(2);
  });

  it("canonical outstanding comes from the customer ledger, not sale balances", () => {
    // Exact reported pattern: credit sale 3500, two unlinked 3500 repayments.
    const customers = [
      { id: "c1", current_balance: 0 }, // ledger fully cleared
      { id: "c2", current_balance: 500 },
      { id: "c3", current_balance: -20 }, // clamp artifacts never go negative in practice
    ];
    const sales = [
      { balance_due: 3500 }, // stored snapshot never updated by unlinked payments
      { balance_due: 500 },
      { balance_due: 0 },
    ];
    expect(canonicalOutstanding(customers)).toBe(500);
    expect(storedSaleBalances(sales)).toBe(4000);
    // The 3500 divergence is exactly the unallocated-payment gap the UI must flag.
    expect(storedSaleBalances(sales) - canonicalOutstanding(customers)).toBe(3500);
  });

  it("returns zero outstanding for empty/zero-balance ledgers", () => {
    expect(canonicalOutstanding([{ id: "c1", current_balance: 0 }])).toBe(0);
    expect(canonicalOutstanding([])).toBe(0);
    expect(storedSaleBalances([])).toBe(0);
  });
});
