import { apiCall } from "@/integrations/api/client";
import { isDesktop } from "./desktop";

/**
 * Checkout printing is owned by the Electron print engine: jobs are enqueued
 * automatically when the sale commits locally (see localapi bridge), so this
 * helper exists for explicit reprints from sale detail screens. On the web
 * build there is no engine — callers keep the existing window.print path.
 */
export async function reprintSaleDocuments(saleId: string | null | undefined): Promise<{ ok: boolean; error?: string }> {
  if (!isDesktop() || !saleId) return { ok: false, error: "Printing requires the desktop app" };
  const { error } = await apiCall("/desktop/print-jobs", {
    method: "POST",
    body: { sale_id: saleId, reprint: true },
  });
  return error ? { ok: false, error: error.message } : { ok: true };
}
