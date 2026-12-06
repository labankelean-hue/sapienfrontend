import { useMemo, useState } from "react";
import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import { motion } from "framer-motion";
import { CreditCard, Search, User, Banknote, Smartphone, X, Plus, Clock, WifiOff, History, Printer } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/api/client";
import { PageHeader } from "@/components/PageHeader";
import { InvoicePrint, type PrintableInvoice } from "@/components/InvoicePrint";
import { money, dateTime } from "@/lib/format";
import { useAuth } from "@/lib/auth";
import { useSyncStatus } from "@/hooks/useSyncStatus";
import { cacheGet, cacheSet, listRecords, mergePendingRecords } from "@/lib/offline-db";
import {
  createCreditPaymentLocal,
  getPendingCreditPayments,
  pendingCreditByCustomer,
} from "@/lib/offline-actions";

interface Customer {
  id: string;
  name: string;
  phone: string | null;
  credit_limit: number;
  current_balance: number;
}

interface CreditPayment {
  id: string;
  customer_id: string;
  amount: number;
  method: string;
  reference: string | null;
  notes?: string | null;
  created_at: string;
  customers: { name: string } | null;
}

interface CustomerInvoice {
  id: string;
  invoice_no: string;
  sale_id: string;
  created_at: string;
  sales: {
    receipt_no: string;
    total: number;
    amount_paid: number;
    balance_due: number;
    payment_status: string;
    created_at: string;
  } | null;
}

type PayMethod = "cash" | "mpesa" | "card" | "bank_transfer";

