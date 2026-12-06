import { useMemo, useState, useEffect } from "react";
import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { motion, AnimatePresence } from "framer-motion";
import {
  ShoppingCart, Search, Plus, Minus, Trash2, Package, X,
  Banknote, Smartphone, CreditCard as CardIcon, Clock, Printer, Check, AlertTriangle,
} from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/api/client";
import { money, qty } from "@/lib/format";
import { uuid } from "@/lib/uuid";
import { useAuth } from "@/lib/auth";
import { useOpenShift } from "@/hooks/useOpenShift";
import { Link } from "react-router-dom";
import { ReceiptPrint, type PrintableSale } from "@/components/ReceiptPrint";
import { InvoicePrint, type PrintableInvoice } from "@/components/InvoicePrint";
import { initiateMpesaStk } from "@/lib/mpesa.functions";
import {
  cacheGet,
  cacheSet,
  listRecords,
  mergePendingRecords,
  replaceTableSnapshot,
} from "@/lib/offline-db";
import { enqueueSaleLocal, getPendingStockDeltas, pendingStockFor } from "@/lib/offline-actions";
import { syncEngine } from "@/lib/sync-engine";
import { CustomerPicker, NewCustomerModal, Row, QuickPay, type CustomerMin } from "@/pages/POS";

interface ProductLite {
  id: string;
  name: string;
  sku: string | null;
  unit: string;
  selling_price: number;
  wholesale_price: number | null;
  min_order_qty: number | null;
  wholesale_pack_size: number | null;
  wholesale_tiers: unknown;
  cost_price: number;
  product_categories: { name: string } | null;
  product_stock: { quantity: number; branch_id: string }[];
}

interface CartLine {
  product_id: string;
  name: string;
  unit: string;
  unit_price: number;
  cost_price: number;
  quantity: number;
  min_order_qty: number;
}

type PayMethod = "cash" | "mpesa" | "card";

interface PayLine {
  method: PayMethod;
  amount: string;
  reference: string;
}

interface WholesaleTier {
  min_qty: number;
  unit_price: number;
}

/** Parse products.wholesale_tiers (array from API, JSON text from local DB). */
function tiersOf(p: ProductLite): WholesaleTier[] {
  const raw = p.wholesale_tiers;
  if (raw == null) return [];
  try {
    const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((t) => ({ min_qty: Number((t as WholesaleTier)?.min_qty), unit_price: Number((t as WholesaleTier)?.unit_price) }))
      .filter((t) => Number.isFinite(t.min_qty) && t.min_qty > 0 && Number.isFinite(t.unit_price));
  } catch {
    return [];
  }
}

/** Base wholesale price for a product, or null when none is configured. */
function wholesalePrice(p: ProductLite): number | null {
  return p.wholesale_price != null && Number.isFinite(Number(p.wholesale_price))
    ? Number(p.wholesale_price)
    : null;
}

/** Server-mirrored unit price for a given line quantity (volume tiers win). */
function priceForQty(p: ProductLite, qty: number): number | null {
  let best: WholesaleTier | null = null;
  for (const t of tiersOf(p)) {
    if (qty + 0.0005 >= t.min_qty && (!best || t.min_qty > best.min_qty)) best = t;
  }
  if (best) return best.unit_price;
  return wholesalePrice(p);
}

/** True when the product has any wholesale pricing at all (flat or tiers). */
function hasWholesalePricing(p: ProductLite): boolean {
  return wholesalePrice(p) != null || tiersOf(p).length > 0;
}

/**
 * Distributor / Wholesale POS terminal. Always sells on the `wholesale`
 * channel: unit prices come from `products.wholesale_price`, are validated
 * again by the canonical sale service, and are never editable at the till.
 * Products without a wholesale price cannot be sold here — the terminal
 * never falls back to the retail price.
 */
