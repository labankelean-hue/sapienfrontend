import { useMemo, useState } from "react";
import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import { motion } from "framer-motion";
import { Package, Plus, Search, Edit2, Trash2, AlertTriangle, X } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/api/client";
import { PageHeader } from "@/components/PageHeader";
import { money, qty } from "@/lib/format";
import { useAuth } from "@/lib/auth";
import { useSyncStatus } from "@/hooks/useSyncStatus";
import { cacheGet, cacheSet, listOutbox, listRecords, replaceTableSnapshot } from "@/lib/offline-db";
import { createProductLocal, updateProductLocal, type ProductInput } from "@/lib/offline-actions";

type Unit = "gram" | "kg" | "ml" | "litre" | "piece" | "packet" | "bottle" | "sachet";
const UNITS: Unit[] = ["gram", "kg", "ml", "litre", "piece", "packet", "bottle", "sachet"];

const PACK_PRESETS: Record<Unit, { label: string; value: number }[]> = {
  gram: [
    { label: "10 g", value: 10 }, { label: "40 g", value: 40 }, { label: "50 g", value: 50 },
    { label: "100 g", value: 100 }, { label: "250 g", value: 250 }, { label: "500 g", value: 500 },
  ],
  kg: [
    { label: "Quarter kg (0.25)", value: 0.25 },
    { label: "Half kg (0.5)", value: 0.5 },
    { label: "Three-quarter kg (0.75)", value: 0.75 },
    { label: "1 kg", value: 1 }, { label: "2 kg", value: 2 }, { label: "5 kg", value: 5 },
    { label: "10 kg", value: 10 }, { label: "25 kg", value: 25 }, { label: "50 kg", value: 50 },
  ],
  ml: [
    { label: "50 ml", value: 50 }, { label: "100 ml", value: 100 }, { label: "250 ml", value: 250 },
    { label: "500 ml", value: 500 }, { label: "750 ml", value: 750 },
  ],
  litre: [
    { label: "Quarter L (0.25)", value: 0.25 }, { label: "Half L (0.5)", value: 0.5 },
    { label: "1 L", value: 1 }, { label: "2 L", value: 2 }, { label: "5 L", value: 5 },
    { label: "10 L", value: 10 }, { label: "20 L", value: 20 },
  ],
  piece: [{ label: "1", value: 1 }, { label: "6", value: 6 }, { label: "12", value: 12 }, { label: "24", value: 24 }],
  packet: [{ label: "1", value: 1 }, { label: "10", value: 10 }, { label: "20", value: 20 }, { label: "50", value: 50 }],
  bottle: [{ label: "1", value: 1 }, { label: "6", value: 6 }, { label: "12", value: 12 }, { label: "24", value: 24 }],
  sachet: [{ label: "1", value: 1 }, { label: "10", value: 10 }, { label: "20", value: 20 }, { label: "50", value: 50 }],
};

interface ProductRow {
  id: string;
  name: string;
  sku: string | null;
  barcode: string | null;
  category_id: string | null;
  unit: Unit;
  pack_size: number;
  cost_price: number;
  selling_price: number;
  wholesale_price: number | null;
  reorder_level: number;
  description: string | null;
  is_active: boolean;
  product_categories?: { name: string } | null;
  product_stock?: { quantity: number }[];
}

interface FormState {
  id?: string;
  name: string;
  sku: string;
  barcode: string;
  category_id: string;
  unit: Unit;
  pack_size: string;
  cost_price: string;
  selling_price: string;
  wholesale_price: string;
  reorder_level: string;
  description: string;
  is_active: boolean;
}

const empty: FormState = {
  name: "", sku: "", barcode: "", category_id: "", unit: "piece",
  pack_size: "1", cost_price: "0", selling_price: "0", wholesale_price: "", reorder_level: "0",
  description: "", is_active: true,
};

interface RawStockMini {
  product_id: string;
  branch_id: string;
  quantity: number;
}

