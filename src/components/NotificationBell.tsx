import { useState, useRef, useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "react-router-dom";
import { Bell, AlertTriangle, CreditCard, Truck, Package } from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";
import { supabase } from "@/integrations/api/client";
import { money, qty } from "@/lib/format";

interface LowStockItem {
  product_id: string;
  name: string;
  on_hand: number;
  reorder_level: number;
  unit: string;
}

interface CreditItem {
  id: string;
  receipt_no: string;
  balance_due: number;
  customer_name: string | null;
  created_at: string;
}

interface DeliveryItem {
  id: string;
  status: string;
  delivery_address: string | null;
  created_at: string;
}

function useNotifications() {
  const lowStock = useQuery({
    queryKey: ["notif_low_stock"],
    refetchInterval: 60_000,
    queryFn: async (): Promise<LowStockItem[]> => {
      const { data, error } = await supabase
        .from("product_stock")
        .select("product_id, quantity, products!inner(name, unit, reorder_level, is_active)")
        .limit(2000);
      if (error) throw error;
      const agg = new Map<string, LowStockItem>();
      (data ?? []).forEach((row: any) => {
        const p = row.products;
        if (!p?.is_active) return;
        const existing = agg.get(row.product_id);
        const q = Number(row.quantity);
        if (existing) existing.on_hand += q;
        else
          agg.set(row.product_id, {
            product_id: row.product_id,
            name: p.name,
            on_hand: q,
            reorder_level: Number(p.reorder_level ?? 0),
            unit: p.unit,
          });
      });
      return [...agg.values()]
        .filter((x) => x.on_hand <= x.reorder_level)
        .sort((a, b) => a.on_hand - b.on_hand)
        .slice(0, 8);
    },
  });

  const credits = useQuery({
    queryKey: ["notif_credits"],
    refetchInterval: 60_000,
    queryFn: async (): Promise<CreditItem[]> => {
      const { data, error } = await supabase
        .from("sales")
        .select("id, receipt_no, balance_due, created_at, customers(name)")
        .gt("balance_due", 0)
        .order("created_at", { ascending: false })
        .limit(6);
      if (error) throw error;
      return (data ?? []).map((r: any) => ({
        id: r.id,
        receipt_no: r.receipt_no,
        balance_due: Number(r.balance_due),
        customer_name: r.customers?.name ?? null,
        created_at: r.created_at,
      }));
    },
  });

  const deliveries = useQuery({
    queryKey: ["notif_deliveries"],
    refetchInterval: 60_000,
    queryFn: async (): Promise<DeliveryItem[]> => {
      const { data, error } = await supabase
        .from("deliveries")
        .select("id, status, delivery_address, created_at")
        .in("status", ["pending", "assigned", "in_transit"])
        .order("created_at", { ascending: false })
        .limit(6);
      if (error) return [];
      return (data as any) ?? [];
    },
  });

  const total =
    (lowStock.data?.length ?? 0) +
    (credits.data?.length ?? 0) +
    (deliveries.data?.length ?? 0);

  return { lowStock: lowStock.data ?? [], credits: credits.data ?? [], deliveries: deliveries.data ?? [], total };
}

export function NotificationBell() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const nav = useNavigate();
  const { lowStock, credits, deliveries, total } = useNotifications();

  useEffect(() => {
    const onDoc = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, []);

  return (
    <div className="relative" ref={ref}>
      <button
        className="neu-pressable p-2 relative"
        aria-label="Notifications"
        onClick={() => setOpen((v) => !v)}
      >
        <Bell className="h-4 w-4" />
        {total > 0 && (
          <span className="absolute -top-1 -right-1 min-w-[1.1rem] h-[1.1rem] px-1 rounded-full bg-destructive text-destructive-foreground text-[10px] font-bold flex items-center justify-center">
            {total > 9 ? "9+" : total}
          </span>
        )}
      </button>
      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: -6, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -6, scale: 0.98 }}
            transition={{ duration: 0.15 }}
            className="absolute right-0 mt-2 w-[22rem] neu p-3 z-50 max-h-[70vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between px-1 mb-2">
              <div className="font-semibold text-sm">Notifications</div>
              <div className="text-xs text-muted-foreground">{total} active</div>
            </div>

            {total === 0 && (
              <div className="p-6 text-center text-sm text-muted-foreground">
                You're all caught up 🎉
              </div>
            )}

            {lowStock.length > 0 && (
              <Section
                title="Low stock"
                icon={<AlertTriangle className="h-3.5 w-3.5 text-[color:var(--warning)]" />}
              >
                {lowStock.map((p) => (
                  <button
                    key={p.product_id}
                    onClick={() => { setOpen(false); nav("/inventory"); }}
                    className="w-full flex items-center gap-3 px-2 py-2 rounded-lg hover:bg-secondary text-left"
                  >
                    <Package className="h-4 w-4 text-primary shrink-0" />
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-medium truncate">{p.name}</div>
                      <div className="text-[11px] text-muted-foreground">
                        {qty(p.on_hand)} {p.unit} · reorder at {qty(p.reorder_level)}
                      </div>
                    </div>
                  </button>
                ))}
              </Section>
            )}

            {credits.length > 0 && (
              <Section title="Outstanding credit" icon={<CreditCard className="h-3.5 w-3.5 text-primary" />}>
                {credits.map((c) => (
                  <button
                    key={c.id}
                    onClick={() => { setOpen(false); nav("/credits"); }}
                    className="w-full flex items-center gap-3 px-2 py-2 rounded-lg hover:bg-secondary text-left"
                  >
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-medium truncate">
                        {c.customer_name ?? "Walk-in"} · {c.receipt_no}
                      </div>
                      <div className="text-[11px] text-muted-foreground">Balance {money(c.balance_due)}</div>
                    </div>
                  </button>
                ))}
              </Section>
            )}

            {deliveries.length > 0 && (
              <Section title="Deliveries in progress" icon={<Truck className="h-3.5 w-3.5 text-primary" />}>
                {deliveries.map((d) => (
                  <button
                    key={d.id}
                    onClick={() => { setOpen(false); nav("/distributor"); }}
                    className="w-full flex items-center gap-3 px-2 py-2 rounded-lg hover:bg-secondary text-left"
                  >
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-medium truncate">{d.delivery_address ?? "Delivery"}</div>
                      <div className="text-[11px] text-muted-foreground capitalize">{d.status.replace("_", " ")}</div>
                    </div>
                  </button>
                ))}
              </Section>
            )}

            <div className="mt-2 pt-2 border-t border-border/50 flex justify-between text-xs">
              <Link to="/inventory" className="text-primary hover:underline" onClick={() => setOpen(false)}>
                View inventory
              </Link>
              <Link to="/credits" className="text-primary hover:underline" onClick={() => setOpen(false)}>
                View credits
              </Link>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function Section({ title, icon, children }: { title: string; icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="mb-2">
      <div className="flex items-center gap-1.5 px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
        {icon} {title}
      </div>
      <div>{children}</div>
    </div>
  );
}
