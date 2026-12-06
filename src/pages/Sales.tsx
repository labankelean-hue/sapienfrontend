import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { motion } from "framer-motion";
import { Receipt, Search, User, Eye, X, Printer } from "lucide-react";
import { supabase } from "@/integrations/api/client";
import { PageHeader } from "@/components/PageHeader";
import { ReceiptPrint } from "@/components/ReceiptPrint";
import { InvoicePrint, type PrintableInvoice } from "@/components/InvoicePrint";
import { money, qty, dateTime } from "@/lib/format";
import { useAuth } from "@/lib/auth";
import { useSyncStatus } from "@/hooks/useSyncStatus";
import { cacheGet, cacheSet, listRecords, mergePendingRecords } from "@/lib/offline-db";
import {
  canonicalOutstanding,
  customersWithUnallocatedPayments,
  storedSaleBalances,
  type CreditPaymentLite,
  type CustomerBalanceLite,
} from "@/lib/credit-reconciliation";

interface SaleRow {
  id: string;
  receipt_no: string;
  total: number;
  amount_paid: number;
  balance_due: number;
  sale_type: "cash" | "credit";
  channel?: "retail" | "wholesale" | string | null;
  payment_status: "paid" | "partial" | "credit" | "void";
  created_at: string;
  customer_id?: string | null;
  branch_id?: string | null;
  customers: { name: string } | null;
  branches: { name: string } | null;
  sale_items: { product_name: string; quantity: number; unit_price: number; subtotal: number }[];
  payments: { method: string; amount: number; reference: string | null }[];
}

const STATUS: Record<string, string> = {
  paid: "text-[color:var(--success)]",
  partial: "text-[color:var(--warning)]",
  credit: "text-destructive",
  void: "text-muted-foreground",
};