export default function Products() {
  const { user, hasAnyRole } = useAuth();
  const canManage = hasAnyRole(["admin", "super_admin", "manager"]);
  const live = useSyncStatus();
  const qc = useQueryClient();
  const [search, setSearch] = useState("");
  const [openForm, setOpenForm] = useState(false);
  const [form, setForm] = useState<FormState>(empty);

  const { data: cats = [] } = useQuery({
    queryKey: ["product_categories", user?.id],
    queryFn: async () => {
      try {
        const { data, error } = await supabase.from("product_categories").select("*").order("name");
        if (error) throw error;
        const rows = (data as { id: string; name: string }[]) ?? [];
        void cacheSet("product_categories_all", rows);
        return rows;
      } catch (e) {
        const local = await listRecords<{ id: string; name: string }>("product_categories");
        if (local.length > 0) return local.sort((a, b) => a.name.localeCompare(b.name));
        const cached = await cacheGet<{ id: string; name: string }[]>("product_categories_all");
        if (cached) return cached;
        throw e;
      }
    },
  });

  const { data: products = [], isLoading } = useQuery<ProductRow[]>({
    queryKey: ["products", user?.id],
    queryFn: async () => {
      try {
        const { data, error } = await supabase
          .from("products")
          .select("*, product_categories(name), product_stock(quantity)")
          .order("name");
        if (error) throw error;
        const rows = (data as unknown as ProductRow[]) ?? [];
        void replaceTableSnapshot(
          "products",
          rows.map(({ product_categories: _c, product_stock: _s, ...rest }) => rest as unknown as Record<string, unknown>),
        );
        void cacheSet("products_full", rows);
        return rows;
      } catch (e) {
        const [localProducts, localStock, localCats] = await Promise.all([
          listRecords<ProductRow>("products"),
          listRecords<RawStockMini>("product_stock"),
          listRecords<{ id: string; name: string }>("product_categories"),
        ]);
        if (localProducts.length > 0) {
          const categoryMap = new Map(
            (localCats.length ? localCats : ((await cacheGet<{ id: string; name: string }[]>("product_categories_all")) ?? [])).map(
              (c) => [c.id, c.name],
            ),
          );
          const stockMap = new Map<string, number>();
          for (const row of localStock) {
            stockMap.set(row.product_id, (stockMap.get(row.product_id) ?? 0) + Number(row.quantity));
          }
          return localProducts
            .map((p) => ({
              ...p,
              product_categories: p.category_id && categoryMap.has(p.category_id)
                ? { name: categoryMap.get(p.category_id)! }
                : null,
              product_stock: stockMap.has(p.id) ? [{ quantity: stockMap.get(p.id)! }] : [],
            }))
            .sort((a, b) => a.name.localeCompare(b.name));
        }
        const cached = await cacheGet<ProductRow[]>("products_full");
        if (cached) return cached;
        throw e;
      }
    },
  });

  const { data: pendingIds = [] } = useQuery({
    queryKey: ["pending_product_targets", user?.id, live.pending, live.conflicts],
    enabled: !!user?.id,
    queryFn: async () => {
      const ops = await listOutbox(user!.id);
      return ops
        .filter((o) => o.type.startsWith("product.") && o.type !== "product.delete")
        .map((o) => (o.target ?? "").split(":")[1])
        .filter(Boolean);
    },
  });

  const filtered = useMemo(() => {
    const s = search.trim().toLowerCase();
    if (!s) return products;
    return products.filter(
      (p) => p.name.toLowerCase().includes(s) || (p.sku ?? "").toLowerCase().includes(s),
    );
  }, [products, search]);

  const save = useMutation({
    mutationFn: async (f: FormState) => {
      if (!user) throw new Error("Not signed in");
      const payload: ProductInput = {
        name: f.name,
        sku: f.sku || null,
        barcode: f.barcode || null,
        category_id: f.category_id || null,
        unit: f.unit,
        pack_size: Number(f.pack_size) || 1,
        cost_price: Number(f.cost_price) || 0,
        selling_price: Number(f.selling_price) || 0,
        wholesale_price: f.wholesale_price.trim() === "" ? null : Number(f.wholesale_price) || null,
        reorder_level: Number(f.reorder_level) || 0,
        description: f.description || null,
        is_active: f.is_active,
      };
      let id: string;
      if (f.id) {
        await updateProductLocal(user.id, f.id, payload);
        id = f.id;
      } else {
        id = await createProductLocal(user.id, payload);
      }
      const existing = qc.getQueryData<ProductRow[]>(["products", user.id])?.find((p) => p.id === id);
      return {
        id,
        name: payload.name,
        sku: payload.sku ?? null,
        barcode: payload.barcode ?? null,
        category_id: payload.category_id ?? null,
        unit: payload.unit as Unit,
        pack_size: payload.pack_size,
        cost_price: payload.cost_price,
        selling_price: payload.selling_price,
        wholesale_price: payload.wholesale_price ?? null,
        reorder_level: payload.reorder_level,
        description: payload.description ?? null,
        is_active: payload.is_active,
        product_categories: payload.category_id
          ? (cats.find((c) => c.id === payload.category_id) ?? null)
          : null,
        product_stock: existing?.product_stock ?? [],
      } satisfies ProductRow;
    },
    onSuccess: (row) => {
      toast.success(
        typeof navigator !== "undefined" && !navigator.onLine
          ? "Saved on this device — will sync when online"
          : form.id
            ? "Product updated"
            : "Product queued for creation",
      );
      qc.setQueryData<ProductRow[]>(["products", user?.id], (prev) =>
        prev
          ? [...prev.filter((p) => p.id !== row.id), row].sort((a, b) => a.name.localeCompare(b.name))
          : prev,
      );
      qc.invalidateQueries({ queryKey: ["products"] });
      qc.invalidateQueries({ queryKey: ["products_min"] });
      qc.invalidateQueries({ queryKey: ["pending_product_targets"] });
      setOpenForm(false);
      setForm(empty);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const remove = useMutation({
    mutationFn: async (id: string) => {
      if (typeof navigator !== "undefined" && !navigator.onLine) {
        throw new Error("Deleting products requires an online connection. Your catalogue edits are still saved offline.");
      }
      const { error } = await supabase.from("products").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Product deleted");
      qc.invalidateQueries({ queryKey: ["products"] });
      qc.invalidateQueries({ queryKey: ["products_min"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const openEdit = (p: ProductRow) => {
    setForm({
      id: p.id,
      name: p.name,
      sku: p.sku ?? "",
      barcode: p.barcode ?? "",
      category_id: p.category_id ?? "",
      unit: p.unit,
      pack_size: String(p.pack_size),
      cost_price: String(p.cost_price),
      selling_price: String(p.selling_price),
      wholesale_price: p.wholesale_price == null ? "" : String(p.wholesale_price),
      reorder_level: String(p.reorder_level),
      description: p.description ?? "",
      is_active: p.is_active,
    });
    setOpenForm(true);
  };

  return (
    <div className="max-w-7xl mx-auto">
      <PageHeader
        title="Products"
        subtitle="Catalogue, pricing, units and stock levels"
        actions={
          canManage && (
            <button
              className="neu-success px-5 py-2.5 flex items-center gap-2 text-sm font-semibold text-white"
              onClick={() => { setForm(empty); setOpenForm(true); }}
            >
              <Plus className="h-4 w-4" /> Add Product
            </button>
          )
        }
      />

      <div className="neu p-4 mb-4">
        <div className="neu-inset-sm flex items-center gap-2 px-3 py-2">
          <Search className="h-4 w-4 text-muted-foreground" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by name or SKU…"
            className="flex-1 bg-transparent outline-none text-sm"
          />
        </div>
      </div>

      <div className="neu p-2 overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs uppercase tracking-wider text-muted-foreground">
              <th className="p-3">Product</th>
              <th className="p-3">SKU</th>
              <th className="p-3">Category</th>
              <th className="p-3">Unit</th>
              <th className="p-3 text-right">Cost</th>
              <th className="p-3 text-right">Price</th>
              <th className="p-3 text-right">Wholesale</th>
              <th className="p-3 text-right">On hand</th>
              <th className="p-3"></th>
            </tr>
          </thead>
          <tbody>
            {isLoading && (
              <tr><td colSpan={8} className="p-6 text-center text-muted-foreground">Loading…</td></tr>
            )}
            {!isLoading && filtered.length === 0 && (
              <tr><td colSpan={8} className="p-8 text-center text-muted-foreground">
                <div className="flex flex-col items-center gap-3">
                  <Package className="h-10 w-10 opacity-40" />
                  <div>No products yet.</div>
                  {canManage && (
                    <button
                      className="neu-success px-4 py-2 flex items-center gap-2 text-sm font-semibold text-white"
                      onClick={() => { setForm(empty); setOpenForm(true); }}
                    >
                      <Plus className="h-4 w-4" /> Add your first product
                    </button>
                  )}
                </div>
              </td></tr>
            )}
            {filtered.map((p) => {
              const onHand = (p.product_stock ?? []).reduce((s, r) => s + Number(r.quantity), 0);
              const low = onHand <= Number(p.reorder_level);
              return (
                <tr key={p.id} className="border-t border-border/50 hover:bg-muted/30">
                  <td className="p-3">
                    <div className="flex items-center gap-3">
                      <div className="neu-inset-sm w-9 h-9 flex items-center justify-center">
                        <Package className="h-4 w-4 text-primary" />
                      </div>
                      <div>
                        <div className="font-medium flex items-center gap-2">
                          {p.name}
                          {pendingIds.includes(p.id) && (
                            <span className="text-[10px] font-normal text-[color:var(--warning)]">pending sync</span>
                          )}
                        </div>
                        {p.description && (
                          <div className="text-xs text-muted-foreground line-clamp-1">{p.description}</div>
                        )}
                      </div>
                    </div>
                  </td>
                  <td className="p-3 font-mono text-xs">{p.sku ?? "—"}</td>
                  <td className="p-3">{p.product_categories?.name ?? "—"}</td>
                  <td className="p-3">
                    <span className="neu-inset-sm px-2 py-1 text-xs">
                      {qty(p.pack_size)} {p.unit}
                    </span>
                  </td>
                  <td className="p-3 text-right">{money(p.cost_price)}</td>
                  <td className="p-3 text-right font-semibold">{money(p.selling_price)}</td>
                  <td className="p-3 text-right text-muted-foreground">
                    {p.wholesale_price == null ? "—" : money(p.wholesale_price)}
                  </td>
                  <td className="p-3 text-right">
                    <span className={`inline-flex items-center gap-1 ${low ? "text-[color:var(--warning)] font-semibold" : ""}`}>
                      {low && <AlertTriangle className="h-3 w-3" />}
                      {qty(onHand)}
                    </span>
                  </td>
                  <td className="p-3">
                    {canManage && (
                      <div className="flex items-center justify-end gap-1">
                        <button className="neu-pressable p-2" onClick={() => openEdit(p)} aria-label="Edit">
                          <Edit2 className="h-3.5 w-3.5" />
                        </button>
                        <button
                          className="neu-pressable p-2 text-destructive"
                          onClick={() => {
                            if (confirm(`Delete ${p.name}?`)) remove.mutate(p.id);
                          }}
                          aria-label="Delete"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {openForm && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <motion.div
            initial={{ opacity: 0, scale: 0.96 }}
            animate={{ opacity: 1, scale: 1 }}
            className="neu bg-background w-full max-w-2xl max-h-[90vh] overflow-y-auto p-6"
          >
            <div className="flex items-center justify-between mb-5">
              <h2 className="text-xl font-bold">{form.id ? "Edit product" : "New product"}</h2>
              <button onClick={() => setOpenForm(false)} className="neu-pressable p-2">
                <X className="h-4 w-4" />
              </button>
            </div>
            <form
              onSubmit={(e) => { e.preventDefault(); save.mutate(form); }}
              className="grid grid-cols-1 md:grid-cols-2 gap-4"
            >
              <Field label="Name *" className="md:col-span-2">
                <input required className="neu-input" value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })} />
              </Field>
              <Field label="SKU">
                <input className="neu-input" value={form.sku}
                  onChange={(e) => setForm({ ...form, sku: e.target.value })} />
              </Field>
              <Field label="Barcode">
                <input className="neu-input" value={form.barcode}
                  onChange={(e) => setForm({ ...form, barcode: e.target.value })} />
              </Field>
              <Field label="Category">
                <select className="neu-input" value={form.category_id}
                  onChange={(e) => setForm({ ...form, category_id: e.target.value })}>
                  <option value="">— None —</option>
                  {cats.map((c: { id: string; name: string }) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
              </Field>
              <Field label="Unit">
                <select className="neu-input" value={form.unit}
                  onChange={(e) => setForm({ ...form, unit: e.target.value as Unit })}>
                  {UNITS.map((u) => <option key={u} value={u}>{u}</option>)}
                </select>
              </Field>
              <Field label={`Pack size (${form.unit})`}>
                <div className="flex gap-2">
                  <select
                    className="neu-input flex-1"
                    value={
                      PACK_PRESETS[form.unit].some((p) => String(p.value) === form.pack_size)
                        ? form.pack_size
                        : "__custom"
                    }
                    onChange={(e) => {
                      if (e.target.value !== "__custom") setForm({ ...form, pack_size: e.target.value });
                    }}
                  >
                    {PACK_PRESETS[form.unit].map((p) => (
                      <option key={p.value} value={String(p.value)}>{p.label}</option>
                    ))}
                    <option value="__custom">Custom…</option>
                  </select>
                  <input
                    type="number"
                    step="0.001"
                    className="neu-input w-28"
                    value={form.pack_size}
                    onChange={(e) => setForm({ ...form, pack_size: e.target.value })}
                    placeholder="Custom"
                  />
                </div>
              </Field>
              <Field label="Reorder level">
                <input type="number" step="0.001" className="neu-input" value={form.reorder_level}
                  onChange={(e) => setForm({ ...form, reorder_level: e.target.value })} />
              </Field>
              <Field label="Cost price (KSh)">
                <input type="number" step="0.01" className="neu-input" value={form.cost_price}
                  onChange={(e) => setForm({ ...form, cost_price: e.target.value })} />
              </Field>
              <Field label="Selling price (KSh)">
                <input type="number" step="0.01" className="neu-input" value={form.selling_price}
                  onChange={(e) => setForm({ ...form, selling_price: e.target.value })} />
              </Field>
              <Field label="Wholesale price (KSh)">
                <input type="number" step="0.01" className="neu-input" value={form.wholesale_price}
                  onChange={(e) => setForm({ ...form, wholesale_price: e.target.value })}
                  placeholder="Blank = use selling price" />
                <div className="text-[10px] text-muted-foreground mt-1">Distributor channel price. Leave blank to charge the retail price on wholesale sales.</div>
              </Field>
              <Field label="Description" className="md:col-span-2">
                <textarea className="neu-input min-h-[80px]" value={form.description}
                  onChange={(e) => setForm({ ...form, description: e.target.value })} />
              </Field>
              <label className="md:col-span-2 flex items-center gap-2 text-sm">
                <input type="checkbox" checked={form.is_active}
                  onChange={(e) => setForm({ ...form, is_active: e.target.checked })} />
                Active
              </label>
              <div className="md:col-span-2 flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setOpenForm(false)}
                  className="neu-pressable px-4 py-2 text-sm">Cancel</button>
                <button type="submit" disabled={save.isPending}
                  className="neu-success px-5 py-2 text-sm font-semibold text-white">
                  {save.isPending ? "Saving…" : "Save Product"}
                </button>
              </div>
            </form>
          </motion.div>
        </div>
      )}
    </div>
  );
}

function Field({ label, className, children }: { label: string; className?: string; children: React.ReactNode }) {
  return (
    <div className={className}>
      <label className="text-xs font-medium text-muted-foreground mb-1.5 block">{label}</label>
      {children}
    </div>
  );
}
