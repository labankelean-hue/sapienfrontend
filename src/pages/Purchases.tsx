import { useMemo, useState } from "react";
import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import { motion } from "framer-motion";
import { ClipboardList, Plus, X, Trash2, PackageCheck, FileText, Clock } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/api/client";
import { PageHeader } from "@/components/PageHeader";
import { money, qty, dateShort } from "@/lib/format";
import { uuid } from "@/lib/uuid";
import { useAuth } from "@/lib/auth";
import { useSyncStatus } from "@/hooks/useSyncStatus";
import { cacheGet, cacheSet, listOutbox, listRecords } from "@/lib/offline-db";
import { createPurchaseLocal, createPurchaseOrderLocal } from "@/lib/offline-actions";
import { useRemoteReady } from "@/hooks/useRemoteReady";

type Status = "draft" | "ordered" | "partially_received" | "received" | "cancelled";

interface PO {
  id: string;
  order_no: string;
  status: Status;
  order_date: string;
  expected_date: string | null;
  received_date: string | null;
  payment_type: string | null;
  payment_period: number | null;
  due_date: string | null;
  subtotal: number;
  tax: number;
  total: number;
  notes: string | null;
  created_at?: string;
  supplier_id?: string | null;
  branch_id?: string | null;
  suppliers: { name: string } | null;
  branches: { name: string } | null;
  purchase_order_items: POItem[];
}

interface POItem {
  id: string;
  product_id: string;
  quantity: number;
  unit_cost: number;
  received_qty: number;
  subtotal: number;
  products: { name: string; unit: string };
}

interface Purchase {
  id: string;
  purchase_no: string;
  supplier_id: string | null;
  branch_id: string | null;
  payment_status: "paid" | "partial" | "credit";
  subtotal: number;
  total: number;
  amount_paid: number;
  balance_due: number;
  invoice_no: string | null;
  due_date: string | null;
  created_at?: string;
  supplier?: { name: string } | null;
  suppliers?: { name: string } | null;
  items?: PurchaseItem[];
  purchase_items?: PurchaseItem[];
  payments?: PurchasePayment[];
  purchase_payments?: PurchasePayment[];
}

interface PurchaseItem {
  id: string;
  product_id: string;
  quantity: number;
  unit_cost: number;
  subtotal: number;
  product?: { name: string; unit: string } | null;
  products?: { name: string; unit: string } | null;
}

interface PurchasePayment {
  id: string;
  method: string;
  amount: number;
  reference: string | null;
  created_at?: string;
}

interface PayLine {
  key: string;
  method: string;
  amount: string;
  reference: string;
}

interface Line {
  key: string;
  product_id: string;
  quantity: string;
  unit_cost: string;
}

const STATUS_COLORS: Record<Status, string> = {
  draft: "text-muted-foreground",
  ordered: "text-primary",
  partially_received: "text-[color:var(--warning)]",
  received: "text-[color:var(--success)]",
  cancelled: "text-destructive",
};

