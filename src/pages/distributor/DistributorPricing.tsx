import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { motion } from "framer-motion";
import { Tags, Search, Save, AlertTriangle, Check, X, Percent, History, Layers } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/api/client";
import { PageHeader } from "@/components/PageHeader";
import { money } from "@/lib/format";
import { useAuth } from "@/lib/auth";
import { useOnlineStatus } from "@/components/OfflineNotice";
import { listRecords, mergePendingRecords } from "@/lib/offline-db";
import { updateProductLocal, type ProductInput } from "@/lib/offline-actions";
import { Link } from "react-router-dom";

interface ProductRow {
  id: string;
  name: string;
  sku: string | null;
  barcode: string | null;
  category_id: string | null;
  unit: string;
  pack_size: number;
  cost_price: number;
  selling_price: number;
  wholesale_price: number | null;
  min_order_qty: number | null;
  wholesale_pack_size: number | null;
  wholesale_tiers: unknown;
  reorder_level: number;
  description: string | null;
  is_active: boolean;
  product_categories: { name: string } | null;
}

const PRODUCT_COLS =
  "id,name,sku,barcode,category_id,unit,pack_size,cost_price,selling_price,wholesale_price,min_order_qty,wholesale_pack_size,wholesale_tiers,reorder_level,description,is_active,product_categories(name)";

interface TierRow {
  min_qty: number;
  unit_price: number;
}

/** Parse wholesale_tiers from API (array) or local DB (JSON text). */
export function parseTiers(raw: unknown): TierRow[] {
  if (raw == null) return [];
  try {
    const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((t) => ({ min_qty: Number((t as TierRow)?.min_qty), unit_price: Number((t as TierRow)?.unit_price) }))
      .filter((t) => Number.isFinite(t.min_qty) && t.min_qty > 0 && Number.isFinite(t.unit_price) && t.unit_price >= 0)
      .sort((a, b) => a.min_qty - b.min_qty);
  } catch {
    return [];
  }
}

function validateTiers(tiers: TierRow[]): string | null {
  const seen = new Set<number>();
  for (const t of tiers) {
    if (!Number.isFinite(t.min_qty) || t.min_qty <= 0) return "Each tier needs a minimum quantity above zero";
    if (!Number.isFinite(t.unit_price) || t.unit_price < 0) return "Each tier needs a unit price of zero or more";
    if (seen.has(t.min_qty)) return "Duplicate minimum quantities are not allowed";
    seen.add(t.min_qty);
  }
  return null;
}

function toInput(p: ProductRow): ProductInput {
  return {
    name: p.name,
    sku: p.sku,
    barcode: p.barcode,
    category_id: p.category_id,
    unit: p.unit,
    pack_size: Number(p.pack_size ?? 1),
    cost_price: Number(p.cost_price ?? 0),
    selling_price: Number(p.selling_price ?? 0),
    wholesale_price: p.wholesale_price == null ? null : Number(p.wholesale_price),
    min_order_qty: p.min_order_qty == null ? null : Number(p.min_order_qty),
    wholesale_pack_size: p.wholesale_pack_size == null ? null : Number(p.wholesale_pack_size),
    wholesale_tiers: parseTiers(p.wholesale_tiers),
    reorder_level: Number(p.reorder_level ?? 0),
    description: p.description,
    is_active: p.is_active !== false,
  };
}

function validateWholesale(raw: string): string | null {
  if (raw.trim() === "") return null; // empty = clear price
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return "Wholesale price must be zero or more";
  if (Math.abs(n * 100 - Math.round(n * 100)) > 1e-6) return "Use at most 2 decimal places";
  return null;
}

/**
 * Distributor pricing — wholesale price management. Managers/admins only
 * (route + server Authorizer both enforce this; cashiers cannot write
 * products). Every change goes through the canonical product.update
 * operation, which the server audit-logs with actor, timestamp and the
 * before/after values.
 */
