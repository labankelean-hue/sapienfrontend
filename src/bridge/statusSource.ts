import type { TableSyncState } from "./types";

/**
 * Browser-safe reader for the admin status page. Reads ONLY the
 * bridge_sync_state checkpoint table (status/metadata — never row data)
 * from the destination PostgREST endpoint. Configure via env:
 *   VITE_BRIDGE_STATUS_URL  e.g. https://<project>.supabase.co
 *   VITE_BRIDGE_STATUS_KEY  destination anon/publishable key (not a secret)
 * These are public-by-design values; the service role key must NEVER be used.
 */
export interface BridgeStatusSource {
  listStates(): Promise<TableSyncState[]>;
}

export function createPostgrestStatusSource(baseUrl: string, apiKey: string): BridgeStatusSource {
  return {
    async listStates() {
      const res = await fetch(`${baseUrl.replace(/\/$/, "")}/rest/v1/bridge_sync_state?select=*`, {
        headers: { apikey: apiKey, Authorization: `Bearer ${apiKey}` },
      });
      if (!res.ok) throw new Error(`status read failed: HTTP ${res.status}`);
      return (await res.json()) as TableSyncState[];
    },
  };
}

export function configuredStatusSource(): BridgeStatusSource | null {
  const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env ?? {};
  const url = env.VITE_BRIDGE_STATUS_URL;
  const key = env.VITE_BRIDGE_STATUS_KEY;
  if (!url || !key) return null;
  return createPostgrestStatusSource(url, key);
}
