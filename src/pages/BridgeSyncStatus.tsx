import { useEffect, useState } from "react";
import { configuredStatusSource } from "@/bridge/statusSource";
import type { TableSyncState } from "@/bridge/types";
import { PageHeader } from "@/components/PageHeader";

/**
 * Admin-only view of Lovable bridge import progress. Reads only the
 * bridge_sync_state checkpoint table — no row contents or secrets.
 */
export default function BridgeSyncStatus() {
  const [states, setStates] = useState<TableSyncState[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const source = configuredStatusSource();
    if (!source) {
      setError("Bridge status is not configured (VITE_BRIDGE_STATUS_URL / VITE_BRIDGE_STATUS_KEY).");
      return;
    }
    source
      .listStates()
      .then(setStates)
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, []);

  return (
    <div className="space-y-4 p-6">
      <PageHeader title="Bridge Sync Status" />
      {error && <p className="text-sm text-destructive">{error}</p>}
      {!error && states === null && <p className="text-sm text-muted-foreground">Loading…</p>}
      {states && (
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b text-left">
              <th className="py-2 pr-4">Table</th>
              <th className="py-2 pr-4">Status</th>
              <th className="py-2 pr-4">Rows</th>
              <th className="py-2 pr-4">Batches</th>
              <th className="py-2 pr-4">Failed</th>
              <th className="py-2 pr-4">Last success (UTC)</th>
              <th className="py-2 pr-4">Last error</th>
            </tr>
          </thead>
          <tbody>
            {states.map((s) => (
              <tr key={s.table_name} className="border-b">
                <td className="py-2 pr-4 font-mono">{s.table_name}</td>
                <td className="py-2 pr-4">{s.status}</td>
                <td className="py-2 pr-4">{s.rows_imported}</td>
                <td className="py-2 pr-4">{s.batches_imported}</td>
                <td className="py-2 pr-4">{s.failed_batches}</td>
                <td className="py-2 pr-4">{s.last_success_at ?? "—"}</td>
                <td className="py-2 pr-4 text-destructive">{s.last_error ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