export default function Sales() {
  const { user } = useAuth();
  const live = useSyncStatus();
  const [search, setSearch] = useState("");
  const [detail, setDetail] = useState<SaleRow | null>(null);
  const [printDoc, setPrintDoc] = useState<"receipt" | "invoice">("receipt");

  // Canonical invoice for the open sale detail (credit sales only). Read from
  // the invoices table — the document itself is derived from this sale row.
  const { data: detailInvoice } = useQuery<{ id: string; invoice_no: string; created_at: string } | null>({
    queryKey: ["sale_invoice", detail?.id],
    enabled: !!detail,
    queryFn: async () => {
      try {
        const { data, error } = await supabase
          .from("invoices")
          .select("id,invoice_no,created_at")
          .eq("sale_id", detail!.id)
          .maybeSingle();
        if (error) throw error;
        return (data as { id: string; invoice_no: string; created_at: string } | null) ?? null;
      } catch {
        const local = await listRecords<{ id: string; invoice_no: string; created_at: string; sale_id: string }>("invoices");
        return local.find((i) => i.sale_id === detail!.id) ?? null;
      }
    },
  });

  const { data: sales = [], isLoading } = useQuery<SaleRow[]>({
    queryKey: ["sales", user?.id, live.lastSyncedAt],
    queryFn: async () => {
      try {
        const { data, error } = await supabase
          .from("sales")
          .select("*, customers(name), branches(name), sale_items(product_name,quantity,unit_price,subtotal), payments(method,amount,reference)")
          .order("created_at", { ascending: false })
          .limit(100);
        if (error) throw error;
        const serverRows = (data as unknown as SaleRow[]) ?? [];
        const merged = (await mergePendingRecords(
          "sales",
          serverRows as unknown as Record<string, unknown>[],
        )) as unknown as SaleRow[];
        const rows = merged
          .map((s) => ({
            ...s,
            sale_items: s.sale_items ?? [],
            payments: s.payments ?? [],
          }))
          .slice(0, 120);
        void cacheSet("sales_recent", rows);
        return rows;
      } catch (e) {
        const [localSales, localItems, localPayments, localCustomers, localBranches] = await Promise.all([
          listRecords<SaleRow>("sales"),
          listRecords<{ sale_id: string; product_name: string; quantity: number; unit_price: number; subtotal: number }>("sale_items"),
          listRecords<{ sale_id: string; method: string; amount: number; reference: string | null }>("payments"),
          listRecords<{ id: string; name: string }>("customers"),
          listRecords<{ id: string; name: string }>("branches"),
        ]);
        if (localSales.length > 0) {
          const customerNames = new Map(localCustomers.map((c) => [c.id, c.name]));
          const branchNames = new Map(localBranches.map((b) => [b.id, b.name]));
          const itemsBySale = new Map<string, SaleRow["sale_items"]>();
          for (const item of localItems) {
            const list = itemsBySale.get(item.sale_id) ?? [];
            list.push({
              product_name: item.product_name,
              quantity: Number(item.quantity),
              unit_price: Number(item.unit_price),
              subtotal: Number(item.subtotal),
            });
            itemsBySale.set(item.sale_id, list);
          }
          const paymentsBySale = new Map<string, SaleRow["payments"]>();
          for (const payment of localPayments) {
            const list = paymentsBySale.get(payment.sale_id) ?? [];
            list.push({ method: payment.method, amount: Number(payment.amount), reference: payment.reference });
            paymentsBySale.set(payment.sale_id, list);
          }
          return localSales
            .map((s) => ({
              ...s,
              customers: s.customer_id && customerNames.has(s.customer_id) ? { name: customerNames.get(s.customer_id)! } : null,
              branches: s.branch_id && branchNames.has(s.branch_id) ? { name: branchNames.get(s.branch_id)! } : null,
              sale_items: itemsBySale.get(s.id) ?? s.sale_items ?? [],
              payments: paymentsBySale.get(s.id) ?? s.payments ?? [],
            }))
            .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
            .slice(0, 100);
        }
        const cached = await cacheGet<SaleRow[]>("sales_recent");
        if (cached) return cached;
        throw e;
      }
    },
  });

  // Canonical credit context: the customer ledger (customers.current_balance)
  // is authoritative; sales.balance_due is a per-sale snapshot that unlinked
  // credit_payments never update. We fetch both so the UI can distinguish
  // "customer owes" from "stored sale balance" instead of presenting the
  // stale snapshot as the true debt.
  const { data: creditCtx } = useQuery({
    queryKey: ["sales_credit_ctx", user?.id, live.lastSyncedAt],
    queryFn: async () => {
      const build = (customers: CustomerBalanceLite[], payments: CreditPaymentLite[]) => ({
        balances: new Map(customers.map((c) => [String(c.id), Number(c.current_balance ?? 0)])),
        unallocated: customersWithUnallocatedPayments(payments),
        ledgerOutstanding: canonicalOutstanding(customers),
      });
      try {
        const [custRes, payRes] = await Promise.all([
          supabase.from("customers").select("id,current_balance"),
          supabase.from("credit_payments").select("customer_id,sale_id,amount").limit(5000),
        ]);
        if (custRes.error) throw custRes.error;
        if (payRes.error) throw payRes.error;
        return build(
          (custRes.data ?? []) as CustomerBalanceLite[],
          (payRes.data ?? []) as CreditPaymentLite[],
        );
      } catch {
        const [localCustomers, localPayments] = await Promise.all([
          listRecords<CustomerBalanceLite>("customers"),
          listRecords<CreditPaymentLite>("credit_payments"),
        ]);
        const merged = localPayments.length
          ? ((await mergePendingRecords(
              "credit_payments",
              localPayments as unknown as Record<string, unknown>[],
            )) as unknown as CreditPaymentLite[])
          : localPayments;
        return build(localCustomers, merged);
      }
    },
  });

  const filtered = useMemo(() => {
    const s = search.trim().toLowerCase();
    if (!s) return sales;
    return sales.filter(
      (x) => x.receipt_no.toLowerCase().includes(s) || (x.customers?.name ?? "").toLowerCase().includes(s),
    );
  }, [sales, search]);

  const totals = useMemo(() => ({
    count: sales.length,
    revenue: sales.reduce((s, r) => s + Number(r.total), 0),
    credit: storedSaleBalances(sales),
  }), [sales]);

  // Canonical outstanding comes from the customer ledger; the stored per-sale
  // balances can exceed it when repayments were recorded without a sale link
  // (allocation policy pending — see docs/parity/DATA_INTEGRITY_GAPS.md DI-5).
  const ledgerOutstanding = creditCtx?.ledgerOutstanding;
  const unallocatedGap =
    ledgerOutstanding != null ? Math.max(totals.credit - ledgerOutstanding, 0) : 0;
  const hasUnallocated = (creditCtx?.unallocated.size ?? 0) > 0 && unallocatedGap > 0.005;
  const isUnreconciled = (s: SaleRow) =>
    Number(s.balance_due) > 0 && !!s.customer_id && !!creditCtx?.unallocated.has(String(s.customer_id));

  const offline = typeof navigator !== "undefined" && !navigator.onLine;

  return (
    <div className="max-w-7xl mx-auto">
      <PageHeader title="Sales" subtitle="Recent sales, receipts and payment status" />

      {offline && (
        <div className="neu-inset-sm px-3 py-2 mb-4 text-xs text-[color:var(--warning)]">
          Offline — showing sales cached on this device, including queued sales that are not yet
          confirmed by the server.
        </div>
      )}

      {hasUnallocated && (
        <div className="neu-inset-sm px-3 py-2 mb-4 text-xs text-[color:var(--warning)]">
          Some customer repayments are not linked to a specific sale, so per-sale
          "Due" figures are stored balances and may overstate what customers owe
          ({money(unallocatedGap)} difference). The customer ledger on the Credits
          page is the authoritative outstanding balance.
        </div>
      )}

      <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
        <StatCard label="Total sales" value={String(totals.count)} />
        <StatCard label="Revenue" value={money(totals.revenue)} />
        <StatCard
          label="Outstanding — customer ledger"
          value={ledgerOutstanding != null ? money(ledgerOutstanding) : "—"}
        />
        <StatCard label="Sale-level balances (stored)" value={money(totals.credit)} />
      </div>

      <div className="neu p-4 mb-4">
        <div className="neu-inset-sm flex items-center gap-2 px-3 py-2">
          <Search className="h-4 w-4 text-muted-foreground" />
          <input value={search} onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by receipt or customer…"
            className="flex-1 bg-transparent outline-none text-sm" />
        </div>
      </div>

      <div className="neu p-2 overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs uppercase tracking-wider text-muted-foreground">
              <th className="p-3">Receipt</th>
              <th className="p-3">When</th>
              <th className="p-3">Customer</th>
              <th className="p-3">Type</th>
              <th className="p-3">Status</th>
              <th className="p-3 text-right">Total</th>
              <th className="p-3 text-right">Due</th>
              <th className="p-3"></th>
            </tr>
          </thead>
          <tbody>
            {isLoading && <tr><td colSpan={8} className="p-6 text-center text-muted-foreground">Loading…</td></tr>}
            {!isLoading && filtered.length === 0 && (
              <tr><td colSpan={8} className="p-8 text-center text-muted-foreground">No sales yet.</td></tr>
            )}
            {filtered.map((s) => (
              <tr key={s.id} className="border-t border-border/50">
                <td className="p-3 font-mono text-xs">{s.receipt_no}</td>
                <td className="p-3 text-xs">{dateTime(s.created_at)}</td>
                <td className="p-3">{s.customers?.name ?? "Walk-in"}</td>
                <td className="p-3 capitalize">
                  {s.sale_type}
                  {s.channel === "wholesale" && (
                    <span className="ml-1.5 text-[10px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-600">
                      WSL
                    </span>
                  )}
                </td>
                <td className={`p-3 text-xs font-semibold uppercase ${STATUS[s.payment_status]}`}>{s.payment_status}</td>
                <td className="p-3 text-right font-bold">{money(s.total)}</td>
                <td className="p-3 text-right text-[color:var(--warning)]">
                  {money(s.balance_due)}
                  {isUnreconciled(s) && (
                    <span
                      className="block text-[10px] font-normal text-[color:var(--warning)]"
                      title="This customer has repayments not linked to a specific sale — the stored balance may include amounts already paid. See Credits for the authoritative ledger balance."
                    >
                      unreconciled
                    </span>
                  )}
                </td>
                <td className="p-3">
                  <button className="neu-pressable p-2" onClick={() => { setDetail(s); setPrintDoc("receipt"); }}>
                    <Eye className="h-3.5 w-3.5" />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {detail && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <motion.div initial={{ opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }}
            className="neu bg-background w-full max-w-lg p-6 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-4">
              <div>
                <div className="flex items-center gap-2 text-primary text-sm">
                  <Receipt className="h-4 w-4" /> {detail.receipt_no}
                </div>
                <div className="text-xs text-muted-foreground">{dateTime(detail.created_at)}</div>
              </div>
              <div className="flex items-center gap-2">
                {detailInvoice && (
                  <button
                    onClick={() => { setPrintDoc("invoice"); setTimeout(() => window.print(), 60); }}
                    className="neu-pressable px-3 py-2 text-xs flex items-center gap-1.5"
                    title={`Invoice ${detailInvoice.invoice_no}`}
                  >
                    <Printer className="h-3.5 w-3.5" /> Invoice
                  </button>
                )}
                <button
                  onClick={() => { setPrintDoc("receipt"); setTimeout(() => window.print(), 60); }}
                  className="neu-pressable px-3 py-2 text-xs flex items-center gap-1.5"
                >
                  <Printer className="h-3.5 w-3.5" /> {detailInvoice ? "Receipt" : "Print"}
                </button>
                <button onClick={() => setDetail(null)} className="neu-pressable p-2"><X className="h-4 w-4" /></button>
              </div>
            </div>


            {detailInvoice && (
              <div className="neu-inset-sm px-3 py-2 mb-3 text-xs flex items-center justify-between">
                <span className="text-muted-foreground uppercase tracking-wider">Credit invoice</span>
                <span className="font-mono font-semibold">{detailInvoice.invoice_no}</span>
              </div>
            )}

            <div className="neu-inset-sm p-3 mb-3 flex items-center gap-2 text-sm">
              <User className="h-3.5 w-3.5 text-muted-foreground" />
              <span>{detail.customers?.name ?? "Walk-in"}</span>
              <span className="ml-auto text-xs text-muted-foreground">
                {detail.branches?.name}
                {detail.channel === "wholesale" && (
                  <span className="ml-1.5 text-[10px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-600">
                    Wholesale
                  </span>
                )}
              </span>
            </div>

            <div className="neu-inset-sm p-3 mb-3">
              <div className="text-xs uppercase text-muted-foreground mb-2">Items</div>
              <div className="space-y-1.5">
                {detail.sale_items.map((it, i) => (
                  <div key={i} className="flex items-center justify-between text-sm">
                    <div className="min-w-0 flex-1">
                      <div className="truncate">{it.product_name}</div>
                      <div className="text-xs text-muted-foreground">{qty(it.quantity)} × {money(it.unit_price)}</div>
                    </div>
                    <div className="font-medium">{money(it.subtotal)}</div>
                  </div>
                ))}
              </div>
              <div className="border-t border-border/50 mt-2 pt-2 flex items-center justify-between">
                <span className="font-semibold">Total</span>
                <span className="font-bold text-primary">{money(detail.total)}</span>
              </div>
            </div>

            <div className="neu-inset-sm p-3 mb-2">
              <div className="text-xs uppercase text-muted-foreground mb-2">Payments</div>
              {detail.payments.length === 0 && <div className="text-xs text-muted-foreground">None recorded.</div>}
              {detail.payments.map((p, i) => (
                <div key={i} className="flex items-center justify-between text-sm py-1">
                  <span className="capitalize">{p.method}{p.reference ? ` · ${p.reference}` : ""}</span>
                  <span className="font-medium">{money(p.amount)}</span>
                </div>
              ))}
            </div>

            {detail.balance_due > 0 && (
              <div className="text-sm text-[color:var(--warning)] font-semibold flex items-center justify-between">
                <span>Balance on credit</span><span>{money(detail.balance_due)}</span>
              </div>
            )}
            {isUnreconciled(detail) && creditCtx && detail.customer_id && (
              <div className="mt-2 text-xs text-[color:var(--warning)]">
                This customer has repayments not linked to a specific sale, so this
                stored balance may overstate the amount owed. Authoritative
                customer ledger balance:{" "}
                <span className="font-semibold">
                  {money(creditCtx.balances.get(String(detail.customer_id)) ?? 0)}
                </span>{" "}
                (see Credits).
              </div>
            )}
          </motion.div>
          {printDoc === "invoice" && detailInvoice ? (
            <InvoicePrint
              invoice={{
                ...(detail as unknown as PrintableInvoice),
                invoice_no: detailInvoice.invoice_no,
                invoice_id: detailInvoice.id,
              }}
            />
          ) : (
            <ReceiptPrint sale={detail} />
          )}
        </div>
      )}
    </div>
  );
}

function StatCard({ label, value }: { label: string; value: string }) {
  return (
    <div className="neu p-5">
      <div className="text-2xl font-bold tracking-tight">{value}</div>
      <div className="text-xs text-muted-foreground mt-1">{label}</div>
    </div>
  );
}
