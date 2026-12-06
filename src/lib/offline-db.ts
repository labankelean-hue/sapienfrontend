import { openDB, type DBSchema, type IDBPDatabase } from "idb";
import { uuid } from "@/lib/uuid";

/**
 * Local offline database (IndexedDB v3).
 *
 * - `cache`     : lightweight response snapshots for reference data (legacy, still used)
 * - `records`   : structured local mirror of server rows (offline-first reads)
 * - `outbox`    : durable mutation queue (survives refresh/crash)
 * - `meta`      : per-user cursors, device id, bootstrap flags
 * - `conflicts` : operations the server rejected with a version conflict
 */

export type SyncState = "synced" | "pending" | "failed" | "conflict";

export interface LocalRecord {
  key: string;
  table: string;
  id: string;
  /** Account that owns this cached row; prevents cross-account exposure. */
  owner: string;
  data: Record<string, unknown>;
  /** Server-side updated_at, when known. */
  server_updated_at: string | null;
  local_updated_at: number;
  deleted: 0 | 1;
  sync_state: SyncState;
}

export interface OutboxOp {
  op_id: string;
  user_id: string;
  type: string;
  target: string | null;
  payload: Record<string, unknown>;
  created_at: number;
  attempts: number;
  status: "pending" | "sending" | "failed" | "conflict";
  last_error?: string;
  next_attempt_at?: number;
}

export interface ConflictRow {
  op_id: string;
  user_id: string;
  type: string;
  target: string | null;
  payload: Record<string, unknown>;
  server: Record<string, unknown> | null;
  detected_at: number;
  error?: string | null;
}

interface CachedBlob<T> {
  key: string;
  value: T;
  updated_at: number;
}

interface LegacyPendingSale {
  id: string;
  payload: Record<string, unknown>;
  created_at: number;
  attempts: number;
  last_error?: string;
}

interface LegacyPendingCustomer {
  id: string;
  data: { name: string; phone: string | null; credit_limit: number };
  created_at: number;
  attempts: number;
  last_error?: string;
}

interface SapienDB extends DBSchema {
  cache: { key: string; value: CachedBlob<unknown> };
  records: {
    key: string;
    value: LocalRecord;
    indexes: { by_table: string; by_local_updated: number };
  };
  outbox: {
    key: string;
    value: OutboxOp;
    indexes: { by_created: number; by_status: string; by_user: string; by_target: string };
  };
  meta: { key: string; value: { k: string; v: unknown } };
  conflicts: { key: string; value: ConflictRow };
  pending_sales: { key: string; value: LegacyPendingSale; indexes: { "by-created": number } };
  pending_customers: { key: string; value: LegacyPendingCustomer; indexes: { "by-created": number } };
}

const DB_NAME = "sapien-offline";
const DB_VERSION = 3;

let dbPromise: Promise<IDBPDatabase<SapienDB>> | null = null;
const ANON_OWNER = "__anon__";
let activeOwner = ANON_OWNER;

export function getActiveOwner(): string {
  return activeOwner;
}

/**
 * Scope the local mirror to one account. Rows cached under another account are
 * invisible until that account signs in again; their outbox entries are never
 * submitted by a different account.
 */
export async function setActiveOwner(userId: string | null): Promise<void> {
  const next = userId || ANON_OWNER;
  if (activeOwner === next) return;
  activeOwner = next;
  if (userId) await adoptUnownedRecords(next);
}

/** Claim rows written before per-account scoping existed. */
async function adoptUnownedRecords(owner: string): Promise<void> {
  try {
    const d = await db();
    const rows = (await d.getAll("records")) as LocalRecord[];
    const adopted = rows.filter(
      (row) => !row.owner || row.owner === "legacy" || row.owner === ANON_OWNER,
    );
    if (adopted.length === 0) return;

    const tx = d.transaction("records", "readwrite");
    const store = tx.objectStore("records");
    for (const row of adopted) {
      const nextKey = recordStorageKey(row.table, row.id, owner);
      await store.delete(row.key);
      await store.put({ ...row, owner, key: nextKey });
    }
    await tx.done;
  } catch {
    /* adoption is best effort; a fresh bootstrap refills the mirror */
  }
}

export function recordStorageKey(table: string, id: string, owner = activeOwner): string {
  return `${owner}|${table}:${id}`;
}

