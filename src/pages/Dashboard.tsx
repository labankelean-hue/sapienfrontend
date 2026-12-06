import { useEffect, useMemo, useState } from "react";
import { motion } from "framer-motion";
import {
  DollarSign, TrendingUp, ShoppingBag, Package, AlertTriangle,
  CreditCard, Users, Receipt,
} from "lucide-react";
import {
  ResponsiveContainer, AreaChart, Area, XAxis, YAxis, Tooltip, CartesianGrid,
  BarChart, Bar,
} from "recharts";
import { useAuth } from "@/lib/auth";
import { supabase } from "@/integrations/api/client";
import { money, dateTime } from "@/lib/format";
import { cacheGet, cacheSet, listRecords } from "@/lib/offline-db";
import { WifiOff } from "lucide-react";
import { useSyncStatus } from "@/hooks/useSyncStatus";
import {
  getPendingSales,
  getPendingStockDeltas,
  pendingCreditByCustomer,
} from "@/lib/offline-actions";

interface Stats {
  todaySales: number;
  grossProfit: number;
  txns: number;
  avgBasket: number;
  stockValue: number;
  lowStock: number;
  pendingCredits: number;
  activeCustomers: number;
}

interface TrendPoint {
  day: string;
  total: number;
}

interface TopProduct {
  name: string;
  qty: number;
}

interface DashboardSnapshot {
  stats: Stats;
  trend: TrendPoint[];
  top: TopProduct[];
  cached_at: number;
  pending?: { count: number; total: number; repayments: number };
}

interface SaleLite {
  total: number;
  created_at: string;
}

interface ItemLite {
  product_name: string;
  quantity: number;
  unit_price: number;
  cost_price: number | null;
  created_at: string;
}

interface StockLite {
  quantity: number;
  product_id?: string | null;
  branch_id?: string | null;
  product?: { cost_price?: number | null; reorder_level?: number | null } | null;
}

interface CustomerLite {
  id: string;
  current_balance?: number | null;
}

function dayKey(iso: string) {
  return new Date(iso).toISOString().slice(0, 10);
}

