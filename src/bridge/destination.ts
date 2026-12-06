import type { TableSyncState } from "./types";

/**
 * Destination-side persistence port. Implementations must provide durable
 * per-table checkpoints and idempotent upserts keyed by `id`.
 */
export interface BridgeDestination {
  /** Fetch the durable sync state for a table (null if never run). */
  getState(table: string): Promise<TableSyncState | null>;
  /** Persist the full checkpoint for a table (upsert by table_name). */
  saveState(state: TableSyncState): Promise<void>;
  /**
   * Idempotent upsert of rows into the destination table.
   * Rows must already be projected to approved fields and keyed by `id`.
   */
  upsertRows(table: string, rows: Record<string, unknown>[]): Promise<void>;
}

/** In-memory destination for tests and dry runs. */
export class MemoryDestination implements BridgeDestination {
  readonly states = new Map<string, TableSyncState>();
  readonly rows = new Map<string, Map<string, Record<string, unknown>>>();
  /** Test hook: invoked before each upsert; throw to simulate failure. */
  onUpsert?: (table: string, rows: Record<string, unknown>[]) => void;

  async getState(table: string): Promise<TableSyncState | null> {
    const s = this.states.get(table);
    return s ? { ...s } : null;
  }

  async saveState(state: TableSyncState): Promise<void> {
    this.states.set(state.table_name, { ...state });
  }

  async upsertRows(table: string, rows: Record<string, unknown>[]): Promise<void> {
    this.onUpsert?.(table, rows);
    let bucket = this.rows.get(table);
    if (!bucket) {
      bucket = new Map();
      this.rows.set(table, bucket);
    }
    for (const row of rows) {
      const id = String(row.id);
      bucket.set(id, { ...bucket.get(id), ...row }); // upsert by id
    }
  }
}