export default function Credits() {
  const { user } = useAuth();
  const live = useSyncStatus();
  const qc = useQueryClient();
  const [search, setSearch] = useState("");
  const [payFor, setPayFor] = useState<Customer | null>(null);
  const [historyFor, setHistoryFor] = useState<Customer | null>(null);
  const [printInvoice, setPrintInvoice] = useState<PrintableInvoice | null>(null);
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState<PayMethod>("cash");
  const [reference, setReference] = useState("");
  const [notes, setNotes] = useState("");

  const { data: customers = [], isLoading } = useQuery<Customer[]>({
    queryKey: ["credit_customers", user?.id],
    queryFn: async () => {
      try {
        const { data, error } = await supabase
          .from("customers")
          .select("id,name,phone,credit_limit,current_balance")
          .gt("current_balance", 0)
          .order("current_balance", { ascending: false });
        if (error) throw error;
        const rows = (data as Customer[]) ?? [];
        void cacheSet("credit_customers", rows);
        return rows;
      } catch (e) {
        const local = await listRecords<Customer>("customers");
        const owing = local.filter((c) => Number(c.current_balance) > 0);
        if (owing.length > 0) {
          return owing.sort((a, b) => Number(b.current_balance) - Number(a.current_balance));
        }
        const cached = await cacheGet<Customer[]>("credit_customers");
        if (cached) return cached;
        throw e;
      }
    },
  });

  const { data: recent = [] } = useQuery<CreditPayment[]>({
    queryKey: ["credit_payments_recent", user?.id],
    queryFn: async () => {
      try {
        const { data, error } = await supabase
          .from("credit_payments")
          .select("*, customers(name)")
          .order("created_at", { ascending: false })
          .limit(20);
        if (error) throw error;
        const rows = (data as unknown as CreditPayment[]) ?? [];
        const merged = (await mergePendingRecords(
          "credit_payments",
          rows as unknown as Record<string, unknown>[],
        )) as unknown as CreditPayment[];
        if (merged.some((p) => !p.customers)) {
          const localCustomers = await listRecords<Customer>("customers");
          const names = new Map(localCustomers.map((c) => [c.id, c.name]));
          for (const p of merged) {
            if (!p.customers) p.customers = { name: names.get(p.customer_id) ?? "—" };
          }
        }
        void cacheSet("credit_payments_recent", merged);
        return merged;
      } catch (e) {
        const local = await listRecords<CreditPayment>("credit_payments");
        if (local.length > 0) {
          const customersLocal = await listRecords<Customer>("customers");
          const names = new Map(customersLocal.map((c) => [c.id, c.name]));
          return local
            .map((p) => ({ ...p, customers: { name: names.get(p.customer_id) ?? "—" } }))
            .sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
        }
        const cached = await cacheGet<CreditPayment[]>("credit_payments_recent");
        if (cached) return cached;
        throw e;
      }
    },
  });

  // Canonical invoice history for the selected customer — every credit sale
  // owns exactly one invoice; reprinting reads the same canonical data.
  const { data: customerInvoices = [], isLoading: invoicesLoading } = useQuery<CustomerInvoice[]>({
    queryKey: ["customer_invoices", historyFor?.id, live.lastSyncedAt],
    enabled: !!historyFor,
    queryFn: async () => {
      try {
        const { data, error } = await supabase
          .from("invoices")
          .select("id,invoice_no,sale_id,created_at,sales(receipt_no,total,amount_paid,balance_due,payment_status,created_at)")
          .eq("customer_id", historyFor!.id)
          .order("created_at", { ascending: false });
        if (error) throw error;
        return (data as unknown as CustomerInvoice[]) ?? [];
      } catch {
        const local = await listRecords<Record<string, unknown>>("invoices");
        const sales = await listRecords<Record<string, unknown>>("sales");
        const byId = new Map(sales.map((s) => [String(s.id), s]));
        return local
          .filter((i) => i.customer_id === historyFor!.id)
          .map((i) => {
            const s = byId.get(String(i.sale_id));
            return {
              id: String(i.id),
              invoice_no: String(i.invoice_no),
              sale_id: String(i.sale_id),
              created_at: String(i.created_at ?? ""),
              sales: s
                ? {
                    receipt_no: String(s.receipt_no ?? ""),
                    total: Number(s.total ?? 0),
                    amount_paid: Number(s.amount_paid ?? 0),
                    balance_due: Number(s.balance_due ?? 0),
                    payment_status: String(s.payment_status ?? ""),
                    created_at: String(s.created_at ?? ""),
                  }
                : null,
            };
          })
          .sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
      }
    },
  });

  const printCustomerInvoice = async (inv: CustomerInvoice) => {
    if (!inv.sales) {
      toast.error("Sale details unavailable for this invoice");
      return;
    }
    try {
      const { data, error } = await supabase
        .from("sales")
        .select("*,subtotal,discount,tax,customers(name,phone),branches(name,phone,address),sale_items(product_name,quantity,unit_price,subtotal),payments(method,amount,reference)")
        .eq("id", inv.sale_id)
        .single();
      if (error) throw error;
      setPrintInvoice({
        ...(data as unknown as PrintableInvoice),
        invoice_no: inv.invoice_no,
        invoice_id: inv.id,
      });
      setTimeout(() => window.print(), 80);
    } catch {
      // Offline fallback: assemble from the local mirror.
      const [sales, items, payments, customers, branches] = await Promise.all([
        listRecords<Record<string, unknown>>("sales"),
        listRecords<Record<string, unknown>>("sale_items"),
        listRecords<Record<string, unknown>>("payments"),
        listRecords<Record<string, unknown>>("customers"),
        listRecords<Record<string, unknown>>("branches"),
      ]);
      const s = sales.find((r) => String(r.id) === inv.sale_id);
      if (!s) {
        toast.error("Sale details unavailable offline for this invoice");
        return;
      }
      const cust = customers.find((c) => c.id === s.customer_id);
      const branch = branches.find((b) => b.id === s.branch_id);
      setPrintInvoice({
        receipt_no: String(s.receipt_no ?? ""),
        created_at: String(s.created_at ?? inv.created_at),
        total: Number(s.total ?? 0),
        subtotal: s.subtotal == null ? null : Number(s.subtotal),
        discount: s.discount == null ? null : Number(s.discount),
        tax: s.tax == null ? null : Number(s.tax),
        amount_paid: Number(s.amount_paid ?? 0),
        balance_due: Number(s.balance_due ?? 0),
        sale_type: String(s.sale_type ?? "credit"),
        channel: (s.channel as string | null) ?? null,
        payment_status: String(s.payment_status ?? "credit"),
        customers: cust ? { name: String(cust.name ?? ""), phone: (cust.phone as string | null) ?? null } : null,
        branches: branch
          ? { name: String(branch.name ?? ""), phone: (branch.phone as string | null) ?? null, address: (branch.address as string | null) ?? null }
          : null,
        sale_items: items
          .filter((i) => i.sale_id === inv.sale_id)
          .map((i) => ({
            product_name: String(i.product_name ?? ""),
            quantity: Number(i.quantity ?? 0),
            unit_price: Number(i.unit_price ?? 0),
            subtotal: Number(i.subtotal ?? 0),
          })),
        payments: payments
          .filter((p) => p.sale_id === inv.sale_id)
          .map((p) => ({ method: String(p.method ?? ""), amount: Number(p.amount ?? 0), reference: (p.reference as string | null) ?? null })),
        invoice_no: inv.invoice_no,
        invoice_id: inv.id,
      });
      setTimeout(() => window.print(), 80);
    }
  };

  const { data: pendingMap = new Map<string, number>() } = useQuery<Map<string, number>>({
    queryKey: ["pending_credit", user?.id, live.pending, live.conflicts, live.lastSyncedAt],
    enabled: !!user?.id,
    queryFn: () => pendingCreditByCustomer(user!.id),
  });

  const { data: pendingIds = new Set<string>() } = useQuery<Set<string>>({
    queryKey: ["pending_credit_ids", user?.id, live.pending, live.conflicts],
    enabled: !!user?.id,
    queryFn: async () => {
      const ops = await getPendingCreditPayments(user!.id);
      return new Set(ops.map((op) => op.id));
    },
  });

  const projected = useMemo(
    () =>
      customers.map((c) => {
        const pending = pendingMap.get(c.id) ?? 0;
        return {
          ...c,
          pending,
          balance: Math.max(Number(c.current_balance) - pending, 0),
        };
      }),
    [customers, pendingMap],
  );

  const filtered = useMemo(() => {
    const s = search.trim().toLowerCase();
    if (!s) return projected;
    return projected.filter(
      (c) => c.name.toLowerCase().includes(s) || (c.phone ?? "").includes(s),
    );
  }, [projected, search]);

  const totals = useMemo(
    () => ({
      count: projected.length,
      outstanding: projected.reduce((s, c) => s + c.balance, 0),
      pending: projected.reduce((s, c) => s + c.pending, 0),
      overLimit: projected.filter((c) => c.credit_limit > 0 && c.balance > c.credit_limit).length,
    }),
    [projected],
  );

  const record = useMutation({
    mutationFn: async () => {
      if (!payFor || !user) return;
      const amt = Number(amount);
      if (!amt || amt <= 0) throw new Error("Enter an amount");
      await createCreditPaymentLocal(user.id, {
        customer_id: payFor.id,
        amount: amt,
        method,
        reference: reference || null,
        notes: notes || null,
      });
    },
    onSuccess: () => {
      toast.success(
        typeof navigator !== "undefined" && !navigator.onLine
          ? "Repayment saved on this device — it will post when the server confirms"
          : "Repayment queued — it posts only when the server accepts it",
      );
      qc.invalidateQueries({ queryKey: ["credit_customers"] });
      qc.invalidateQueries({ queryKey: ["credit_payments_recent"] });
      qc.invalidateQueries({ queryKey: ["customers"] });
      qc.invalidateQueries({ queryKey: ["pending_credit"] });
      qc.invalidateQueries({ queryKey: ["pending_credit_ids"] });
      setPayFor(null);
      setAmount("");
      setReference("");
      setNotes("");
      setMethod("cash");
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const offline = typeof navigator !== "undefined" && !navigator.onLine;

  return (
    <div className="max-w-7xl mx-auto">
      <PageHeader title="Credit Management" subtitle="Outstanding balances and customer repayments" />

      {offline && (
        <div className="neu-inset-sm flex items-center gap-2 px-3 py-2 mb-4 text-xs text-[color:var(--warning)]">
          <WifiOff className="h-3.5 w-3.5" />
          Offline — showing the last synced balances. Repayments are stored on this device and
          post only after the server accepts them.
        </div>
      )}

      <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
        <Stat label="Customers with balance" value={String(totals.count)} />
        <Stat label="Outstanding" value={money(totals.outstanding)} tone="warning" />
        <Stat label="Pending repayments" value={money(totals.pending)} />
        <Stat
          label="Over credit limit"
          value={String(totals.overLimit)}
          tone={totals.overLimit ? "danger" : undefined}
        />
      </div>

      <div className="grid lg:grid-cols-[1fr_360px] gap-4">
        <div>
          <div className="neu p-4 mb-4">
            <div className="neu-inset-sm flex items-center gap-2 px-3 py-2">
              <Search className="h-4 w-4 text-muted-foreground" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search customers…"
                className="flex-1 bg-transparent outline-none text-sm"
              />
            </div>
          </div>

          {isLoading ? (
            <div className="neu p-8 text-center text-muted-foreground">Loading…</div>
          ) : filtered.length === 0 ? (
            <div className="neu p-10 text-center">
              <CreditCard className="h-10 w-10 mx-auto text-muted-foreground mb-3" />
              <div className="text-muted-foreground">No outstanding balances.</div>
            </div>
          ) : (
            <div className="space-y-3">
              {filtered.map((c) => {
                const over = c.credit_limit > 0 && c.balance > c.credit_limit;
                return (
                  <motion.div
                    key={c.id}
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    className="neu p-4"
                  >
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="neu-primary w-10 h-10 rounded-xl flex items-center justify-center">
                          <User className="h-4 w-4" />
                        </div>
                        <div className="min-w-0">
                          <div className="font-semibold truncate">{c.name}</div>
                          <div className="text-xs text-muted-foreground">{c.phone ?? "—"}</div>
                        </div>
                      </div>
                      <div className="text-right">
                        <div
                          className={`text-lg font-bold ${
                            over ? "text-destructive" : "text-[color:var(--warning)]"
                          }`}
                        >
                          {money(c.balance)}
                        </div>
                        {c.pending > 0 && (
                          <div className="text-[10px] text-muted-foreground">
                            {money(Number(c.current_balance))} confirmed · {money(c.pending)} pending
                          </div>
                        )}
                        <div className="text-[10px] text-muted-foreground uppercase tracking-wider">
                          limit {money(c.credit_limit)}
                        </div>
                      </div>
                      <div className="flex flex-col gap-1.5">
                        <button
                          className="neu-pressable neu-primary px-3 py-2 text-sm font-semibold flex items-center gap-1"
                          onClick={() => {
                            setPayFor(c);
                            setAmount(c.balance > 0 ? String(c.balance) : "");
                          }}
                        >
                          <Plus className="h-3.5 w-3.5" /> Record
                        </button>
                        <button
                          className="neu-pressable px-3 py-1.5 text-xs flex items-center justify-center gap-1"
                          onClick={() => setHistoryFor(c)}
                          title="Invoice history"
                        >
                          <History className="h-3 w-3" /> Invoices
                        </button>
                      </div>
                    </div>
                  </motion.div>
                );
              })}
            </div>
          )}
        </div>

        <div className="neu p-4 h-fit">
          <h3 className="font-semibold mb-3 text-sm">Recent repayments</h3>
          <div className="space-y-2">
            {recent.length === 0 && (
              <div className="text-xs text-muted-foreground py-4 text-center">None yet.</div>
            )}
            {recent.map((r) => {
              const queued = pendingIds.has(r.id);
              return (
                <div key={r.id} className="neu-inset-sm p-3">
                  <div className="flex items-center justify-between">
                    <div className="text-sm font-medium truncate">
                      {r.customers?.name ?? "—"}
                    </div>
                    <div className="font-bold text-[color:var(--success)]">{money(r.amount)}</div>
                  </div>
                  <div className="text-[10px] text-muted-foreground mt-0.5 flex items-center gap-2">
                    <span className="capitalize">{r.method}</span>
                    <span>·</span>
                    <span>{dateTime(r.created_at)}</span>
                    {queued && (
                      <span className="inline-flex items-center gap-1 text-[color:var(--warning)]">
                        <Clock className="h-3 w-3" /> pending server confirmation
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {payFor && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <motion.div
            initial={{ opacity: 0, scale: 0.96 }}
            animate={{ opacity: 1, scale: 1 }}
            className="neu bg-background w-full max-w-md p-6"
          >
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-xl font-bold">Record payment</h2>
              <button onClick={() => setPayFor(null)} className="neu-pressable p-2">
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="neu-inset-sm p-3 mb-4">
              <div className="font-semibold">{payFor.name}</div>
              <div className="text-xs text-muted-foreground">
                Owes {money(Number(payFor.current_balance) - (pendingMap.get(payFor.id) ?? 0))}
                {pendingMap.get(payFor.id) ? " after pending repayments" : ""}
              </div>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                record.mutate();
              }}
              className="space-y-3"
            >
              <div>
                <label className="text-xs font-medium text-muted-foreground mb-1.5 block">
                  Amount
                </label>
                <input
                  required
                  type="number"
                  step="0.01"
                  className="neu-input"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                />
              </div>
              <div>
                <label className="text-xs font-medium text-muted-foreground mb-1.5 block">
                  Method
                </label>
                <div className="grid grid-cols-4 gap-2">
                  {(["cash", "mpesa", "card", "bank_transfer"] as PayMethod[]).map((m) => (
                    <button
                      type="button"
                      key={m}
                      onClick={() => setMethod(m)}
                      className={`neu-pressable py-2 text-xs capitalize ${
                        method === m ? "neu-primary" : ""
                      }`}
                    >
                      {m === "cash" ? (
                        <Banknote className="h-3 w-3 mx-auto mb-0.5" />
                      ) : m === "mpesa" ? (
                        <Smartphone className="h-3 w-3 mx-auto mb-0.5" />
                      ) : (
                        <CreditCard className="h-3 w-3 mx-auto mb-0.5" />
                      )}
                      {m.replace("_", " ")}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <label className="text-xs font-medium text-muted-foreground mb-1.5 block">
                  Reference
                </label>
                <input
                  className="neu-input"
                  value={reference}
                  onChange={(e) => setReference(e.target.value)}
                  placeholder={method === "mpesa" ? "M-Pesa code" : "Optional"}
                />
              </div>
              <div>
                <label className="text-xs font-medium text-muted-foreground mb-1.5 block">
                  Notes
                </label>
                <textarea
                  className="neu-input min-h-[60px]"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                />
              </div>
              <p className="text-[11px] text-muted-foreground">
                The payment is saved locally and posts to the customer balance only when the
                server accepts it. M-Pesa and card references still require provider confirmation.
              </p>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setPayFor(null)}
                  className="neu-pressable px-4 py-2 text-sm"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={record.isPending}
                  className="neu-pressable neu-primary px-4 py-2 text-sm font-semibold"
                >
                  {record.isPending ? "Saving…" : "Record payment"}
                </button>
              </div>
            </form>
          </motion.div>
        </div>
      )}
      {historyFor && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <motion.div
            initial={{ opacity: 0, scale: 0.96 }}
            animate={{ opacity: 1, scale: 1 }}
            className="neu bg-background w-full max-w-lg p-6 max-h-[85vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between mb-4">
              <div>
                <h2 className="text-xl font-bold">{historyFor.name}</h2>
                <div className="text-xs text-muted-foreground">Credit invoice history</div>
              </div>
              <button onClick={() => setHistoryFor(null)} className="neu-pressable p-2">
                <X className="h-4 w-4" />
              </button>
            </div>

            {invoicesLoading ? (
              <div className="text-sm text-muted-foreground py-6 text-center">Loading…</div>
            ) : customerInvoices.length === 0 ? (
              <div className="text-sm text-muted-foreground py-6 text-center">
                No invoices — this customer has no credit sales.
              </div>
            ) : (
              <div className="space-y-2">
                {customerInvoices.map((inv) => (
                  <div key={inv.id} className="neu-inset-sm p-3 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="font-mono text-sm font-semibold">{inv.invoice_no}</div>
                      <div className="text-[11px] text-muted-foreground">
                        {inv.sales ? `${inv.sales.receipt_no} · ${dateTime(inv.sales.created_at || inv.created_at)}` : dateTime(inv.created_at)}
                        {inv.sales && Number(inv.sales.balance_due) > 0 && (
                          <span className="text-[color:var(--warning)]"> · due {money(inv.sales.balance_due)}</span>
                        )}
                      </div>
                    </div>
                    <button
                      className="neu-pressable px-3 py-1.5 text-xs flex items-center gap-1 shrink-0"
                      onClick={() => void printCustomerInvoice(inv)}
                    >
                      <Printer className="h-3 w-3" /> Print
                    </button>
                  </div>
                ))}
              </div>
            )}
          </motion.div>
        </div>
      )}

      {printInvoice && <InvoicePrint invoice={printInvoice} />}
    </div>
  );
}

function Stat({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone?: "warning" | "danger";
}) {
  return (
    <div className="neu p-5">
      <div
        className={`text-2xl font-bold tracking-tight ${
          tone === "warning"
            ? "text-[color:var(--warning)]"
            : tone === "danger"
              ? "text-destructive"
              : ""
        }`}
      >
        {value}
      </div>
      <div className="text-xs text-muted-foreground mt-1">{label}</div>
    </div>
  );
}
