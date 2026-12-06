import { useMemo, useState } from "react";
import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import { motion } from "framer-motion";
import { Boxes, ArrowUpRight, ArrowDownRight, Sliders, X, AlertTriangle, ClipboardCheck } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/api/client";
import { PageHeader } from "@/components/PageHeader";
import { money, qty, dateTime } from "@/lib/format";
import { useAuth } from "@/lib/auth";
import { useSyncStatus } from "@/hooks/useSyncStatus";
import { cacheGet, cacheSet, listRecords, mergePendingRecords, replaceTableSnapshot } from "@/lib/offline-db";
import { createStockCountLocal, createStockMovementLocal, getPendingStockDeltas, pendingStockFor } from "@/lib/offline-actions";

type MovementType =
  | "purchase" | "sale" | "adjustment" | "transfer_in" | "transfer_out"
  | "return" | "expiry" | "damage" | "opening" | "inventory_count";

interface StockRow {
  id: string;
  product_id: string;
  branch_id: string;
  quantity: number;
  products: { name: string; sku: string | null; unit: string; cost_price: number; selling_price: number; reorder_level: number };
  branches: { name: string } | null;
}

interface Movement {
  id: string;
  movement_type: MovementType;
  quantity: number;
  unit_cost: number | null;
  reference: string | null;
  notes: string | null;
  created_at: string;
  product_id?: string;
  branch_id?: string;
  products?: { name: string; unit: string } | null;
  branches?: { name: string } | null;
}

interface ProductMini {
  id: string;
  name: string;
  unit: string;
  sku?: string | null;
  cost_price?: number;
  selling_price?: number;
  reorder_level?: number;
}

interface BranchMini {
  id: string;
  name: string;
}

interface RawStock {
  id: string;
  product_id: string;
  branch_id: string;
  quantity: number;
}

const INBOUND: MovementType[] = ["purchase", "return", "transfer_in", "opening"];

function emptyProductRow(productId: string, branchId: string): StockRow {
  return {
    id: `pending:${branchId}:${productId}`,
    product_id: productId,
    branch_id: branchId,
    quantity: 0,
    products: {
      name: "Unknown product",
      sku: null,
      unit: "",
      cost_price: 0,
      selling_price: 0,
      reorder_level: 0,
    },
    branches: null,
  };
}