function computeSnapshot(input: {
  todaySales: SaleLite[];
  weekSales: SaleLite[];
  weekItems: ItemLite[];
  stock: StockLite[];
  customers: CustomerLite[];
  pendingSales: Awaited<ReturnType<typeof getPendingSales>>;
  pendingRepayments: Map<string, number>;
  pendingDeltas: Map<string, number>;
  startOfDay: Date;
}): { stats: Stats; trend: TrendPoint[]; top: TopProduct[] } {
  const { todaySales, weekSales, weekItems, stock, customers } = input;
  const pendingToday = input.pendingSales.filter((p) => new Date(p.created_at) >= input.startOfDay);

  const todayTotal =
    todaySales.reduce((s, r) => s + Number(r.total), 0) +
    pendingToday.reduce((s, p) => s + p.total, 0);
  const todayCount = todaySales.length + pendingToday.length;
  const profit =
    weekItems
      .filter((i) => new Date(i.created_at) >= input.startOfDay)
      .reduce((s, i) => s + (Number(i.unit_price) - Number(i.cost_price ?? 0)) * Number(i.quantity), 0) +
    pendingToday.reduce(
      (s, p) =>
        s + p.items.reduce((t, i) => t + (i.unit_price - i.cost_price) * i.quantity, 0),
      0,
    );

  const stockValue = stock.reduce((s, r) => {
    const delta =
      r.product_id && r.branch_id
        ? input.pendingDeltas.get(`${r.branch_id}|${r.product_id}`) ?? 0
        : 0;
    return s + (Number(r.quantity) + delta) * Number(r.product?.cost_price ?? 0);
  }, 0);
  const lowStock = stock.filter((r) => {
    const delta =
      r.product_id && r.branch_id
        ? input.pendingDeltas.get(`${r.branch_id}|${r.product_id}`) ?? 0
        : 0;
    return Number(r.quantity) + delta <= Number(r.product?.reorder_level ?? 0);
  }).length;

  const pendingCreditSales = input.pendingSales.reduce((s, p) => s + p.balance_due, 0);
  const pendingRepaymentTotal = Array.from(input.pendingRepayments.values()).reduce((s, v) => s + v, 0);
  const confirmedCredit = customers.reduce((s, c) => s + Number(c.current_balance ?? 0), 0);

  const pendingCreditByCustomer = new Map<string, number>();
  for (const p of input.pendingSales) {
    if (!p.customer_id || p.balance_due <= 0) continue;
    pendingCreditByCustomer.set(
      p.customer_id,
      (pendingCreditByCustomer.get(p.customer_id) ?? 0) + p.balance_due,
    );
  }
  const activeCustomers = customers.filter((c) => {
    const projected =
      Number(c.current_balance ?? 0) -
      (input.pendingRepayments.get(c.id) ?? 0) +
      (pendingCreditByCustomer.get(c.id) ?? 0);
    return projected > 0;
  }).length;

  const stats: Stats = {
    todaySales: todayTotal,
    grossProfit: profit,
    txns: todayCount,
    avgBasket: todayCount ? todayTotal / todayCount : 0,
    stockValue,
    lowStock,
    pendingCredits: Math.max(0, confirmedCredit + pendingCreditSales - pendingRepaymentTotal),
    activeCustomers,
  };

  const byDay = new Map<string, number>();
  for (let i = 6; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    d.setHours(0, 0, 0, 0);
    byDay.set(d.toISOString().slice(0, 10), 0);
  }
  const windowStart = Array.from(byDay.keys())[0];
  for (const r of weekSales) {
    const key = dayKey(r.created_at);
    if (byDay.has(key)) byDay.set(key, (byDay.get(key) ?? 0) + Number(r.total));
  }
  for (const p of input.pendingSales) {
    const key = dayKey(p.created_at);
    if (key >= windowStart && byDay.has(key)) byDay.set(key, (byDay.get(key) ?? 0) + p.total);
  }
  const trend = Array.from(byDay.entries()).map(([day, total]) => ({
    day: new Date(day).toLocaleDateString("en-KE", { weekday: "short" }),
    total,
  }));

  const topMap = new Map<string, number>();
  for (const i of weekItems) {
    topMap.set(i.product_name, (topMap.get(i.product_name) ?? 0) + Number(i.quantity));
  }
  for (const p of input.pendingSales) {
    for (const i of p.items) {
      topMap.set(i.product_name, (topMap.get(i.product_name) ?? 0) + i.quantity);
    }
  }
  const top = Array.from(topMap.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([name, qty]) => ({ name, qty }));

  return { stats, trend, top };
}