export function isOfflineDbAvailable(): boolean {
  return typeof window !== "undefined" && typeof indexedDB !== "undefined";
}

export function openOfflineDb(): Promise<IDBPDatabase<SapienDB>> {
  if (!isOfflineDbAvailable()) throw new Error("offline-db is client-only");
  if (!dbPromise) {
    dbPromise = openDB<SapienDB>(DB_NAME, DB_VERSION, {
      upgrade(db, oldVersion) {
        if (!db.objectStoreNames.contains("cache")) {
          db.createObjectStore("cache", { keyPath: "key" });
        }
        if (oldVersion < 2) {
          if (!db.objectStoreNames.contains("pending_sales")) {
            const store = db.createObjectStore("pending_sales", { keyPath: "id" });
            store.createIndex("by-created", "created_at");
          }
          if (!db.objectStoreNames.contains("pending_customers")) {
            const store = db.createObjectStore("pending_customers", { keyPath: "id" });
            store.createIndex("by-created", "created_at");
          }
        }
        if (!db.objectStoreNames.contains("records")) {
          const records = db.createObjectStore("records", { keyPath: "key" });
          records.createIndex("by_table", "table");
          records.createIndex("by_local_updated", "local_updated_at");
        }
        if (!db.objectStoreNames.contains("outbox")) {
          const outbox = db.createObjectStore("outbox", { keyPath: "op_id" });
          outbox.createIndex("by_created", "created_at");
          outbox.createIndex("by_status", "status");
          outbox.createIndex("by_user", "user_id");
          outbox.createIndex("by_target", "target");
        }
        if (!db.objectStoreNames.contains("meta")) {
          db.createObjectStore("meta", { keyPath: "k" });
        }
        if (!db.objectStoreNames.contains("conflicts")) {
          db.createObjectStore("conflicts", { keyPath: "op_id" });
        }
      },
      blocking() {
        // Another tab upgraded the schema: drop the cached handle so the next
        // call reconnects to the new version.
        dbPromise = null;
      },
      terminated() {
        dbPromise = null;
      },
    });
  }
  return dbPromise;
}

async function db() {
  return openOfflineDb();
}

// ---------------------------------------------------------------- cache

function cacheStorageKey(key: string): string {
  return `${activeOwner}|${key}`;
}

export async function cacheSet<T>(key: string, value: T): Promise<void> {
  try {
    const d = await db();
    await d.put("cache", { key: cacheStorageKey(key), value, updated_at: Date.now() });
  } catch (err) {
    console.warn("[offline] cache set failed", key, err);
  }
}

export async function cacheGet<T>(key: string): Promise<T | null> {
  try {
    const d = await db();
    const row = await d.get("cache", cacheStorageKey(key));
    return (row?.value as T) ?? null;
  } catch {
    return null;
  }
}

