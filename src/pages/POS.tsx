import { useMemo, useState, useEffect } from "react";
import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { motion, AnimatePresence } from "framer-motion";
import {
  ShoppingCart, Search, Plus, Minus, Trash2, Package, User, X,
  Banknote, Smartphone, CreditCard as CardIcon, Clock, Printer, Check, UserPlus, ChevronDown, Store,
} from "lucide-react";
import { toast } from "sonner";
import { apiCall, supabase } from "@/integrations/api/client";
import { money, qty } from "@/lib/format";
import { uuid } from "@/lib/uuid";
import { effectivePrice, type SaleChannel } from "@/lib/pricing";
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
import { createCustomerLocal, enqueueSaleLocal, getPendingStockDeltas, pendingStockFor } from "@/lib/offline-actions";
import { syncEngine } from "@/lib/sync-engine";
import { isDesktop } from "@/lib/desktop";
import { reprintSaleDocuments } from "@/lib/print";

interface ProductLite {
  id: string;
  name: string;
  sku: string | null;
  unit: string;
  selling_price: number;
  wholesale_price: number | null;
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
}

type PayMethod = "cash" | "mpesa" | "mpesa_till" | "mpesa_paybill" | "mpesa_stk" | "card";

interface PayLine {
  method: PayMethod;
  amount: string;
  /** Till/Paybill: handset transaction reference. STK: customer phone. */
  reference: string;
  /** Set after a verified STK callback — never sent for unconfirmed pushes. */
  checkoutRequestId?: string;
}

interface PaymentConfigRow {
  id: string;
  scope_key: string;
  method: string;
  enabled: boolean | number;
  till_number: string | null;
  till_name: string | null;
  paybill_number: string | null;
  paybill_name: string | null;
  bank_name: string | null;
  destination_account: string | null;
  mode: string;
  account_ref_rule?: string | null;
}

