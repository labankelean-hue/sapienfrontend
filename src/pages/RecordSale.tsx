import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { motion, AnimatePresence } from "framer-motion";
import { Search, Plus, Minus, Trash2, Check, X, Printer } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/api/client";
import { money, qty } from "@/lib/format";
import { uuid } from "@/lib/uuid";
import { effectivePrice, type SaleChannel } from "@/lib/pricing";
import { useAuth } from "@/lib/auth";
import { ReceiptPrint, type PrintableSale } from "@/components/ReceiptPrint";
import { InvoicePrint, type PrintableInvoice } from "@/components/InvoicePrint";
import { enqueueSaleLocal } from "@/lib/offline-actions";

interface ProductLite {
  id: string;
  name: string;
  sku: string | null;
  unit: string;
  selling_price: number;
  wholesale_price: number | null;
  cost_price: number;
}

interface CartLine {
  product_id: string;
  name: string;
  unit: string;
  unit_price: number;
  cost_price: number;
  quantity: number;
}

type PayMethod = "cash" | "mpesa" | "card" | "bank_transfer" | "other";

const PAY_METHODS: { value: PayMethod; label: string }[] = [
  { value: "cash", label: "Cash" },
  { value: "mpesa", label: "M-Pesa" },
  { value: "card", label: "Card" },
  { value: "bank_transfer", label: "Bank Transfer" },
  { value: "other", label: "Other" },
];

