import { BridgeClient, BridgeApiException } from "./client";
import type { BridgeDestination } from "./destination";
import { dependencyOrder, newRequestId, projectRow, validateManifest } from "./manifest";
import type { BridgeManifest, BridgeTableManifest, TableSyncState } from "./types";

export interface ImportOptions {
  /** Restrict to these tables; default = all manifest tables in FK order. */
  tables?: string[];
  /** Max batches per table per run; 0 = unlimited. Default 0. */
  maxBatchesPerTable?: number;
  batchSize?: number;
  /** Called after each table finishes (or fails) for progress reporting. */
  onTableDone?: (state: TableSyncState) => void;
  onBatch?: (table: string, batchId: string, rowCount: number) => void;
}

export interface ImportReport {
  manifest: BridgeManifest;
  tables: TableSyncState[];
  errors: { table: string; error: string }[];
}

function freshState(table: string): TableSyncState {
  return {
    table_name: table,
    cursor: null,
    pending_request_id: null,
    batch_id: null,
    status: "pending",
    rows_imported: 0,
    batches_imported: 0,
    failed_batches: 0,
    last_error: null,
    last_success_at: null,
    updated_at: new Date().toISOString(),
  };
}

/**
 * Server-side Lovable importer. Pulls approved batches from the POS bridge
 * and upserts them into the destination, acknowledging each batch only after
 * destination persistence is confirmed. Safe to re-run: per-table cursors,
 * pending request ids, and idempotent upserts prevent duplicates/skips.
 */
export class BridgeImporter {
  constructor(
    private readonly client: BridgeClient,
    private readonly destination: BridgeDestination,
  ) {}

  async run(options: ImportOptions = {}): Promise<ImportReport> {
    const manifest = validateManifest(await this.client.getManifest());
    const limit = Math.min(
      Math.max(options.batchSize ?? manifest.limits.default_batch_size, 1),
      manifest.limits.max_batch_size,
    );

    let ordered = dependencyOrder(manifest);
    if (options.tables?.length) {
      const wanted = new Set(options.tables);
      ordered = ordered.filter((t) => wanted.has(t.name));
      const missing = options.tables.filter((t) => !manifest.tables.some((m) => m.name === t));
      if (missing.length) {
        throw new BridgeApiException(
          `tables not in approved manifest: ${missing.join(", ")}`,
          0,
          "MANIFEST",
        );
      }
    }

    const states: TableSyncState[] = [];
    const errors: ImportReport["errors"] = [];

    for (const table of ordered) {
      try {
        const state = await this.importTable(table, limit, options);
        states.push(state);
        options.onTableDone?.(state);
      } catch (err) {
        const state = (await this.destination.getState(table.name)) ?? freshState(table.name);
        state.status = "error";
        state.last_error = err instanceof Error ? err.message : String(err);
        state.updated_at = new Date().toISOString();
        await this.destination.saveState(state);
        states.push(state);
        errors.push({ table: table.name, error: state.last_error });
        options.onTableDone?.(state);
      }
    }

    return { manifest, tables: states, errors };
  }

  private async importTable(
    table: BridgeTableManifest,
    limit: number,
    options: ImportOptions,
  ): Promise<TableSyncState> {
    const state = (await this.destination.getState(table.name)) ?? freshState(table.name);
    const fields = new Set(table.fields);
    let batches = 0;
    const maxBatches = options.maxBatchesPerTable ?? 0;

    state.status = "in_progress";
    state.last_error = null;
    state.updated_at = new Date().toISOString();
    await this.destination.saveState(state);

    for (;;) {
      if (maxBatches > 0 && batches >= maxBatches) break;

      // Crash-safe idempotency: reuse the pending request id so a replayed
      // fetch returns the identical stored batch instead of a new one.
      const requestId = state.pending_request_id ?? newRequestId(`imp-${table.name}`);
      state.pending_request_id = requestId;
      state.updated_at = new Date().toISOString();
      await this.destination.saveState(state);

      const batch = await this.client.fetchBatch(table.name, state.cursor, limit, requestId);
      state.batch_id = batch.batch_id;

      // Defensive: only approved fields, keyed by id.
      const rows = batch.rows
        .filter((r) => typeof r.id === "string" && r.id.length > 0)
        .map((r) => projectRow([...fields], r as Record<string, unknown>));

      try {
        await this.destination.upsertRows(table.name, rows);
      } catch (err) {
        // Destination persistence failed: tell the POS, keep cursor put.
        const detail = err instanceof Error ? err.message : String(err);
        try {
          await this.client.ackBatch(batch.batch_id, "failed", detail);
        } catch {
          /* ack failure is recorded via state.last_error */
        }
        state.failed_batches += 1;
        state.last_error = `upsert failed: ${detail}`;
        state.updated_at = new Date().toISOString();
        await this.destination.saveState(state);
        throw err;
      }

      await this.client.ackBatch(batch.batch_id, "applied");

      state.cursor = batch.cursor_out ?? state.cursor;
      state.pending_request_id = null;
      state.batch_id = null;
      state.rows_imported += rows.length;
      state.batches_imported += 1;
      state.last_success_at = new Date().toISOString();
      state.updated_at = state.last_success_at;
      await this.destination.saveState(state);
      options.onBatch?.(table.name, batch.batch_id, rows.length);
      batches += 1;

      if (!batch.has_more) break;
    }

    if (maxBatches === 0 || batches < maxBatches) {
      state.status = "completed";
    }
    state.updated_at = new Date().toISOString();
    await this.destination.saveState(state);
    return state;
  }
}