export default function DistributorPos() {
  const { user, profile } = useAuth();
  const shift = useOpenShift();
  const qc = useQueryClient();

  const [search, setSearch] = useState("");
  const [category, setCategory] = useState<string>("");
  const [cart, setCart] = useState<CartLine[]>([]);
  const [customerId, setCustomerId] = useState<string>("");
  const [discount, setDiscount] = useState("0");
  const [saleType, setSaleType] = useState<"cash" | "credit">("cash");
  const [payments, setPayments] = useState<PayLine[]>([{ method: "cash", amount: "", reference: "" }]);
  const [showCheckout, setShowCheckout] = useState(false);
  const [showNewCustomer, setShowNewCustomer] = useState(false);
  const [receipt, setReceipt] = useState<PrintableSale | null>(null);
  const [printDoc, setPrintDoc] = useState<"receipt" | "invoice">("receipt");
  const [autoPrint, setAutoPrint] = useState(() => {
    try {
      return localStorage.getItem("sapien.distributor.auto_print") === "1";
    } catch {
      return false;
    }
  });
  const stkPush = useServerFn(initiateMpesaStk);

  const branchId = shift.data?.branch_id ?? null;

  const { data: products = [] } = useQuery<ProductLite[]>({
    queryKey: ["dist_pos_products", branchId],
    enabled: !!branchId,
    queryFn: async () => {
      try {
        const { data, error } = await supabase
          .from("products")
          .select("id,name,sku,unit,selling_price,wholesale_price,min_order_qty,wholesale_pack_size,wholesale_tiers,cost_price,product_categories(name),product_stock(quantity,branch_id)")
          .eq("is_active", true)
          .order("name");
        if (error) throw error;
        const rows = (data as unknown as ProductLite[]) ?? [];
        void cacheSet(`dist_pos_products:${branchId}`, rows);
        void replaceTableSnapshot("products", rows as unknown as Record<string, unknown>[]);
        return rows;
      } catch (e) {
        const localProducts = await listRecords<Record<string, unknown>>("products");
        if (localProducts.length > 0) {
          const stock = await listRecords<Record<string, unknown>>("product_stock");
          const cats = await listRecords<Record<string, unknown>>("product_categories");
          return localProducts
            .filter((p) => p.is_active !== false)
            .map((p) => {
              const embedded = (p.product_stock as ProductLite["product_stock"] | undefined) ?? null;
              const related = stock
                .filter((s) => s.product_id === p.id)
                .map((s) => ({ quantity: Number(s.quantity ?? 0), branch_id: String(s.branch_id ?? "") }));
              const category =
                (p.product_categories as { name: string } | undefined) ??
                (() => {
                  const match = cats.find((c) => c.id === p.category_id);
                  return match ? { name: String(match.name ?? "") } : null;
                })();
              return {
                id: String(p.id),
                name: String(p.name ?? ""),
                sku: (p.sku as string | null) ?? null,
                unit: String(p.unit ?? ""),
                selling_price: Number(p.selling_price ?? 0),
                wholesale_price: p.wholesale_price == null ? null : Number(p.wholesale_price),
                min_order_qty: p.min_order_qty == null ? null : Number(p.min_order_qty),
                wholesale_pack_size: p.wholesale_pack_size == null ? null : Number(p.wholesale_pack_size),
                wholesale_tiers: p.wholesale_tiers ?? null,
                cost_price: Number(p.cost_price ?? 0),
                product_categories: category,
                product_stock: embedded ?? related,
              } satisfies ProductLite;
            })
            .sort((a, b) => a.name.localeCompare(b.name));
        }
        const cached = await cacheGet<ProductLite[]>(`dist_pos_products:${branchId}`);
        if (cached) return cached;
        throw e;
      }
    },
  });

  const { data: cats = [] } = useQuery({
    queryKey: ["categories_min"],
    queryFn: async () => {
      try {
        const { data, error } = await supabase.from("product_categories").select("id,name").order("name");
        if (error) throw error;
        const rows = data ?? [];
        void cacheSet("categories_min", rows);
        return rows;
      } catch (e) {
        const cached = await cacheGet<{ id: string; name: string }[]>("categories_min");
        if (cached) return cached;
        const local = await listRecords<{ id: string; name: string }>("product_categories");
        if (local.length) return local.map((c) => ({ id: c.id, name: c.name }));
        throw e;
      }
    },
  });

  const { data: customers = [] } = useQuery({
    queryKey: ["customers_min"],
    queryFn: async () => {
      try {
        const { data, error } = await supabase.from("customers").select("id,name,current_balance,credit_limit,is_wholesale_account").order("name");
        if (error) throw error;
        const rows = await mergePendingRecords<{
          id: string;
          name: string;
          current_balance: number;
          credit_limit: number;
          is_wholesale_account: boolean | number | null;
        }>("customers", (data ?? []) as { id: string; name: string; current_balance: number; credit_limit: number; is_wholesale_account: boolean | number | null }[]);
        void cacheSet("customers_min", rows);
        return rows;
      } catch (e) {
        const cached = await cacheGet<{ id: string; name: string; current_balance: number; credit_limit: number; is_wholesale_account: boolean | number | null }[]>("customers_min");
        if (cached) return cached;
        const local = await listRecords<Record<string, unknown>>("customers");
        const active = local
          .filter((c) => c.is_active !== false)
          .map((c) => ({
            id: String(c.id),
            name: String(c.name ?? ""),
            current_balance: Number(c.current_balance ?? 0),
            credit_limit: Number(c.credit_limit ?? 0),
            is_wholesale_account: c.is_wholesale_account === true || Number(c.is_wholesale_account) === 1,
          }))
          .sort((a, b) => a.name.localeCompare(b.name));
        if (active.length) return active;
        throw e;
      }
    },
  });

  // Wholesale eligibility policy: only flagged accounts may be attached to a
  // wholesale sale. Walk-in (no customer) cash sales remain allowed.
  const wholesaleCustomers = useMemo(
    () =>
      (customers as { id: string; is_wholesale_account?: boolean | number | null }[]).filter(
        (c) => c.is_wholesale_account === true || Number(c.is_wholesale_account) === 1,
      ),
    [customers],
  );

  const moqOf = (p: ProductLite) => (p.min_order_qty != null && Number(p.min_order_qty) > 0 ? Number(p.min_order_qty) : 0);
  const packOf = (p: ProductLite) => (p.wholesale_pack_size != null && Number(p.wholesale_pack_size) > 0 ? Number(p.wholesale_pack_size) : 0);

  /** Smallest quantity >= min that satisfies MOQ and pack-multiple rules. */
  const minValidQty = (p: ProductLite): number => {
    const moq = moqOf(p);
    const pack = packOf(p);
    let q = Math.max(1, moq);
    if (pack > 0) q = Math.ceil((q - 0.0005) / pack) * pack;
    return q;
  };

  /** Round a quantity up to the next pack multiple when pack enforcement is on. */
  const snapToPack = (p: ProductLite, q: number): number => {
    const pack = packOf(p);
    if (pack <= 0) return q;
    return Math.ceil((q - 0.0005) / pack) * pack;
  };

  const qtyValid = (p: ProductLite, q: number): boolean => {
    const moq = moqOf(p);
    if (moq > 0 && q + 0.0005 < moq) return false;
    const pack = packOf(p);
    if (pack > 0) {
      const rem = q % pack;
      if (rem > 0.0005 && Math.abs(rem - pack) > 0.0005) return false;
    }
    return true;
  };

  const filteredProducts = useMemo(() => {
    const s = search.trim().toLowerCase();
    return products.filter((p) => {
      if (category && p.product_categories?.name !== category) return false;
      if (!s) return true;
      return p.name.toLowerCase().includes(s) || (p.sku ?? "").toLowerCase().includes(s);
    });
  }, [products, search, category]);

  const { data: pendingStock = new Map<string, number>() } = useQuery({
    queryKey: ["pending_stock", user?.id, branchId],
    enabled: !!user?.id && !!branchId,
    queryFn: () => getPendingStockDeltas(user!.id, branchId ?? undefined),
  });

  const stockOf = (p: ProductLite) => {
    const onHand = (p.product_stock ?? [])
      .filter((r) => r.branch_id === branchId)
      .reduce((s, r) => s + Number(r.quantity), 0);
    const pending = branchId ? pendingStockFor(pendingStock, branchId, p.id) : 0;
    return Math.max(0, onHand + pending);
  };

  const subtotal = useMemo(() => cart.reduce((s, l) => s + l.quantity * l.unit_price, 0), [cart]);
  const total = Math.max(0, subtotal - (Number(discount) || 0));
  const paid = useMemo(() => payments.reduce((s, p) => s + (Number(p.amount) || 0), 0), [payments]);
  const balance = Math.max(0, total - paid);

  useEffect(() => {
    if (showCheckout && saleType === "cash" && payments.length === 1 && !payments[0].amount) {
      setPayments([{ ...payments[0], amount: String(total) }]);
    }
  }, [showCheckout, saleType]); // eslint-disable-line

  const addToCart = (p: ProductLite, units = 1) => {
    const qty = minValidQty(p);
    const price = priceForQty(p, qty);
    if (price == null || !hasWholesalePricing(p)) {
      toast.error(`${p.name} has no wholesale price — set one under Distributor POS → Pricing`);
      return;
    }
    const moq = moqOf(p);
    const stock = stockOf(p);
    setCart((prev) => {
      const idx = prev.findIndex((l) => l.product_id === p.id);
      if (idx >= 0) {
        const next = [...prev];
        const newQty = snapToPack(p, next[idx].quantity + units);
        if (newQty > stock) { toast.error("Insufficient stock"); return prev; }
        if (!qtyValid(p, newQty)) { toast.error(`Quantity must meet minimum ${moq}${packOf(p) > 0 ? ` in multiples of ${packOf(p)}` : ""}`); return prev; }
        next[idx] = { ...next[idx], quantity: newQty, unit_price: priceForQty(p, newQty) ?? next[idx].unit_price };
        return next;
      }
      if (stock < qty) { toast.error("Insufficient stock"); return prev; }
      return [
        ...prev,
        {
          product_id: p.id, name: p.name, unit: p.unit,
          unit_price: price, cost_price: Number(p.cost_price), quantity: qty,
          min_order_qty: moq,
        },
      ];
    });
  };

  const setLineQty = (id: string, q: number) => {
    const p = products.find((x) => x.id === id);
    const stock = p ? stockOf(p) : 0;
    if (q < 1) return setCart((prev) => prev.filter((l) => l.product_id !== id));
    if (p) {
      const snapped = snapToPack(p, q);
      if (snapped !== q) q = snapped;
      if (!qtyValid(p, q)) {
        const moq = moqOf(p); const pack = packOf(p);
        toast.error(pack > 0 ? `${p.name}: quantity must be a multiple of ${pack}` : `${p.name}: minimum order quantity is ${moq}`);
        return;
      }
    }
    if (q > stock) { toast.error("Insufficient stock"); return; }
    setCart((prev) => prev.map((l) => {
      if (l.product_id !== id) return l;
      const prod = products.find((x) => x.id === id);
      const newPrice = prod ? priceForQty(prod, q) : null;
      return { ...l, quantity: q, unit_price: newPrice ?? l.unit_price };
    }));
  };

  const clearCart = () => {
    setCart([]); setDiscount("0"); setCustomerId(""); setSaleType("cash");
    setPayments([{ method: "cash", amount: "", reference: "" }]);
  };

  const process = useMutation({
    mutationFn: async () => {
      if (!branchId || !shift.data) throw new Error("Open a shift first");
      if (!cart.length) throw new Error("Cart is empty");
      if (!user) throw new Error("Not signed in");
      if (saleType === "credit" && !customerId) throw new Error("Choose a customer for credit sales");
      if (saleType === "cash" && paid < total) throw new Error("Cash sale not fully paid");
      // Final guard: every line must still carry valid wholesale pricing at
      // its quantity (volume tiers apply), meet MOQ and pack rules, and an
      // attached customer must be wholesale-eligible (mirrors the server).
      for (const line of cart) {
        const p = products.find((x) => x.id === line.product_id);
        if (!p || !hasWholesalePricing(p)) {
          throw new Error(`${line.name} has no wholesale price — remove it or set a price under Pricing`);
        }
        const expected = priceForQty(p, line.quantity);
        if (expected == null || Math.abs(line.unit_price - expected) > 0.005) {
          throw new Error(`${line.name}: unit price ${line.unit_price} does not match the wholesale price ${expected} for qty ${line.quantity}`);
        }
        if (!qtyValid(p, line.quantity)) {
          const moq = moqOf(p); const pack = packOf(p);
          throw new Error(pack > 0 ? `${line.name}: quantity must be a multiple of ${pack}` : `${line.name}: minimum order quantity is ${moq}`);
        }
      }
      if (customerId) {
        const cust = customers.find((c) => c.id === customerId) as { is_wholesale_account?: boolean | number | null } | undefined;
        if (cust && !(cust.is_wholesale_account === true || Number(cust.is_wholesale_account) === 1)) {
          throw new Error("Selected customer is not a wholesale account — choose a wholesale customer or leave walk-in");
        }
      }

      const opId = uuid();
      const withTimeout = <T,>(p: Promise<T>, ms: number) =>
        Promise.race([
          p,
          new Promise<T>((_, rej) => setTimeout(() => rej(new Error("Network timeout")), ms)),
        ]);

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
        _branch_id: branchId,
        _shift_id: shift.data.id,
        _customer_id: customerId || null,
        _sale_type: saleType,
        _channel: "wholesale",
        _discount: Number(discount) || 0,
        _tax: 0,
        _notes: null,
        _items: cart.map((l) => ({
          product_id: l.product_id,
          product_name: l.name,
          quantity: l.quantity,
          unit_price: l.unit_price,
          cost_price: l.cost_price,
        })),
        _payments: payments
          .filter((p) => Number(p.amount) > 0)
          .map((p) => ({
            method: p.method,
            amount: Number(p.amount),
            reference: null,
            mpesa_status: p.method === "mpesa" ? "stubbed" : null,
          })),
      };

      const buildLocalReceipt = (receiptNo: string, pending: boolean): PrintableSale => {
        const cust = customers.find((c: { id: string; name: string }) => c.id === customerId) ?? null;
        return {
          receipt_no: receiptNo,
          created_at: new Date().toISOString(),
          total,
          amount_paid: saleType === "credit" ? paid : total,
          balance_due: saleType === "credit" ? Math.max(0, total - paid) : 0,
          sale_type: saleType,
          channel: "wholesale",
          payment_status: saleType === "credit" ? (paid <= 0 ? "credit" : paid < total ? "partial" : "paid") : "paid",
          customers: cust ? { name: cust.name, phone: null } : null,
          branches: { name: "", phone: null, address: null },
          cashier_name: profile?.full_name ?? user?.email ?? null,
          sale_items: cart.map((l) => ({
            product_name: l.name, quantity: l.quantity, unit_price: l.unit_price,
            price_tier: "wholesale",
            subtotal: l.quantity * l.unit_price,
          })),
          payments: payload._payments.map((p) => ({
            method: p.method, amount: p.amount, reference: p.reference,
          })),
          invoice_id: payload._invoice_id,
          invoice_no: payload._invoice_no,
          subtotal: Math.round((total + (Number(discount) || 0)) * 100) / 100,
          discount: Number(discount) || 0,
          tax: 0,
          pending_sync: pending,
        };
      };

      const isNetworkFailure = (err: unknown) => {
        const e = err as { message?: string; status?: number } | null;
        if (e?.status === 0) return true;
        return /fetch|network|failed to fetch|load failed|timeout|networkerror|offline/i.test(e?.message ?? "");
      };

      const queueSale = async (sale: Record<string, unknown>): Promise<PrintableSale> => {
        await enqueueSaleLocal(user.id, sale);
        qc.invalidateQueries({ queryKey: ["pending_stock"] });
        toast.success("Wholesale sale saved on this device — pending sync");
        return buildLocalReceipt(`LOCAL-${opId.slice(0, 8).toUpperCase()}`, true);
      };

      if (typeof navigator !== "undefined" && !navigator.onLine) {
        return queueSale(payload);
      }

      const mpesaResults: { reference: string | null; checkoutId?: string }[] = [];
      const mpesaLines = payments.filter((p) => p.method === "mpesa" && Number(p.amount) > 0);
      for (const line of mpesaLines) {
        if (!line.reference) continue;
        try {
          const res = await withTimeout(
            stkPush({
              data: {
                phone: line.reference,
                amount: Number(line.amount),
                reference: `SAPIEN-${Date.now().toString().slice(-6)}`,
                description: "Sapien Wholesale Sale",
              },
            }),
            15000,
          );
          toast.success(res.message || "STK push sent — customer confirms on phone");
          mpesaResults.push({ reference: line.reference, checkoutId: res.checkoutRequestId });
        } catch (e) {
          toast.warning(`M-Pesa STK skipped: ${(e as Error).message}`);
        }
      }

      const finalPayload = {
        ...payload,
        _payments: payments
          .filter((p) => Number(p.amount) > 0)
          .map((p) => {
            const match = mpesaResults.find((r) => r.reference === p.reference);
            return {
              method: p.method,
              amount: Number(p.amount),
              reference: match?.checkoutId || p.reference || null,
              mpesa_status: p.method === "mpesa" ? (match ? "initiated" : "stubbed") : null,
            };
          }),
      };

      let processedSaleInfo: { sale_id: string; receipt_no: string; invoice_id?: string | null; invoice_no?: string | null } | null = null;
      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const { data, error } = await withTimeout(supabase.rpc("process_sale", finalPayload as any), 20000);
        if (error) {
          if (isNetworkFailure(error)) return queueSale(finalPayload);
          throw new Error(error.message);
        }
        processedSaleInfo = data as { sale_id: string; receipt_no: string; invoice_id?: string | null; invoice_no?: string | null };

        const { data: full, error: fe } = await withTimeout(
          supabase
            .from("sales")
            .select("receipt_no,created_at,total,subtotal,discount,tax,amount_paid,balance_due,sale_type,channel,payment_status,customers(name,phone),branches(name,phone,address),sale_items(product_name,quantity,unit_price,price_tier,subtotal),payments(method,amount,reference)")
            .eq("id", processedSaleInfo.sale_id)
            .single(),
          15000,
        );
        if (fe) {
          if (isNetworkFailure(fe)) {
            toast.success(`Wholesale sale recorded as ${processedSaleInfo.receipt_no}`);
            return buildLocalReceipt(processedSaleInfo.receipt_no, false);
          }
          throw new Error(fe.message);
        }
        return {
          ...(full as unknown as PrintableSale),
          invoice_id: processedSaleInfo.invoice_id ?? invoiceId,
          invoice_no: processedSaleInfo.invoice_no ?? invoiceNo,
          cashier_name: profile?.full_name ?? user?.email ?? null,
        };
      } catch (e) {
        if (processedSaleInfo && isNetworkFailure(e)) {
          return buildLocalReceipt(processedSaleInfo.receipt_no, false);
        }
        if (isNetworkFailure(e)) return queueSale(finalPayload);
        throw e;
      }
    },
    onSuccess: (full) => {
      toast.success(full.pending_sync ? "Wholesale sale saved locally — pending sync" : `Wholesale sale ${full.receipt_no} recorded`);
      setReceipt(full);
      setPrintDoc(full.invoice_no ? "invoice" : "receipt");
      setShowCheckout(false);
      clearCart();
      if (autoPrint) setTimeout(() => window.print(), 250);
      qc.invalidateQueries({ queryKey: ["pending_stock"] });
      qc.invalidateQueries({ queryKey: ["dist_pos_products"] });
      qc.invalidateQueries({ queryKey: ["open_shift"] });
      qc.invalidateQueries({ queryKey: ["sales"] });
      qc.invalidateQueries({ queryKey: ["wholesale_sales"] });
      qc.invalidateQueries({ queryKey: ["customers"] });
      qc.invalidateQueries({ queryKey: ["customers_min"] });
      void syncEngine.syncNow();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  if (shift.isLoading) return <div className="p-8 text-center text-muted-foreground">Loading…</div>;

  if (!shift.data) {
    return (
      <div className="max-w-lg mx-auto neu p-10 text-center">
        <div className="neu-primary w-14 h-14 rounded-2xl flex items-center justify-center mx-auto mb-4">
          <Clock className="h-6 w-6" />
        </div>
        <h2 className="text-xl font-bold mb-2">No open shift</h2>
        <p className="text-sm text-muted-foreground mb-5">You must open a shift before you can ring up wholesale sales.</p>
        <Link to="/shifts" className="neu-success px-5 py-2.5 text-sm font-semibold text-white inline-block">
          Go to shifts
        </Link>
      </div>
    );
  }

  const missingPriceCount = products.filter((p) => !hasWholesalePricing(p)).length;

  return (
    <div className="grid lg:grid-cols-[1fr_400px] gap-4 h-[calc(100vh-260px)] min-h-[480px]">
      {/* Product panel */}
      <div className="neu p-4 flex flex-col min-h-0">
        <div className="flex items-center gap-2 mb-3 flex-wrap">
          <div className="neu-inset-sm flex items-center gap-2 px-3 py-2 flex-1 min-w-[220px]">
            <Search className="h-4 w-4 text-muted-foreground" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && filteredProducts.length > 0) addToCart(filteredProducts[0]);
              }}
              placeholder="Search products by name or SKU — Enter adds first match…"
              className="flex-1 bg-transparent outline-none text-sm"
              autoFocus
            />
          </div>
          <select className="neu-input max-w-[180px]" value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="">All categories</option>
            {cats.map((c: { id: string; name: string }) => (
              <option key={c.id} value={c.name}>{c.name}</option>
            ))}
          </select>
          {missingPriceCount > 0 && (
            <Link
              to="/distributor-pos/pricing"
              className="text-[11px] text-[color:var(--warning)] flex items-center gap-1 whitespace-nowrap"
              title="Products without a wholesale price cannot be sold here"
            >
              <AlertTriangle className="h-3.5 w-3.5" /> {missingPriceCount} missing wholesale price{missingPriceCount === 1 ? "" : "s"}
            </Link>
          )}
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-3 overflow-y-auto pr-1 -mr-1 flex-1">
          {filteredProducts.map((p) => {
            const stock = stockOf(p);
            const price = priceForQty(p, minValidQty(p));
            const tiers = tiersOf(p);
            const noPrice = !hasWholesalePricing(p);
            const out = stock <= 0;
            return (
              <button
                key={p.id}
                disabled={out || noPrice}
                onClick={() => addToCart(p)}
                title={noPrice ? "No wholesale price configured" : undefined}
                className={`neu-pressable p-3 text-left disabled:opacity-60 disabled:cursor-not-allowed ${noPrice ? "!opacity-70" : ""}`}
              >
                <div className="neu-inset-sm w-9 h-9 rounded-lg flex items-center justify-center mb-2">
                  <Package className="h-4 w-4 text-primary" />
                </div>
                <div className="text-sm font-semibold line-clamp-2 min-h-[2.5rem]">{p.name}</div>
                <div className="text-[10px] uppercase text-muted-foreground mt-0.5">
                  {p.unit}
                  {moqOf(p) > 0 && <span className="ml-1 text-[color:var(--warning)]">· min {qty(moqOf(p))}</span>}
                  {packOf(p) > 0 && <span className="ml-1 text-[color:var(--warning)]">· pack {qty(packOf(p))}</span>}
                </div>
                {tiers.length > 0 && (
                  <div className="text-[10px] text-muted-foreground mt-0.5">
                    {tiers.map((t) => `${qty(t.min_qty)}+ @ ${money(t.unit_price)}`).join(" · ")}
                  </div>
                )}
                <div className="mt-2 flex items-center justify-between">
                  {noPrice ? (
                    <span className="text-[11px] font-semibold text-[color:var(--warning)]">No wholesale price</span>
                  ) : (
                    <>
                      <span className="font-bold text-primary">{money(price)}</span>
                      <span className="text-[10px] text-muted-foreground line-through mr-1">{money(p.selling_price)}</span>
                    </>
                  )}
                  <span className={`text-[10px] font-semibold ${out ? "text-destructive" : "text-muted-foreground"}`}>
                    {out ? "OUT" : `${qty(stock)} left`}
                  </span>
                </div>
              </button>
            );
          })}
          {filteredProducts.length === 0 && (
            <div className="col-span-full text-center text-muted-foreground py-10 text-sm">No products match.</div>
          )}
        </div>
      </div>

      {/* Cart panel */}
      <div className="neu p-4 flex flex-col min-h-0">
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2">
            <ShoppingCart className="h-4 w-4 text-primary" />
            <h3 className="font-bold">Wholesale sale</h3>
            <span className="text-[9px] font-bold uppercase tracking-widest px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-600">
              WSL
            </span>
          </div>
          {cart.length > 0 && (
            <button onClick={clearCart} className="text-xs text-destructive neu-pressable px-2 py-1">Clear</button>
          )}
        </div>

        <div className="mb-3">
          <CustomerPicker
            customers={wholesaleCustomers as CustomerMin[]}
            value={customerId}
            onChange={setCustomerId}
            onAddNew={() => setShowNewCustomer(true)}
          />
          {customers.length > wholesaleCustomers.length && (
            <div className="text-[10px] text-muted-foreground mt-1">
              Only wholesale-eligible accounts are listed ({wholesaleCustomers.length} of {customers.length}).
            </div>
          )}
        </div>

        <div className="flex-1 overflow-y-auto -mx-1 px-1 space-y-2">
          {cart.length === 0 && (
            <div className="text-center text-muted-foreground py-10 text-sm">Tap products to add wholesale lines.</div>
          )}
          <AnimatePresence>
            {cart.map((l) => (
              <motion.div
                key={l.product_id}
                initial={{ opacity: 0, x: 10 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -10 }}
                className="neu-inset-sm p-3"
              >
                <div className="flex items-start justify-between gap-2 mb-2">
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-semibold truncate">{l.name}</div>
                    <div className="text-xs text-muted-foreground">
                      {l.unit} · wholesale price
                      {l.min_order_qty > 0 && <span className="text-[color:var(--warning)]"> · min {qty(l.min_order_qty)}</span>}
                    </div>
                  </div>
                  <button className="neu-pressable p-1 text-destructive"
                    onClick={() => setLineQty(l.product_id, 0)}>
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
                <div className="flex items-center gap-2">
                  <div className="flex items-center gap-1">
                    <button className="neu-pressable w-7 h-7 flex items-center justify-center"
                      onClick={() => setLineQty(l.product_id, l.quantity - 1)}>
                      <Minus className="h-3 w-3" />
                    </button>
                    <input type="number" step="0.001" min="0" value={l.quantity}
                      onChange={(e) => setLineQty(l.product_id, Number(e.target.value))}
                      className="neu-input w-20 text-center py-1 text-sm" />
                    <button className="neu-pressable w-7 h-7 flex items-center justify-center"
                      onClick={() => setLineQty(l.product_id, l.quantity + 1)}>
                      <Plus className="h-3 w-3" />
                    </button>
                  </div>
                  <span className="text-xs text-muted-foreground">×</span>
                  <span className="neu-inset-sm px-2 py-1 text-sm font-semibold w-24 text-right">
                    {money(l.unit_price)}
                  </span>
                  <div className="ml-auto text-sm font-bold">
                    {money(l.quantity * l.unit_price)}
                  </div>
                </div>
              </motion.div>
            ))}
          </AnimatePresence>
        </div>

        <div className="mt-3 pt-3 border-t border-border/50 space-y-1.5 text-sm">
          <Row label="Subtotal (wholesale)" value={money(subtotal)} />
          <div className="flex items-center justify-between">
            <span className="text-muted-foreground">Discount</span>
            <input type="number" step="0.01" min="0" value={discount} onChange={(e) => setDiscount(e.target.value)}
              className="neu-input w-24 text-right py-1 text-sm" />
          </div>
          <div className="flex items-center justify-between text-lg pt-2">
            <span className="font-semibold">Total</span>
            <span className="font-bold text-primary">{money(total)}</span>
          </div>
        </div>

        <button
          disabled={cart.length === 0}
          onClick={() => setShowCheckout(true)}
          className="neu-success mt-3 py-3 font-semibold flex items-center justify-center gap-2 text-white disabled:opacity-50"
        >
          <Check className="h-4 w-4" /> Charge wholesale {money(total)}
        </button>
      </div>

      {/* Checkout */}
      {showCheckout && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <motion.div initial={{ opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }}
            className="neu bg-background w-full max-w-lg p-6 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-xl font-bold">
                Wholesale payment
                <span className="ml-2 align-middle text-[10px] font-bold uppercase tracking-wide px-2 py-0.5 rounded bg-amber-500/15 text-amber-600">
                  Distributor
                </span>
              </h2>
              <button onClick={() => setShowCheckout(false)} className="neu-pressable p-2"><X className="h-4 w-4" /></button>
            </div>

            <div className="grid grid-cols-2 gap-2 mb-4">
              {(["cash", "credit"] as const).map((t) => {
                const active = saleType === t;
                return (
                  <button
                    key={t}
                    onClick={() => {
                      setSaleType(t);
                      if (t === "credit") {
                        setPayments([{ method: "cash", amount: "", reference: "" }]);
                      }
                    }}
                    className={`py-2.5 text-sm font-semibold capitalize rounded-xl transition-all ${
                      active ? "neu-success text-white shadow-md" : "neu-pressable text-foreground"
                    }`}
                  >
                    {t === "cash" ? "Immediate" : "On credit"}
                  </button>
                );
              })}
            </div>

            {saleType === "credit" && (
              <div className="neu-inset-sm p-3 mb-4">
                <div className="text-xs font-medium text-muted-foreground mb-2 flex items-center gap-1">
                  Customer for credit sale
                </div>
                <CustomerPicker
                  customers={wholesaleCustomers as CustomerMin[]}
                  value={customerId}
                  onChange={setCustomerId}
                  onAddNew={() => setShowNewCustomer(true)}
                />
                {!customerId && (
                  <div className="text-[11px] text-destructive mt-2">Select a wholesale customer to continue.</div>
                )}
              </div>
            )}

            <div className="space-y-2 mb-4">
              {payments.map((p, i) => (
                <div key={i} className="neu-inset-sm p-3">
                  <div className="flex items-center gap-2 mb-2">
                    <select className="neu-input flex-1 text-sm py-1.5" value={p.method}
                      onChange={(e) => {
                        const c = [...payments]; c[i] = { ...p, method: e.target.value as PayMethod }; setPayments(c);
                      }}>
                      <option value="cash">Cash</option>
                      <option value="mpesa">M-Pesa</option>
                      <option value="card">Card</option>
                    </select>
                    {payments.length > 1 && (
                      <button onClick={() => setPayments(payments.filter((_, x) => x !== i))}
                        className="neu-pressable p-1.5 text-destructive"><X className="h-3 w-3" /></button>
                    )}
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <input type="number" step="0.01" placeholder="Amount" className="neu-input text-sm py-1.5"
                      value={p.amount} onChange={(e) => {
                        const c = [...payments]; c[i] = { ...p, amount: e.target.value }; setPayments(c);
                      }} />
                    <input placeholder={p.method === "mpesa" ? "Customer phone (e.g. 07XX…)" : "Reference"}
                      className="neu-input text-sm py-1.5"
                      value={p.reference} onChange={(e) => {
                        const c = [...payments]; c[i] = { ...p, reference: e.target.value }; setPayments(c);
                      }} />
                  </div>
                  {p.method === "mpesa" && (
                    <div className="mt-2 text-[10px] text-muted-foreground flex items-center gap-1">
                      <Smartphone className="h-3 w-3" /> STK Push will prompt the customer's phone to confirm.
                    </div>
                  )}
                </div>
              ))}
              <button onClick={() => setPayments([...payments, { method: "cash", amount: "", reference: "" }])}
                className="neu-pressable w-full py-2 text-xs flex items-center justify-center gap-1">
                <Plus className="h-3 w-3" /> Split payment
              </button>
            </div>

            <div className="neu-inset-sm p-3 mb-4 space-y-1 text-sm">
              <Row label="Total due (wholesale)" value={money(total)} />
              <Row label="Paid" value={money(paid)} />
              <Row label={saleType === "credit" ? "On credit" : "Change"}
                value={money(saleType === "credit" ? balance : Math.max(0, paid - total))}
                emphasize />
            </div>

            <div className="grid grid-cols-3 gap-2 mb-4 text-xs">
              <QuickPay label="Cash" icon={Banknote} onClick={() => setPayments([{ method: "cash", amount: String(total), reference: "" }])} />
              <QuickPay label="M-Pesa" icon={Smartphone} onClick={() => setPayments([{ method: "mpesa", amount: String(total), reference: "" }])} />
              <QuickPay label="Card" icon={CardIcon} onClick={() => setPayments([{ method: "card", amount: String(total), reference: "" }])} />
            </div>

            <div className="flex justify-end gap-2">
              <button className="neu-pressable px-4 py-2 text-sm" onClick={() => setShowCheckout(false)}>Cancel</button>
              <button
                disabled={process.isPending || (saleType === "cash" && paid < total) || (saleType === "credit" && !customerId)}
                onClick={() => process.mutate()}
                className="neu-success px-4 py-2 text-sm font-semibold flex items-center gap-2 text-white disabled:opacity-50"
              >
                {process.isPending ? "Processing…" : <><Check className="h-4 w-4" /> Complete wholesale sale</>}
              </button>
            </div>
          </motion.div>
        </div>
      )}

      {/* Receipt */}
      {receipt && (
        <>
          <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4 print:hidden">
            <motion.div initial={{ opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }}
              className="neu bg-background w-full max-w-sm p-6 text-center">
              <div className="w-14 h-14 rounded-full bg-[color-mix(in_oklab,var(--success)_20%,transparent)] text-[color:var(--success)] flex items-center justify-center mx-auto mb-3">
                <Check className="h-7 w-7" />
              </div>
              <h2 className="text-xl font-bold">{receipt.pending_sync ? "Saved on this device" : "Wholesale sale complete"}</h2>
              <p className="text-sm text-muted-foreground mb-1">Receipt {receipt.receipt_no}</p>
              {receipt.invoice_no && (
                <p className="text-xs text-muted-foreground mb-1">
                  Invoice <span className="font-mono font-semibold">{receipt.invoice_no}</span>
                </p>
              )}
              <span className="inline-block text-[10px] font-bold uppercase tracking-widest px-2 py-0.5 rounded bg-amber-500/15 text-amber-600 mb-2">
                Wholesale / Distributor
              </span>
              {receipt.pending_sync && (
                <p className="text-[11px] text-[color:var(--warning)] mb-2">
                  Pending sync — this sale is not yet confirmed by the server.
                </p>
              )}
              <div className="text-3xl font-extrabold text-primary mb-1">{money(receipt.total)}</div>
              {receipt.balance_due > 0 && (
                <p className="text-xs text-[color:var(--warning)] mb-3">On credit: {money(receipt.balance_due)}</p>
              )}
              <div className="flex gap-2 mt-4">
                {receipt.invoice_no ? (
                  <>
                    <button className="neu-success flex-1 py-2 text-sm font-semibold text-white flex items-center justify-center gap-1"
                      onClick={() => { setPrintDoc("invoice"); setTimeout(() => window.print(), 60); }}>
                      <Printer className="h-3 w-3" /> Print invoice
                    </button>
                    <button className="neu-pressable px-3 py-2 text-sm font-semibold"
                      onClick={() => { setPrintDoc("receipt"); setTimeout(() => window.print(), 60); }}>
                      Receipt
                    </button>
                  </>
                ) : (
                  <button className="neu-success flex-1 py-2 text-sm font-semibold text-white flex items-center justify-center gap-1"
                    onClick={() => window.print()}>
                    <Printer className="h-3 w-3" /> Print receipt
                  </button>
                )}
                <button className="neu-pressable flex-1 py-2 text-sm font-semibold"
                  onClick={() => setReceipt(null)}>
                  New sale
                </button>
              </div>
              <label className="mt-3 flex items-center justify-center gap-2 text-[11px] text-muted-foreground">
                <input
                  type="checkbox"
                  checked={autoPrint}
                  onChange={(e) => {
                    setAutoPrint(e.target.checked);
                    try {
                      localStorage.setItem("sapien.distributor.auto_print", e.target.checked ? "1" : "0");
                    } catch {
                      /* storage unavailable */
                    }
                  }}
                />
                Print automatically after each sale
              </label>
            </motion.div>
          </div>
          {printDoc === "invoice" && receipt.invoice_no ? (
            <InvoicePrint invoice={receipt as PrintableInvoice} />
          ) : (
            <ReceiptPrint sale={receipt} />
          )}
        </>
      )}

      {showNewCustomer && (
        <NewCustomerModal
          onClose={() => setShowNewCustomer(false)}
          onCreated={(id) => {
            setCustomerId(id);
            setShowNewCustomer(false);
            qc.invalidateQueries({ queryKey: ["customers_min"] });
            qc.invalidateQueries({ queryKey: ["customers"] });
          }}
        />
      )}
    </div>
  );
}
