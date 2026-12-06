import { useEffect, useSyncExternalStore } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { syncEngine, type EngineStatus } from "@/lib/sync-engine";

const QUERY_KEYS = [
  "pos_products",
  "categories_min",
  "product_categories",
  "customers",
  "customers_min",
  "cust_min",
  "open_shift",
  "shifts_recent",
  "sales",
  "products",
  "products_min",
  "products_purchase",
  "product_stock",
  "product_stock_full",
  "low_stock_count",
  "credit_sales",
  "credit_customers",
  "credit_payments_recent",
  "branches_min",
  "stock_movements",
  "purchase_orders",
  "purchases",
  "suppliers",
  "suppliers_min",
  "deliveries_all",
  "my_deliveries",
  "my_trips",
  "open_trip",
  "drivers_list",
  "vehicles_active",
];

export function useSyncStatus(): EngineStatus {
  return useSyncExternalStore(syncEngine.subscribe, syncEngine.getSnapshot, syncEngine.getSnapshot);
}

/**
 * Mount once (AppShell): starts the sync engine and invalidates TanStack Query
 * caches whenever server changes have been applied locally.
 */
export function useSyncEngine(): EngineStatus {
  const qc = useQueryClient();

  useEffect(() => {
    syncEngine.setInvalidator(() => {
      for (const key of QUERY_KEYS) {
        void qc.invalidateQueries({ queryKey: [key] });
      }
    });
    void syncEngine.init();
  }, [qc]);

  return useSyncStatus();
}
