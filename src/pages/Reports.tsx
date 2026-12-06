import { useEffect, useMemo, useState } from "react";
import { motion } from "framer-motion";
import { Download, FileText, TrendingUp, Package, CreditCard, WifiOff, Wallet } from "lucide-react";
import { supabase, apiCall } from "@/integrations/api/client";
import { PageHeader } from "@/components/PageHeader";
import { money, qty, dateShort, dateTime } from "@/lib/format";
import { cacheGet, cacheSet, listRecords } from "@/lib/offline-db";
import { useAuth } from "@/lib/auth";
import { useSyncStatus } from "@/hooks/useSyncStatus";
import {
  getPendingSales,
  getPendingStockDeltas,
  pendingCreditByCustomer,
} from "@/lib/offline-actions";
import { customersWithUnallocatedPayments } from "@/lib/credit-reconciliation";

type Tab = "sales" | "inventory" | "credit" | "payments";
type Source = "server" | "cache" | "local";

interface CachedReport {
  rows: any[];
  cached_at: number;
}

export default function Reports() {
  const { user } = useAuth();
  const live = useSyncStatus();
  const [tab, setTab] = useState<Tab>("sales");
  const [from, setFrom] = useState(() => {
    const d = new Date(); d.setDate(d.getDate() - 30);
    return d.toISOString().slice(0, 10);
  });
  const [to, setTo] = useState(() => new Date().toISOString().slice(0, 10));

  const [sales, setSales] = useState<any[]>([]);
  const [stock, setStock] = useState<any[]>([]);
  const [credit, setCredit] = useState<any[]>([]);
  const [staleAt, setStaleAt] = useState<number | null>(null);
  const [source, setSource] = useState<Source>("server");
  const [pendingInfo, setPendingInfo] = useState({ salesCount: 0, salesTotal: 0, repayments: 0 });
  const [unallocatedCustomers, setUnallocatedCustomers] = useState<Set<string>>(new Set());

  useEffect(() => {
    let cancelled = false;
    const start = new Date(from + "T00:00:00").toISOString();
    const end = new Date(to + "T23:59:59").toISOString();
    const cacheKey = `reports_${tab}_${tab === "sales" ? `${from}_${to}` : "current"}`;

    (async () => {
      const userId = user?.id ?? "";
      const [pendingSales, pendingRepayments, pendingDeltas] = userId
        ? await Promise.all([
            getPendingSales(userId),
            pendingCreditByCustomer(userId),
            getPendingStockDeltas(userId),
          ])
        : [[], new Map<string, number>(), new Map<string, number>()];
      if (cancelled) return;

      const pendingInRange = pendingSales.filter((p) => p.created_at >= start && p.created_at <= end);
      setPendingInfo({
        salesCount: pendingInRange.length,
        salesTotal: pendingInRange.reduce((s, p) => s + p.total, 0),
        repayments: Array.from(pendingRepayments.values()).reduce((s, v) => s + v, 0),
      });

      let rows: any[] = [];
      let nextSource: Source = "server";
      let nextStaleAt: number | null = null;

      try {
        if (tab === "sales") {
          const { data, error } = await supabase
            .from("sales")
            .select("id,receipt_no,total,amount_paid,balance_due,sale_type,channel,payment_status,created_at,customer_id,customers(name)")
            .gte("created_at", start).lte("created_at", end)
            .order("created_at", { ascending: false }).limit(5000);
          if (error) throw error;
          rows = data ?? [];
        } else if (tab === "inventory") {
          const { data, error } = await supabase
            .from("product_stock")
            .select("id,product_id,branch_id,quantity,product:products(name,sku,unit,cost_price,selling_price,reorder_level),branch:branches(name)");
          if (error) throw error;
          rows = data ?? [];
        } else {
          const { data, error } = await supabase
            .from("customers")
            .select("id,name,phone,credit_limit,current_balance")
            .gt("current_balance", 0)
            .order("current_balance", { ascending: false });
          if (error) throw error;
          rows = data ?? [];
        }
        void cacheSet<CachedReport>(cacheKey, { rows, cached_at: Date.now() });
      } catch {
        if (cancelled) return;
        const cached = await cacheGet<CachedReport>(cacheKey);
        if (cached) {
          rows = cached.rows;
          nextSource = "cache";
          nextStaleAt = cached.cached_at;
        } else {
          nextSource = "local";
          nextStaleAt = Date.now();
          if (tab === "sales") {
            const [localSales, localCustomers] = await Promise.all([
              listRecords<any>("sales"),
              listRecords<any>("customers"),
            ]);
            const names = new Map(localCustomers.map((c) => [c.id, c.name]));
            rows = localSales
              .filter((s) => s.created_at >= start && s.created_at <= end)
              .sort((a, b) => (a.created_at < b.created_at ? 1 : -1))
              .map((s) => ({ ...s, customers: s.customer_id ? { name: names.get(s.customer_id) ?? null } : null }));
          } else if (tab === "inventory") {
            const [localStock, localProducts, localBranches] = await Promise.all([
              listRecords<any>("product_stock"),
              listRecords<any>("products"),
              listRecords<any>("branches"),
            ]);
            const products = new Map(localProducts.map((p) => [p.id, p]));
            const branches = new Map(localBranches.map((b) => [b.id, b.name]));
            rows = localStock.map((r) => ({
              id: r.id,
              product_id: r.product_id,
              branch_id: r.branch_id,
              quantity: r.quantity,
              product: products.get(r.product_id) ?? null,
              branch: r.branch_id ? { name: branches.get(r.branch_id) ?? null } : null,
            }));
          } else {
            const localCustomers = await listRecords<any>("customers");
            rows = localCustomers
              .filter((c) => Number(c.current_balance) > 0)
              .sort((a, b) => Number(b.current_balance) - Number(a.current_balance));
          }
        }
      }
      if (cancelled) return;

      if (tab === "sales" && pendingInRange.length > 0) {
        const localCustomers = await listRecords<any>("customers");
        const names = new Map(localCustomers.map((c) => [c.id, c.name]));
        const pendingRows = pendingInRange.map((p) => ({
          id: `pending:${p.op_id}`,
          receipt_no: `QUEUED-${p.op_id.slice(0, 8).toUpperCase()}`,
          created_at: p.created_at,
          total: p.total,
          amount_paid: p.paid,
          balance_due: p.balance_due,
          sale_type: p.sale_type,
          channel: p.channel ?? "retail",
          payment_status: "queued",
          pending_sync: true,
          customers: p.customer_id && names.has(p.customer_id) ? { name: names.get(p.customer_id) } : null,
        }));
        rows = [...pendingRows, ...rows];
      }

      if (tab === "inventory" && pendingDeltas.size > 0) {
        rows = rows.map((r) => ({
          ...r,
          _delta:
            r.product_id && r.branch_id
              ? pendingDeltas.get(`${r.branch_id}|${r.product_id}`) ?? 0
              : 0,
        }));
      }

      // Customers with repayments not linked to a specific sale: their stored
      // per-sale balances cannot be reconciled to the customer ledger until an
      // allocation policy is decided (DI-5). Flag those rows honestly.
      if (tab === "sales") {
        try {
          const { data: pays, error: payErr } = await supabase
            .from("credit_payments")
            .select("customer_id,sale_id,amount")
            .limit(5000);
          if (payErr) throw payErr;
          setUnallocatedCustomers(customersWithUnallocatedPayments((pays ?? []) as any[]));
        } catch {
          const localPays = await listRecords<any>("credit_payments");
          setUnallocatedCustomers(customersWithUnallocatedPayments(localPays));
        }
      } else {
        setUnallocatedCustomers(new Set());
      }
      if (cancelled) return;
      if (tab === "sales") setSales(rows);
      else if (tab === "inventory") setStock(rows);
      else setCredit(rows);
      setSource(nextSource);
      setStaleAt(nextStaleAt);
    })();
    return () => { cancelled = true; };
  }, [tab, from, to, user?.id, live.lastSyncedAt]);

  const download = () => {
    let rows: any[] = [];
    let name = "";
    if (tab === "sales") {
      name = "sales-report";
      rows = sales.map((s) => ({
        Receipt: s.receipt_no,
        Date: new Date(s.created_at).toISOString(),
        Customer: s.customers?.name ?? "",
        Type: s.sale_type,
        Channel: s.channel ?? "retail",
        Status: s.payment_status,
        Total: s.total,
        Paid: s.amount_paid,
        Balance: s.balance_due,
      }));
    } else if (tab === "inventory") {
      name = "inventory-report";
      rows = stock.map((r) => ({
        Product: r.product?.name,
        SKU: r.product?.sku ?? "",
        Branch: r.branch?.name,
        Unit: r.product?.unit,
        Quantity: r.quantity,
        QueuedDelta: r._delta ?? 0,
        Cost: r.product?.cost_price,
        Price: r.product?.selling_price,
        StockValue: Number(r.quantity) * Number(r.product?.cost_price ?? 0),
      }));
    } else {
      name = "credit-report";
      rows = credit.map((c) => ({
        Customer: c.name,
        Phone: c.phone ?? "",
        CreditLimit: c.credit_limit,
        Balance: c.current_balance,
      }));
    }
    const headers = Object.keys(rows[0] ?? { info: "no data" });
    const csv = [
      headers.join(","),
      ...rows.map((r) => headers.map((h) => JSON.stringify(r[h] ?? "")).join(",")),
    ].join("\n");
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = `${name}-${to}.csv`; a.click();
    URL.revokeObjectURL(url);
  };

  const totalSales = sales.reduce((s, r) => s + Number(r.total), 0);
  const totalPaid = sales.reduce((s, r) => s + Number(r.amount_paid), 0);
  const wholesaleSales = sales.filter((s) => s.channel === "wholesale");
  const wholesaleTotal = wholesaleSales.reduce((s, r) => s + Number(r.total), 0);
  const retailTotal = totalSales - wholesaleTotal;
  const stockValue = stock.reduce((s, r) => s + Number(r.quantity) * Number(r.product?.cost_price ?? 0), 0);
  const totalCredit = credit.reduce((s, r) => s + Number(r.current_balance), 0);
  const queuedStockMoves = stock.filter((r) => Number(r._delta ?? 0) !== 0).length;

  const offline = typeof navigator !== "undefined" && !navigator.onLine;

  const bannerText = useMemo(() => {
    if (source === "cache" && staleAt) {
      return `Cached report from ${dateTime(new Date(staleAt).toISOString())}. Not real-time — server changes after that point and queued operations are not reflected in the stored copy.`;
    }
    if (source === "local") {
      return `Server unavailable — computed from this device's synced copy${live.lastSyncedAt ? ` (last synced ${dateTime(new Date(live.lastSyncedAt).toISOString())})` : ""}. Not confirmed server figures.`;
    }
    return null;
  }, [source, staleAt, live.lastSyncedAt]);

  return (
    <div className="max-w-7xl mx-auto">
      <PageHeader
        title="Reports"
        subtitle="Sales, inventory and credit analytics"
        actions={
          <button onClick={download} className="neu-btn px-4 py-2 flex items-center gap-2 text-sm">
            <Download className="h-4 w-4" /> Export CSV
          </button>
        }
      />

      <p className="text-xs text-muted-foreground -mt-3 mb-4">
        {live.lastSyncedAt
          ? `Last successful sync: ${dateTime(new Date(live.lastSyncedAt).toISOString())}`
          : "No successful sync yet on this device."}
        {offline && " · Offline"}
      </p>

      <div className="flex flex-wrap gap-3 mb-6">
        {([
          { key: "sales", label: "Sales", icon: TrendingUp },
          { key: "inventory", label: "Inventory", icon: Package },
          { key: "credit", label: "Credit", icon: CreditCard },
          { key: "payments", label: "Payments", icon: Wallet },
        ] as { key: Tab; label: string; icon: any }[]).map((t) => (
          <button
            key={t.key}
            onClick={() => setTab(t.key)}
            className={`px-4 py-2 rounded-xl text-sm flex items-center gap-2 transition ${
              tab === t.key ? "neu-primary text-primary-foreground" : "neu-btn"
            }`}
          >
            <t.icon className="h-4 w-4" /> {t.label}
          </button>
        ))}
        {(tab === "sales" || tab === "payments") && (
          <div className="ml-auto flex gap-2">
            <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="neu-input px-3 py-2 text-sm" />
            <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="neu-input px-3 py-2 text-sm" />
          </div>
        )}
      </div>

      {bannerText && (
        <div className="neu p-3 mb-3 flex items-center gap-2 text-xs text-[color:var(--warning)]">
          <WifiOff className="h-4 w-4" />
          {bannerText}
        </div>
      )}

      {tab === "sales" && pendingInfo.salesCount > 0 && (
        <div className="neu-inset-sm px-3 py-2 mb-3 text-xs text-[color:var(--warning)]">
          Includes {pendingInfo.salesCount} queued offline sale{pendingInfo.salesCount === 1 ? "" : "s"} worth{" "}
          {money(pendingInfo.salesTotal)} (marked QUEUED). These post only when the server accepts them.
        </div>
      )}
      {tab === "inventory" && queuedStockMoves > 0 && (
        <div className="neu-inset-sm px-3 py-2 mb-3 text-xs text-[color:var(--warning)]">
          {queuedStockMoves} product{queuedStockMoves === 1 ? " has" : "s have"} queued stock movements not yet
          confirmed. The "Queued Δ" column shows the local projected change; totals use confirmed quantities.
        </div>
      )}
      {tab === "sales" && unallocatedCustomers.size > 0 && (
        <div className="neu-inset-sm px-3 py-2 mb-3 text-xs text-[color:var(--warning)]">
          {unallocatedCustomers.size} customer{unallocatedCustomers.size === 1 ? " has" : "s have"} repayments
          not linked to a specific sale. Per-sale Balance figures are stored
          snapshots and may overstate what is owed; the Credit tab shows the
          authoritative customer ledger.
        </div>
      )}
      {tab === "credit" && pendingInfo.repayments > 0 && (
        <div className="neu-inset-sm px-3 py-2 mb-3 text-xs text-[color:var(--warning)]">
          {money(pendingInfo.repayments)} of offline credit repayments are queued and not included in these
          balances until the server accepts them.
        </div>
      )}

      {tab === "sales" && (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
            <Stat label="Transactions" value={String(sales.length)} />
            <Stat label="Revenue" value={money(totalSales)} />
            <Stat label="Collected" value={money(totalPaid)} />
            <Stat label="Outstanding (sale-level)" value={money(totalSales - totalPaid)} />
          </div>
          <div className="text-xs text-muted-foreground mb-4 -mt-3">
            Channel split — Retail: <span className="font-semibold text-foreground">{money(retailTotal)}</span>
            {" · "}Wholesale: <span className="font-semibold text-foreground">{money(wholesaleTotal)}</span>
            {" · "}{wholesaleSales.length} wholesale txn{wholesaleSales.length === 1 ? "" : "s"}
          </div>
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="neu p-4 overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-muted-foreground border-b border-border">
                  <th className="py-2 px-3">Receipt</th>
                  <th className="py-2 px-3">Date</th>
                  <th className="py-2 px-3">Customer</th>
                  <th className="py-2 px-3">Type</th>
                  <th className="py-2 px-3">Channel</th>
                  <th className="py-2 px-3">Status</th>
                  <th className="py-2 px-3 text-right">Total</th>
                  <th className="py-2 px-3 text-right">Balance</th>
                </tr>
              </thead>
              <tbody>
                {sales.length === 0 && (
                  <tr><td colSpan={8} className="py-8 text-center text-muted-foreground">
                    <FileText className="h-6 w-6 mx-auto mb-2 opacity-50" />
                    No sales in this range
                  </td></tr>
                )}
                {sales.map((s) => (
                  <tr key={s.id} className="border-b border-border/50 hover:bg-muted/30">
                    <td className="py-2 px-3 font-medium">{s.receipt_no}</td>
                    <td className="py-2 px-3">{dateShort(s.created_at)}</td>
                    <td className="py-2 px-3">{s.customers?.name ?? "—"}</td>
                    <td className="py-2 px-3 capitalize">{s.sale_type}</td>
                    <td className="py-2 px-3 capitalize">
                      {s.channel ?? "retail"}
                      {s.channel === "wholesale" && (
                        <span className="ml-1 text-[10px] font-bold uppercase tracking-wide px-1 py-0.5 rounded bg-amber-500/15 text-amber-600">WSL</span>
                      )}
                    </td>
                    <td className="py-2 px-3 capitalize">
                      {s.payment_status}
                      {s.pending_sync && (
                        <span className="ml-2 text-[10px] uppercase tracking-wide text-[color:var(--warning)]">queued</span>
                      )}
                    </td>
                    <td className="py-2 px-3 text-right">{money(s.total)}</td>
                    <td className="py-2 px-3 text-right">
                      {money(s.balance_due)}
                      {Number(s.balance_due) > 0 && s.customer_id && unallocatedCustomers.has(String(s.customer_id)) && (
                        <span
                          className="block text-[10px] text-[color:var(--warning)]"
                          title="Customer has repayments not linked to a specific sale — stored balance may include amounts already paid."
                        >
                          unreconciled
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </motion.div>
        </>
      )}

      {tab === "inventory" && (
        <>
          <div className="grid grid-cols-2 md:grid-cols-3 gap-4 mb-6">
            <Stat label="SKUs Tracked" value={String(stock.length)} />
            <Stat label="Total Units" value={qty(stock.reduce((s, r) => s + Number(r.quantity), 0))} />
            <Stat label="Stock Value (cost)" value={money(stockValue)} />
          </div>
          <div className="neu p-4 overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-muted-foreground border-b border-border">
                  <th className="py-2 px-3">Product</th>
                  <th className="py-2 px-3">Branch</th>
                  <th className="py-2 px-3 text-right">Qty</th>
                  <th className="py-2 px-3 text-right">Queued Δ</th>
                  <th className="py-2 px-3 text-right">Cost</th>
                  <th className="py-2 px-3 text-right">Price</th>
                  <th className="py-2 px-3 text-right">Value</th>
                </tr>
              </thead>
              <tbody>
                {stock.map((r, i) => (
                  <tr key={r.id ?? i} className="border-b border-border/50 hover:bg-muted/30">
                    <td className="py-2 px-3">
                      <div className="font-medium">{r.product?.name}</div>
                      <div className="text-xs text-muted-foreground">{r.product?.sku ?? "—"} · {r.product?.unit}</div>
                    </td>
                    <td className="py-2 px-3">{r.branch?.name}</td>
                    <td className={`py-2 px-3 text-right ${Number(r.quantity) <= Number(r.product?.reorder_level ?? 0) ? "text-[color:var(--warning)] font-semibold" : ""}`}>
                      {qty(r.quantity)}
                    </td>
                    <td className="py-2 px-3 text-right">
                      {Number(r._delta ?? 0) !== 0 ? (
                        <span className="text-[color:var(--warning)]">
                          {Number(r._delta) > 0 ? "+" : ""}{qty(r._delta)}
                        </span>
                      ) : "—"}
                    </td>
                    <td className="py-2 px-3 text-right">{money(r.product?.cost_price)}</td>
                    <td className="py-2 px-3 text-right">{money(r.product?.selling_price)}</td>
                    <td className="py-2 px-3 text-right">{money(Number(r.quantity) * Number(r.product?.cost_price ?? 0))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {tab === "credit" && (
        <>
          <div className="grid grid-cols-2 md:grid-cols-3 gap-4 mb-6">
            <Stat label="Debtors" value={String(credit.length)} />
            <Stat label="Total Owed" value={money(totalCredit)} />
            <Stat label="Avg Balance" value={money(credit.length ? totalCredit / credit.length : 0)} />
          </div>
          <div className="neu p-4 overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-muted-foreground border-b border-border">
                  <th className="py-2 px-3">Customer</th>
                  <th className="py-2 px-3">Phone</th>
                  <th className="py-2 px-3 text-right">Limit</th>
                  <th className="py-2 px-3 text-right">Balance</th>
                  <th className="py-2 px-3 text-right">% Used</th>
                </tr>
              </thead>
              <tbody>
                {credit.length === 0 && (
                  <tr><td colSpan={5} className="py-8 text-center text-muted-foreground">No outstanding credit</td></tr>
                )}
                {credit.map((c) => {
                  const used = Number(c.credit_limit) > 0 ? (Number(c.current_balance) / Number(c.credit_limit)) * 100 : 0;
                  return (
                    <tr key={c.id} className="border-b border-border/50 hover:bg-muted/30">
                      <td className="py-2 px-3 font-medium">{c.name}</td>
                      <td className="py-2 px-3">{c.phone ?? "—"}</td>
                      <td className="py-2 px-3 text-right">{money(c.credit_limit)}</td>
                      <td className="py-2 px-3 text-right font-semibold">{money(c.current_balance)}</td>
                      <td className={`py-2 px-3 text-right ${used > 80 ? "text-[color:var(--warning)]" : ""}`}>
                        {used.toFixed(0)}%
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
      {tab === "payments" && <PaymentsPanel from={from} to={to} />}
    </div>
  );
}

/* Canonical payment statistics + Till/Paybill reconciliation. Derived
 * exclusively from server payment rows — never UI counters. */
function PaymentsPanel({ from, to }: { from: string; to: string }) {
  const [stats, setStats] = useState<any[] | null>(null);
  const [recon, setRecon] = useState<any[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const [s, r] = await Promise.all([
        apiCall<{ rows: any[] }>("/payments/stats", { query: { from, to } }),
        apiCall<{ rows: any[] }>("/payments/reconcile", { query: { from, to } }),
      ]);
      if (cancelled) return;
      if (s.error) { setError(s.error.message); return; }
      setError(null);
      setStats(s.data?.rows ?? []);
      setRecon(r.data?.rows ?? []);
    })();
    return () => { cancelled = true; };
  }, [from, to]);

  if (error) {
    return <div className="neu p-4 text-sm text-muted-foreground">{error}</div>;
  }
  if (!stats) return <div className="neu p-4 text-sm text-muted-foreground">Loading…</div>;

  const METHOD_LABELS: Record<string, string> = {
    cash: "Cash", mpesa: "M-Pesa (legacy)", mpesa_till: "M-Pesa Till",
    mpesa_paybill: "M-Pesa Paybill", mpesa_stk: "M-Pesa STK Push",
    card: "Card", bank_transfer: "Bank transfer", credit: "Credit",
    other: "Other", cheque: "Cheque", bank_deposit: "Bank deposit", refund: "Refund",
  };
  const STATUS_TONE: Record<string, string> = {
    confirmed: "text-[color:var(--success)]",
    pending: "text-[color:var(--warning)]",
    reversed: "text-[color:var(--destructive)]",
  };

  return (
    <div className="space-y-6">
      <div className="neu p-4">
        <h3 className="font-semibold text-sm mb-3">Receipts by method, status &amp; destination</h3>
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-muted-foreground border-b border-border">
              <th className="py-2 px-2">Method</th>
              <th className="py-2 px-2">Status</th>
              <th className="py-2 px-2">Confirmation</th>
              <th className="py-2 px-2">Destination</th>
              <th className="py-2 px-2 text-right">Payments</th>
              <th className="py-2 px-2 text-right">Total</th>
            </tr>
          </thead>
          <tbody>
            {stats.map((r, i) => (
              <tr key={i} className="border-b border-border/50">
                <td className="py-2 px-2 font-medium">{METHOD_LABELS[r.method] ?? r.method}</td>
                <td className={`py-2 px-2 ${STATUS_TONE[r.status] ?? ""}`}>{r.status}</td>
                <td className="py-2 px-2 text-muted-foreground">{r.confirmation ?? "—"}</td>
                <td className="py-2 px-2 text-muted-foreground">{r.destination_account ?? "—"}</td>
                <td className="py-2 px-2 text-right">{r.payments_count}</td>
                <td className="py-2 px-2 text-right font-medium">{money(Number(r.total_amount))}</td>
              </tr>
            ))}
            {stats.length === 0 && (
              <tr><td colSpan={6} className="py-4 text-center text-muted-foreground">No payments in range</td></tr>
            )}
          </tbody>
        </table>
      </div>

      <div className="neu p-4">
        <h3 className="font-semibold text-sm mb-1">M-Pesa reconciliation (Till / Paybill / legacy)</h3>
        <p className="text-[11px] text-muted-foreground mb-3">
          Recorded POS receipts for manual matching against M-Pesa statements. Confirmation is
          cashier-attested for Till/Paybill — verify against the provider statement before reconciling.
        </p>
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-muted-foreground border-b border-border">
              <th className="py-2 px-2">Date</th>
              <th className="py-2 px-2">Receipt</th>
              <th className="py-2 px-2">Method</th>
              <th className="py-2 px-2">Reference</th>
              <th className="py-2 px-2">Destination</th>
              <th className="py-2 px-2">Confirmed by</th>
              <th className="py-2 px-2 text-right">Amount</th>
            </tr>
          </thead>
          <tbody>
            {(recon ?? []).map((r) => (
              <tr key={r.id} className="border-b border-border/50">
                <td className="py-2 px-2">{dateTime(r.created_at)}</td>
                <td className="py-2 px-2">{r.receipt_no ?? "—"}</td>
                <td className="py-2 px-2">{METHOD_LABELS[r.method] ?? r.method}</td>
                <td className="py-2 px-2 font-mono text-xs">{r.transaction_id ?? r.reference ?? "—"}</td>
                <td className="py-2 px-2 text-muted-foreground">{r.destination_account ?? "—"}</td>
                <td className="py-2 px-2 text-muted-foreground">{r.confirmed_by ?? "—"}</td>
                <td className="py-2 px-2 text-right font-medium">{money(Number(r.amount))}</td>
              </tr>
            ))}
            {(recon ?? []).length === 0 && (
              <tr><td colSpan={7} className="py-4 text-center text-muted-foreground">No M-Pesa receipts in range</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="neu p-4">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="text-xl font-bold mt-1">{value}</div>
    </div>
  );
}
