import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/api/client";

/**
 * Counts distinct products whose stock in any branch has fallen at or below
 * the product's reorder_level. Used to surface a live notification badge.
 */
export function useLowStockCount() {
  return useQuery({
    queryKey: ["low_stock_count"],
    refetchInterval: 60_000,
    queryFn: async (): Promise<number> => {
      const { data, error } = await supabase
        .from("product_stock")
        .select("product_id, quantity, products!inner(reorder_level, is_active)")
        .limit(2000);
      if (error) throw error;
      const low = new Set<string>();
      (data ?? []).forEach((row: any) => {
        const p = row.products;
        if (!p?.is_active) return;
        if (Number(row.quantity) <= Number(p.reorder_level ?? 0)) low.add(row.product_id);
      });
      return low.size;
    },
  });
}
