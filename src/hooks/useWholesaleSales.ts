import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/api/client";
import { useAuth } from "@/lib/auth";
import { useSyncStatus } from "@/hooks/useSyncStatus";
import { cacheGet, cacheSet, listRecords, mergePendingRecords } from "@/lib/offline-db";
import { getPendingSales, type PendingSaleRow } from "@/lib/offline-actions";

export interface WholesaleSaleItem {
  product_name: string;
  quantity: number;
  unit_price: number;
  price_tier?: string | null;
  subtotal: number;
}

export interface WholesaleSale {
  id: string;
  receipt_no: string;
  total: number;
  amount_paid: number;
  balance_due: number;
  sale_type: "cash" | "credit" | string;
  channel?: string | null;
  payment_status: "paid" | "partial" | "credit" | "void" | string;
  created_at: string;
  cashier_id?: string | null;
  customer_id?: string | null;
  branch_id?: string | null;
  customers: { name: string } | null;
  branches: { name: string } | null;
  sale_items: WholesaleSaleItem[];
  payments: { method: string; amount: number; reference: string | null }[];
  pending_sync?: boolean;
}

const WHOLESALE_SELECT =
  "id,receipt_no,total,amount_paid,balance_due,sale_type,channel,payment_status,created_at,cashier_id,customer_id,branch_id,customers(name),branches(name),sale_items(product_name,quantity,unit_price,price_tier,subtotal),payments(method,amount,reference)";

/**
 * Canonical wholesale sales for the distributor workspace. Reads the same
 * persisted `sales` rows as the retail Sales page (channel = 'wholesale'),
 * merges device-pending records, and falls back to the local database when
 * the API is unreachable. Retail sales are never included.
 */
export function useWholesaleSales(limit = 500) {
  const { user } = useAuth();
  const live = useSyncStatus();

  return useQuery<{ sales: WholesaleSale[]; pending: PendingSaleRow[]; isLoading: boolean }>({
    queryKey: ["wholesale_sales", user?.id, live.lastSyncedAt, limit],
    queryFn: async () => {
      let rows: WholesaleSale[] = [];
      try {
        const { data, error } = await supabase
          .from("sales")
          .select(WHOLESALE_SELECT)
          .order("created_at", { ascending: false })
          .limit(limit);
        if (error) throw error;
        const serverRows = (data as unknown as WholesaleSale[]) ?? [];
        const merged = (await mergePendingRecords(
          "sales",
          serverRows as unknown as Record<string, unknown>[],
        )) as unknown as WholesaleSale[];
        rows = merged
          .filter((s) => s.channel === "wholesale")
          .map((s) => ({
            ...s,
            sale_items: s.sale_items ?? [],
            payments: s.payments ?? [],
          }));
        void cacheSet("wholesale_sales", rows);
      } catch (e) {
        const [localSales, localItems, localPayments, localCustomers, localBranches] = await Promise.all([
          listRecords<WholesaleSale>("sales"),
          listRecords<{ sale_id: string; product_name: string; quantity: number; unit_price: number; price_tier?: string | null; subtotal: number }>("sale_items"),
          listRecords<{ sale_id: string; method: string; amount: number; reference: string | null }>("payments"),
          listRecords<{ id: string; name: string }>("customers"),
          listRecords<{ id: string; name: string }>("branches"),
        ]);
        if (localSales.length > 0) {
          const customerNames = new Map(localCustomers.map((c) => [c.id, c.name]));
          const branchNames = new Map(localBranches.map((b) => [b.id, b.name]));
          const itemsBySale = new Map<string, WholesaleSaleItem[]>();
          for (const item of localItems) {
            const list = itemsBySale.get(item.sale_id) ?? [];
            list.push({
              product_name: item.product_name,
              quantity: Number(item.quantity),
              unit_price: Number(item.unit_price),
              price_tier: item.price_tier ?? null,
              subtotal: Number(item.subtotal),
            });
            itemsBySale.set(item.sale_id, list);
          }
          const paymentsBySale = new Map<string, WholesaleSale["payments"]>();
          for (const payment of localPayments) {
            const list = paymentsBySale.get(payment.sale_id) ?? [];
            list.push({ method: payment.method, amount: Number(payment.amount), reference: payment.reference });
            paymentsBySale.set(payment.sale_id, list);
          }
          rows = localSales
            .filter((s) => (s.channel ?? "retail") === "wholesale")
            .map((s) => ({
              ...s,
              customers: s.customer_id && customerNames.has(s.customer_id) ? { name: customerNames.get(s.customer_id)! } : null,
              branches: s.branch_id && branchNames.has(s.branch_id) ? { name: branchNames.get(s.branch_id)! } : null,
              sale_items: itemsBySale.get(s.id) ?? s.sale_items ?? [],
              payments: paymentsBySale.get(s.id) ?? s.payments ?? [],
            }))
            .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
            .slice(0, limit);
        } else {
          const cached = await cacheGet<WholesaleSale[]>("wholesale_sales");
          if (cached) rows = cached;
          else throw e;
        }
      }

      // Queued-but-unconfirmed wholesale sales from the outbox. These are not
      // yet `sales` rows, so they are reported separately and merged by the UI.
      const pendingAll = user?.id ? await getPendingSales(user.id) : [];
      const pending = pendingAll.filter((p) => p.channel === "wholesale");
      const confirmedIds = new Set(rows.map((r) => r.id));
      const pendingRows = pending
        .filter((p) => !confirmedIds.has(p.op_id))
        .map((p) => pendingToSale(p));

      return { sales: [...pendingRows, ...rows], pending, isLoading: false };
    },
  });
}

/** Project a pending outbox sale into the WholesaleSale shape for display. */
export function pendingToSale(p: PendingSaleRow): WholesaleSale {
  return {
    id: p.op_id,
    receipt_no: `LOCAL-${p.op_id.slice(0, 8).toUpperCase()}`,
    total: p.total,
    amount_paid: p.paid,
    balance_due: p.balance_due,
    sale_type: p.sale_type,
    channel: "wholesale",
    payment_status: p.status === "conflict" ? "partial" : p.sale_type === "credit" ? (p.paid <= 0 ? "credit" : p.paid < p.total ? "partial" : "paid") : "paid",
    created_at: p.created_at,
    cashier_id: null,
    customer_id: p.customer_id,
    branch_id: null,
    customers: null,
    branches: null,
    sale_items: p.items.map((i) => ({
      product_name: i.product_name,
      quantity: i.quantity,
      unit_price: i.unit_price,
      price_tier: "wholesale",
      subtotal: i.quantity * i.unit_price,
    })),
    payments: [],
    pending_sync: true,
  };
}