export default function RecordSale() {
  const { user, profile } = useAuth();
  const qc = useQueryClient();

  const [search, setSearch] = useState("");
  const [branchId, setBranchId] = useState<string>("");
  const [cart, setCart] = useState<CartLine[]>([]);
  const [customerId, setCustomerId] = useState<string>("");
  const [saleType, setSaleType] = useState<"cash" | "credit">("cash");
  const [channel, setChannel] = useState<SaleChannel>("retail");
  const [discount, setDiscount] = useState("0");
  const [notes, setNotes] = useState("");
  const [method, setMethod] = useState<PayMethod>("cash");
  const [amount, setAmount] = useState("");
  const [reference, setReference] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [receipt, setReceipt] = useState<PrintableSale | null>(null);
  const [printDoc, setPrintDoc] = useState<"receipt" | "invoice">("receipt");

  const { data: branches = [] } = useQuery<{ id: string; name: string }[]>({
    queryKey: ["branches_min"],
    queryFn: async () => {
      const { data, error } = await supabase.from("branches").select("id,name").order("name");
      if (error) throw error;
      return data ?? [];
    },
  });

  const effectiveBranch = branchId || (profile?.branch_id as string | undefined) || branches[0]?.id || "";

  const { data: products = [] } = useQuery<ProductLite[]>({
    queryKey: ["record_sale_products"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("products")
        .select("id,name,sku,unit,selling_price,wholesale_price,cost_price")
        .eq("is_active", true)
        .order("name");
      if (error) throw error;
      return (data as unknown as ProductLite[]) ?? [];
    },
  });

  const { data: customers = [] } = useQuery<{ id: string; name: string }[]>({
    queryKey: ["customers_min"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("customers")
        .select("id,name,current_balance,credit_limit")
        .order("name");
      if (error) throw error;
      return data ?? [];
    },
  });

  const filtered = useMemo(() => {
    const s = search.trim().toLowerCase();
    if (!s) return products.slice(0, 30);
    return products
      .filter((p) => p.name.toLowerCase().includes(s) || (p.sku ?? "").toLowerCase().includes(s))
      .slice(0, 30);
  }, [products, search]);

  const subtotal = cart.reduce((s, l) => s + l.quantity * l.unit_price, 0);
  const total = Math.max(0, subtotal - (Number(discount) || 0));
  const paid = saleType === "cash" ? total : Number(amount) || 0;
  const balance = Math.max(0, total - paid);

  const addToCart = (p: ProductLite) => {
    setCart((prev) => {
      const idx = prev.findIndex((l) => l.product_id === p.id);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = { ...next[idx], quantity: next[idx].quantity + 1 };
        return next;
      }
      return [
        ...prev,
        {
          product_id: p.id,
          name: p.name,
          unit: p.unit,
          unit_price: effectivePrice(p, channel),
          cost_price: Number(p.cost_price),
          quantity: 1,
        },
      ];
    });
  };

  const setLineQty = (id: string, q: number) => {
    if (q < 1) return setCart((prev) => prev.filter((l) => l.product_id !== id));
    setCart((prev) => prev.map((l) => (l.product_id === id ? { ...l, quantity: q } : l)));
  };

  const setLinePrice = (id: string, price: number) => {
    if (channel === "wholesale") return;
    setCart((prev) => prev.map((l) => (l.product_id === id ? { ...l, unit_price: price } : l)));
  };

  const switchChannel = (next: SaleChannel) => {
    if (next === channel) return;
    setChannel(next);
    setCart((prev) =>
      prev.map((l) => {
        const p = products.find((x) => x.id === l.product_id);
        return p ? { ...l, unit_price: effectivePrice(p, next) } : l;
      }),
    );
  };

  const clearForm = () => {
    setCart([]);
    setCustomerId("");
    setSaleType("cash");
    setDiscount("0");
    setNotes("");
    setMethod("cash");
    setAmount("");
    setReference("");
    setSearch("");
  };

  const buildReceipt = (
    receiptNo: string,
    pending: boolean,
    totals: { total: number; paid: number; balance: number },
    invoice?: { id: string | null; no: string | null },
  ): PrintableSale => {
    const invoiceId = invoice?.id ?? null;
    const invoiceNo = invoice?.no ?? null;
    const cust = customers.find((c) => c.id === customerId) ?? null;
    const branch = branches.find((b) => b.id === effectiveBranch) ?? null;
    return {
      receipt_no: receiptNo,
      created_at: new Date().toISOString(),
      total: totals.total,
      amount_paid: totals.paid,
      balance_due: totals.balance,
      sale_type: saleType,
      channel,
      payment_status:
        saleType === "credit" ? (paid <= 0 ? "credit" : paid < total ? "partial" : "paid") : "paid",
      customers: cust ? { name: cust.name, phone: null } : null,
      branches: branch ? { name: branch.name, phone: null, address: null } : null,
      cashier_name: profile?.full_name ?? user?.email ?? null,
      sale_items: cart.map((l) => ({
        product_name: l.name,
        quantity: l.quantity,
        unit_price: l.unit_price,
        subtotal: l.quantity * l.unit_price,
      })),
      payments:
        paid > 0
          ? [{ method, amount: paid, reference: reference || null }]
          : [],
      invoice_id: invoiceId,
      invoice_no: invoiceNo,
      subtotal,
      discount: Number(discount) || 0,
      tax: 0,
      pending_sync: pending,
    };
  };

  const submit = async () => {
    if (!user) return toast.error("Not signed in");
    if (!effectiveBranch) return toast.error("Select a branch");
    if (!cart.length) return toast.error("Add at least one item");
    if (saleType === "credit" && !customerId) return toast.error("Choose a customer for credit sales");
    if (saleType === "cash" && paid < total) return toast.error("Cash sale not fully paid");
    if (saleType === "credit" && paid > total) return toast.error("Payment cannot exceed total");

    setSubmitting(true);
    try {
      const opId = uuid();
      // Canonical credit invoice identity — stable across online/offline/sync.
      const isCredit = saleType === "credit" && !!customerId;
      const invoiceId = isCredit ? uuid() : null;
      const invoiceNo = isCredit
        ? `INV-${new Date().toISOString().slice(2, 10).replaceAll("-", "")}-${Array.from(
            { length: 6 },
            () => "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"[Math.floor(Math.random() * 36)],
          ).join("")}`
        : null;
      const payload = {
        _op_id: opId,
        _invoice_id: invoiceId,
        _invoice_no: invoiceNo,
        _branch_id: effectiveBranch,
        _shift_id: null,
        _customer_id: customerId || null,
        _sale_type: saleType,
        _channel: channel,
        _discount: Number(discount) || 0,
        _tax: 0,
        _notes: notes.trim() || null,
        _items: cart.map((l) => ({
          product_id: l.product_id,
          product_name: l.name,
          quantity: l.quantity,
          unit_price: l.unit_price,
          cost_price: l.cost_price,
        })),
        _payments:
          paid > 0
            ? [
                {
                  method,
                  amount: paid,
                  reference: reference.trim() || null,
                  mpesa_status: method === "mpesa" ? "stubbed" : null,
                },
              ]
            : [],
      };

      const queueSale = async (): Promise<PrintableSale> => {
        await enqueueSaleLocal(user.id, payload);
        qc.invalidateQueries();
        toast.success("Sale saved on this device — pending sync");
        return buildReceipt(`LOCAL-${opId.slice(0, 8).toUpperCase()}`, true, {
          total,
          paid,
          balance,
        }, { id: invoiceId, no: invoiceNo });
      };

      const isNetworkFailure = (err: unknown) => {
        const e = err as { message?: string; status?: number } | null;
        if (e?.status === 0) return true;
        return /fetch|network|failed to fetch|load failed|timeout|networkerror|offline/i.test(
          e?.message ?? "",
        );
      };

      let result: PrintableSale;
      if (typeof navigator !== "undefined" && !navigator.onLine) {
        result = await queueSale();
      } else {
        try {
          const withTimeout = <T,>(p: Promise<T>, ms: number) =>
            Promise.race([
              p,
              new Promise<T>((_, rej) => setTimeout(() => rej(new Error("Network timeout")), ms)),
            ]);
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const { data, error } = await withTimeout(supabase.rpc("process_sale", payload as any), 20000);
          if (error) {
            if (isNetworkFailure(error)) {
              result = await queueSale();
            } else {
              throw new Error(error.message);
            }
          } else {
            const info = data as { sale_id: string; receipt_no: string; invoice_id?: string | null; invoice_no?: string | null };
            result = buildReceipt(info.receipt_no, false, { total, paid, balance }, {
              id: info.invoice_id ?? invoiceId,
              no: info.invoice_no ?? invoiceNo,
            });
            qc.invalidateQueries();
            toast.success(`Sale recorded as ${info.receipt_no}`);
          }
        } catch (e) {
          if (isNetworkFailure(e)) {
            result = await queueSale();
          } else {
            throw e;
          }
        }
      }

      setReceipt(result);
      setPrintDoc(result.invoice_no ? "invoice" : "receipt");
      clearForm();
    } catch (e) {
      toast.error((e as Error).message || "Failed to record sale");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold">Record Sale</h1>
          <p className="text-sm text-muted-foreground">
            Admin only — enter sales made on paper so they are captured in the system.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <label className="text-xs text-muted-foreground">Branch</label>
          <select
            className="neu-inset-sm px-2 py-1.5 text-sm rounded-lg bg-transparent"
            value={effectiveBranch}
            onChange={(e) => setBranchId(e.target.value)}
          >
            {branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-5 gap-4">
        {/* Product picker */}
        <div className="neu p-4 lg:col-span-3 space-y-3">
          <div className="neu-inset-sm flex items-center gap-2 px-3 py-2">
            <Search className="h-4 w-4 text-muted-foreground" />
            <input
              className="flex-1 bg-transparent outline-none text-sm"
              placeholder="Search products…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <div className="max-h-72 overflow-y-auto space-y-1">
            {filtered.map((p) => (
              <button
                key={p.id}
                onClick={() => addToCart(p)}
                className="w-full flex items-center justify-between px-3 py-2 rounded-lg hover:bg-secondary text-sm"
              >
                <span className="truncate">{p.name}</span>
                <span className="text-muted-foreground shrink-0 ml-2">
                  {money(effectivePrice(p, channel))} / {p.unit}
                </span>
              </button>
            ))}
            {!filtered.length && (
              <div className="text-sm text-muted-foreground text-center py-6">No products found</div>
            )}
          </div>
        </div>

        {/* Cart + checkout */}
        <div className="neu p-4 lg:col-span-2 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="font-semibold text-sm">Sale Items</h2>
            {cart.length > 0 && (
              <button onClick={() => setCart([])} className="text-xs text-destructive">
                Clear
              </button>
            )}
          </div>

          <div className="space-y-2 max-h-56 overflow-y-auto">
            {cart.map((l) => (
              <div key={l.product_id} className="neu-inset-sm p-2 flex items-center gap-2">
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-medium truncate">{l.name}</div>
                  <div className="flex items-center gap-1 mt-1">
                    <button
                      className="neu-pressable p-1"
                      onClick={() => setLineQty(l.product_id, l.quantity - 1)}
                    >
                      <Minus className="h-3 w-3" />
                    </button>
                    <span className="text-sm w-8 text-center">{qty(l.quantity)}</span>
                    <button
                      className="neu-pressable p-1"
                      onClick={() => setLineQty(l.product_id, l.quantity + 1)}
                    >
                      <Plus className="h-3 w-3" />
                    </button>
                    {channel === "wholesale" ? (
                      <span className="w-20 text-right text-sm font-semibold">
                        {money(l.unit_price)}
                      </span>
                    ) : (
                      <input
                        className="w-20 bg-transparent border-b outline-none text-sm text-right"
                        type="number"
                        min="0"
                        step="0.01"
                        value={l.unit_price}
                        onChange={(e) => setLinePrice(l.product_id, Number(e.target.value) || 0)}
                      />
                    )}
                    <button
                      className="neu-pressable p-1 text-destructive"
                      onClick={() => setLineQty(l.product_id, 0)}
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                </div>
                <div className="text-sm font-semibold">{money(l.quantity * l.unit_price)}</div>
              </div>
            ))}
            {!cart.length && (
              <div className="text-sm text-muted-foreground text-center py-6">
                No items yet — search and add products
              </div>
            )}
          </div>

          <div className="space-y-2 pt-2 border-t">
            <div className="flex items-center justify-between text-sm">
              <span className="text-muted-foreground">Subtotal</span>
              <span>{money(subtotal)}</span>
            </div>
            <div className="flex items-center justify-between text-sm gap-2">
              <span className="text-muted-foreground">Discount</span>
              <input
                className="w-28 bg-transparent border-b outline-none text-sm text-right"
                type="number"
                min="0"
                step="0.01"
                value={discount}
                onChange={(e) => setDiscount(e.target.value)}
              />
            </div>
            <div className="flex items-center justify-between font-bold">
              <span>Total</span>
              <span>{money(total)}</span>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <select
              className="neu-inset-sm px-2 py-1.5 text-sm rounded-lg bg-transparent"
              value={channel}
              onChange={(e) => switchChannel(e.target.value as SaleChannel)}
            >
              <option value="retail">Retail channel</option>
              <option value="wholesale">Wholesale channel</option>
            </select>
            <select
              className="neu-inset-sm px-2 py-1.5 text-sm rounded-lg bg-transparent"
              value={saleType}
              onChange={(e) => setSaleType(e.target.value as "cash" | "credit")}
            >
              <option value="cash">Cash sale</option>
              <option value="credit">Credit sale</option>
            </select>
            <select
              className="neu-inset-sm px-2 py-1.5 text-sm rounded-lg bg-transparent"
              value={customerId}
              onChange={(e) => setCustomerId(e.target.value)}
            >
              <option value="">{saleType === "credit" ? "Select customer…" : "Walk-in customer"}</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <select
              className="neu-inset-sm px-2 py-1.5 text-sm rounded-lg bg-transparent"
              value={method}
              onChange={(e) => setMethod(e.target.value as PayMethod)}
              disabled={saleType === "cash" ? false : paid <= 0}
            >
              {PAY_METHODS.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </select>
            <input
              className="neu-inset-sm px-2 py-1.5 text-sm rounded-lg bg-transparent"
              type="number"
              min="0"
              step="0.01"
              placeholder={saleType === "cash" ? String(total) : "Amount paid (optional)"}
              value={saleType === "cash" ? String(total) : amount}
              onChange={(e) => setAmount(e.target.value)}
              disabled={saleType === "cash"}
            />
          </div>
          {saleType === "credit" && paid > 0 && (
            <input
              className="neu-inset-sm w-full px-2 py-1.5 text-sm rounded-lg bg-transparent"
              placeholder="Payment reference (optional)"
              value={reference}
              onChange={(e) => setReference(e.target.value)}
            />
          )}

          <input
            className="neu-inset-sm w-full px-2 py-1.5 text-sm rounded-lg bg-transparent"
            placeholder="Notes (e.g. paper sale ref #)"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />

          {saleType === "credit" && (
            <div className="text-sm text-muted-foreground">
              Balance after sale: <span className="font-semibold text-foreground">{money(balance)}</span>
            </div>
          )}

          <button
            onClick={submit}
            disabled={submitting || !cart.length || !effectiveBranch}
            className="neu-primary w-full py-2.5 rounded-lg font-semibold text-sm disabled:opacity-50"
          >
            {submitting ? "Recording…" : `Record Sale — ${money(total)}`}
          </button>
        </div>
      </div>

      {/* Receipt modal */}
      <AnimatePresence>
        {receipt && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4"
            onClick={() => setReceipt(null)}
          >
            <motion.div
              initial={{ scale: 0.95 }}
              animate={{ scale: 1 }}
              className="neu p-4 w-full max-w-sm space-y-3"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between">
                <h3 className="font-semibold">
                  {receipt.pending_sync ? "Sale queued" : "Sale recorded"}
                </h3>
                <button onClick={() => setReceipt(null)} className="neu-pressable p-1">
                  <X className="h-4 w-4" />
                </button>
              </div>
              <div className="text-sm text-muted-foreground">
                Receipt <span className="font-mono font-semibold">{receipt.receipt_no}</span>
                {receipt.pending_sync && " — will sync when online"}
              </div>
              {receipt.invoice_no && (
                <div className="text-xs text-muted-foreground">
                  Invoice <span className="font-mono font-semibold">{receipt.invoice_no}</span>
                </div>
              )}
              <div className="flex gap-2">
                {receipt.invoice_no ? (
                  <>
                    <button
                      onClick={() => { setPrintDoc("invoice"); setTimeout(() => window.print(), 60); }}
                      className="neu-pressable flex-1 py-2 rounded-lg text-sm font-medium flex items-center justify-center gap-2"
                    >
                      <Printer className="h-4 w-4" /> Print invoice
                    </button>
                    <button
                      onClick={() => { setPrintDoc("receipt"); setTimeout(() => window.print(), 60); }}
                      className="neu-pressable px-3 py-2 rounded-lg text-sm font-medium"
                    >
                      Receipt
                    </button>
                  </>
                ) : (
                  <button
                    onClick={() => window.print()}
                    className="neu-pressable flex-1 py-2 rounded-lg text-sm font-medium flex items-center justify-center gap-2"
                  >
                    <Printer className="h-4 w-4" /> Print
                  </button>
                )}
                <button
                  onClick={() => setReceipt(null)}
                  className="neu-primary flex-1 py-2 rounded-lg text-sm font-semibold flex items-center justify-center gap-2"
                >
                  <Check className="h-4 w-4" /> Done
                </button>
              </div>
              {printDoc === "invoice" && receipt.invoice_no ? (
                <InvoicePrint invoice={receipt as PrintableInvoice} />
              ) : (
                <ReceiptPrint sale={receipt} />
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
