import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { motion } from "framer-motion";
import { Receipt, Search, User, Eye, X, Printer, Clock } from "lucide-react";
import { supabase } from "@/integrations/api/client";
import { PageHeader } from "@/components/PageHeader";
import { ReceiptPrint } from "@/components/ReceiptPrint";
import { money, qty, dateTime } from "@/lib/format";
import { useAuth } from "@/lib/auth";
import { useWholesaleSales, type WholesaleSale } from "@/hooks/useWholesaleSales";
import { useOnlineStatus } from "@/components/OfflineNotice";
import { listRecords } from "@/lib/offline-db";

const STATUS: Record<string, string> = {
  paid: "text-[color:var(--success)]",
  partial: "text-[color:var(--warning)]",
  credit: "text-destructive",
  void: "text-muted-foreground",
};

type SyncFilter = "all" | "synced" | "pending";

/**
 * Distributor sales history — wholesale-channel transactions only. Retail
 * sales never appear here because the query is filtered on the canonical
 * `sales.channel` column.
 */
export default function DistributorSales() {
  const { user } = useAuth();
  const { data, isLoading } = useWholesaleSales(1000);
  const online = useOnlineStatus();

  const [search, setSearch] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [cashierId, setCashierId] = useState("");
  const [method, setMethod] = useState("");
  const [syncFilter, setSyncFilter] = useState<SyncFilter>("all");
  const [detail, setDetail] = useState<WholesaleSale | null>(null);

  const sales = useMemo(() => data?.sales ?? [], [data]);

  // Cashier display names. Managers can read all profiles; cashiers only see
  // their own (server row-scope), so unresolved names fall back to a short id.
  const { data: profiles = [] } = useQuery<{ id: string; full_name: string | null; email: string | null }[]>({
    queryKey: ["profiles_min", user?.id],
    queryFn: async () => {
      try {
        const { data, error } = await supabase.from("profiles").select("id,full_name,email");
        if (error) throw error;
        return data ?? [];
      } catch {
        return listRecords<{ id: string; full_name: string | null; email: string | null }>("profiles");
      }
    },
  });
  const nameOf = useMemo(() => {
    const map = new Map(profiles.map((p) => [p.id, p.full_name ?? p.email ?? p.id.slice(0, 8)]));
    return (id?: string | null) => (id ? map.get(id) ?? `${id.slice(0, 8)}…` : "This device");
  }, [profiles]);

  const cashierOptions = useMemo(() => {
    const ids = new Set(sales.map((s) => s.cashier_id).filter(Boolean) as string[]);
    return [...ids].map((id) => ({ id, name: nameOf(id) }));
  }, [sales, nameOf]);

  const methodOptions = useMemo(() => {
    const set = new Set<string>();
    for (const s of sales) for (const p of s.payments ?? []) set.add(String(p.method));
    return [...set].sort();
  }, [sales]);

  const filtered = useMemo(() => {
    const s = search.trim().toLowerCase();
    const fromTs = from ? new Date(`${from}T00:00:00`).getTime() : null;
    const toTs = to ? new Date(`${to}T23:59:59.999`).getTime() : null;
    return sales.filter((x) => {
      if (s && !(x.receipt_no.toLowerCase().includes(s) || (x.customers?.name ?? "").toLowerCase().includes(s))) return false;
      const t = new Date(x.created_at).getTime();
      if (fromTs != null && t < fromTs) return false;
      if (toTs != null && t > toTs) return false;
      if (cashierId && x.cashier_id !== cashierId) return false;
      if (method && !(x.payments ?? []).some((p) => p.method === method)) return false;
      if (syncFilter === "pending" && !x.pending_sync) return false;
      if (syncFilter === "synced" && x.pending_sync) return false;
      return true;
    });
  }, [sales, search, from, to, cashierId, method, syncFilter]);

  return (
    <div className="max-w-7xl mx-auto">
      <PageHeader
        title="Wholesale Sales"
        subtitle="Distributor transactions — wholesale channel only"
      />

      {!online && (
        <div className="neu-inset-sm px-3 py-2 mb-4 text-xs text-[color:var(--warning)]">
          Offline — showing wholesale sales cached on this device, including queued sales pending sync.
        </div>
      )}

      <div className="neu p-4 mb-4 flex flex-wrap items-center gap-2">
        <div className="neu-inset-sm flex items-center gap-2 px-3 py-2 flex-1 min-w-[200px]">
          <Search className="h-4 w-4 text-muted-foreground" />
          <input value={search} onChange={(e) => setSearch(e.target.value)}
            placeholder="Search receipt or customer…"
            className="flex-1 bg-transparent outline-none text-sm" />
        </div>
        <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="neu-input text-sm py-2" title="From date" />
        <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="neu-input text-sm py-2" title="To date" />
        <select value={cashierId} onChange={(e) => setCashierId(e.target.value)} className="neu-input text-sm py-2">
          <option value="">All cashiers</option>
          {cashierOptions.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <select value={method} onChange={(e) => setMethod(e.target.value)} className="neu-input text-sm py-2">
          <option value="">All payment methods</option>
          {methodOptions.map((m) => <option key={m} value={m} className="capitalize">{m}</option>)}
        </select>
        <select value={syncFilter} onChange={(e) => setSyncFilter(e.target.value as SyncFilter)} className="neu-input text-sm py-2">
          <option value="all">All sync states</option>
          <option value="synced">Synced</option>
          <option value="pending">Pending sync</option>
        </select>
        {(search || from || to || cashierId || method || syncFilter !== "all") && (
          <button
            className="neu-pressable px-3 py-2 text-xs"
            onClick={() => { setSearch(""); setFrom(""); setTo(""); setCashierId(""); setMethod(""); setSyncFilter("all"); }}
          >
            Reset
          </button>
        )}
      </div>

      <div className="neu p-2 overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs uppercase tracking-wider text-muted-foreground">
              <th className="p-3">Receipt</th>
              <th className="p-3">When</th>
              <th className="p-3">Customer</th>
              <th className="p-3">Cashier</th>
              <th className="p-3">Type</th>
              <th className="p-3">Status</th>
              <th className="p-3 text-right">Total</th>
              <th className="p-3"></th>
            </tr>
          </thead>
          <tbody>
            {isLoading && <tr><td colSpan={8} className="p-6 text-center text-muted-foreground">Loading…</td></tr>}
            {!isLoading && filtered.length === 0 && (
              <tr><td colSpan={8} className="p-8 text-center text-muted-foreground">No wholesale sales match.</td></tr>
            )}
            {filtered.map((s) => (
              <tr key={s.id} className="border-t border-border/50">
                <td className="p-3 font-mono text-xs">
                  {s.receipt_no}
                  {s.pending_sync && (
                    <span className="ml-1.5 inline-flex items-center gap-0.5 text-[9px] font-bold uppercase text-[color:var(--warning)]">
                      <Clock className="h-2.5 w-2.5" /> pending
                    </span>
                  )}
                </td>
                <td className="p-3 text-xs">{dateTime(s.created_at)}</td>
                <td className="p-3">{s.customers?.name ?? "Walk-in"}</td>
                <td className="p-3 text-xs text-muted-foreground">{s.pending_sync ? "This device" : nameOf(s.cashier_id)}</td>
                <td className="p-3 capitalize">
                  {s.sale_type}
                  <span className="ml-1.5 text-[10px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-600">
                    WSL
                  </span>
                </td>
                <td className={`p-3 text-xs font-semibold uppercase ${STATUS[s.payment_status] ?? ""}`}>{s.payment_status}</td>
                <td className="p-3 text-right font-bold">{money(s.total)}</td>
                <td className="p-3">
                  <button className="neu-pressable p-2" onClick={() => setDetail(s)} title="View / reprint receipt">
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
                  <span className="text-[10px] font-bold uppercase tracking-wide px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-600">
                    Wholesale
                  </span>
                </div>
                <div className="text-xs text-muted-foreground">{dateTime(detail.created_at)}</div>
                {detail.pending_sync && (
                  <div className="text-[11px] text-[color:var(--warning)] mt-0.5">Pending sync — not yet confirmed by the server.</div>
                )}
              </div>
              <div className="flex items-center gap-2">
                <button onClick={() => window.print()} className="neu-pressable px-3 py-2 text-xs flex items-center gap-1.5">
                  <Printer className="h-3.5 w-3.5" /> Print
                </button>
                <button onClick={() => setDetail(null)} className="neu-pressable p-2"><X className="h-4 w-4" /></button>
              </div>
            </div>

            <div className="neu-inset-sm p-3 mb-3 flex items-center gap-2 text-sm">
              <User className="h-3.5 w-3.5 text-muted-foreground" />
              <span>{detail.customers?.name ?? "Walk-in"}</span>
              <span className="ml-auto text-xs text-muted-foreground">
                {detail.pending_sync ? "This device" : nameOf(detail.cashier_id)}
                {detail.branches?.name ? ` · ${detail.branches.name}` : ""}
              </span>
            </div>

            <div className="neu-inset-sm p-3 mb-3">
              <div className="text-xs uppercase text-muted-foreground mb-2">Items</div>
              <div className="space-y-1.5">
                {detail.sale_items.map((it, i) => (
                  <div key={i} className="flex items-center justify-between text-sm">
                    <div className="min-w-0 flex-1">
                      <div className="truncate">{it.product_name}</div>
                      <div className="text-xs text-muted-foreground">
                        {qty(it.quantity)} × {money(it.unit_price)}
                        {it.price_tier ? ` · ${it.price_tier} price` : ""}
                      </div>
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
              {detail.payments.length === 0 && (
                <div className="text-xs text-muted-foreground">
                  {detail.pending_sync ? "Recorded locally — payment detail syncs with the sale." : "None recorded."}
                </div>
              )}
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
          </motion.div>
          <ReceiptPrint sale={detail} />
        </div>
      )}
    </div>
  );
}
