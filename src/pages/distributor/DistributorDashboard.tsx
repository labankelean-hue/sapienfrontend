import { useMemo, useState } from "react";
import { motion } from "framer-motion";
import { Link } from "react-router-dom";
import { Store, Receipt, Package, TrendingUp, Clock, ArrowRight } from "lucide-react";
import { money, qty, dateTime } from "@/lib/format";
import { useWholesaleSales, type WholesaleSale } from "@/hooks/useWholesaleSales";
import { useOnlineStatus } from "@/components/OfflineNotice";

const PERIODS = [
  { key: "today", label: "Today" },
  { key: "7d", label: "7 days" },
  { key: "30d", label: "30 days" },
  { key: "all", label: "All time" },
] as const;

type Period = (typeof PERIODS)[number]["key"];

function inPeriod(iso: string, period: Period): boolean {
  if (period === "all") return true;
  const d = new Date(iso);
  const now = new Date();
  if (period === "today") {
    return d.toDateString() === now.toDateString();
  }
  const days = period === "7d" ? 7 : 30;
  return now.getTime() - d.getTime() <= days * 24 * 60 * 60 * 1000;
}

function unitsOf(s: WholesaleSale): number {
  return s.sale_items.reduce((sum, i) => sum + Number(i.quantity ?? 0), 0);
}

/**
 * Distributor dashboard — every figure is computed from persisted wholesale
 * sales (`sales.channel = 'wholesale'`) plus queued outbox sales. Retail
 * transactions are excluded by construction.
 */
