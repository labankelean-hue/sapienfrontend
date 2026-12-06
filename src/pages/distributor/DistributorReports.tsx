import { useMemo, useState } from "react";
import { BarChart3, Printer } from "lucide-react";
import { PageHeader } from "@/components/PageHeader";
import { money, qty } from "@/lib/format";
import { useWholesaleSales, type WholesaleSale } from "@/hooks/useWholesaleSales";
import { useOnlineStatus } from "@/components/OfflineNotice";

function dayKey(iso: string): string {
  return iso.slice(0, 10);
}

/**
 * Distributor reports — wholesale channel only. All figures are derived
 * from canonical sales / sale_items / payments rows; nothing is a
 * duplicated counter. Metrics that the data model cannot support are
 * labelled unavailable rather than invented.
 */
export default function DistributorReports() {
  const { data, isLoading } = useWholesaleSales(5000);
  const online = useOnlineStatus();

  const today = new Date().toISOString().slice(0, 10);
  const [from, setFrom] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() - 30);
    return d.toISOString().slice(0, 10);
  });
  const [to, setTo] = useState(today);

  const sales = useMemo(
    () => (data?.sales ?? []).filter((s) => {
      if (s.pending_sync) return false; // reports reconcile to confirmed records only
      const d = dayKey(s.created_at);
      return d >= from && d <= to;
    }),
    [data, from, to],
  );

  const totals = useMemo(() => {
    const revenue = sales.reduce((s, r) => s + Number(r.total ?? 0), 0);
    const units = sales.reduce((s, r) => s + r.sale_items.reduce((a, i) => a + Number(i.quantity ?? 0), 0), 0);
    return { count: sales.length, revenue, units, avg: sales.length ? revenue / sales.length : 0 };
  }, [sales]);

  const byDay = useMemo(() => {
    const map = new Map<string, { count: number; revenue: number; units: number }>();
    for (const s of sales) {
      const k = dayKey(s.created_at);
      const cur = map.get(k) ?? { count: 0, revenue: 0, units: 0 };
      cur.count += 1;
      cur.revenue += Number(s.total ?? 0);
      cur.units += s.sale_items.reduce((a, i) => a + Number(i.quantity ?? 0), 0);
      map.set(k, cur);
    }
    return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [sales]);

  const byProduct = useMemo(() => {
    const map = new Map<string, { qty: number; revenue: number; sales: number }>();
    for (const s of sales) {
      for (const i of s.sale_items ?? []) {
        const cur = map.get(i.product_name) ?? { qty: 0, revenue: 0, sales: 0 };
        cur.qty += Number(i.quantity ?? 0);
        cur.revenue += Number(i.subtotal ?? 0);
        cur.sales += 1;
        map.set(i.product_name, cur);
      }
    }
    return [...map.entries()].map(([name, v]) => ({ name, ...v })).sort((a, b) => b.revenue - a.revenue);
  }, [sales]);

  const byCashier = useMemo(() => {
    const map = new Map<string, { count: number; revenue: number }>();
    for (const s of sales) {
      const key = s.cashier_id ?? "unknown";
      const cur = map.get(key) ?? { count: 0, revenue: 0 };
      cur.count += 1;
      cur.revenue += Number(s.total ?? 0);
      map.set(key, cur);
    }
    return [...map.entries()].map(([id, v]) => ({ id, ...v })).sort((a, b) => b.revenue - a.revenue);
  }, [sales]);

  const byMethod = useMemo(() => {
    const map = new Map<string, number>();
    for (const s of sales) {
      for (const p of s.payments ?? []) {
        map.set(p.method, (map.get(p.method) ?? 0) + Number(p.amount ?? 0));
      }
    }
    return [...map.entries()].sort((a, b) => b[1] - a[1]);
  }, [sales]);

  const byType = useMemo(() => {
    const map = new Map<string, { count: number; revenue: number }>();
    for (const s of sales) {
      const key = s.sale_type ?? "cash";
      const cur = map.get(key) ?? { count: 0, revenue: 0 };
      cur.count += 1;
      cur.revenue += Number(s.total ?? 0);
      map.set(key, cur);
    }
    return [...map.entries()].sort((a, b) => b[1].revenue - a[1].revenue);
  }, [sales]);

  return (
    <div className="max-w-7xl mx-auto">
      <PageHeader
        title="Wholesale Reports"
        subtitle="Distributor channel analytics — reconciles to canonical sales records"
        icon={BarChart3}
        actions={
          <button onClick={() => window.print()} className="neu-pressable px-4 py-2.5 rounded-xl flex items-center gap-2 text-sm font-semibold">
            <Printer className="h-4 w-4" /> Print
          </button>
        }
      />

      {!online && (
        <div className="neu-inset-sm px-3 py-2 mb-4 text-xs text-[color:var(--warning)]">
          Offline — report covers wholesale sales available on this device only.
        </div>
      )}

      <div className="neu p-4 mb-4 flex flex-wrap items-center gap-2">
        <label className="text-xs text-muted-foreground">From</label>
        <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="neu-input text-sm py-2" />
        <label className="text-xs text-muted-foreground">To</label>
        <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="neu-input text-sm py-2" />
        <span className="text-[11px] text-muted-foreground ml-auto">
          {sales.length} confirmed wholesale sale{sales.length === 1 ? "" : "s"} in range · pending-sync sales excluded
        </span>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
        {[
          { label: "Wholesale revenue", value: money(totals.revenue) },
          { label: "Transactions", value: String(totals.count) },
          { label: "Units sold", value: qty(totals.units) },
          { label: "Avg sale", value: money(totals.avg) },
        ].map((c) => (
          <div key={c.label} className="neu p-5">
            <div className="text-2xl font-bold">{isLoading ? "…" : c.value}</div>
            <div className="text-xs text-muted-foreground mt-1">{c.label}</div>
          </div>
        ))}
      </div>

      <div className="grid lg:grid-cols-2 gap-4">
        <ReportTable
          title="Sales by day"
          headers={["Date", "Sales", "Units", "Revenue"]}
          rows={byDay.map(([d, v]) => [d, String(v.count), qty(v.units), money(v.revenue)])}
        />
        <ReportTable
          title="By payment method"
          headers={["Method", "Amount"]}
          rows={byMethod.map(([m, a]) => [m, money(a)])}
        />
        <ReportTable
          title="By product"
          headers={["Product", "Units", "Line revenue"]}
          rows={byProduct.slice(0, 25).map((p) => [p.name, qty(p.qty), money(p.revenue)])}
        />
        <div className="space-y-4">
          <ReportTable
            title="By cashier"
            headers={["Cashier ID", "Sales", "Revenue"]}
            rows={byCashier.map((c) => [c.id === "unknown" ? "Unassigned" : `${c.id.slice(0, 8)}…`, String(c.count), money(c.revenue)])}
          />
          <ReportTable
            title="By sale type"
            headers={["Type", "Sales", "Revenue"]}
            rows={byType.map(([t, v]) => [t, String(v.count), money(v.revenue)])}
          />
          <div className="neu-inset-sm p-3 text-[11px] text-muted-foreground space-y-1">
            <div><span className="font-semibold">Unavailable:</span> price-tier breakdown (single wholesale tier), minimum-order stats (no MOQ configured — POLICY REQUIRED), export to file (no export mechanism configured).</div>
          </div>
        </div>
      </div>
    </div>
  );
}

function ReportTable({ title, headers, rows }: { title: string; headers: string[]; rows: string[][] }) {
  return (
    <div className="neu p-4">
      <h3 className="font-semibold text-sm mb-3">{title}</h3>
      {rows.length === 0 ? (
        <div className="text-sm text-muted-foreground py-4 text-center">No data in range.</div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs uppercase tracking-wider text-muted-foreground">
                {headers.map((h) => <th key={h} className="p-2">{h}</th>)}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i} className="border-t border-border/50">
                  {r.map((c, j) => <td key={j} className={`p-2 ${j > 0 ? "text-right" : ""}`}>{c}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