export async function cacheGetWithMeta<T>(
  key: string,
): Promise<{ value: T; updated_at: number } | null> {
  try {
    const d = await db();
    const row = await d.get("cache", cacheStorageKey(key));
    if (!row) return null;
    return { value: row.value as T, updated_at: row.updated_at };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------- meta

export async function metaGet<T>(k: string): Promise<T | null> {
  try {
    const d = await db();
    const row = await d.get("meta", k);
    return (row?.v as T) ?? null;
  } catch {
    return null;
  }
}

export async function metaSet<T>(k: string, v: T): Promise<void> {
  const d = await db();
  await d.put("meta", { k, v });
}

export async function metaDelete(k: string): Promise<void> {
  const d = await db();
  await d.delete("meta", k);
}

// ---------------------------------------------------------------- records

export function recordKey(table: string, id: string): string {
  return `${table}:${id}`;
}

const WRITE_BATCH = 400;

async function writeRecords(rows: LocalRecord[], replaceTable?: string) {
  if (rows.length === 0 && !replaceTable) return;
  const d = await db();
  const tx = d.transaction("records", "readwrite");
  const store = tx.objectStore("records");

  if (replaceTable) {
    let cursor = await store.index("by_table").openCursor(replaceTable);
    while (cursor) {
      if ((cursor.value as LocalRecord).owner === activeOwner) await cursor.delete();
      cursor = await cursor.continue();
    }
  }

  for (let i = 0; i < rows.length; i += WRITE_BATCH) {
    await Promise.all(rows.slice(i, i + WRITE_BATCH).map((row) => store.put(row)));
  }

  await tx.done;
}

export { writeRecords };

export function toLocalRecord(
  table: string,
  id: string,
  data: Record<string, unknown>,
  sync_state: SyncState = "synced",
): LocalRecord {
  const updated = typeof data.updated_at === "string" ? data.updated_at : null;
  return {
    key: recordStorageKey(table, id),
    table,
    id,
    owner: activeOwner,
    data,
    server_updated_at: updated,
    local_updated_at: Date.now(),
    deleted: 0,
    sync_state,
  };
}

export async function putRecord(
  table: string,
  id: string,
  data: Record<string, unknown>,
  sync_state: SyncState = "synced",
): Promise<void> {
  const d = await db();
  await d.put("records", toLocalRecord(table, id, data, sync_state));
}

export async function getRecord<T = Record<string, unknown>>(
  table: string,
  id: string,
): Promise<T | null> {
  try {
    const d = await db();
    const row = await d.get("records", recordStorageKey(table, id));
    if (!row || row.deleted) return null;
    return row.data as T;
  } catch {
    return null;
  }
}

export async function getRecordMeta(table: string, id: string): Promise<LocalRecord | null> {
  try {
    const d = await db();
    return (await d.get("records", recordStorageKey(table, id))) ?? null;
  } catch {
    return null;
  }
}

export async function listRecords<T = Record<string, unknown>>(table: string): Promise<T[]> {
  try {
    const d = await db();
    const rows = await d.getAllFromIndex("records", "by_table", table);
    return rows
      .filter((r) => r.owner === activeOwner && !r.deleted)
      .map((r) => r.data as T);
  } catch {
    return [];
  }
}

export async function listRecordRows(table: string): Promise<LocalRecord[]> {
  try {
    const d = await db();
    const rows = await d.getAllFromIndex("records", "by_table", table);
    return rows.filter((r) => r.owner === activeOwner);
  } catch {
    return [];
  }
}

/**
 * Server rows plus local records that have not been acknowledged yet, so
 * optimistic edits never vanish when a network refresh lands first.
 */
export async function mergePendingRecords<T extends Record<string, unknown>>(
  table: string,
  rows: T[],
): Promise<T[]> {
  const locals = await listRecordRows(table);
  const seen = new Set(rows.map((r) => String(r.id)));
  const pending = locals
    .filter((r) => !r.deleted && r.sync_state !== "synced" && !seen.has(r.id))
    .map((r) => r.data as T);
  return pending.length ? [...rows, ...pending] : rows;
}

/** Replace a table snapshot from the server, preserving local pending edits. */
export async function replaceTableSnapshot(table: string, rows: Array<Record<string, unknown>>) {
  const pendingTargets = await pendingTargetSet();
  const keep: LocalRecord[] = [];
  const fresh: LocalRecord[] = [];

  for (const row of rows) {
    const id = String(row.id ?? "");
    if (!id) continue;
    if (pendingTargets.has(`${table}:${id}`)) continue;
    fresh.push(toLocalRecord(table, id, row, "synced"));
  }

  const d = await db();
  const tx = d.transaction("records", "readwrite");
  const store = tx.objectStore("records");
  let cursor = await store.index("by_table").openCursor(table);
  while (cursor) {
    const value = cursor.value as LocalRecord;
    if (value.owner !== activeOwner) {
      cursor = await cursor.continue();
      continue;
    }
    if (pendingTargets.has(`${table}:${value.id}`)) keep.push(value);
    else await cursor.delete();
    cursor = await cursor.continue();
  }
  for (const row of [...fresh, ...keep]) await store.put(row);
  await tx.done;
}

async function pendingTargetSet(): Promise<Set<string>> {
  const ops = await listOutbox(activeOwner === ANON_OWNER ? undefined : activeOwner);
  const set = new Set<string>();
  for (const op of ops) {
    if (op.target) set.add(op.target);
  }
  return set;
}

export interface PullChange {
  seq: number;
  table: string;
  action: string;
  id: string;
  data: Record<string, unknown> | null;
}

/** Apply pulled server changes without clobbering local pending edits. */
export async function applyPullChanges(changes: PullChange[]): Promise<number> {
  if (changes.length === 0) return 0;
  const d = await db();
  const pendingTargets = await pendingTargetSet();
  const tx = d.transaction("records", "readwrite");
  const store = tx.objectStore("records");
  let applied = 0;

  for (const change of changes) {
    const k = recordStorageKey(change.table, change.id);
    if (pendingTargets.has(`${change.table}:${change.id}`)) continue;

    if (change.action === "delete") {
      const existing = await store.get(k);
      if (existing) {
        await store.put({ ...existing, deleted: 1, data: {}, local_updated_at: Date.now(), sync_state: "synced" });
      } else {
        await store.put({
          key: k,
          table: change.table,
          id: change.id,
          owner: activeOwner,
          data: {},
          server_updated_at: null,
          local_updated_at: Date.now(),
          deleted: 1,
          sync_state: "synced",
        });
      }
      applied++;
      continue;
    }

    if (!change.data) continue;
    const existing = await store.get(k);
    await store.put({
      key: k,
      table: change.table,
      id: change.id,
      owner: activeOwner,
      data: change.data,
      server_updated_at: typeof change.data.updated_at === "string" ? change.data.updated_at : null,
      local_updated_at: Date.now(),
      deleted: 0,
      sync_state: "synced",
    });
    void existing;
    applied++;
  }

  await tx.done;
  return applied;
}

export async function markRecordSynced(table: string, id: string, data?: Record<string, unknown>) {
  const d = await db();
  const k = recordStorageKey(table, id);
  const existing = await d.get("records", k);
  if (!existing) {
    if (data) await d.put("records", toLocalRecord(table, id, data, "synced"));
    return;
  }
  await d.put("records", {
    ...existing,
    data: data ?? existing.data,
    server_updated_at:
      (data && typeof data.updated_at === "string" ? data.updated_at : null) ?? existing.server_updated_at,
    deleted: 0,
    sync_state: "synced",
    local_updated_at: Date.now(),
  });
}

export async function markRecordDeleted(table: string, id: string) {
  const d = await db();
  const k = recordStorageKey(table, id);
  const existing = await d.get("records", k);
  if (!existing) return;
  await d.put("records", { ...existing, deleted: 1, data: {}, sync_state: "synced", local_updated_at: Date.now() });
}

// ---------------------------------------------------------------- outbox

export async function enqueueOp(
  op: Omit<OutboxOp, "created_at" | "attempts" | "status"> & { created_at?: number },
): Promise<OutboxOp> {
  const d = await db();
  // Keep queue order deterministic: dependent ops (create then status) must
  // push in the order the user performed them, even within one millisecond.
  let createdAt = op.created_at ?? Date.now();
  if (op.created_at == null) {
    try {
      // Keep queue order deterministic: dependent ops (create then status)
      // must push in the order the user performed them, even within one ms.
      const existing = await d.getAllFromIndex("outbox", "by_user", op.user_id);
      const newest = existing.reduce((max, row) => Math.max(max, row.created_at), 0);
      if (newest >= createdAt) createdAt = newest + 1;
    } catch {
      /* index unavailable — fall back to the wall clock */
    }
  }
  const row: OutboxOp = {
    op_id: op.op_id,
    user_id: op.user_id,
    type: op.type,
    target: op.target ?? null,
    payload: op.payload,
    created_at: createdAt,
    attempts: 0,
    status: "pending",
  };
  await d.put("outbox", row);
  return row;
}

export async function listOutbox(userId?: string): Promise<OutboxOp[]> {
  try {
    const d = await db();
    const rows = userId
      ? await d.getAllFromIndex("outbox", "by_user", userId)
      : await d.getAll("outbox");
    return rows.sort((a, b) => a.created_at - b.created_at);
  } catch {
    return [];
  }
}

export async function updateOutbox(op: OutboxOp): Promise<void> {
  const d = await db();
  await d.put("outbox", op);
}

export async function removeOutbox(opId: string): Promise<void> {
  const d = await db();
  await d.delete("outbox", opId);
}

export async function outboxCounts(userId: string): Promise<{ pending: number; failed: number; conflicts: number }> {
  try {
    const ops = await listOutbox(userId);
    let pending = 0;
    let failed = 0;
    for (const op of ops) {
      if (op.status === "failed") failed++;
      else if (op.status === "conflict") continue;
      else pending++;
    }
    const conflicts = (await listConflicts(userId)).length;
    return { pending, failed, conflicts };
  } catch {
    return { pending: 0, failed: 0, conflicts: 0 };
  }
}

/** Reset ops stuck in `sending` after an interrupted sync. */
export async function recoverInterruptedOps(): Promise<void> {
  const d = await db();
  const ops = await d.getAllFromIndex("outbox", "by_status", "sending");
  for (const op of ops) {
    await d.put("outbox", { ...op, status: "pending" });
  }
}

// ---------------------------------------------------------------- conflicts

export async function addConflict(row: ConflictRow): Promise<void> {
  const d = await db();
  await d.put("conflicts", row);
}

export async function listConflicts(userId?: string): Promise<ConflictRow[]> {
  try {
    const d = await db();
    const rows = await d.getAll("conflicts");
    return rows
      .filter((r) => !userId || r.user_id === userId)
      .sort((a, b) => a.detected_at - b.detected_at);
  } catch {
    return [];
  }
}

export async function getConflict(opId: string): Promise<ConflictRow | null> {
  try {
    const d = await db();
    return (await d.get("conflicts", opId)) ?? null;
  } catch {
    return null;
  }
}

export async function removeConflict(opId: string): Promise<void> {
  const d = await db();
  await d.delete("conflicts", opId);
}

// ---------------------------------------------------------------- legacy migration

/**
 * Move v2 pending queues into the durable outbox. Offline-created customers
 * get a real UUID (the server accepts client ids), and matching queued sales
 * are rewritten to reference it.
 */
export async function migrateLegacyQueues(): Promise<number> {
  if (!isOfflineDbAvailable()) return 0;
  const d = await db();
  if (await metaGet<boolean>("legacy_migrated_v3")) return 0;

  const customers = await d.getAllFromIndex("pending_customers", "by-created");
  const sales = await d.getAllFromIndex("pending_sales", "by-created");
  const idMap = new Map<string, string>();
  let migrated = 0;

  const userId = (await metaGet<string>("active_user")) ?? "legacy";

  for (const row of customers) {
    const newId = uuid();
    idMap.set(row.id, newId);
    await d.put("outbox", {
      op_id: uuid(),
      user_id: userId,
      type: "customer.create",
      target: `customers:${newId}`,
      payload: {
        id: newId,
        name: row.data.name,
        phone: row.data.phone,
        credit_limit: row.data.credit_limit ?? 0,
        is_active: true,
      },
      created_at: row.created_at,
      attempts: 0,
      status: "pending",
    });
    migrated++;
  }

  for (const row of sales) {
    const payload = { ...row.payload };
    const custId = payload._customer_id;
    if (typeof custId === "string" && idMap.has(custId)) {
      payload._customer_id = idMap.get(custId);
    }
    await d.put("outbox", {
      op_id: uuid(),
      user_id: userId,
      type: "sale.create",
      target: null,
      payload,
      created_at: row.created_at,
      attempts: 0,
      status: "pending",
    });
    migrated++;
  }

  const tx = d.transaction(["pending_customers", "pending_sales"], "readwrite");
  await tx.objectStore("pending_customers").clear();
  await tx.objectStore("pending_sales").clear();
  await tx.done;

  await metaSet("legacy_migrated_v3", true);
  return migrated;
}

/** Legacy helper kept so old call sites still compile during migration. */
export async function pendingSalesCount(): Promise<number> {
  try {
    const d = await db();
    return (await d.count("outbox"));
  } catch {
    return 0;
  }
}

/** Append an offline-created customer into the cached customers_min list. */
export async function appendCachedCustomer(row: {
  id: string;
  name: string;
  phone?: string | null;
  current_balance?: number;
  credit_limit?: number;
}): Promise<void> {
  const key = "customers_min";
  const existing = (await cacheGet<Array<Record<string, unknown>>>(key)) ?? [];
  const next = [
    ...existing.filter((r) => r.id !== row.id),
    {
      id: row.id,
      name: row.name,
      phone: row.phone ?? null,
      current_balance: row.current_balance ?? 0,
      credit_limit: row.credit_limit ?? 0,
    },
  ];
  await cacheSet(key, next);
}

/** Best-effort persistent storage so the browser does not evict unsynced work. */
export async function requestPersistentStorage(): Promise<boolean> {
  try {
    if (navigator.storage?.persist) {
      if (await navigator.storage.persisted()) return true;
      return await navigator.storage.persist();
    }
  } catch {
    /* ignore */
  }
  return false;
}
