import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/api/client";
import { useAuth } from "@/lib/auth";
import { listRecordRows, putRecord } from "@/lib/offline-db";

export interface OpenShift {
  id: string;
  cashier_id: string;
  branch_id: string;
  opened_at: string;
  opening_cash: number;
  expected_cash?: number;
  closing_cash?: number | null;
  notes?: string | null;
  status: "open" | "closed";
  total_sales: number;
  total_cash?: number;
  total_mpesa?: number;
  total_card?: number;
  total_credit?: number;
}

async function localOpenShift(userId: string): Promise<OpenShift | null> {
  const rows = await listRecordRows("shifts");
  const open = rows
    .filter((r) => !r.deleted && r.data.cashier_id === userId && r.data.status === "open")
    .sort((a, b) => String(b.data.opened_at ?? "").localeCompare(String(a.data.opened_at ?? "")));
  return (open[0]?.data as unknown as OpenShift) ?? null;
}

export function useOpenShift() {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["open_shift", user?.id],
    enabled: !!user?.id,
    queryFn: async (): Promise<OpenShift | null> => {
      const uid = user!.id;
      try {
        const { data, error } = await supabase
          .from("shifts")
          .select("*")
          .eq("cashier_id", uid)
          .eq("status", "open")
          .order("opened_at", { ascending: false })
          .limit(1)
          .maybeSingle();
        if (error) throw error;

        const serverShift = (data as OpenShift | null) ?? null;
        if (serverShift) {
          void putRecord("shifts", serverShift.id, serverShift as unknown as Record<string, unknown>, "synced");
          return serverShift;
        }

        // A shift opened on this device may still be waiting to sync.
        return await localOpenShift(uid);
      } catch {
        return await localOpenShift(uid);
      }
    },
  });
}
