/**
 * Types mirroring docs/sync/BRIDGE_API_CONTRACT.json (contract_version 1.0.0).
 * The importer only depends on these shapes — no Laravel/Supabase types leak in.
 */

export interface BridgeLimits {
  default_batch_size: number;
  max_batch_size: number;
}

export interface BridgeTableManifest {
  name: string;
  cursor_column: string;
  mutation_tracking: "updated_at" | "created_at" | "none";
  fields: string[];
  depends_on: string[];
}

export interface BridgeManifest {
  contract_version: string;
  api_version: string;
  generated_at: string;
  limits: BridgeLimits;
  tables: BridgeTableManifest[];
}

export interface BridgeBatchRow {
  id: string;
  [key: string]: unknown;
}

export interface BridgeBatch {
  batch_id: string;
  table: string;
  contract_version: string;
  cursor_in: string | null;
  cursor_out: string | null;
  has_more: boolean;
  row_count: number;
  status: "issued" | "acknowledged" | "failed";
  ack_status: "received" | "applied" | "failed" | null;
  replayed: boolean;
  rows: BridgeBatchRow[];
}

export type AckStatus = "received" | "applied" | "failed";

export interface BridgeApiErrorShape {
  message?: string;
  code?: string;
}

/** Per-table durable checkpoint persisted by the destination adapter. */
export interface TableSyncState {
  table_name: string;
  /** Last fully-applied cursor_out. Null means "not started" (snapshot). */
  cursor: string | null;
  /** request_id of the in-flight batch fetch, for crash-safe replay. */
  pending_request_id: string | null;
  batch_id: string | null;
  status: "pending" | "in_progress" | "completed" | "error";
  rows_imported: number;
  batches_imported: number;
  failed_batches: number;
  last_error: string | null;
  last_success_at: string | null;
  updated_at: string;
}