export default function Purchases() {
  const { user, hasAnyRole } = useAuth();
  const canManage = hasAnyRole(["admin", "super_admin", "manager"]);
  const live = useSyncStatus();
  const qc = useQueryClient();
  const [openForm, setOpenForm] = useState(false);
  const [openReceive, setOpenReceive] = useState<PO | null>(null);
  const [tab, setTab] = useState<"orders" | "purchases">("orders");
  const [openPurchase, setOpenPurchase] = useState(false);
  const [expandedPurchase, setExpandedPurchase] = useState<string | null>(null);

  const [pSupplier, setPSupplier] = useState("");
  const [pBranch, setPBranch] = useState("");
  const [pInvoice, setPInvoice] = useState("");
  const [pDue, setPDue] = useState("");
  const [pNotes, setPNotes] = useState("");
  const [pLines, setPLines] = useState<Line[]>([]);
  const [pPayments, setPPayments] = useState<PayLine[]>([]);

  const [supplierId, setSupplierId] = useState("");
  const [branchId, setBranchId] = useState("");
  const [paymentType, setPaymentType] = useState<'paid_on_delivery' | 'credit'>('paid_on_delivery');
  const [paymentPeriod, setPaymentPeriod] = useState('0');
  const [dueDate, setDueDate] = useState('');
  const [expected, setExpected] = useState("");
  const [notes, setNotes] = useState("");
  const [lines, setLines] = useState<Line[]>([]);

  const { data: pos = [], isLoading } = useQuery<PO[]>({
    queryKey: ["purchase_orders", user?.id, live.lastSyncedAt],
    queryFn: async () => {
      try {
        const { data, error } = await supabase
          .from("purchase_orders")
          .select("*, suppliers(name), branches(name), purchase_order_items(*, products(name,unit))")
          .order("created_at", { ascending: false });
        if (error) throw error;
        const rows = (data as unknown as PO[]) ?? [];
        void cacheSet("purchase_orders_full", rows);
        return rows;
      } catch (e) {
        const [localPos, localItems, localSuppliers, localBranches, localProducts] = await Promise.all([
          listRecords<PO>("purchase_orders"),
          listRecords<POItem>("purchase_order_items"),
          listRecords<{ id: string; name: string }>("suppliers"),
          listRecords<{ id: string; name: string }>("branches"),
          listRecords<{ id: string; name: string; unit: string }>("products"),
        ]);
        if (localPos.length > 0) {
          const supplierNames = new Map(localSuppliers.map((s) => [s.id, s.name]));
          const branchNames = new Map(localBranches.map((b) => [b.id, b.name]));
          const productMap = new Map(localProducts.map((p) => [p.id, p]));
          const itemsByPo = new Map<string, POItem[]>();
          for (const item of localItems) {
            const parent = String((item as unknown as Record<string, unknown>).purchase_order_id ?? "");
            const product = productMap.get(item.product_id);
            const list = itemsByPo.get(parent) ?? [];
            list.push({
              ...item,
              products: { name: product?.name ?? "—", unit: product?.unit ?? "" },
            });
            itemsByPo.set(parent, list);
          }
          return localPos
            .map((po) => ({
              ...po,
              suppliers: { name: supplierNames.get(String(po.supplier_id ?? "")) ?? "—" },
              branches: { name: branchNames.get(String(po.branch_id ?? "")) ?? "—" },
              purchase_order_items: itemsByPo.get(po.id) ?? [],
            }))
            .sort((a, b) => String(b.created_at ?? "").localeCompare(String(a.created_at ?? "")));
        }
        const cached = await cacheGet<PO[]>("purchase_orders_full");
        if (cached) return cached;
        throw e;
      }
    },
  });

  const { data: pendingIds = new Set<string>() } = useQuery<Set<string>>({
    queryKey: ["purchase_order_pending_ids", user?.id, live.pending, live.failed],
    enabled: !!user?.id,
    queryFn: async () => {
      const ops = await listOutbox(user!.id);
      return new Set(ops.filter((op) => op.target?.startsWith("purchase_orders:")).map((op) => String(op.target).slice("purchase_orders:".length)));
    },
  });

  const { data: purchases = [], isLoading: loadingPurchases } = useQuery<Purchase[]>({
    queryKey: ["purchases", user?.id, live.lastSyncedAt],
    queryFn: async () => {
      try {
        const { data, error } = await supabase
          .from("purchases")
          .select("*, supplier(name), items(*, product(name,unit)), payments(*)")
          .order("created_at", { ascending: false })
          .limit(200);
        if (error) throw error;
        const rows = (data as unknown as Purchase[]) ?? [];
        void cacheSet("purchases_full", rows);
        return rows;
      } catch (e) {
        const [localPurchases, localItems, localPayments, localSuppliers] = await Promise.all([
          listRecords<Purchase>("purchases"),
          listRecords<PurchaseItem & { purchase_id: string }>("purchase_items"),
          listRecords<PurchasePayment & { purchase_id: string }>("purchase_payments"),
          listRecords<{ id: string; name: string }>("suppliers"),
        ]);
        if (localPurchases.length > 0) {
          const supplierNames = new Map(localSuppliers.map((s) => [s.id, s.name]));
          const itemsBy = new Map<string, PurchaseItem[]>();
          for (const it of localItems) {
            const list = itemsBy.get(it.purchase_id) ?? [];
            list.push(it);
            itemsBy.set(it.purchase_id, list);
          }
          const paysBy = new Map<string, PurchasePayment[]>();
          for (const p of localPayments) {
            const list = paysBy.get(p.purchase_id) ?? [];
            list.push(p);
            paysBy.set(p.purchase_id, list);
          }
          return localPurchases
            .map((pu) => ({
              ...pu,
              supplier: { name: supplierNames.get(String(pu.supplier_id ?? "")) ?? "—" },
              items: itemsBy.get(pu.id) ?? [],
              payments: paysBy.get(pu.id) ?? [],
            }))
            .sort((a, b) => String(b.created_at ?? "").localeCompare(String(a.created_at ?? "")));
        }
        const cached = await cacheGet<Purchase[]>("purchases_full");
        if (cached) return cached;
        throw e;
      }
    },
  });

  const { data: suppliers = [] } = useQuery({
    queryKey: ["suppliers_min", user?.id],
    queryFn: async () => {
      try {
        const { data, error } = await supabase.from("suppliers").select("id,name").eq("is_active", true).order("name");
        if (error) throw error;
        return data ?? [];
      } catch (e) {
        const local = await listRecords<{ id: string; name: string; is_active?: boolean }>("suppliers");
        const active = local.filter((s) => s.is_active !== false);
        if (active.length > 0) return active.sort((a, b) => a.name.localeCompare(b.name));
        throw e;
      }
    },
  });

  const { data: branches = [] } = useQuery({
    queryKey: ["branches_min", user?.id],
    queryFn: async () => {
      try {
        const { data, error } = await supabase.from("branches").select("id,name").order("name");
        if (error) throw error;
        return data ?? [];
      } catch (e) {
        const local = await listRecords<{ id: string; name: string }>("branches");
        if (local.length > 0) return local.sort((a, b) => a.name.localeCompare(b.name));
        throw e;
      }
    },
  });

  const { data: products = [] } = useQuery({
    queryKey: ["products_purchase", user?.id],
    queryFn: async () => {
      try {
        const { data, error } = await supabase.from("products").select("id,name,unit,cost_price").order("name");
        if (error) throw error;
        return data ?? [];
      } catch (e) {
        const local = await listRecords<{ id: string; name: string; unit: string; cost_price: number }>("products");
        if (local.length > 0) return local.sort((a, b) => a.name.localeCompare(b.name));
        throw e;
      }
    },
  });

  const linesTotal = useMemo(
    () => lines.reduce((s, l) => s + (Number(l.quantity) || 0) * (Number(l.unit_cost) || 0), 0),
    [lines],
  );

  const pLinesTotal = useMemo(
    () => pLines.reduce((s, l) => s + (Number(l.quantity) || 0) * (Number(l.unit_cost) || 0), 0),
    [pLines],
  );
  const pPaidTotal = useMemo(
    () => pPayments.reduce((s, p) => s + (Number(p.amount) || 0), 0),
    [pPayments],
  );

  const resetForm = () => {
    setSupplierId(""); setBranchId(""); setPaymentType('paid_on_delivery'); setPaymentPeriod('0'); setDueDate(''); setExpected(""); setNotes(""); setLines([]);
  };

  const create = useMutation({
    mutationFn: async () => {
      if (!user) throw new Error("Not signed in");
      if (!supplierId || !branchId) throw new Error("Supplier and branch required");
      const valid = lines.filter((l) => l.product_id && Number(l.quantity) > 0);
      if (!valid.length) throw new Error("Add at least one line");

      await createPurchaseOrderLocal(user.id, {
        supplier_id: supplierId,
        branch_id: branchId,
        payment_type: paymentType,
        payment_period: paymentType === 'credit' ? Number(paymentPeriod) || null : null,
        due_date: paymentType === 'credit' ? dueDate || null : null,
        expected_date: expected || null,
        notes: notes || null,
        lines: valid.map((l) => ({
          product_id: l.product_id,
          quantity: Number(l.quantity),
          unit_cost: Number(l.unit_cost),
        })),
      });
    },
    onSuccess: () => {
      toast.success(
        typeof navigator !== "undefined" && !navigator.onLine
          ? "Purchase order saved on this device — pending sync"
          : "Purchase order queued for the server",
      );
      qc.invalidateQueries({ queryKey: ["purchase_orders"] });
      qc.invalidateQueries({ queryKey: ["purchase_order_pending_ids"] });
      setOpenForm(false);
      resetForm();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const resetPurchase = () => {
    setPSupplier(""); setPBranch(""); setPInvoice(""); setPDue(""); setPNotes(""); setPLines([]); setPPayments([]);
  };

  const createPurchase = useMutation({
    mutationFn: async () => {
      if (!user) throw new Error("Not signed in");
      if (!pBranch) throw new Error("Branch required — stock is received there");
      const valid = pLines.filter((l) => l.product_id && Number(l.quantity) > 0);
      if (!valid.length) throw new Error("Add at least one line");
      await createPurchaseLocal(user.id, {
        supplier_id: pSupplier || null,
        branch_id: pBranch,
        invoice_no: pInvoice || null,
        due_date: pDue || null,
        items: valid.map((l) => ({
          product_id: l.product_id,
          quantity: Number(l.quantity),
          unit_cost: Number(l.unit_cost),
        })),
        payments: pPayments
          .filter((p) => Number(p.amount) > 0)
          .map((p) => ({ method: p.method, amount: Number(p.amount), reference: p.reference || null })),
      });
    },
    onSuccess: () => {
      toast.success(
        typeof navigator !== "undefined" && !navigator.onLine
          ? "Purchase saved on this device — pending sync"
          : "Purchase recorded — stock and payments updated",
      );
      qc.invalidateQueries({ queryKey: ["purchases"] });
      qc.invalidateQueries({ queryKey: ["product_stock_full"] });
      qc.invalidateQueries({ queryKey: ["stock_movements"] });
      qc.invalidateQueries({ queryKey: ["products"] });
      setOpenPurchase(false);
      resetPurchase();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const receive = useMutation({
    mutationFn: async (po: PO) => {
      const { error } = await supabase.rpc("receive_purchase_order", {
        _purchase_order_id: po.id,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Stock received");
      qc.invalidateQueries({ queryKey: ["purchase_orders"] });
      qc.invalidateQueries({ queryKey: ["product_stock_full"] });
      qc.invalidateQueries({ queryKey: ["products"] });
      qc.invalidateQueries({ queryKey: ["stock_movements"] });
      setOpenReceive(null);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const cancel = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("purchase_orders").update({ status: "cancelled" }).eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("PO cancelled");
      qc.invalidateQueries({ queryKey: ["purchase_orders"] });
    },
  });

  // We need branch_id on PO for receiving — refetch shape includes it via .* select
  // The row already contains branch_id even without it being in the interface. Cast below.

  const offline = typeof navigator !== "undefined" && !navigator.onLine;
  const remoteReady = useRemoteReady();

  return (
    <div className="max-w-7xl mx-auto">
      <PageHeader
        title="Purchase Orders"
        subtitle="Order stock from suppliers, receive into inventory"
        actions={
          canManage && (
            <div className="flex gap-2">
              <button
                className="neu-pressable px-4 py-2 flex items-center gap-2 text-sm font-medium"
                onClick={() => { setTab("orders"); setOpenForm(true); }}
              >
                <Plus className="h-4 w-4" /> New PO
              </button>
              <button
                className="neu-success px-4 py-2 flex items-center gap-2 text-sm font-semibold text-white"
                onClick={() => { setTab("purchases"); setOpenPurchase(true); }}
              >
                <PackageCheck className="h-4 w-4" /> Record purchase
              </button>
            </div>
          )
        }
      />

      {offline && (
        <div className="neu-inset-sm px-3 py-2 mb-4 text-xs text-[color:var(--warning)]">
          Offline — showing the last synced purchase orders. New orders can be queued; receiving
          stock and cancelling orders require a connection.
        </div>
      )}
      <div className="neu p-1.5 inline-flex mb-4">
        {(["orders", "purchases"] as const).map((t) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={`px-4 py-1.5 text-sm font-medium rounded-lg transition ${
              tab === t ? "neu-inset-sm text-primary" : "text-muted-foreground"
            }`}
          >
            {t === "orders" ? "Purchase orders" : "Purchases"}
          </button>
        ))}
      </div>

      {tab === "orders" && (isLoading ? (
        <div className="neu p-8 text-center text-muted-foreground">Loading…</div>
      ) : pos.length === 0 ? (
        <div className="neu p-10 text-center">
          <ClipboardList className="h-10 w-10 mx-auto text-muted-foreground mb-3" />
          <div className="text-muted-foreground">No purchase orders yet.</div>
        </div>
      ) : (
        <div className="space-y-3">
          {pos.map((po) => (
            <motion.div key={po.id} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} className="neu p-5">
              <div className="flex flex-wrap items-start justify-between gap-3 mb-3">
                <div>
                  <div className="flex items-center gap-3">
                    <div className="neu-inset-sm w-10 h-10 rounded-xl flex items-center justify-center">
                      <FileText className="h-4 w-4 text-primary" />
                    </div>
                    <div>
                      <div className="font-semibold">
                        {po.order_no}
                        {pendingIds.has(po.id) && (
                          <span className="ml-2 inline-flex items-center gap-1 text-[10px] font-normal text-[color:var(--warning)]">
                            <Clock className="h-3 w-3" /> pending sync
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-muted-foreground">
                        {po.suppliers?.name} • {po.branches?.name} • {dateShort(po.order_date)}
                      </div>
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <span className={`text-xs font-semibold uppercase tracking-wider ${STATUS_COLORS[po.status]}`}>
                    {po.status.replace("_", " ")}
                  </span>
                  <span className="text-lg font-bold">{money(po.total)}</span>
                  {canManage && po.status === "ordered" && (
                    <>
                      <button
                        className="neu-pressable neu-primary px-3 py-1.5 flex items-center gap-1.5 text-xs font-medium disabled:opacity-40"
                        disabled={!remoteReady}
                        title={!remoteReady ? "Receiving stock requires a linked server" : "Receive into stock"}
                        onClick={() => setOpenReceive(po)}
                      >
                        <PackageCheck className="h-3.5 w-3.5" /> Receive
                      </button>
                      <button
                        className="neu-pressable p-2 text-destructive disabled:opacity-40"
                        title="Cancel PO (applies locally and syncs when linked)"
                        onClick={() => confirm("Cancel this PO?") && cancel.mutate(po.id)}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </>
                  )}
                </div>
              </div>
              <div className="neu-inset-sm p-3 overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="text-muted-foreground">
                    <tr>
                      <th className="text-left py-1">Product</th>
                      <th className="text-right py-1">Qty</th>
                      <th className="text-right py-1">Unit cost</th>
                      <th className="text-right py-1">Received</th>
                      <th className="text-right py-1">Subtotal</th>
                    </tr>
                  </thead>
                  <tbody>
                    {po.purchase_order_items.map((it) => (
                      <tr key={it.id} className="border-t border-border/40">
                        <td className="py-1.5">{it.products?.name}</td>
                        <td className="py-1.5 text-right">{qty(it.quantity)} {it.products?.unit}</td>
                        <td className="py-1.5 text-right">{money(it.unit_cost)}</td>
                        <td className="py-1.5 text-right">{qty(it.received_qty)}</td>
                        <td className="py-1.5 text-right font-medium">{money(it.subtotal)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </motion.div>
          ))}
        </div>
      ))}

      {tab === "purchases" && (
        loadingPurchases ? (
          <div className="neu p-8 text-center text-muted-foreground">Loading…</div>
        ) : purchases.length === 0 ? (
          <div className="neu p-10 text-center">
            <ClipboardList className="h-10 w-10 mx-auto text-muted-foreground mb-3" />
            <div className="text-muted-foreground">No purchases recorded yet.</div>
          </div>
        ) : (
          <div className="space-y-3">
            {purchases.map((pu) => {
              const items = pu.items ?? pu.purchase_items ?? [];
              const pays = pu.payments ?? pu.purchase_payments ?? [];
              const supplierName = pu.supplier?.name ?? pu.suppliers?.name ?? "—";
              const branchName = branches.find((b: { id: string; name: string }) => b.id === pu.branch_id)?.name ?? "—";
              const open = expandedPurchase === pu.id;
              return (
                <motion.div key={pu.id} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} className="neu p-5">
                  <button
                    type="button"
                    className="w-full text-left"
                    onClick={() => setExpandedPurchase(open ? null : pu.id)}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="flex items-center gap-3">
                        <div className="neu-inset-sm w-10 h-10 rounded-xl flex items-center justify-center">
                          <FileText className="h-4 w-4 text-primary" />
                        </div>
                        <div>
                          <div className="font-semibold">{pu.purchase_no}</div>
                          <div className="text-xs text-muted-foreground">
                            {supplierName} • {branchName} • {pu.created_at ? dateShort(pu.created_at) : "—"}
                            {pu.invoice_no ? ` • Inv ${pu.invoice_no}` : ""}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className={`text-xs font-semibold uppercase tracking-wider ${
                          pu.payment_status === "paid" ? "text-[color:var(--success)]"
                          : pu.payment_status === "partial" ? "text-[color:var(--warning)]"
                          : "text-muted-foreground"
                        }`}>
                          {pu.payment_status}
                        </span>
                        <span className="text-lg font-bold">{money(pu.total)}</span>
                      </div>
                    </div>
                    <div className="flex gap-4 mt-2 text-xs text-muted-foreground">
                      <span>Paid {money(pu.amount_paid)}</span>
                      {Number(pu.balance_due) > 0 && <span className="text-[color:var(--warning)]">Balance {money(pu.balance_due)}</span>}
                    </div>
                  </button>
                  {open && (
                    <div className="mt-3 space-y-3">
                      <div className="neu-inset-sm p-3 overflow-x-auto">
                        <table className="w-full text-xs">
                          <thead className="text-muted-foreground">
                            <tr>
                              <th className="text-left py-1">Product</th>
                              <th className="text-right py-1">Qty</th>
                              <th className="text-right py-1">Unit cost</th>
                              <th className="text-right py-1">Subtotal</th>
                            </tr>
                          </thead>
                          <tbody>
                            {items.map((it) => (
                              <tr key={it.id} className="border-t border-border/40">
                                <td className="py-1.5">{it.product?.name ?? it.products?.name ?? "—"}</td>
                                <td className="py-1.5 text-right">{qty(it.quantity)} {it.product?.unit ?? it.products?.unit ?? ""}</td>
                                <td className="py-1.5 text-right">{money(it.unit_cost)}</td>
                                <td className="py-1.5 text-right font-medium">{money(it.subtotal)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                      {pays.length > 0 && (
                        <div className="neu-inset-sm p-3">
                          <div className="text-xs font-semibold text-muted-foreground mb-2">Payments</div>
                          {pays.map((p) => (
                            <div key={p.id} className="flex justify-between text-xs py-1">
                              <span className="capitalize">{p.method}{p.reference ? ` • ${p.reference}` : ""}</span>
                              <span className="font-medium">{money(p.amount)}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </motion.div>
              );
            })}
          </div>
        )
      )}

      {/* Create PO */}
      {openForm && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <motion.div initial={{ opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }}
            className="neu bg-background w-full max-w-3xl p-6 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-5">
              <h2 className="text-xl font-bold">New purchase order</h2>
              <button onClick={() => { setOpenForm(false); resetForm(); }} className="neu-pressable p-2">
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={(e) => { e.preventDefault(); create.mutate(); }} className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <label className="text-xs font-medium text-muted-foreground mb-1.5 block">Supplier *</label>
                  <select required className="neu-input" value={supplierId} onChange={(e) => setSupplierId(e.target.value)}>
                    <option value="">— Select —</option>
                    {suppliers.map((s: { id: string; name: string }) => (
                      <option key={s.id} value={s.id}>{s.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="text-xs font-medium text-muted-foreground mb-1.5 block">Branch *</label>
                  <select required className="neu-input" value={branchId} onChange={(e) => setBranchId(e.target.value)}>
                    <option value="">— Select —</option>
                    {branches.map((b: { id: string; name: string }) => (
                      <option key={b.id} value={b.id}>{b.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="text-xs font-medium text-muted-foreground mb-1.5 block">Expected date</label>
                  <input type="date" className="neu-input" value={expected} onChange={(e) => setExpected(e.target.value)} />
                </div>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <label className="text-xs font-medium text-muted-foreground mb-1.5 block">Payment terms</label>
                  <select className="neu-input" value={paymentType} onChange={(e) => setPaymentType(e.target.value as 'paid_on_delivery' | 'credit')}>
                    <option value="paid_on_delivery">Paid on delivery</option>
                    <option value="credit">Purchase on credit</option>
                  </select>
                </div>
                <div>
                  <label className="text-xs font-medium text-muted-foreground mb-1.5 block">Payment period (days)</label>
                  <input type="number" min="0" className="neu-input" value={paymentPeriod} onChange={(e) => setPaymentPeriod(e.target.value)} disabled={paymentType !== 'credit'} />
                </div>
                <div>
                  <label className="text-xs font-medium text-muted-foreground mb-1.5 block">Due date</label>
                  <input type="date" className="neu-input" value={dueDate} onChange={(e) => setDueDate(e.target.value)} disabled={paymentType !== 'credit'} />
                </div>
              </div>

              <div className="neu-inset-sm p-3">
                <div className="flex items-center justify-between mb-3">
                  <div className="font-semibold text-sm">Order lines</div>
                  <button
                    type="button"
                    className="neu-pressable px-3 py-1.5 text-xs flex items-center gap-1.5"
                    onClick={() => setLines([...lines, { key: uuid(), product_id: "", quantity: "", unit_cost: "" }])}
                  >
                    <Plus className="h-3 w-3" /> Add line
                  </button>
                </div>
                {lines.length === 0 && (
                  <div className="text-xs text-muted-foreground text-center py-4">No lines added.</div>
                )}
                <div className="space-y-2">
                  {lines.map((l, i) => (
                    <div key={l.key} className="grid grid-cols-12 gap-2 items-center">
                      <select
                        className="neu-input col-span-5 text-xs"
                        value={l.product_id}
                        onChange={(e) => {
                          const prod = products.find((p: { id: string; cost_price: number }) => p.id === e.target.value) as
                            | { id: string; cost_price: number } | undefined;
                          const copy = [...lines];
                          copy[i] = { ...l, product_id: e.target.value, unit_cost: prod ? String(prod.cost_price) : l.unit_cost };
                          setLines(copy);
                        }}
                      >
                        <option value="">— Product —</option>
                        {products.map((p: { id: string; name: string; unit: string }) => (
                          <option key={p.id} value={p.id}>{p.name} ({p.unit})</option>
                        ))}
                      </select>
                      <input
                        className="neu-input col-span-2 text-xs" type="number" step="0.001" placeholder="Qty"
                        value={l.quantity}
                        onChange={(e) => { const c = [...lines]; c[i] = { ...l, quantity: e.target.value }; setLines(c); }}
                      />
                      <input
                        className="neu-input col-span-3 text-xs" type="number" step="0.01" placeholder="Unit cost"
                        value={l.unit_cost}
                        onChange={(e) => { const c = [...lines]; c[i] = { ...l, unit_cost: e.target.value }; setLines(c); }}
                      />
                      <div className="col-span-1 text-right text-xs font-medium">
                        {money((Number(l.quantity) || 0) * (Number(l.unit_cost) || 0))}
                      </div>
                      <button type="button" className="col-span-1 neu-pressable p-1.5 text-destructive"
                        onClick={() => setLines(lines.filter((x) => x.key !== l.key))}>
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  ))}
                </div>
                <div className="flex justify-end pt-3 border-t border-border/40 mt-3">
                  <div className="text-sm">
                    <span className="text-muted-foreground mr-2">Total:</span>
                    <span className="font-bold text-lg">{money(linesTotal)}</span>
                  </div>
                </div>
              </div>

              <div>
                <label className="text-xs font-medium text-muted-foreground mb-1.5 block">Notes</label>
                <textarea className="neu-input min-h-[60px]" value={notes} onChange={(e) => setNotes(e.target.value)} />
              </div>

              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => { setOpenForm(false); resetForm(); }}
                  className="neu-pressable px-4 py-2 text-sm">Cancel</button>
                <button type="submit" disabled={create.isPending}
                  className="neu-pressable neu-primary px-4 py-2 text-sm font-medium">
                  {create.isPending ? "Creating…" : "Create PO"}
                </button>
              </div>
            </form>
          </motion.div>
        </div>
      )}

      {/* Receive PO */}
      {openReceive && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <motion.div initial={{ opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }}
            className="neu bg-background w-full max-w-lg p-6">
            <h2 className="text-xl font-bold mb-2">Receive {openReceive.order_no}</h2>
            <p className="text-sm text-muted-foreground mb-4">
              This will add all outstanding quantities into stock at {openReceive.branches?.name} and close the PO.
            </p>
            <div className="flex justify-end gap-2">
              <button className="neu-pressable px-4 py-2 text-sm" onClick={() => setOpenReceive(null)}>Cancel</button>
              <button
                className="neu-pressable neu-primary px-4 py-2 text-sm font-medium"
                disabled={receive.isPending}
                onClick={() => receive.mutate(openReceive)}
              >
                {receive.isPending ? "Receiving…" : "Confirm receive"}
              </button>
            </div>
          </motion.div>
        </div>
      )}

      {/* Record purchase (direct purchase with payments) */}
      {openPurchase && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <motion.div initial={{ opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }}
            className="neu bg-background w-full max-w-3xl p-6 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-5">
              <h2 className="text-xl font-bold">Record purchase</h2>
              <button onClick={() => { setOpenPurchase(false); resetPurchase(); }} className="neu-pressable p-2">
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={(e) => { e.preventDefault(); createPurchase.mutate(); }} className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                <div>
                  <label className="text-xs font-medium text-muted-foreground mb-1.5 block">Supplier</label>
                  <select className="neu-input" value={pSupplier} onChange={(e) => setPSupplier(e.target.value)}>
                    <option value="">— None —</option>
                    {suppliers.map((s: { id: string; name: string }) => (
                      <option key={s.id} value={s.id}>{s.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="text-xs font-medium text-muted-foreground mb-1.5 block">Receive into branch *</label>
                  <select required className="neu-input" value={pBranch} onChange={(e) => setPBranch(e.target.value)}>
                    <option value="">— Select —</option>
                    {branches.map((b: { id: string; name: string }) => (
                      <option key={b.id} value={b.id}>{b.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="text-xs font-medium text-muted-foreground mb-1.5 block">Invoice no</label>
                  <input className="neu-input" value={pInvoice} onChange={(e) => setPInvoice(e.target.value)} />
                </div>
                <div>
                  <label className="text-xs font-medium text-muted-foreground mb-1.5 block">Due date</label>
                  <input type="date" className="neu-input" value={pDue} onChange={(e) => setPDue(e.target.value)} />
                </div>
              </div>

              <div className="neu-inset-sm p-3">
                <div className="flex items-center justify-between mb-3">
                  <div className="font-semibold text-sm">Purchase lines</div>
                  <button type="button" className="neu-pressable px-3 py-1.5 text-xs flex items-center gap-1.5"
                    onClick={() => setPLines([...pLines, { key: uuid(), product_id: "", quantity: "", unit_cost: "" }])}>
                    <Plus className="h-3 w-3" /> Add line
                  </button>
                </div>
                {pLines.length === 0 && (
                  <div className="text-xs text-muted-foreground text-center py-4">No lines added.</div>
                )}
                <div className="space-y-2">
                  {pLines.map((l, i) => (
                    <div key={l.key} className="grid grid-cols-12 gap-2 items-center">
                      <select className="neu-input col-span-5 text-xs" value={l.product_id}
                        onChange={(e) => {
                          const prod = products.find((p: { id: string; cost_price: number }) => p.id === e.target.value) as
                            | { id: string; cost_price: number } | undefined;
                          const copy = [...pLines];
                          copy[i] = { ...l, product_id: e.target.value, unit_cost: prod ? String(prod.cost_price) : l.unit_cost };
                          setPLines(copy);
                        }}>
                        <option value="">— Product —</option>
                        {products.map((p: { id: string; name: string; unit: string }) => (
                          <option key={p.id} value={p.id}>{p.name} ({p.unit})</option>
                        ))}
                      </select>
                      <input className="neu-input col-span-2 text-xs" type="number" step="0.001" placeholder="Qty"
                        value={l.quantity}
                        onChange={(e) => { const c = [...pLines]; c[i] = { ...l, quantity: e.target.value }; setPLines(c); }} />
                      <input className="neu-input col-span-3 text-xs" type="number" step="0.01" placeholder="Unit cost"
                        value={l.unit_cost}
                        onChange={(e) => { const c = [...pLines]; c[i] = { ...l, unit_cost: e.target.value }; setPLines(c); }} />
                      <div className="col-span-1 text-right text-xs font-medium">
                        {money((Number(l.quantity) || 0) * (Number(l.unit_cost) || 0))}
                      </div>
                      <button type="button" className="col-span-1 neu-pressable p-1.5 text-destructive"
                        onClick={() => setPLines(pLines.filter((x) => x.key !== l.key))}>
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  ))}
                </div>
                <div className="flex justify-end pt-3 border-t border-border/40 mt-3">
                  <div className="text-sm">
                    <span className="text-muted-foreground mr-2">Total:</span>
                    <span className="font-bold text-lg">{money(pLinesTotal)}</span>
                  </div>
                </div>
              </div>

              <div className="neu-inset-sm p-3">
                <div className="flex items-center justify-between mb-3">
                  <div className="font-semibold text-sm">Payments (optional — unpaid balance becomes credit)</div>
                  <button type="button" className="neu-pressable px-3 py-1.5 text-xs flex items-center gap-1.5"
                    onClick={() => setPPayments([...pPayments, { key: uuid(), method: "cash", amount: "", reference: "" }])}>
                    <Plus className="h-3 w-3" /> Add payment
                  </button>
                </div>
                {pPayments.length === 0 && (
                  <div className="text-xs text-muted-foreground">No payments — the full amount will be recorded as credit.</div>
                )}
                <div className="space-y-2">
                  {pPayments.map((p, i) => (
                    <div key={p.key} className="grid grid-cols-12 gap-2 items-center">
                      <select className="neu-input col-span-3 text-xs" value={p.method}
                        onChange={(e) => { const c = [...pPayments]; c[i] = { ...p, method: e.target.value }; setPPayments(c); }}>
                        {["cash", "mpesa", "card", "bank_transfer"].map((m) => (
                          <option key={m} value={m}>{m.replace("_", " ")}</option>
                        ))}
                      </select>
                      <input className="neu-input col-span-3 text-xs" type="number" step="0.01" placeholder="Amount"
                        value={p.amount}
                        onChange={(e) => { const c = [...pPayments]; c[i] = { ...p, amount: e.target.value }; setPPayments(c); }} />
                      <input className="neu-input col-span-5 text-xs" placeholder="Reference (optional)"
                        value={p.reference}
                        onChange={(e) => { const c = [...pPayments]; c[i] = { ...p, reference: e.target.value }; setPPayments(c); }} />
                      <button type="button" className="col-span-1 neu-pressable p-1.5 text-destructive"
                        onClick={() => setPPayments(pPayments.filter((x) => x.key !== p.key))}>
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  ))}
                </div>
                <div className="flex justify-end gap-4 pt-3 border-t border-border/40 mt-3 text-sm">
                  <span className="text-muted-foreground">Paid: <span className="font-semibold text-foreground">{money(pPaidTotal)}</span></span>
                  <span className="text-muted-foreground">Balance: <span className="font-semibold text-[color:var(--warning)]">{money(Math.max(pLinesTotal - pPaidTotal, 0))}</span></span>
                </div>
              </div>

              <div>
                <label className="text-xs font-medium text-muted-foreground mb-1.5 block">Notes</label>
                <textarea className="neu-input min-h-[60px]" value={pNotes} onChange={(e) => setPNotes(e.target.value)} />
              </div>

              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => { setOpenPurchase(false); resetPurchase(); }}
                  className="neu-pressable px-4 py-2 text-sm">Cancel</button>
                <button type="submit" disabled={createPurchase.isPending}
                  className="neu-success px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
                  {createPurchase.isPending ? "Recording…" : "Record purchase"}
                </button>
              </div>
            </form>
          </motion.div>
        </div>
      )}
    </div>
  );
}