export default function Dashboard() {
  const { user, profile, hasAnyRole, hasRole } = useAuth();
  const live = useSyncStatus();
  const isCashierOnly = hasRole("cashier") && !hasAnyRole(["admin", "super_admin", "manager"]);
  const [stats, setStats] = useState<Stats | null>(null);
  const [trend, setTrend] = useState<TrendPoint[]>([]);
  const [top, setTop] = useState<TopProduct[]>([]);
  const [staleAt, setStaleAt] = useState<number | null>(null);
  const [dataSource, setDataSource] = useState<"server" | "local" | null>(null);
  const [pendingInfo, setPendingInfo] = useState({ count: 0, total: 0, repayments: 0 });

  useEffect(() => {
    if (isCashierOnly) return;
    let cancelled = false;
    const userId = user?.id ?? "";
    (async () => {
      const startOfDay = new Date(); startOfDay.setHours(0, 0, 0, 0);
      const weekAgo = new Date(); weekAgo.setDate(weekAgo.getDate() - 6); weekAgo.setHours(0, 0, 0, 0);

      const [pendingSales, pendingRepayments, pendingDeltas] = userId
        ? await Promise.all([
            getPendingSales(userId),
            pendingCreditByCustomer(userId),
            getPendingStockDeltas(userId),
          ])
        : [[], new Map<string, number>(), new Map<string, number>()];
      if (cancelled) return;

      const nextPending = {
        count: pendingSales.length,
        total: pendingSales.reduce((s, p) => s + p.total, 0),
        repayments: Array.from(pendingRepayments.values()).reduce((s, v) => s + v, 0),
      };
      setPendingInfo(nextPending);

      const build = (data: {
        todaySales: SaleLite[];
        weekSales: SaleLite[];
        weekItems: ItemLite[];
        stock: StockLite[];
        customers: CustomerLite[];
      }) =>
        computeSnapshot({
          ...data,
          pendingSales,
          pendingRepayments,
          pendingDeltas,
          startOfDay,
        });

      try {
        const [salesToday, salesWeek, itemsWeek, stock, custs] = await Promise.all([
          supabase.from("sales").select("total,amount_paid,balance_due,created_at").gte("created_at", startOfDay.toISOString()).limit(5000),
          supabase.from("sales").select("total,created_at").gte("created_at", weekAgo.toISOString()).limit(5000),
          supabase.from("sale_items").select("product_name,quantity,unit_price,cost_price,created_at").gte("created_at", weekAgo.toISOString()).limit(5000),
          supabase.from("product_stock").select("quantity,product_id,branch_id,product:products(cost_price,reorder_level)").limit(5000),
          supabase.from("customers").select("id,current_balance").limit(5000),
        ]);
        const error = salesToday.error ?? salesWeek.error ?? itemsWeek.error ?? stock.error ?? custs.error;
        if (error) throw error;

        const next = build({
          todaySales: (salesToday.data ?? []) as SaleLite[],
          weekSales: (salesWeek.data ?? []) as SaleLite[],
          weekItems: (itemsWeek.data ?? []) as unknown as ItemLite[],
          stock: (stock.data ?? []) as unknown as StockLite[],
          customers: (custs.data ?? []) as CustomerLite[],
        });
        if (cancelled) return;
        setStats(next.stats);
        setTrend(next.trend);
        setTop(next.top);
        setStaleAt(null);
        setDataSource("server");
        void cacheSet<DashboardSnapshot>("dashboard_snapshot", {
          ...next,
          cached_at: Date.now(),
          pending: nextPending,
        });
      } catch {
        if (cancelled) return;
        try {
          const [localSales, localItems, localStock, localProducts, localCustomers] = await Promise.all([
            listRecords<SaleLite>("sales"),
            listRecords<ItemLite>("sale_items"),
            listRecords<{ quantity: number; product_id: string; branch_id: string }>("product_stock"),
            listRecords<{ id: string; cost_price?: number | null; reorder_level?: number | null }>("products"),
            listRecords<CustomerLite>("customers"),
          ]);
          if (localSales.length === 0 && localStock.length === 0 && localCustomers.length === 0) {
            throw new Error("no local mirror");
          }
          const products = new Map(localProducts.map((p) => [p.id, p]));
          const next = build({
            todaySales: localSales.filter((s) => new Date(s.created_at) >= startOfDay),
            weekSales: localSales.filter((s) => new Date(s.created_at) >= weekAgo),
            weekItems: localItems.filter((i) => new Date(i.created_at) >= weekAgo),
            stock: localStock.map((r) => ({
              quantity: r.quantity,
              product_id: r.product_id,
              branch_id: r.branch_id,
              product: products.get(r.product_id) ?? null,
            })),
            customers: localCustomers,
          });
          if (cancelled) return;
          setStats(next.stats);
          setTrend(next.trend);
          setTop(next.top);
          setStaleAt(null);
          setDataSource("local");
          void cacheSet<DashboardSnapshot>("dashboard_snapshot", {
            ...next,
            cached_at: Date.now(),
            pending: nextPending,
          });
          return;
        } catch {
          /* fall through to snapshot */
        }

        const cached = await cacheGet<DashboardSnapshot>("dashboard_snapshot");
        if (cancelled) return;
        if (cached) {
          setStats(cached.stats);
          setTrend(cached.trend);
          setTop(cached.top);
          setStaleAt(cached.cached_at);
          setDataSource(null);
          if (cached.pending) setPendingInfo(cached.pending);
        } else {
          setStaleAt(Date.now());
          setDataSource(null);
        }
      }
    })();
    return () => { cancelled = true; };
  }, [isCashierOnly, user?.id, live.lastSyncedAt]);

  const cards = useMemo(() => [
    { label: "Today's Sales", value: money(stats?.todaySales ?? 0), icon: DollarSign, tone: "primary" },
    { label: "Gross Profit", value: money(stats?.grossProfit ?? 0), icon: TrendingUp, tone: "success" },
    { label: "Transactions", value: String(stats?.txns ?? 0), icon: Receipt, tone: "default" },
    { label: "Average Basket", value: money(stats?.avgBasket ?? 0), icon: ShoppingBag, tone: "default" },
    { label: "Stock Value", value: money(stats?.stockValue ?? 0), icon: Package, tone: "default" },
    { label: "Low Stock", value: String(stats?.lowStock ?? 0), icon: AlertTriangle, tone: "warning" },
    { label: "Pending Credits", value: money(stats?.pendingCredits ?? 0), icon: CreditCard, tone: "default" },
    { label: "Active Debtors", value: String(stats?.activeCustomers ?? 0), icon: Users, tone: "default" },
  ], [stats]);

  const hour = new Date().getHours();
  const greeting = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";

  if (isCashierOnly) {
    return (
      <div className="max-w-2xl mx-auto space-y-6">
        <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}>
          <p className="text-sm text-muted-foreground">{greeting},</p>
          <h1 className="text-2xl font-bold tracking-tight">
            {profile?.full_name ?? "Cashier"}
          </h1>
          <p className="text-muted-foreground mt-1">
            Head to the POS terminal to start a sale, or open a shift to begin.
          </p>
        </motion.div>
        <div className="grid sm:grid-cols-2 gap-4">
          <a href="/pos" className="neu p-5 hover:bg-[var(--surface-2)] transition-colors">
            <div className="neu-primary w-12 h-12 rounded-xl flex items-center justify-center mb-3">
              <ShoppingBag className="h-5 w-5" />
            </div>
            <div className="font-semibold">POS Terminal</div>
            <div className="text-xs text-muted-foreground mt-1">Ring up a sale</div>
          </a>
          <a href="/shifts" className="neu p-5 hover:bg-[var(--surface-2)] transition-colors">
            <div className="neu-inset-sm w-12 h-12 rounded-xl flex items-center justify-center mb-3 text-primary">
              <Receipt className="h-5 w-5" />
            </div>
            <div className="font-semibold">My Shifts</div>
            <div className="text-xs text-muted-foreground mt-1">Open, close and reconcile</div>
          </a>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto space-y-6">
      <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}>
        <p className="text-sm text-muted-foreground">{greeting},</p>
        <h1 className="text-2xl font-bold tracking-tight">
          {profile?.full_name ?? "Administrator"}
        </h1>
        <p className="text-muted-foreground mt-1">
          Here's what's happening at Sapien Farmcare today.
        </p>
        <p className="text-xs text-muted-foreground mt-2">
          {live.lastSyncedAt
            ? `Last successful sync: ${dateTime(new Date(live.lastSyncedAt).toISOString())}`
            : "No successful sync yet on this device."}
          {!live.online && " · Offline"}
        </p>
        {staleAt && (
          <div className="neu p-3 mt-4 flex items-center gap-2 text-xs text-[color:var(--warning)]">
            <WifiOff className="h-4 w-4" />
            {stats
              ? `Showing a cached snapshot from ${dateTime(new Date(staleAt).toISOString())}. Not real-time — figures may be behind the server.`
              : "Live dashboard data is unavailable offline and no cached snapshot exists yet."}
          </div>
        )}
        {!staleAt && dataSource === "local" && (
          <div className="neu p-3 mt-4 flex items-center gap-2 text-xs text-[color:var(--warning)]">
            <WifiOff className="h-4 w-4" />
            Server unreachable — computed from this device's synced copy
            {live.lastSyncedAt ? ` (last synced ${dateTime(new Date(live.lastSyncedAt).toISOString())})` : ""},
            plus queue below. Not confirmed server figures.
          </div>
        )}
        {!staleAt && pendingInfo.count > 0 && (
          <div className="neu-inset-sm px-3 py-2 mt-3 text-xs text-[color:var(--warning)]">
            Includes {pendingInfo.count} queued offline sale{pendingInfo.count === 1 ? "" : "s"} worth{" "}
            {money(pendingInfo.total)} awaiting server confirmation
            {pendingInfo.repayments > 0 ? `, and ${money(pendingInfo.repayments)} of queued credit repayments` : ""}.
            These are local projections, not final figures.
          </div>
        )}
      </motion.div>

      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-4">
        {cards.map((s, i) => (
          <motion.div
            key={s.label}
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: i * 0.04 }}
            className="neu p-4"
          >
            <div className="flex items-start justify-between mb-3">
              <div
                className={`w-10 h-10 rounded-xl flex items-center justify-center ${
                  s.tone === "primary"
                    ? "neu-primary"
                    : s.tone === "success"
                    ? "bg-[color-mix(in_oklab,var(--success)_20%,transparent)] text-[color:var(--success)]"
                    : s.tone === "warning"
                    ? "bg-[color-mix(in_oklab,var(--warning)_25%,transparent)] text-[color:var(--warning)]"
                    : "neu-inset-sm text-primary"
                }`}
              >
                <s.icon className="h-5 w-5" />
              </div>
            </div>
            <div className="text-lg sm:text-xl xl:text-2xl font-bold tracking-tight tabular-nums">{s.value}</div>
            <div className="text-xs text-muted-foreground mt-1">{s.label}</div>
          </motion.div>
        ))}
      </div>

      <div className="grid lg:grid-cols-3 gap-4">
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.3 }}
          className="neu p-5 lg:col-span-2 min-h-[320px]"
        >
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="font-semibold">Sales trend</h3>
              <p className="text-xs text-muted-foreground">Last 7 days</p>
            </div>
          </div>
          <div className="h-64">
            {trend.length === 0 ? (
              <div className="h-full flex items-center justify-center text-sm text-muted-foreground neu-inset-sm rounded-xl">
                Loading…
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={trend} margin={{ left: -10, right: 10, top: 10 }}>
                  <defs>
                    <linearGradient id="salesFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="var(--primary)" stopOpacity={0.35} />
                      <stop offset="100%" stopColor="var(--primary)" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid stroke="var(--border)" strokeDasharray="3 3" />
                  <XAxis dataKey="day" stroke="var(--muted-foreground)" fontSize={12} />
                  <YAxis stroke="var(--muted-foreground)" fontSize={12} />
                  <Tooltip
                    contentStyle={{
                      background: "var(--card)",
                      border: "1px solid var(--border)",
                      borderRadius: 12,
                    }}
                    formatter={(v: any) => money(Number(v))}
                  />
                  <Area type="monotone" dataKey="total" stroke="var(--primary)" strokeWidth={2} fill="url(#salesFill)" />
                </AreaChart>
              </ResponsiveContainer>
            )}
          </div>
        </motion.div>

        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.35 }}
          className="neu p-5 min-h-[320px]"
        >
          <h3 className="font-semibold mb-1">Top selling products</h3>
          <p className="text-xs text-muted-foreground mb-4">This week</p>
          <div className="h-64">
            {top.length === 0 ? (
              <div className="h-full flex items-center justify-center text-sm text-muted-foreground neu-inset-sm rounded-xl">
                No sales yet.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={top} layout="vertical" margin={{ left: 10, right: 10 }}>
                  <XAxis type="number" hide />
                  <YAxis dataKey="name" type="category" width={110} stroke="var(--muted-foreground)" fontSize={11} />
                  <Tooltip
                    contentStyle={{
                      background: "var(--card)",
                      border: "1px solid var(--border)",
                      borderRadius: 12,
                    }}
                  />
                  <Bar dataKey="qty" fill="var(--primary)" radius={[0, 8, 8, 0]} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </motion.div>
      </div>
    </div>
  );
}
