import type { SupabaseClient } from "@supabase/supabase-js";
import type { TableSyncState } from "./types";
import type { BridgeDestination } from "./destination";

export const SYNC_STATE_TABLE = "bridge_sync_state";

/**
 * Destination adapter for a Supabase (Lovable) project. Server-side only —
 * uses the service-role client; never expose it to the browser.
 *
 * Requires destination schema (see docs/sync/BRIDGE_DESTINATION_SCHEMA.sql):
 *  - bridge_sync_state checkpoint table
 *  - one table per approved manifest table with an `id` primary key
 */
export class SupabaseDestination implements BridgeDestination {
  constructor(private readonly client: SupabaseClient) {}

  async getState(table: string): Promise<TableSyncState | null> {
    const { data, error } = await this.client
      .from(SYNC_STATE_TABLE)
      .select("*")
      .eq("table_name", table)
      .maybeSingle();
    if (error) throw new Error(`bridge_sync_state read failed: ${error.message}`);
    return (data as TableSyncState | null) ?? null;
  }

  async saveState(state: TableSyncState): Promise<void> {
    const { error } = await this.client
      .from(SYNC_STATE_TABLE)
      .upsert({ ...state, updated_at: new Date().toISOString() }, { onConflict: "table_name" });
    if (error) throw new Error(`bridge_sync_state write failed: ${error.message}`);
  }

  async upsertRows(table: string, rows: Record<string, unknown>[]): Promise<void> {
    if (rows.length === 0) return;
    const { error } = await this.client.from(table).upsert(rows, { onConflict: "id" });
    if (error) throw new Error(`upsert into ${table} failed: ${error.message}`);
  }
}