export default function POS() {
  const { user, profile } = useAuth();
  const shift = useOpenShift();
  const qc = useQueryClient();

  const [search, setSearch] = useState("");
  const [category, setCategory] = useState<string>("");
  const [cart, setCart] = useState<CartLine[]>([]);
  const [customerId, setCustomerId] = useState<string>("");
  const [discount, setDiscount] = useState("0");
  const [saleType, setSaleType] = useState<"cash" | "credit">("cash");
  const [channel, setChannel] = useState<SaleChannel>("retail");
  const [payments, setPayments] = useState<PayLine[]>([{ method: "cash", amount: "", reference: "" }]);
  const [showCheckout, setShowCheckout] = useState(false);
  const [showNewCustomer, setShowNewCustomer] = useState(false);
  const [receipt, setReceipt] = useState<PrintableSale | null>(null);
  const [printDoc, setPrintDoc] = useState<"receipt" | "invoice">("receipt");
  const [autoPrint, setAutoPrint] = useState(() => {
    try {
      return localStorage.getItem("sapien.pos.auto_print") === "1";
    } catch {
      return false;
    }
  });
  const stkPush = useServerFn(initiateMpesaStk);

  const branchId = shift.data?.branch_id ?? null;

  // Administrator payment configuration — synced to the desktop like any
  // other table, so checkout enforces the same enabled methods offline.
  const { data: payConfigs = [] } = useQuery<PaymentConfigRow[]>({
    queryKey: ["payment_configs", branchId],
    enabled: !!branchId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("payment_configs")
        .select("id,scope_key,method,enabled,till_number,till_name,paybill_number,paybill_name,bank_name,destination_account,mode,account_ref_rule");
      if (error) return [] as PaymentConfigRow[];
      const rows = (data as PaymentConfigRow[]) ?? [];
      // Branch-scoped rows override 'default' for this branch.
      const byMethod = new Map<string, PaymentConfigRow>();
      for (const r of rows) {
        if (r.scope_key === "default" || r.scope_key === branchId) byMethod.set(r.method, r);
      }
      return [...byMethod.values()];
    },
  });

  const configFor = (m: string) => payConfigs.find((c) => c.method === m) ?? null;
  const configEnabled = (m: string) => {
    const c = configFor(m);
    return c ? Number(c.enabled) === 1 : true; // no row → legacy default
  };
  // Checkout-visible methods: enabled canonical channels only. Legacy
  // 'mpesa'/'card' stay available while no config rows exist (back-compat);
  // once an admin configures methods, the configured set is authoritative.
  const hasAnyConfig = payConfigs.length > 0;
  const availableMethods: { value: PayMethod; label: string }[] = [
    ...(configEnabled("cash") ? [{ value: "cash" as PayMethod, label: "Cash" }] : []),
    ...(configEnabled("mpesa_stk") ? [{ value: "mpesa_stk" as PayMethod, label: "M-Pesa STK Push" }] : []),
    ...(configEnabled("mpesa_till") ? [{ value: "mpesa_till" as PayMethod, label: "M-Pesa Till" }] : []),
    ...(configEnabled("mpesa_paybill") ? [{ value: "mpesa_paybill" as PayMethod, label: "M-Pesa Paybill" }] : []),
    ...(hasAnyConfig ? [{ value: "card" as PayMethod, label: "Card" }] : [
      { value: "mpesa" as PayMethod, label: "M-Pesa" },
      { value: "card" as PayMethod, label: "Card" },
    ]),
  ];

  const { data: products = [] } = useQuery<ProductLite[]>({
    queryKey: ["pos_products", branchId],
    enabled: !!branchId,
    queryFn: async () => {
      try {
        const { data, error } = await supabase
          .from("products")
          .select("id,name,sku,unit,selling_price,wholesale_price,cost_price,product_categories(name),product_stock(quantity,branch_id)")
          .eq("is_active", true)
          .order("name");
        if (error) throw error;
        const rows = (data as unknown as ProductLite[]) ?? [];
        void cacheSet(`pos_products:${branchId}`, rows);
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
                cost_price: Number(p.cost_price ?? 0),
                product_categories: category,
                product_stock: embedded ?? related,
              } satisfies ProductLite;
            })
            .sort((a, b) => a.name.localeCompare(b.name));
        }
        const cached = await cacheGet<ProductLite[]>(`pos_products:${branchId}`);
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
        const { data, error } = await supabase.from("customers").select("id,name,current_balance,credit_limit").order("name");
        if (error) throw error;
        const rows = await mergePendingRecords<{
          id: string;
          name: string;
          current_balance: number;
          credit_limit: number;
        }>("customers", (data ?? []) as { id: string; name: string; current_balance: number; credit_limit: number }[]);
        void cacheSet("customers_min", rows);
        return rows;
      } catch (e) {
        const cached = await cacheGet<{ id: string; name: string; current_balance: number; credit_limit: number }[]>("customers_min");
        if (cached) return cached;
        const local = await listRecords<Record<string, unknown>>("customers");
        const active = local
          .filter((c) => c.is_active !== false)
          .map((c) => ({
            id: String(c.id),
            name: String(c.name ?? ""),
            current_balance: Number(c.current_balance ?? 0),
            credit_limit: Number(c.credit_limit ?? 0),
          }))
          .sort((a, b) => a.name.localeCompare(b.name));
        if (active.length) return active;
        throw e;
      }
    },
  });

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
    // Auto-fill the cash amount, but never invent a payment for credit sales:
    // a credit sale is settled by the customer balance, not by cash received.
    if (showCheckout && saleType === "cash" && payments.length === 1 && !payments[0].amount) {
      setPayments([{ ...payments[0], amount: String(total) }]);
    }
  }, [showCheckout, saleType]); // eslint-disable-line

  const addToCart = (p: ProductLite) => {
    const stock = stockOf(p);
    setCart((prev) => {
      const idx = prev.findIndex((l) => l.product_id === p.id);
      if (idx >= 0) {
        const next = [...prev];
        const newQty = next[idx].quantity + 1;
        if (newQty > stock) { toast.error("Insufficient stock"); return prev; }
        next[idx] = { ...next[idx], quantity: newQty };
        return next;
      }
      if (stock < 1) { toast.error("Out of stock"); return prev; }
      return [
        ...prev,
        {
          product_id: p.id, name: p.name, unit: p.unit,
          unit_price: effectivePrice(p, channel), cost_price: Number(p.cost_price), quantity: 1,
        },
      ];
    });
  };

  const setLineQty = (id: string, q: number) => {
    const p = products.find((x) => x.id === id);
    const stock = p ? stockOf(p) : 0;
    if (q < 1) return setCart((prev) => prev.filter((l) => l.product_id !== id));
    if (q > stock) { toast.error("Insufficient stock"); return; }
    setCart((prev) => prev.map((l) => (l.product_id === id ? { ...l, quantity: q } : l)));
  };

  const setLinePrice = (id: string, price: number) => {
    // Wholesale unit prices are server-authoritative — the terminal never
    // offers free-form price edits on that channel.
    if (channel === "wholesale") return;
    setCart((prev) => prev.map((l) => (l.product_id === id ? { ...l, unit_price: price } : l)));
  };

  const switchChannel = (next: SaleChannel) => {
    if (next === channel) return;
    setChannel(next);
    // Reprice existing lines for the new channel so the cart can never carry
    // a stale tier price into checkout.
    setCart((prev) =>
      prev.map((l) => {
        const p = products.find((x) => x.id === l.product_id);
        return p ? { ...l, unit_price: effectivePrice(p, next) } : l;
      }),
    );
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
      // STK Push needs the provider — it can never be recorded offline as
      // received money, so an offline cart containing one is rejected here.
      const wantsStk = payments.some((p) => p.method === "mpesa_stk" && Number(p.amount) > 0);
      if (wantsStk && typeof navigator !== "undefined" && !navigator.onLine) {
        throw new Error("M-Pesa STK Push requires an internet connection");
      }

      const opId = uuid();
      const withTimeout = <T,>(p: Promise<T>, ms: number) =>
        Promise.race([
          p,
          new Promise<T>((_, rej) => setTimeout(() => rej(new Error("Network timeout")), ms)),
        ]);

      // Canonical credit invoice identity, minted client-side so the number is
      // stable whether the sale posts online, queues offline, or syncs later.
      // Both engines adopt _invoice_id/_invoice_no verbatim (idempotent).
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
        _channel: channel,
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
            reference: p.reference || null,
            checkout_request_id: p.checkoutRequestId ?? null,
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
          channel,
          payment_status: saleType === "credit" ? (paid <= 0 ? "credit" : paid < total ? "partial" : "paid") : "paid",
          customers: cust ? { name: cust.name, phone: null } : null,
          branches: { name: "", phone: null, address: null },
          cashier_name: profile?.full_name ?? user?.email ?? null,
          sale_items: cart.map((l) => ({
            product_name: l.name, quantity: l.quantity, unit_price: l.unit_price,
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
        // Pending sales are reserved through the queue, so the visible stock is
        // the confirmed snapshot plus queued deltas.
        qc.invalidateQueries({ queryKey: ["pending_stock"] });
        toast.success("Saved on this device — pending sync");
        return buildLocalReceipt(`LOCAL-${opId.slice(0, 8).toUpperCase()}`, true);
      };

      if (typeof navigator !== "undefined" && !navigator.onLine) {
        return queueSale(payload);
      }

      // Canonical M-Pesa channels. mpesa_stk lines must reach a provider-
      // confirmed success before the sale may post — a pending, failed or
      // timed-out push aborts checkout rather than recording unconfirmed
      // money. Legacy 'mpesa' keeps its best-effort behavior.
      const stkResults = new Map<number, string>();
      const stkLines = payments
        .map((p, i) => ({ p, i }))
        .filter(({ p }) => p.method === "mpesa_stk" && Number(p.amount) > 0);
      for (const { p, i } of stkLines) {
        if (!p.reference) throw new Error("Enter the customer's M-Pesa phone number for STK Push");
        const init = await apiCall<{ checkout_request_id: string }>("/payments/stk/initiate", {
          method: "POST",
          body: {
            phone: p.reference,
            amount: Number(p.amount),
            reference: `SAPIEN-${opId.slice(0, 8)}`,
            description: "Sapien Farmcare Sale",
          },
        });
        if (init.error || !init.data?.checkout_request_id) {
          throw new Error(`STK Push failed to start: ${init.error?.message ?? "no checkout id"}`);
        }
        const checkoutId = init.data.checkout_request_id;
        toast.info("STK Push sent — waiting for customer confirmation…");
        // Poll status (never re-charges). ~90s budget covers Daraja latency.
        let status = "pending";
        for (let attempt = 0; attempt < 30 && status === "pending"; attempt++) {
          await new Promise((r) => setTimeout(r, 3000));
          const st = await apiCall<{ status: string }>(`/payments/stk/${checkoutId}`);
          status = st.data?.status ?? "pending";
          if (st.error) status = "pending"; // transient — keep polling
        }
        if (status !== "success") {
          throw new Error(`M-Pesa payment ${status === "pending" ? "timed out" : status} — sale not completed`);
        }
        stkResults.set(i, checkoutId);
        toast.success("M-Pesa payment confirmed");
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
                description: "Sapien Farmcare Sale",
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
          .map((p, i) => ({ p, i }))
          .filter(({ p }) => Number(p.amount) > 0)
          .map(({ p, i }) => {
            const match = mpesaResults.find((r) => r.reference === p.reference);
            return {
              method: p.method,
              amount: Number(p.amount),
              reference: p.method === "mpesa_stk" ? null : (match?.checkoutId || p.reference || null),
              checkout_request_id: stkResults.get(i) ?? p.checkoutRequestId ?? null,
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
        processedSaleInfo = data as { sale_id: string; receipt_no: string };

        const { data: full, error: fe } = await withTimeout(
          supabase
            .from("sales")
            .select("receipt_no,created_at,total,subtotal,discount,tax,amount_paid,balance_due,sale_type,channel,payment_status,customers(name,phone),branches(name,phone,address),sale_items(product_name,quantity,unit_price,price_tier,subtotal),payments(method,amount,reference)")
            .eq("id", processedSaleInfo.sale_id)
            .single(),
          15000,
        );
        if (fe) {
          // The sale is durably committed; only the receipt fetch failed.
          if (isNetworkFailure(fe)) {
            toast.success(`Sale recorded as ${processedSaleInfo.receipt_no}`);
            return buildLocalReceipt(processedSaleInfo.receipt_no, false);
          }
          throw new Error(fe.message);
        }
        return {
          ...(full as unknown as PrintableSale),
          sale_id: processedSaleInfo.sale_id,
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
      toast.success(full.pending_sync ? "Sale saved locally — pending sync" : `Sale ${full.receipt_no} recorded`);
      setReceipt(full);
      setPrintDoc(full.invoice_no ? "invoice" : "receipt");
      setShowCheckout(false);
      clearCart();
      // Desktop: the Electron print engine already enqueued the canonical
      // receipt/invoice jobs when the sale committed locally — printing is
      // automatic, silent and durable. The web build keeps the opt-in
      // window.print path (browser dialogs can't print unattended).
      if (!isDesktop() && autoPrint) setTimeout(() => window.print(), 250);
      qc.invalidateQueries({ queryKey: ["pending_stock"] });
      qc.invalidateQueries({ queryKey: ["pos_products"] });
      qc.invalidateQueries({ queryKey: ["open_shift"] });
      qc.invalidateQueries({ queryKey: ["sales"] });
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
        <p className="text-sm text-muted-foreground mb-5">You must open a shift before you can ring up sales.</p>
        <Link to="/shifts" className="neu-success px-5 py-2.5 text-sm font-semibold text-white inline-block">
          Go to shifts
        </Link>
      </div>
    );
  }

  return (
    <div className="max-w-[1600px] mx-auto grid lg:grid-cols-[1fr_400px] gap-4 h-[calc(100vh-140px)]">
      {/* Product panel */}
      <div className="neu p-4 flex flex-col min-h-0">
        <div className="flex items-center gap-2 mb-3">
          <div className="grid grid-cols-2 gap-1 neu-inset-sm p-1 w-[220px]">
            {(["retail", "wholesale"] as const).map((c) => (
              <button
                key={c}
                onClick={() => switchChannel(c)}
                className={`py-1.5 text-xs font-semibold rounded-lg capitalize transition-all flex items-center justify-center gap-1 ${
                  channel === c ? "neu-success text-white" : "text-muted-foreground"
                }`}
              >
                {c === "wholesale" && <Store className="h-3 w-3" />}
                {c}
              </button>
            ))}
          </div>
          <div className="neu-inset-sm flex items-center gap-2 px-3 py-2 flex-1 min-w-[220px]">
            <Search className="h-4 w-4 text-muted-foreground" />
            <input value={search} onChange={(e) => setSearch(e.target.value)}
              placeholder="Search products by name or SKU…"
              className="flex-1 bg-transparent outline-none text-sm" autoFocus />
          </div>
          <select className="neu-input max-w-[180px]" value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="">All categories</option>
            {cats.map((c: { id: string; name: string }) => (
              <option key={c.id} value={c.name}>{c.name}</option>
            ))}
          </select>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-3 overflow-y-auto pr-1 -mr-1 flex-1">
          {filteredProducts.map((p) => {
            const stock = stockOf(p);
            const out = stock <= 0;
            return (
              <button
                key={p.id}
                disabled={out}
                onClick={() => addToCart(p)}
                className={`neu-pressable p-3 text-left disabled:opacity-50 disabled:cursor-not-allowed`}
              >
                <div className="neu-inset-sm w-9 h-9 rounded-lg flex items-center justify-center mb-2">
                  <Package className="h-4 w-4 text-primary" />
                </div>
                <div className="text-sm font-semibold line-clamp-2 min-h-[2.5rem]">{p.name}</div>
                <div className="text-[10px] uppercase text-muted-foreground mt-0.5">{p.unit}</div>
                <div className="mt-2 flex items-center justify-between">
                  <span className="font-bold text-primary">{money(effectivePrice(p, channel))}</span>
                  {channel === "wholesale" && Number(p.wholesale_price) !== Number(p.selling_price) && p.wholesale_price != null && (
                    <span className="text-[10px] text-muted-foreground line-through mr-1">{money(p.selling_price)}</span>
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
            <h3 className="font-bold">Current sale</h3>
          </div>
          {cart.length > 0 && (
            <button onClick={clearCart} className="text-xs text-destructive neu-pressable px-2 py-1">Clear</button>
          )}
        </div>

        <div className="mb-3">
          <CustomerPicker
            customers={customers as CustomerMin[]}
            value={customerId}
            onChange={setCustomerId}
            onAddNew={() => setShowNewCustomer(true)}
          />
        </div>


        <div className="flex-1 overflow-y-auto -mx-1 px-1 space-y-2">
          {cart.length === 0 && (
            <div className="text-center text-muted-foreground py-10 text-sm">Tap products to add to cart.</div>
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
                    <div className="text-xs text-muted-foreground">{l.unit}</div>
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
                    <input type="number" step="0.001" value={l.quantity}
                      onChange={(e) => setLineQty(l.product_id, Number(e.target.value))}
                      className="neu-input w-16 text-center py-1 text-sm" />
                    <button className="neu-pressable w-7 h-7 flex items-center justify-center"
                      onClick={() => setLineQty(l.product_id, l.quantity + 1)}>
                      <Plus className="h-3 w-3" />
                    </button>
                  </div>
                  <span className="text-xs text-muted-foreground">×</span>
                  {channel === "wholesale" ? (
                    <span className="neu-inset-sm px-2 py-1 text-sm font-semibold w-24 text-right">
                      {money(l.unit_price)}
                    </span>
                  ) : (
                    <input type="number" step="0.01" value={l.unit_price}
                      onChange={(e) => setLinePrice(l.product_id, Number(e.target.value))}
                      className="neu-input w-24 text-right py-1 text-sm" />
                  )}
                  <div className="ml-auto text-sm font-bold">
                    {money(l.quantity * l.unit_price)}
                  </div>
                </div>
              </motion.div>
            ))}
          </AnimatePresence>
        </div>

        <div className="mt-3 pt-3 border-t border-border/50 space-y-1.5 text-sm">
          <Row label="Subtotal" value={money(subtotal)} />
          <div className="flex items-center justify-between">
            <span className="text-muted-foreground">Discount</span>
            <input type="number" step="0.01" value={discount} onChange={(e) => setDiscount(e.target.value)}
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
          <Check className="h-4 w-4" /> Charge {money(total)}
        </button>
      </div>

      {/* Checkout */}
      {showCheckout && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <motion.div initial={{ opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }}
            className="neu bg-background w-full max-w-lg p-6 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-xl font-bold">
                Payment
                {channel === "wholesale" && (
                  <span className="ml-2 align-middle text-[10px] font-bold uppercase tracking-wide px-2 py-0.5 rounded bg-amber-500/15 text-amber-600">
                    Wholesale
                  </span>
                )}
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
                      active
                        ? "neu-success text-white shadow-md"
                        : "neu-pressable text-foreground"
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
                  <User className="h-3 w-3" /> Customer for credit sale
                </div>
                <CustomerPicker
                  customers={customers as CustomerMin[]}
                  value={customerId}
                  onChange={setCustomerId}
                  onAddNew={() => setShowNewCustomer(true)}
                />
                {!customerId && (
                  <div className="text-[11px] text-destructive mt-2">Select or add a customer to continue.</div>
                )}
              </div>
            )}


            <div className="space-y-2 mb-4">
              {payments.map((p, i) => (
                <div key={i} className="neu-inset-sm p-3">
                  <div className="flex items-center gap-2 mb-2">
                    <select className="neu-input flex-1 text-sm py-1.5" value={p.method}
                      onChange={(e) => {
                        const c = [...payments]; c[i] = { ...p, method: e.target.value as PayMethod, reference: "", checkoutRequestId: undefined }; setPayments(c);
                      }}>
                      {availableMethods.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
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
                    <input placeholder={
                      p.method === "mpesa_stk" || p.method === "mpesa" ? "Customer phone (e.g. 07XX…)"
                      : p.method === "mpesa_till" || p.method === "mpesa_paybill" ? "Transaction reference (required)"
                      : "Reference"
                    }
                      className="neu-input text-sm py-1.5"
                      value={p.reference} onChange={(e) => {
                        const c = [...payments]; c[i] = { ...p, reference: e.target.value }; setPayments(c);
                      }} />
                  </div>
                  {p.method === "mpesa_stk" && (
                    <div className="mt-2 text-[10px] text-muted-foreground flex items-center gap-1">
                      <Smartphone className="h-3 w-3" /> STK Push prompts the customer's phone; the sale completes only after provider confirmation.
                    </div>
                  )}
                  {p.method === "mpesa_till" && configFor("mpesa_till") && (
                    <div className="mt-2 text-[10px] text-muted-foreground">
                      Pay to Till {configFor("mpesa_till")?.till_number}{configFor("mpesa_till")?.till_name ? ` — ${configFor("mpesa_till")?.till_name}` : ""}, then enter the transaction code.
                    </div>
                  )}
                  {p.method === "mpesa_paybill" && configFor("mpesa_paybill") && (
                    <div className="mt-2 text-[10px] text-muted-foreground">
                      Pay to Paybill {configFor("mpesa_paybill")?.paybill_number}{configFor("mpesa_paybill")?.paybill_name ? ` — ${configFor("mpesa_paybill")?.paybill_name}` : ""}
                      {configFor("mpesa_paybill")?.account_ref_rule ? ` (account: ${configFor("mpesa_paybill")?.account_ref_rule})` : ""}, then enter the transaction code.
                    </div>
                  )}
                  {(p.method === "mpesa_till" || p.method === "mpesa_paybill") && (
                    <div className="mt-1 text-[10px] text-[color:var(--warning)]">
                      Manual confirmation — the reference is recorded as cashier-attested, not provider-verified.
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
              <Row label="Total due" value={money(total)} />
              <Row label="Paid" value={money(paid)} />
              <Row label={saleType === "credit" ? "On credit" : "Change"}
                value={money(saleType === "credit" ? balance : Math.max(0, paid - total))}
                emphasize />
            </div>

            <div className="grid grid-cols-3 gap-2 mb-4 text-xs">
              <QuickPay label="Cash" icon={Banknote} onClick={() => setPayments([{ method: "cash", amount: String(total), reference: "" }])} />
              {configEnabled("mpesa_stk") && (
                <QuickPay label="STK Push" icon={Smartphone} onClick={() => setPayments([{ method: "mpesa_stk", amount: String(total), reference: "" }])} />
              )}
              {configEnabled("mpesa_till") && (
                <QuickPay label="M-Pesa Till" icon={Smartphone} onClick={() => setPayments([{ method: "mpesa_till", amount: String(total), reference: "" }])} />
              )}
              {configEnabled("mpesa_paybill") && (
                <QuickPay label="Paybill" icon={Smartphone} onClick={() => setPayments([{ method: "mpesa_paybill", amount: String(total), reference: "" }])} />
              )}
              {!hasAnyConfig && (
                <QuickPay label="M-Pesa" icon={Smartphone} onClick={() => setPayments([{ method: "mpesa", amount: String(total), reference: "" }])} />
              )}
              <QuickPay label="Card" icon={CardIcon} onClick={() => setPayments([{ method: "card", amount: String(total), reference: "" }])} />
            </div>

            <div className="flex justify-end gap-2">
              <button className="neu-pressable px-4 py-2 text-sm" onClick={() => setShowCheckout(false)}>Cancel</button>
              <button
                disabled={process.isPending || (saleType === "cash" && paid < total) || (saleType === "credit" && !customerId)}
                onClick={() => process.mutate()}
                className="neu-success px-4 py-2 text-sm font-semibold flex items-center gap-2 text-white disabled:opacity-50"
              >
                {process.isPending ? "Processing…" : <><Check className="h-4 w-4" /> Complete sale</>}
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
              <h2 className="text-xl font-bold">{receipt.pending_sync ? "Saved on this device" : "Sale complete"}</h2>
              <p className="text-sm text-muted-foreground mb-1">Receipt {receipt.receipt_no}</p>
              {receipt.pending_sync && (
                <p className="text-[11px] text-[color:var(--warning)] mb-2">
                  Pending sync — this sale is not yet confirmed by the server.
                </p>
              )}
              <div className="text-3xl font-extrabold text-primary mb-1">{money(receipt.total)}</div>
              {receipt.balance_due > 0 && (
                <p className="text-xs text-[color:var(--warning)] mb-3">On credit: {money(receipt.balance_due)}</p>
              )}
              {receipt.invoice_no && (
                <div className="neu-inset-sm px-3 py-2 mb-3 text-center">
                  <div className="text-[10px] uppercase tracking-wider text-muted-foreground">
                    Credit invoice
                  </div>
                  <div className="font-bold text-sm">{receipt.invoice_no}</div>
                </div>
              )}
              <div className="flex gap-2 mt-4">
                {isDesktop() ? (
                  <>
                    <button className="neu-success flex-1 py-2 text-sm font-semibold text-white flex items-center justify-center gap-1"
                      onClick={async () => {
                        const r = await reprintSaleDocuments(receipt.sale_id);
                        if (r.ok) toast.success("Reprint queued"); else toast.error(r.error ?? "Reprint failed");
                      }}>
                      <Printer className="h-3 w-3" /> Reprint
                    </button>
                    <button className="neu-pressable flex-1 py-2 text-sm font-semibold"
                      onClick={() => setReceipt(null)}>
                      New sale
                    </button>
                  </>
                ) : receipt.invoice_no ? (
                  <>
                    <button className="neu-success flex-1 py-2 text-sm font-semibold text-white flex items-center justify-center gap-1"
                      onClick={() => {
                        setPrintDoc("invoice");
                        setTimeout(() => window.print(), 60);
                      }}>
                      <Printer className="h-3 w-3" /> Print invoice
                    </button>
                    <button className="neu-pressable px-3 py-2 text-sm font-semibold"
                      onClick={() => {
                        setPrintDoc("receipt");
                        setTimeout(() => window.print(), 60);
                      }}>
                      Receipt
                    </button>
                  </>
                ) : (
                  <button className="neu-success flex-1 py-2 text-sm font-semibold text-white flex items-center justify-center gap-1"
                    onClick={() => window.print()}>
                    <Printer className="h-3 w-3" /> Print receipt
                  </button>
                )}
                {!isDesktop() && (
                  <button className="neu-pressable flex-1 py-2 text-sm font-semibold"
                    onClick={() => setReceipt(null)}>
                    New sale
                  </button>
                )}
              </div>
              {!isDesktop() && (
              <label className="mt-3 flex items-center justify-center gap-2 text-[11px] text-muted-foreground">
                <input
                  type="checkbox"
                  checked={autoPrint}
                  onChange={(e) => {
                    setAutoPrint(e.target.checked);
                    try {
                      localStorage.setItem("sapien.pos.auto_print", e.target.checked ? "1" : "0");
                    } catch {
                      /* storage unavailable */
                    }
                  }}
                />
                Print automatically after each sale
              </label>
              )}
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

export type CustomerMin = { id: string; name: string; phone?: string | null; current_balance: number; credit_limit?: number };

export function CustomerPicker({
  customers, value, onChange, onAddNew,
}: {
  customers: CustomerMin[];
  value: string;
  onChange: (id: string) => void;
  onAddNew: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const selected = customers.find((c) => c.id === value);
  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    if (!s) return customers.slice(0, 50);
    return customers
      .filter((c) => c.name.toLowerCase().includes(s) || (c.phone ?? "").toLowerCase().includes(s))
      .slice(0, 50);
  }, [customers, q]);

  return (
    <div className="relative">
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          className="neu-input text-sm flex-1 flex items-center justify-between text-left"
        >
          <span className={selected ? "" : "text-muted-foreground"}>
            {selected
              ? `${selected.name}${selected.current_balance > 0 ? ` — owes ${money(selected.current_balance)}` : ""}`
              : "Walk-in customer"}
          </span>
          <ChevronDown className="h-3.5 w-3.5 opacity-60" />
        </button>
        <button
          type="button"
          onClick={onAddNew}
          className="neu-pressable px-3 flex items-center gap-1 text-xs font-semibold"
          title="Add new customer"
        >
          <UserPlus className="h-3.5 w-3.5" /> New
        </button>
      </div>
      {open && (
        <div className="absolute z-40 mt-1 left-0 right-0 neu bg-background p-2 max-h-72 overflow-y-auto shadow-xl">
          <div className="neu-inset-sm flex items-center gap-2 px-2 py-1.5 mb-2">
            <Search className="h-3.5 w-3.5 text-muted-foreground" />
            <input
              autoFocus
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search name or phone…"
              className="flex-1 bg-transparent outline-none text-sm"
            />
          </div>
          <button
            type="button"
            onClick={() => { onChange(""); setOpen(false); setQ(""); }}
            className="w-full text-left px-2 py-1.5 text-sm neu-pressable mb-1"
          >
            Walk-in customer
          </button>
          {filtered.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => { onChange(c.id); setOpen(false); setQ(""); }}
              className={`w-full text-left px-2 py-1.5 text-sm neu-pressable mb-1 ${c.id === value ? "text-primary font-semibold" : ""}`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="truncate">{c.name}</span>
                {c.current_balance > 0 && (
                  <span className="text-[10px] text-[color:var(--warning)]">owes {money(c.current_balance)}</span>
                )}
              </div>
              {c.phone && <div className="text-[11px] text-muted-foreground">{c.phone}</div>}
            </button>
          ))}
          {filtered.length === 0 && (
            <div className="text-xs text-center text-muted-foreground py-3">
              No matches.{" "}
              <button type="button" onClick={() => { setOpen(false); onAddNew(); }} className="text-primary font-semibold underline">
                Add new
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export function NewCustomerModal({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const { user } = useAuth();
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [creditLimit, setCreditLimit] = useState("0");
  const [saving, setSaving] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !user) return;
    setSaving(true);
    const payload = {
      name: name.trim(),
      phone: phone.trim() || null,
      credit_limit: Number(creditLimit) || 0,
      is_active: true,
    };

    try {
      const id = await createCustomerLocal(user.id, payload);
      toast.success(
        typeof navigator !== "undefined" && !navigator.onLine
          ? "Customer saved on this device — will sync when online"
          : "Customer added",
      );
      onCreated(id);
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[60] bg-black/50 flex items-center justify-center p-4">
      <motion.div
        initial={{ opacity: 0, scale: 0.96 }}
        animate={{ opacity: 1, scale: 1 }}
        className="neu bg-background w-full max-w-md p-6"
      >
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-lg font-bold flex items-center gap-2">
            <UserPlus className="h-4 w-4 text-primary" /> New customer
          </h2>
          <button onClick={onClose} className="neu-pressable p-2"><X className="h-4 w-4" /></button>
        </div>
        <form onSubmit={submit} className="space-y-3">
          <div>
            <label className="text-xs font-medium text-muted-foreground mb-1.5 block">Name *</label>
            <input required autoFocus className="neu-input" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div>
            <label className="text-xs font-medium text-muted-foreground mb-1.5 block">Phone</label>
            <input className="neu-input" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="07XX…" />
          </div>
          <div>
            <label className="text-xs font-medium text-muted-foreground mb-1.5 block">Credit limit (KSh)</label>
            <input type="number" step="0.01" className="neu-input" value={creditLimit}
              onChange={(e) => setCreditLimit(e.target.value)} />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={onClose} className="neu-pressable px-4 py-2 text-sm">Cancel</button>
            <button type="submit" disabled={saving || !name.trim()}
              className="neu-success px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">
              {saving ? "Saving…" : "Add customer"}
            </button>
          </div>
        </form>
      </motion.div>
    </div>
  );
}

export function Row({ label, value, emphasize }: { label: string; value: string; emphasize?: boolean }) {
  return (
    <div className="flex items-center justify-between">
      <span className="text-muted-foreground">{label}</span>
      <span className={emphasize ? "font-bold text-primary" : "font-medium"}>{value}</span>
    </div>
  );
}

export function QuickPay({ label, icon: Icon, onClick }: { label: string; icon: React.ComponentType<{ className?: string }>; onClick: () => void }) {
  return (
    <button onClick={onClick} className="neu-pressable py-2 flex flex-col items-center gap-1">
      <Icon className="h-4 w-4 text-primary" />
      <span>{label}</span>
    </button>
  );
}