export default function DistributorDashboard() {
  const { data, isLoading } = useWholesaleSales(1000);
  const online = useOnlineStatus();
  const [period, setPeriod] = useState<Period>("today");

  const sales = useMemo(() => data?.sales ?? [], [data]);
  const confirmed = sales.filter((s) => !s.pending_sync);
  const pendingCount = sales.length - confirmed.length;

  const scoped = useMemo(() => sales.filter((s) => inPeriod(s.created_at, period)), [sales, period]);
  const scopedConfirmed = scoped.filter((s) => !s.pending_sync);

  const revenue = scopedConfirmed.reduce((s, r) => s + Number(r.total ?? 0), 0);
  const count = scopedConfirmed.length;
  const units = scopedConfirmed.reduce((s, r) => s + unitsOf(r), 0);
  const avg = count > 0 ? revenue / count : 0;

  const byMethod = useMemo(() => {
    const map = new Map<string, number>();
    for (const s of scopedConfirmed) {
      for (const p of s.payments ?? []) {
        const m = String(p.method ?? "other");
        map.set(m, (map.get(m) ?? 0) + Number(p.amount ?? 0));
      }
    }
    return [...map.entries()].sort((a, b) => b[1] - a[1]);
  }, [scopedConfirmed]);

  const topProducts = useMemo(() => {
    const map = new Map<string, { name: string; qty: number; revenue: number }>();
    for (const s of scopedConfirmed) {
      for (const i of s.sale_items ?? []) {
        const key = i.product_name;
        const cur = map.get(key) ?? { name: key, qty: 0, revenue: 0 };
        cur.qty += Number(i.quantity ?? 0);
        cur.revenue += Number(i.subtotal ?? 0);
        map.set(key, cur);
      }
    }
    return [...map.values()].sort((a, b) => b.revenue - a.revenue).slice(0, 8);
  }, [scopedConfirmed]);

  const recent = sales.slice(0, 8);
  const todayRevenue = confirmed.filter((s) => inPeriod(s.created_at, "today")).reduce((s, r) => s + Number(r.total ?? 0), 0);

  const cards = [
    { label: "Wholesale today", value: money(todayRevenue), icon: TrendingUp },
    { label: `Wholesale sales (${PERIODS.find((p) => p.key === period)?.label.toLowerCase()})`, value: String(count), icon: Receipt },
    { label: "Units sold", value: qty(units), icon: Package },
    { label: "Avg wholesale sale", value: money(avg), icon: Store },
  ];

  return (
    <div className="space-y-6">
      {!online && (
        <div className="neu-inset-sm px-3 py-2 text-xs text-[color:var(--warning)]">
          Offline — figures include queued wholesale sales saved on this device that the server has not confirmed yet.
        </div>
      )}
      {pendingCount > 0 && (
        <div className="neu-inset-sm px-3 py-2 text-xs text-[color:var(--warning)] flex items-center gap-2">
          <Clock className="h-3.5 w-3.5" />
          {pendingCount} wholesale sale{pendingCount === 1 ? "" : "s"} pending sync — totals above count only confirmed sales.
        </div>
      )}

      <div className="flex items-center gap-2">
        <div className="neu p-1 flex gap-1">
          {PERIODS.map((p) => (
            <button
              key={p.key}
              onClick={() => setPeriod(p.key)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${period === p.key ? "neu-inset-sm text-primary" : "text-muted-foreground"}`}
            >
              {p.label}
            </button>
          ))}
        </div>
        <span className="text-[11px] text-muted-foreground ml-auto">Wholesale channel only — retail sales excluded</span>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {cards.map((c, i) => (
          <motion.div key={c.label} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: i * 0.04 }} className="neu p-5">
            <c.icon className="h-4 w-4 text-primary mb-2" />
            <div className="text-2xl font-bold">{isLoading ? "…" : c.value}</div>
            <div className="text-xs text-muted-foreground mt-1">{c.label}</div>
          </motion.div>
        ))}
      </div>

      <div className="grid lg:grid-cols-2 gap-4">
        <div className="neu p-4">
          <h3 className="font-semibold text-sm mb-3">Top wholesale products</h3>
          {topProducts.length === 0 ? (
            <div className="text-sm text-muted-foreground py-6 text-center">No wholesale sales in this period.</div>
          ) : (
            <div className="space-y-2">
              {topProducts.map((p, i) => (
                <div key={p.name} className="flex items-center gap-3 text-sm">
                  <span className="w-5 text-xs text-muted-foreground">{i + 1}</span>
                  <div className="flex-1 min-w-0">
                    <div className="truncate font-medium">{p.name}</div>
                    <div className="text-[11px] text-muted-foreground">{qty(p.qty)} units</div>
                  </div>
                  <span className="font-semibold">{money(p.revenue)}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="neu p-4">
          <h3 className="font-semibold text-sm mb-3">Payments collected (wholesale)</h3>
          {byMethod.length === 0 ? (
            <div className="text-sm text-muted-foreground py-6 text-center">No payments recorded in this period.</div>
          ) : (
            <div className="space-y-2">
              {byMethod.map(([method, amount]) => (
                <div key={method} className="flex items-center justify-between text-sm">
                  <span className="capitalize font-medium">{method}</span>
                  <span className="font-semibold">{money(amount)}</span>
                </div>
              ))}
            </div>
          )}
          <div className="mt-4 pt-3 border-t border-border/50 text-[11px] text-muted-foreground">
            Outstanding credit on wholesale sales is tracked per customer on the Credits page (customer ledger).
          </div>
        </div>
      </div>

      <div className="neu p-4">
        <div className="flex items-center justify-between mb-3">
          <h3 className="font-semibold text-sm">Recent wholesale transactions</h3>
          <Link to="/distributor-pos/sales" className="text-xs text-primary flex items-center gap-1 font-semibold">
            View all <ArrowRight className="h-3 w-3" />
          </Link>
        </div>
        {recent.length === 0 ? (
          <div className="text-sm text-muted-foreground py-6 text-center">No wholesale sales yet.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs uppercase tracking-wider text-muted-foreground">
                  <th className="p-2">Receipt</th>
                  <th className="p-2">When</th>
                  <th className="p-2">Customer</th>
                  <th className="p-2">Type</th>
                  <th className="p-2 text-right">Total</th>
                  <th className="p-2 text-right">Status</th>
                </tr>
              </thead>
              <tbody>
                {recent.map((s) => (
                  <tr key={s.id} className="border-t border-border/50">
                    <td className="p-2 font-mono text-xs">
                      {s.receipt_no}
                      {s.pending_sync && (
                        <span className="ml-1.5 text-[9px] font-bold uppercase text-[color:var(--warning)]">pending</span>
                      )}
                    </td>
                    <td className="p-2 text-xs">{dateTime(s.created_at)}</td>
                    <td className="p-2">{s.customers?.name ?? "Walk-in"}</td>
                    <td className="p-2 capitalize">{s.sale_type}</td>
                    <td className="p-2 text-right font-semibold">{money(s.total)}</td>
                    <td className="p-2 text-right text-xs text-muted-foreground">{s.payment_status}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