export default function Inventory() {
  const { user, hasAnyRole } = useAuth();
  const canManage = hasAnyRole(["admin", "super_admin", "manager"]);
  const live = useSyncStatus();
  const qc = useQueryClient();
  const [tab, setTab] = useState<"stock" | "movements">("stock");
  const [openAdj, setOpenAdj] = useState(false);
  const [adj, setAdj] = useState({ product_id: "", branch_id: "", quantity: "", notes: "" });
  const [openCount, setOpenCount] = useState(false);
  const [count, setCount] = useState({ product_id: "", branch_id: "", counted: "", notes: "" });

  const { data: stock = [], isLoading: loadingStock } = useQuery<StockRow[]>({
    queryKey: ["product_stock_full", user?.id],
    queryFn: async () => {
      try {
        const { data, error } = await supabase
          .from("product_stock")
          .select("*, products(name,sku,unit,cost_price,selling_price,reorder_level), branches(name)")
          .order("id");
        if (error) throw error;
        const rows = (data as unknown as StockRow[]) ?? [];
        void cacheSet("inventory_stock_full", rows);
        return rows;
      } catch (e) {
        const [raw, productsLocal, branchesLocal] = await Promise.all([
          listRecords<RawStock>("product_stock"),
          listRecords<ProductMini>("products"),
          listRecords<BranchMini>("branches"),
        ]);
        const productMap = new Map(productsLocal.map((p) => [p.id, p]));
        const branchMap = new Map(branchesLocal.map((b) => [b.id, b]));
        if (raw.length > 0) {
          return raw.map((r) => {
            const p = productMap.get(r.product_id);
            return {
              ...r,
              products: {
                name: p?.name ?? "Unknown product",
                sku: p?.sku ?? null,
                unit: p?.unit ?? "",
                cost_price: Number(p?.cost_price ?? 0),
                selling_price: Number(p?.selling_price ?? 0),
                reorder_level: Number(p?.reorder_level ?? 0),
              },
              branches: branchMap.has(r.branch_id) ? { name: branchMap.get(r.branch_id)!.name } : null,
            };
          });
        }
        const cached = await cacheGet<StockRow[]>("inventory_stock_full");
        if (cached) return cached;
        throw e;
      }
    },
  });

  const { data: movements = [], isLoading: loadingMov } = useQuery<Movement[]>({
    queryKey: ["stock_movements", user?.id],
    queryFn: async () => {
      try {
        const { data, error } = await supabase
          .from("stock_movements")
          .select("*, products(name,unit), branches(name)")
          .order("created_at", { ascending: false })
          .limit(200);
        if (error) throw error;
        const serverRows = (data as unknown as Movement[]) ?? [];
        const rows = (await mergePendingRecords(
          "stock_movements",
          serverRows as unknown as Record<string, unknown>[],
        )) as unknown as Movement[];
        void cacheSet("inventory_movements", rows);
        return rows;
      } catch (e) {
        const local = await listRecords<Movement>("stock_movements");
        if (local.length > 0) {
          return local.sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
        }
        const cached = await cacheGet<Movement[]>("inventory_movements");
        if (cached) return cached;
        throw e;
      }
    },
  });

  const { data: products = [] } = useQuery<ProductMini[]>({
    queryKey: ["products_min", user?.id],
    queryFn: async () => {
      try {
        const { data, error } = await supabase.from("products").select("id,name,unit,sku,cost_price,selling_price,reorder_level").order("name");
        if (error) throw error;
        const rows = (data as ProductMini[]) ?? [];
        void replaceTableSnapshot("products", rows as unknown as Record<string, unknown>[]);
        void cacheSet("products_min_all", rows);
        return rows;
      } catch (e) {
        const local = await listRecords<ProductMini>("products");
        if (local.length > 0) return local.sort((a, b) => a.name.localeCompare(b.name));
        const cached = await cacheGet<ProductMini[]>("products_min_all");
        if (cached) return cached;
        throw e;
      }
    },
  });

  const { data: branches = [] } = useQuery<BranchMini[]>({
    queryKey: ["branches_min", user?.id],
    queryFn: async () => {
      try {
        const { data, error } = await supabase.from("branches").select("id,name").order("name");
        if (error) throw error;
        const rows = (data as BranchMini[]) ?? [];
        void replaceTableSnapshot("branches", rows as unknown as Record<string, unknown>[]);
        void cacheSet("branches_min_all", rows);
        return rows;
      } catch (e) {
        const local = await listRecords<BranchMini>("branches");
        if (local.length > 0) return local.sort((a, b) => a.name.localeCompare(b.name));
        const cached = await cacheGet<BranchMini[]>("branches_min_all");
        if (cached) return cached;
        throw e;
      }
    },
  });

  const { data: pendingDeltas = new Map<string, number>() } = useQuery({
    queryKey: ["pending_stock", user?.id, undefined, live.pending, live.conflicts, live.lastSyncedAt],
    enabled: !!user?.id,
    queryFn: () => getPendingStockDeltas(user!.id),
  });

  const pendingCount = useMemo(() => {
    let count = 0;
    pendingDeltas.forEach((value) => {
      if (Math.abs(value) > 0.0005) count += 1;
    });
    return count;
  }, [pendingDeltas]);

  const stockView = useMemo(() => {
    const rows = stock.map((r) => ({ ...r, pending: pendingStockFor(pendingDeltas, r.branch_id, r.product_id) }));
    const seen = new Set(rows.map((r) => `${r.branch_id}|${r.product_id}`));
    pendingDeltas.forEach((delta, key) => {
      if (Math.abs(delta) <= 0.0005) return;
      const [branchId, productId] = key.split("|");
      if (seen.has(key)) return;
      const base = emptyProductRow(productId, branchId);
      const product = products.find((p) => p.id === productId);
      const branch = branches.find((b) => b.id === branchId);
      rows.push({
        ...base,
        products: product
          ? {
              name: product.name,
              sku: product.sku ?? null,
              unit: product.unit,
              cost_price: Number(product.cost_price ?? 0),
              selling_price: Number(product.selling_price ?? 0),
              reorder_level: Number(product.reorder_level ?? 0),
            }
          : base.products,
        branches: branch ? { name: branch.name } : null,
        pending: delta,
      });
    });
    return rows;
  }, [stock, pendingDeltas, products, branches]);

  const productMap = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const branchMap = useMemo(() => new Map(branches.map((b) => [b.id, b])), [branches]);

  const movementView = useMemo(
    () =>
      movements.map((m) => ({
        ...m,
        products:
          m.products ??
          (m.product_id && productMap.has(m.product_id)
            ? { name: productMap.get(m.product_id)!.name, unit: productMap.get(m.product_id)!.unit }
            : null),
        branches:
          m.branches ??
          (m.branch_id && branchMap.has(m.branch_id) ? { name: branchMap.get(m.branch_id)!.name } : null),
      })),
    [movements, productMap, branchMap],
  );

  const totals = useMemo(() => {
    const stockValue = stockView.reduce(
      (s, r) => s + (r.quantity + r.pending) * Number(r.products?.cost_price ?? 0),
      0,
    );
    const retailValue = stockView.reduce(
      (s, r) => s + (r.quantity + r.pending) * Number(r.products?.selling_price ?? 0),
      0,
    );
    const lowCount = stockView.filter(
      (r) => r.quantity + r.pending <= Number(r.products?.reorder_level ?? 0),
    ).length;
    return { stockValue, retailValue, lowCount, skus: stockView.length };
  }, [stockView]);

  const submitAdj = useMutation({
    mutationFn: async () => {
      if (!user) throw new Error("Not signed in");
      const q = Number(adj.quantity);
      if (!adj.product_id || !adj.branch_id || !q) throw new Error("Fill all fields");
      await createStockMovementLocal(user.id, {
        product_id: adj.product_id,
        branch_id: adj.branch_id,
        movement_type: "adjustment",
        quantity: q,
        reference: "manual",
        notes: adj.notes || null,
      });
    },
    onSuccess: () => {
      toast.success(
        typeof navigator !== "undefined" && !navigator.onLine
          ? "Adjustment saved on this device — pending sync"
          : "Adjustment queued and will be revalidated against server stock",
      );
      qc.invalidateQueries({ queryKey: ["product_stock_full"] });
      qc.invalidateQueries({ queryKey: ["stock_movements"] });
      qc.invalidateQueries({ queryKey: ["pending_stock"] });
      qc.invalidateQueries({ queryKey: ["products"] });
      setOpenAdj(false);
      setAdj({ product_id: "", branch_id: "", quantity: "", notes: "" });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const submitCount = useMutation({
    mutationFn: async () => {
      if (!user) throw new Error("Not signed in");
      if (!count.product_id || !count.branch_id) throw new Error("Select product and branch");
      const counted = Number(count.counted);
      if (!Number.isFinite(counted) || counted < 0) throw new Error("Enter the counted quantity");
      const row = stock.find(
        (r) => r.product_id === count.product_id && r.branch_id === count.branch_id,
      );
      await createStockCountLocal(user.id, {
        product_id: count.product_id,
        branch_id: count.branch_id,
        counted_quantity: counted,
        snapshot_quantity: Number(row?.quantity ?? 0),
        notes: count.notes || null,
      });
    },
    onSuccess: () => {
      toast.success(
        typeof navigator !== "undefined" && !navigator.onLine
          ? "Count saved on this device — it is applied once the server accepts it"
          : "Count queued — the server applies it against live stock",
      );
      qc.invalidateQueries({ queryKey: ["product_stock_full"] });
      qc.invalidateQueries({ queryKey: ["stock_movements"] });
      qc.invalidateQueries({ queryKey: ["pending_stock"] });
      setOpenCount(false);
      setCount({ product_id: "", branch_id: "", counted: "", notes: "" });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <div className="max-w-7xl mx-auto">
      <PageHeader
        title="Inventory"
        subtitle="Stock on hand, movements and adjustments"
        actions={
          canManage && (
            <div className="flex gap-2">
              <button
                className="neu-pressable px-4 py-2 flex items-center gap-2 text-sm font-medium"
                onClick={() => setOpenCount(true)}
              >
                <ClipboardCheck className="h-4 w-4" /> Physical count
              </button>
              <button
                className="neu-pressable neu-primary px-4 py-2 flex items-center gap-2 text-sm font-medium"
                onClick={() => setOpenAdj(true)}
              >
                <Sliders className="h-4 w-4" /> New adjustment
              </button>
            </div>
          )
        }
      />

      <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
        <StatCard label="Stock value (cost)" value={money(totals.stockValue)} icon={Boxes} />
        <StatCard label="Retail value" value={money(totals.retailValue)} icon={ArrowUpRight} />
        <StatCard label="SKUs tracked" value={String(totals.skus)} icon={Boxes} />
        <StatCard label="Low stock" value={String(totals.lowCount)} icon={AlertTriangle} tone="warning" />
      </div>

      <div className="neu p-1.5 inline-flex mb-4">
        {(["stock", "movements"] as const).map((t) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={`px-4 py-1.5 text-sm font-medium rounded-lg transition ${
              tab === t ? "neu-inset-sm text-primary" : "text-muted-foreground"
            }`}
          >
            {t === "stock" ? "On hand" : "Movement log"}
          </button>
        ))}
        {pendingCount > 0 && (
          <span className="ml-2 self-center text-[11px] text-[color:var(--warning)]">
            {pendingCount} product{pendingCount === 1 ? "" : "s"} with pending stock changes
          </span>
        )}
      </div>

      {tab === "stock" ? (
        <div className="neu p-2 overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs uppercase tracking-wider text-muted-foreground">
                <th className="p-3">Product</th>
                <th className="p-3">Branch</th>
                <th className="p-3 text-right">On hand</th>
                <th className="p-3 text-right">Reorder</th>
                <th className="p-3 text-right">Value (cost)</th>
              </tr>
            </thead>
            <tbody>
              {loadingStock && <tr><td colSpan={5} className="p-6 text-center text-muted-foreground">Loading…</td></tr>}
              {!loadingStock && stockView.length === 0 && (
                <tr><td colSpan={5} className="p-8 text-center text-muted-foreground">No stock records available offline.</td></tr>
              )}
              {stockView.map((r) => {
                const effective = r.quantity + r.pending;
                const low = effective <= Number(r.products?.reorder_level ?? 0);
                return (
                  <tr key={r.id} className="border-t border-border/50">
                    <td className="p-3">
                      <div className="font-medium">{r.products?.name}</div>
                      <div className="text-xs text-muted-foreground">{r.products?.sku ?? "—"}</div>
                    </td>
                    <td className="p-3">{r.branches?.name ?? "—"}</td>
                    <td className="p-3 text-right">
                      <span className={low ? "text-[color:var(--warning)] font-semibold" : "font-medium"}>
                        {qty(effective)} {r.products?.unit}
                      </span>
                      {Math.abs(r.pending) > 0.0005 && (
                        <div className="text-[10px] text-[color:var(--warning)]">
                          {qty(r.quantity)} confirmed {r.pending > 0 ? "+" : ""}
                          {qty(r.pending)} pending
                        </div>
                      )}
                    </td>
                    <td className="p-3 text-right text-muted-foreground">{qty(r.products?.reorder_level)}</td>
                    <td className="p-3 text-right">{money(effective * Number(r.products?.cost_price ?? 0))}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="neu p-2 overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs uppercase tracking-wider text-muted-foreground">
                <th className="p-3">When</th>
                <th className="p-3">Product</th>
                <th className="p-3">Branch</th>
                <th className="p-3">Type</th>
                <th className="p-3 text-right">Qty</th>
                <th className="p-3">Reference</th>
              </tr>
            </thead>
            <tbody>
              {loadingMov && <tr><td colSpan={6} className="p-6 text-center text-muted-foreground">Loading…</td></tr>}
              {!loadingMov && movementView.length === 0 && (
                <tr><td colSpan={6} className="p-8 text-center text-muted-foreground">No movements yet.</td></tr>
              )}
              {movementView.map((m) => {
                // Mirror stockApply semantics: inbound types and positive
                // adjustment/count quantities add stock; everything else removes it.
                const signed =
                  m.movement_type === "adjustment" || m.movement_type === "inventory_count"
                    ? m.quantity
                    : INBOUND.includes(m.movement_type)
                      ? Math.abs(m.quantity)
                      : -Math.abs(m.quantity);
                const inbound = signed > 0;
                return (
                  <tr key={m.id} className="border-t border-border/50">
                    <td className="p-3 text-xs text-muted-foreground">{dateTime(m.created_at)}</td>
                    <td className="p-3 font-medium">{m.products?.name ?? "—"}</td>
                    <td className="p-3">{m.branches?.name ?? "—"}</td>
                    <td className="p-3">
                      <span className="neu-inset-sm px-2 py-1 text-xs capitalize">
                        {m.movement_type.replace("_", " ")}
                      </span>
                    </td>
                    <td className={`p-3 text-right font-medium ${inbound ? "text-[color:var(--success)]" : "text-destructive"}`}>
                      <span className="inline-flex items-center gap-1">
                        {inbound ? <ArrowUpRight className="h-3 w-3" /> : <ArrowDownRight className="h-3 w-3" />}
                        {qty(Math.abs(m.quantity))} {m.products?.unit}
                      </span>
                    </td>
                    <td className="p-3 text-xs text-muted-foreground">{m.reference ?? "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {openAdj && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <motion.div initial={{ opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }}
            className="neu bg-background w-full max-w-lg p-6">
            <div className="flex items-center justify-between mb-5">
              <h2 className="text-xl font-bold">Stock adjustment</h2>
              <button onClick={() => setOpenAdj(false)} className="neu-pressable p-2">
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={(e) => { e.preventDefault(); submitAdj.mutate(); }} className="space-y-4">
              <div>
                <label className="text-xs font-medium text-muted-foreground mb-1.5 block">Product</label>
                <select required className="neu-input" value={adj.product_id}
                  onChange={(e) => setAdj({ ...adj, product_id: e.target.value })}>
                  <option value="">— Select —</option>
                  {products.map((p: { id: string; name: string; unit: string }) => (
                    <option key={p.id} value={p.id}>{p.name} ({p.unit})</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-xs font-medium text-muted-foreground mb-1.5 block">Branch</label>
                <select required className="neu-input" value={adj.branch_id}
                  onChange={(e) => setAdj({ ...adj, branch_id: e.target.value })}>
                  <option value="">— Select —</option>
                  {branches.map((b: { id: string; name: string }) => (
                    <option key={b.id} value={b.id}>{b.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-xs font-medium text-muted-foreground mb-1.5 block">
                  Quantity (use negative to decrease)
                </label>
                <input required type="number" step="0.001" className="neu-input" value={adj.quantity}
                  onChange={(e) => setAdj({ ...adj, quantity: e.target.value })} />
              </div>
              <div>
                <label className="text-xs font-medium text-muted-foreground mb-1.5 block">Notes</label>
                <textarea className="neu-input min-h-[70px]" value={adj.notes}
                  onChange={(e) => setAdj({ ...adj, notes: e.target.value })} />
              </div>
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setOpenAdj(false)}
                  className="neu-pressable px-4 py-2 text-sm">Cancel</button>
                <button type="submit" disabled={submitAdj.isPending}
                  className="neu-pressable neu-primary px-4 py-2 text-sm font-medium">
                  {submitAdj.isPending ? "Saving…" : "Apply"}
                </button>
              </div>
            </form>
          </motion.div>
        </div>
      )}

      {openCount && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <motion.div initial={{ opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }}
            className="neu bg-background w-full max-w-lg p-6">
            <div className="flex items-center justify-between mb-5">
              <h2 className="text-xl font-bold">Physical stock count</h2>
              <button onClick={() => setOpenCount(false)} className="neu-pressable p-2">
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-xs text-muted-foreground mb-4">
              The counted quantity becomes the authoritative stock level on the server. This device's
              snapshot is kept with the movement, and any stock moved by other devices before the sync
              is preserved in the movement log — nothing is overwritten silently.
            </p>
            <form onSubmit={(e) => { e.preventDefault(); submitCount.mutate(); }} className="space-y-4">
              <div>
                <label className="text-xs font-medium text-muted-foreground mb-1.5 block">Product</label>
                <select required className="neu-input" value={count.product_id}
                  onChange={(e) => setCount({ ...count, product_id: e.target.value })}>
                  <option value="">— Select —</option>
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>{p.name} ({p.unit})</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-xs font-medium text-muted-foreground mb-1.5 block">Branch</label>
                <select required className="neu-input" value={count.branch_id}
                  onChange={(e) => setCount({ ...count, branch_id: e.target.value })}>
                  <option value="">— Select —</option>
                  {branches.map((b) => (
                    <option key={b.id} value={b.id}>{b.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-xs font-medium text-muted-foreground mb-1.5 block">
                  Counted quantity
                </label>
                <input required type="number" step="0.001" min="0" className="neu-input" value={count.counted}
                  onChange={(e) => setCount({ ...count, counted: e.target.value })} />
                {count.product_id && count.branch_id && (
                  <div className="text-[11px] text-muted-foreground mt-1">
                    System shows{" "}
                    {qty(stock.find((r) => r.product_id === count.product_id && r.branch_id === count.branch_id)?.quantity ?? 0)}
                  </div>
                )}
              </div>
              <div>
                <label className="text-xs font-medium text-muted-foreground mb-1.5 block">Notes</label>
                <textarea className="neu-input min-h-[70px]" value={count.notes}
                  onChange={(e) => setCount({ ...count, notes: e.target.value })} />
              </div>
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setOpenCount(false)}
                  className="neu-pressable px-4 py-2 text-sm">Cancel</button>
                <button type="submit" disabled={submitCount.isPending}
                  className="neu-pressable neu-primary px-4 py-2 text-sm font-medium">
                  {submitCount.isPending ? "Saving…" : "Record count"}
                </button>
              </div>
            </form>
          </motion.div>
        </div>
      )}
    </div>
  );
}

function StatCard({ label, value, icon: Icon, tone }: { label: string; value: string; icon: React.ComponentType<{ className?: string }>; tone?: "warning" }) {
  return (
    <div className="neu p-5">
      <div className={`w-10 h-10 rounded-xl flex items-center justify-center mb-3 ${
        tone === "warning"
          ? "bg-[color-mix(in_oklab,var(--warning)_25%,transparent)] text-[color:var(--warning)]"
          : "neu-primary"
      }`}>
        <Icon className="h-5 w-5" />
      </div>
      <div className="text-2xl font-bold tracking-tight">{value}</div>
      <div className="text-xs text-muted-foreground mt-1">{label}</div>
    </div>
  );
}