export default function DistributorPricing() {
  const { user } = useAuth();
  const online = useOnlineStatus();
  const qc = useQueryClient();

  const [search, setSearch] = useState("");
  const [missingOnly, setMissingOnly] = useState(false);
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [moqEdits, setMoqEdits] = useState<Record<string, string>>({});
  const [packEdits, setPackEdits] = useState<Record<string, string>>({});
  const [tierEdits, setTierEdits] = useState<Record<string, TierRow[]>>({});
  const [tiersModal, setTiersModal] = useState<string | null>(null);
  const [tierRows, setTierRows] = useState<TierRow[]>([]);
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState<string | null>(null);
  const [bulkOpen, setBulkOpen] = useState<null | { pct: string; scope: "missing" | "all"; reason: string }>(null);
  const [bulkRunning, setBulkRunning] = useState(false);

  const { data: products = [], isLoading } = useQuery<ProductRow[]>({
    queryKey: ["dist_products", user?.id],
    queryFn: async () => {
      try {
        const { data, error } = await supabase.from("products").select(PRODUCT_COLS).order("name");
        if (error) throw error;
        const rows = (data as unknown as ProductRow[]) ?? [];
        return (await mergePendingRecords("products", rows as unknown as Record<string, unknown>[])) as unknown as ProductRow[];
      } catch {
        const local = await listRecords<ProductRow>("products");
        if (local.length > 0) return local.sort((a, b) => String(a.name).localeCompare(String(b.name)));
        return [];
      }
    },
  });

  const filtered = useMemo(() => {
    const s = search.trim().toLowerCase();
    return products.filter((p) => {
      if (missingOnly && p.wholesale_price != null) return false;
      if (!s) return true;
      return p.name.toLowerCase().includes(s) || (p.sku ?? "").toLowerCase().includes(s);
    });
  }, [products, search, missingOnly]);

  const missingCount = useMemo(() => products.filter((p) => p.is_active !== false && p.wholesale_price == null).length, [products]);

  const moqDirty = (p: ProductRow) => {
    const raw = moqEdits[p.id];
    if (raw === undefined) return false;
    const next = raw.trim() === "" ? null : Number(raw);
    const cur = p.min_order_qty == null ? null : Number(p.min_order_qty);
    return next !== cur;
  };

  const packDirty = (p: ProductRow) => {
    const raw = packEdits[p.id];
    if (raw === undefined) return false;
    const next = raw.trim() === "" ? null : Number(raw);
    const cur = p.wholesale_pack_size == null ? null : Number(p.wholesale_pack_size);
    return next !== cur;
  };

  const tiersDirty = (p: ProductRow) => {
    const next = tierEdits[p.id];
    if (next === undefined) return false;
    const cur = parseTiers(p.wholesale_tiers);
    return JSON.stringify(next) !== JSON.stringify(cur);
  };

  const dirty = (p: ProductRow) => {
    const raw = edits[p.id];
    if (raw !== undefined) {
      const next = raw.trim() === "" ? null : Number(raw);
      const cur = p.wholesale_price == null ? null : Number(p.wholesale_price);
      if (next !== cur) return true;
    }
    return moqDirty(p) || packDirty(p) || tiersDirty(p);
  };

  const saveOne = async (p: ProductRow) => {
    if (!user) return;
    const raw = edits[p.id] ?? "";
    const err = edits[p.id] === undefined ? null : validateWholesale(raw);
    if (err) { toast.error(`${p.name}: ${err}`); return; }
    const next = edits[p.id] === undefined ? (p.wholesale_price == null ? null : Number(p.wholesale_price)) : (raw.trim() === "" ? null : Number(raw));
    if (next != null && next >= Number(p.selling_price) && Number(p.selling_price) > 0) {
      // Not an error — some products legitimately price wholesale near retail —
      // but surface it so a typo doesn't slip through.
      toast.warning(`${p.name}: wholesale price is not below the retail price`);
    }
    const moqRaw = moqEdits[p.id];
    if (moqRaw !== undefined && moqRaw.trim() !== "") {
      const m = Number(moqRaw);
      if (!Number.isFinite(m) || m < 0) { toast.error(`${p.name}: minimum order quantity must be zero or more`); return; }
    }
    const nextMoq = moqRaw === undefined ? (p.min_order_qty == null ? null : Number(p.min_order_qty)) : (moqRaw.trim() === "" ? null : Number(moqRaw));
    const packRaw = packEdits[p.id];
    if (packRaw !== undefined && packRaw.trim() !== "") {
      const pk = Number(packRaw);
      if (!Number.isFinite(pk) || pk <= 0) { toast.error(`${p.name}: wholesale pack size must be above zero (leave empty for no pack rule)`); return; }
    }
    const nextPack = packRaw === undefined ? (p.wholesale_pack_size == null ? null : Number(p.wholesale_pack_size)) : (packRaw.trim() === "" ? null : Number(packRaw));
    const nextTiers = tierEdits[p.id] !== undefined ? tierEdits[p.id] : parseTiers(p.wholesale_tiers);
    const tierErr = validateTiers(nextTiers);
    if (tierErr) { toast.error(`${p.name}: ${tierErr}`); return; }
    setSaving(p.id);
    try {
      const input = toInput(p);
      input.wholesale_price = next;
      input.min_order_qty = nextMoq;
      input.wholesale_pack_size = nextPack;
      input.wholesale_tiers = nextTiers.length ? nextTiers : null;
      await updateProductLocal(user.id, p.id, input, reason);
      setEdits((prev) => { const c = { ...prev }; delete c[p.id]; return c; });
      setMoqEdits((prev) => { const c = { ...prev }; delete c[p.id]; return c; });
      setPackEdits((prev) => { const c = { ...prev }; delete c[p.id]; return c; });
      setTierEdits((prev) => { const c = { ...prev }; delete c[p.id]; return c; });
      toast.success(
        typeof navigator !== "undefined" && !navigator.onLine
          ? `${p.name}: saved on this device — pending sync`
          : `${p.name}: wholesale price updated`,
      );
      qc.invalidateQueries({ queryKey: ["dist_products"] });
      qc.invalidateQueries({ queryKey: ["pos_products"] });
      qc.invalidateQueries({ queryKey: ["dist_pos_products"] });
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSaving(null);
    }
  };

  const runBulk = async () => {
    if (!bulkOpen || !user) return;
    const pct = Number(bulkOpen.pct);
    if (!Number.isFinite(pct) || pct <= 0 || pct > 100) {
      toast.error("Enter a percentage between 0 and 100");
      return;
    }
    const targets = filtered.filter((p) =>
      bulkOpen.scope === "all" ? true : p.wholesale_price == null,
    );
    if (targets.length === 0) {
      toast.info("No products to update");
      setBulkOpen(null);
      return;
    }
    if (!window.confirm(
      `Set wholesale price to ${pct}% of retail for ${targets.length} product${targets.length === 1 ? "" : "s"}?\n\nEach change is queued as a separate audited product update.`,
    )) return;

    setBulkRunning(true);
    let ok = 0;
    let failed = 0;
    for (const p of targets) {
      try {
        const input = toInput(p);
        input.wholesale_price = Math.round(Number(p.selling_price) * (pct / 100) * 100) / 100;
        await updateProductLocal(user.id, p.id, input, bulkOpen.reason || undefined);
        ok++;
      } catch {
        failed++;
      }
    }
    setBulkRunning(false);
    setBulkOpen(null);
    setEdits({});
    toast.success(`Updated ${ok} product${ok === 1 ? "" : "s"}${failed ? `, ${failed} failed` : ""} — pending sync where offline`);
    qc.invalidateQueries({ queryKey: ["dist_products"] });
    qc.invalidateQueries({ queryKey: ["pos_products"] });
    qc.invalidateQueries({ queryKey: ["dist_pos_products"] });
  };

  return (
    <div className="max-w-7xl mx-auto">
      <PageHeader
        title="Wholesale Pricing"
        subtitle="Distributor price list — managers and admins only. Changes are audit-logged."
        icon={Tags}
        actions={
          <button onClick={() => setBulkOpen({ pct: "80", scope: "missing", reason: "" })} className="neu-primary px-4 py-2.5 rounded-xl flex items-center gap-2 text-sm font-semibold">
            <Percent className="h-4 w-4" /> Bulk price update
          </button>
        }
      />

      {!online && (
        <div className="neu-inset-sm px-3 py-2 mb-4 text-xs text-[color:var(--warning)]">
          Offline — price changes are saved on this device and sync when connectivity returns. The server re-validates them.
        </div>
      )}

      {missingCount > 0 && (
        <div className="neu-inset-sm px-3 py-2 mb-4 text-xs text-[color:var(--warning)] flex items-center gap-2">
          <AlertTriangle className="h-3.5 w-3.5" />
          {missingCount} active product{missingCount === 1 ? "" : "s"} {missingCount === 1 ? "has" : "have"} no wholesale price — they cannot be sold on the distributor terminal until priced.
        </div>
      )}

      <div className="neu p-4 mb-4 flex flex-wrap items-center gap-2">
        <div className="neu-inset-sm flex items-center gap-2 px-3 py-2 flex-1 min-w-[200px]">
          <Search className="h-4 w-4 text-muted-foreground" />
          <input value={search} onChange={(e) => setSearch(e.target.value)}
            placeholder="Search products…"
            className="flex-1 bg-transparent outline-none text-sm" />
        </div>
        <button
          onClick={() => setMissingOnly((v) => !v)}
          className={`px-3 py-2 rounded-lg text-xs font-semibold ${missingOnly ? "neu-inset-sm text-primary" : "neu-pressable text-muted-foreground"}`}
        >
          Missing wholesale price only
        </button>
        <span className="text-xs text-muted-foreground ml-auto">{filtered.length} product{filtered.length === 1 ? "" : "s"}</span>
      </div>

      <div className="neu p-3 mt-3 flex flex-wrap items-center gap-2">
        <label className="text-xs text-muted-foreground whitespace-nowrap">Change reason (optional — recorded in audit log):</label>
        <input
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="e.g. Q1 2026 wholesale list"
          className="neu-input flex-1 min-w-[200px] py-1.5 text-sm"
        />
      </div>

      <div className="neu p-2 overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs uppercase tracking-wider text-muted-foreground">
              <th className="p-3">Product</th>
              <th className="p-3">Category</th>
              <th className="p-3">Unit</th>
              <th className="p-3 text-right">Retail price</th>
              <th className="p-3 text-right">Wholesale price</th>
              <th className="p-3 text-right">Min order qty</th>
              <th className="p-3 text-right">Pack size</th>
              <th className="p-3 text-right">Volume tiers</th>
              <th className="p-3 text-right">Margin</th>
              <th className="p-3"></th>
            </tr>
          </thead>
          <tbody>
            {isLoading && <tr><td colSpan={10} className="p-6 text-center text-muted-foreground">Loading…</td></tr>}
            {!isLoading && filtered.length === 0 && (
              <tr><td colSpan={10} className="p-8 text-center text-muted-foreground">No products match.</td></tr>
            )}
            {filtered.map((p) => {
              const raw = edits[p.id];
              const current = p.wholesale_price;
              const shown = raw !== undefined ? raw : current == null ? "" : String(current);
              const err = raw !== undefined ? validateWholesale(raw) : null;
              const nextNum = raw !== undefined && raw.trim() !== "" ? Number(raw) : null;
              const retail = Number(p.selling_price ?? 0);
              const margin = nextNum != null && retail > 0 ? ((retail - nextNum) / retail) * 100 : null;
              return (
                <tr key={p.id} className={`border-t border-border/50 ${p.is_active === false ? "opacity-50" : ""}`}>
                  <td className="p-3">
                    <div className="font-medium">{p.name}</div>
                    <div className="text-[11px] text-muted-foreground">{p.sku ?? "—"}{p.is_active === false ? " · inactive" : ""}</div>
                  </td>
                  <td className="p-3 text-xs text-muted-foreground">{p.product_categories?.name ?? "—"}</td>
                  <td className="p-3 text-xs">{p.unit}</td>
                  <td className="p-3 text-right">{money(retail)}</td>
                  <td className="p-3 text-right">
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={shown}
                      placeholder="Not set"
                      onChange={(e) => setEdits((prev) => ({ ...prev, [p.id]: e.target.value }))}
                      className={`neu-input w-28 text-right py-1 text-sm ${err ? "!border-destructive" : current == null && raw === undefined ? "!border-[color:var(--warning)]" : ""}`}
                    />
                    {err && <div className="text-[10px] text-destructive mt-0.5">{err}</div>}
                    {current == null && raw === undefined && (
                      <div className="text-[10px] text-[color:var(--warning)] mt-0.5">missing — blocks wholesale sale</div>
                    )}
                  </td>
                  <td className="p-3 text-right">
                    <input
                      type="number"
                      step="0.001"
                      min="0"
                      value={moqEdits[p.id] !== undefined ? moqEdits[p.id] : (p.min_order_qty == null ? "" : String(p.min_order_qty))}
                      placeholder="—"
                      onChange={(e) => setMoqEdits((prev) => ({ ...prev, [p.id]: e.target.value }))}
                      className="neu-input w-24 text-right py-1 text-sm"
                    />
                    {p.min_order_qty != null && Number(p.min_order_qty) > 0 && moqEdits[p.id] === undefined && (
                      <div className="text-[10px] text-muted-foreground mt-0.5">enforced at checkout</div>
                    )}
                  </td>
                  <td className="p-3 text-right">
                    <input
                      type="number"
                      step="0.001"
                      min="0"
                      value={packEdits[p.id] !== undefined ? packEdits[p.id] : (p.wholesale_pack_size == null ? "" : String(p.wholesale_pack_size))}
                      placeholder="—"
                      onChange={(e) => setPackEdits((prev) => ({ ...prev, [p.id]: e.target.value }))}
                      className="neu-input w-24 text-right py-1 text-sm"
                    />
                    {p.wholesale_pack_size != null && Number(p.wholesale_pack_size) > 0 && packEdits[p.id] === undefined && (
                      <div className="text-[10px] text-muted-foreground mt-0.5">sold in multiples</div>
                    )}
                  </td>
                  <td className="p-3 text-right">
                    <button
                      onClick={() => {
                        setTierRows(tierEdits[p.id] !== undefined ? tierEdits[p.id].map((t) => ({ ...t })) : parseTiers(p.wholesale_tiers));
                        setTiersModal(p.id);
                      }}
                      className="neu-pressable px-2.5 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1"
                    >
                      <Layers className="h-3 w-3" />
                      {(tierEdits[p.id] ?? parseTiers(p.wholesale_tiers)).length || "none"}
                    </button>
                  </td>
                  <td className="p-3 text-right text-xs text-muted-foreground">
                    {margin != null ? `${margin.toFixed(1)}%` : "—"}
                  </td>
                  <td className="p-3 text-right">
                    {dirty(p) ? (
                      <button
                        disabled={!!err || saving === p.id}
                        onClick={() => saveOne(p)}
                        className="neu-success px-3 py-1.5 rounded-lg text-xs font-semibold text-white inline-flex items-center gap-1 disabled:opacity-50"
                      >
                        {saving === p.id ? "…" : <><Save className="h-3 w-3" /> Save</>}
                      </button>
                    ) : raw !== undefined ? (
                      <button onClick={() => {
                        setEdits((prev) => { const c = { ...prev }; delete c[p.id]; return c; });
                        setMoqEdits((prev) => { const c = { ...prev }; delete c[p.id]; return c; });
                        setPackEdits((prev) => { const c = { ...prev }; delete c[p.id]; return c; });
                        setTierEdits((prev) => { const c = { ...prev }; delete c[p.id]; return c; });
                      }} className="neu-pressable p-1.5">
                        <X className="h-3.5 w-3.5" />
                      </button>
                    ) : null}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="mt-4 flex items-center gap-2 text-[11px] text-muted-foreground">
        <History className="h-3.5 w-3.5" />
        Price changes are written through the canonical product update path and recorded in
        <Link to="/audit-logs" className="text-primary font-semibold">Audit Logs</Link>
        with actor, timestamp and before/after values.
      </div>

      {tiersModal && (() => {
        const p = products.find((x) => x.id === tiersModal);
        if (!p) return null;
        return (
          <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
            <motion.div initial={{ opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }}
              className="neu bg-background w-full max-w-lg p-6 max-h-[90vh] overflow-y-auto">
              <div className="flex items-center justify-between mb-4">
                <h3 className="font-semibold text-lg flex items-center gap-2"><Layers className="h-4 w-4 text-primary" /> Volume tiers — {p.name}</h3>
                <button onClick={() => setTiersModal(null)} className="neu-pressable p-2"><X className="h-4 w-4" /></button>
              </div>
              <p className="text-xs text-muted-foreground mb-3">
                The highest tier whose minimum quantity the line meets supplies the unit price.
                Quantities below the lowest tier use the flat wholesale price. Changes apply on Save.
              </p>
              <div className="space-y-2">
                {tierRows.map((t, i) => (
                  <div key={i} className="flex items-center gap-2">
                    <span className="text-xs text-muted-foreground w-16">Qty ≥</span>
                    <input type="number" step="0.001" min="0" value={t.min_qty}
                      onChange={(e) => setTierRows((rows) => rows.map((r, j) => j === i ? { ...r, min_qty: Number(e.target.value) } : r))}
                      className="neu-input flex-1" />
                    <span className="text-xs text-muted-foreground w-14">price</span>
                    <input type="number" step="0.01" min="0" value={t.unit_price}
                      onChange={(e) => setTierRows((rows) => rows.map((r, j) => j === i ? { ...r, unit_price: Number(e.target.value) } : r))}
                      className="neu-input flex-1" />
                    <button onClick={() => setTierRows((rows) => rows.filter((_, j) => j !== i))} className="neu-pressable p-1.5 text-destructive">
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
                {tierRows.length === 0 && (
                  <div className="text-xs text-muted-foreground py-2">No tiers — flat wholesale price applies at every quantity.</div>
                )}
              </div>
              <div className="flex justify-between mt-4">
                <button onClick={() => setTierRows((rows) => [...rows, { min_qty: 0, unit_price: 0 }])}
                  className="neu-pressable px-3 py-2 text-xs font-semibold">+ Add tier</button>
                <div className="flex gap-2">
                  <button onClick={() => setTiersModal(null)} className="neu-pressable px-4 py-2 text-sm">Cancel</button>
                  <button
                    onClick={() => {
                      const err = validateTiers(tierRows);
                      if (err) { toast.error(err); return; }
                      setTierEdits((prev) => ({ ...prev, [tiersModal]: tierRows.map((t) => ({ ...t })) }));
                      setTiersModal(null);
                      toast.info("Tier draft applied — click Save on the row to persist");
                    }}
                    className="neu-success px-4 py-2 text-sm font-semibold text-white flex items-center gap-1">
                    <Check className="h-3.5 w-3.5" /> Apply tiers
                  </button>
                </div>
              </div>
            </motion.div>
          </div>
        );
      })()}

      {bulkOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <motion.div initial={{ opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }}
            className="neu bg-background w-full max-w-md p-6">
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-semibold text-lg flex items-center gap-2"><Percent className="h-4 w-4 text-primary" /> Bulk wholesale pricing</h3>
              <button onClick={() => setBulkOpen(null)} className="neu-pressable p-2"><X className="h-4 w-4" /></button>
            </div>
            <div className="space-y-3">
              <div>
                <label className="text-xs text-muted-foreground">Wholesale price as % of retail</label>
                <input type="number" step="0.1" min="0.1" max="100" value={bulkOpen.pct}
                  onChange={(e) => setBulkOpen({ ...bulkOpen, pct: e.target.value })}
                  className="neu-input w-full mt-1" />
              </div>
              <div className="grid grid-cols-2 gap-2">
                {(["missing", "all"] as const).map((scope) => (
                  <button
                    key={scope}
                    onClick={() => setBulkOpen({ ...bulkOpen, scope })}
                    className={`py-2.5 text-sm font-semibold rounded-xl ${bulkOpen.scope === scope ? "neu-inset-sm text-primary" : "neu-pressable text-muted-foreground"}`}
                  >
                    {scope === "missing" ? "Missing prices only" : "All filtered products"}
                  </button>
                ))}
              </div>
              <div className="text-xs text-muted-foreground">
                Applies to {filtered.filter((p) => bulkOpen.scope === "all" || p.wholesale_price == null).length} product
                {filtered.filter((p) => bulkOpen.scope === "all" || p.wholesale_price == null).length === 1 ? "" : "s"}.
                Existing wholesale prices are overwritten when scope is "all".
              </div>
              <div>
                <label className="text-xs text-muted-foreground">Reason (recorded in audit log)</label>
                <input value={bulkOpen.reason}
                  onChange={(e) => setBulkOpen({ ...bulkOpen, reason: e.target.value })}
                  placeholder="e.g. Q1 2026 wholesale list"
                  className="neu-input w-full mt-1" />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button onClick={() => setBulkOpen(null)} className="neu-pressable px-4 py-2 text-sm">Cancel</button>
                <button
                  disabled={bulkRunning}
                  onClick={runBulk}
                  className="neu-success px-4 py-2 text-sm font-semibold text-white flex items-center gap-1 disabled:opacity-50"
                >
                  {bulkRunning ? "Applying…" : <><Check className="h-3.5 w-3.5" /> Apply</>}
                </button>
              </div>
            </div>
          </motion.div>
        </div>
      )}
    </div>
  );
}
