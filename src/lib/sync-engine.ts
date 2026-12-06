import { API_BASE, API_ORIGIN, getStoredSession, refreshAuthSession } from "@/integrations/api/client";
import { uuid } from "@/lib/uuid";
import {
  addConflict,
  applyPullChanges,
  enqueueOp,
  getConflict,
  getRecordMeta,
  listConflicts,
  listOutbox,
  listRecords,
  markRecordDeleted,
  markRecordSynced,
  metaDelete,
  metaGet,
  metaSet,
  migrateLegacyQueues,
  openOfflineDb,
  outboxCounts,
  putRecord,
  recoverInterruptedOps,
  removeConflict,
  removeOutbox,
  replaceTableSnapshot,
  requestPersistentStorage,
  setActiveOwner,
  updateOutbox,
  type ConflictRow,
  type OutboxOp,
} from "@/lib/offline-db";

export type SyncPhase = "offline" | "idle" | "syncing" | "error";

/**
 * Health of the configured API endpoint, distinct from device connectivity.
 * - ok: health endpoint answered successfully
 * - auth_required: endpoint answered 401/403 (reachable, session problem)
 * - unhealthy: endpoint answered 5xx or an unexpected status
 * - unreachable: no HTTP response at all (DNS/TCP/timeout) — local POS still works
 * - unknown: no check has completed yet
 */
export type BackendHealth = "unknown" | "ok" | "auth_required" | "unhealthy" | "unreachable";

/**
 * Whether remote-only operations (staff creation, server RPCs, sync push)
 * can realistically succeed right now. Requires ALL of:
 * - device online (navigator.onLine mirror in the engine)
 * - the API answered the health probe at least once (`reachable`)
 * - the health probe succeeded (`health === "ok"`) — a 5xx "unhealthy" or a
 *   401/403 "auth_required" backend cannot serve these operations
 * - no expired session (`authExpired`)
 *
 * This is deliberately stricter than navigator.onLine: the device can have
 * full internet while the API host is down (production incident 2026-12-05).
 */
export function remoteApiReady(s: EngineStatus): boolean {
  return s.online && s.reachable && s.health === "ok" && !s.authExpired;
}

/** Lifecycle of the one-time real-data bootstrap for the signed-in user. */
export type InitialSyncState = "pending" | "in_progress" | "complete" | "failed";

export interface EngineStatus {
  phase: SyncPhase;
  online: boolean;
  reachable: boolean;
  authExpired: boolean;
  userId: string | null;
  pending: number;
  failed: number;
  conflicts: number;
  lastSyncedAt: number | null;
  lastError: string | null;
  health: BackendHealth;
  lastCheckAt: number | null;
  initialSync: InitialSyncState;
  initialSyncError: string | null;
}

interface ApiResponse {
  status: number;
  data: any;
  network: boolean;
  message?: string;
  code?: string;
}

const BOOTSTRAP_TABLES = [
  "product_categories",
  "products",
  "product_stock",
  "customers",
  "branches",
  "stores",
  "suppliers",
  "vehicles",
  "profiles",
  "user_roles",
  "sales",
  "sale_items",
  "payments",
  "credit_payments",
  "invoices",
  "stock_movements",
  "purchase_orders",
  "purchase_order_items",
  "purchases",
  "purchase_items",
  "purchase_payments",
  "transfers",
  "transfer_items",
  "deliveries",
  "trips",
];

const PUSH_BATCH = 20;
const PULL_PAGE = 500;
const MAX_PULL_PAGES = 20;
const PERIODIC_MS = 20_000;

function backoffMs(attempts: number): number {
  return Math.min(5_000 * 2 ** Math.max(attempts - 1, 0), 5 * 60_000);
}

class SyncEngine {
  private status: EngineStatus = {
    phase: "idle",
    online: typeof navigator === "undefined" ? true : navigator.onLine,
    reachable: false,
    authExpired: false,
    userId: null,
    pending: 0,
    failed: 0,
    conflicts: 0,
    lastSyncedAt: null,
    lastError: null,
    health: "unknown",
    lastCheckAt: null,
    initialSync: "pending",
    initialSyncError: null,
  };

  private healthCache: { at: number; value: BackendHealth } | null = null;

  private listeners = new Set<() => void>();
  private started = false;
  private running = false;
  private userId: string | null = null;
  private interval: ReturnType<typeof setInterval> | null = null;
  private lastAttemptAt = 0;
  private invalidator: (() => void) | null = null;
  private channel: BroadcastChannel | null = null;
  private bootstrapping = false;

  getSnapshot = (): EngineStatus => this.status;

  subscribe = (cb: () => void): (() => void) => {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  };

  setInvalidator(fn: () => void) {
    this.invalidator = fn;
  }

  private patch(p: Partial<EngineStatus>) {
    this.status = { ...this.status, ...p };
    for (const cb of this.listeners) {
      try {
        cb();
      } catch {
        /* ignore */
      }
    }
  }

  async init() {
    if (this.started || typeof window === "undefined") return;
    this.started = true;

    void requestPersistentStorage();
    void recoverInterruptedOps();
    await migrateLegacyQueues().catch(() => 0);

    try {
      this.channel = new BroadcastChannel("sapien-sync");
      this.channel.onmessage = (event) => {
        if (event.data === "synced") {
          this.invalidator?.();
          void this.refreshCounts();
        } else if (event.data === "queue") {
          void this.syncNow();
        }
      };
    } catch {
      this.channel = null;
    }

    const onOnline = () => {
      this.patch({ online: true });
      void this.syncNow();
      // Desktop: the OS reporting connectivity is only a hint — kick the
      // remote bridge immediately; it confirms recovery against the actual
      // Laravel API before marking anything reachable.
      if (typeof window !== "undefined" && (window as { sapienDesktop?: unknown }).sapienDesktop) {
        const session = getStoredSession();
        void fetch(`${API_BASE}/desktop/sync-now`, {
          method: "POST",
          headers: {
            Accept: "application/json",
            ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}),
          },
        }).catch(() => undefined);
      }
    };
    const onOffline = () => {
      this.patch({ online: false, phase: "offline", reachable: false });
    };
    const wake = () => {
      if (Date.now() - this.lastAttemptAt < 4_000) return;
      void this.syncNow();
    };

    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    window.addEventListener("focus", wake);
    window.addEventListener("pageshow", wake);
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") wake();
    });

    this.interval = setInterval(() => {
      void this.tick();
    }, PERIODIC_MS);

    const session = getStoredSession();
    if (session) this.setUser(session.user.id);
  }

  setUser(userId: string | null) {
    this.healthCache = null;
    if (this.userId === userId) {
      void this.refreshCounts();
      return;
    }
    this.userId = userId;
    this.patch({
      userId,
      authExpired: false,
      pending: 0,
      failed: 0,
      conflicts: 0,
      initialSync: "pending",
      initialSyncError: null,
    });

    void (async () => {
      await setActiveOwner(userId);
      if (userId) {
        await metaSet("active_user", userId);
        await this.adoptOrphanOps(userId);
        const last = await metaGet<number>(`last_sync:${userId}`);
        const booted = await metaGet<boolean>(`bootstrap:${userId}`);
        this.patch({
          lastSyncedAt: last ?? null,
          // Only promote to "complete" here — never downgrade a state that
          // ensureBootstrap may already have resolved (failed/in_progress).
          ...(booted ? { initialSync: "complete" as const } : {}),
        });
        await this.refreshCounts();
        void this.syncNow();
      }
    })();
  }

  /** Operations created before login (legacy migration) join the first signed-in user. */
  private async adoptOrphanOps(userId: string) {
    try {
      const d = await openOfflineDb();
      const ops = await d.getAll("outbox");
      for (const op of ops) {
        if (!op.user_id || op.user_id === "legacy") {
          await d.put("outbox", { ...op, user_id: userId });
        }
      }
    } catch {
      /* ignore */
    }
  }

  private async refreshCounts() {
    if (!this.userId) {
      this.patch({ pending: 0, failed: 0, conflicts: 0 });
      return;
    }
    const counts = await outboxCounts(this.userId);
    this.patch(counts);
  }

  private async tick() {
    if (!this.userId || this.running) return;
    if (typeof navigator !== "undefined" && !navigator.onLine) return;
    const ops = await listOutbox(this.userId);
    const due = ops.some(
      (op) => op.status === "pending" && (op.next_attempt_at ?? 0) <= Date.now(),
    );
    const stale = Date.now() - (this.status.lastSyncedAt ?? 0) > 60_000;
    if (due || stale) void this.syncNow();
  }

  /** Tell other tabs / the UI that the queue changed. */
  notifyQueueChanged() {
    this.channel?.postMessage("queue");
    void this.refreshCounts();
  }

  private async api(path: string, init: RequestInit = {}, retried = false): Promise<ApiResponse> {
    const session = getStoredSession();
    const headers: Record<string, string> = {
      Accept: "application/json",
      ...(init.body ? { "Content-Type": "application/json" } : {}),
      ...(session ? { Authorization: `Bearer ${session.access_token}` } : {}),
      ...((init.headers as Record<string, string> | undefined) ?? {}),
    };

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 20_000);
    try {
      const res = await fetch(`${API_BASE}${path}`, { ...init, headers, signal: controller.signal });
      const text = await res.text();
      let body: any = null;
      if (text) {
        try {
          body = JSON.parse(text);
        } catch {
          body = null;
        }
      }

      // A 401 normally means the bearer token expired. Refresh once with the
      // existing token, then retry the same request before giving up.
      if (res.status === 401 && !retried) {
        const outcome = await refreshAuthSession();
        if (outcome === "ok") return this.api(path, init, true);
      }

      return {
        status: res.status,
        data: body?.data ?? null,
        network: false,
        message: typeof body?.message === "string" ? body.message : undefined,
        code: typeof body?.code === "string" ? body.code : undefined,
      };
    } catch (e) {
      return { status: 0, data: null, network: true, message: (e as Error).message };
    } finally {
      clearTimeout(timeout);
    }
  }

  /**
   * Bounded health probe against the API health endpoint. Any HTTP response is
   * classified — a 401/403 means reachable-but-unauthenticated, a 5xx means the
   * service is unhealthy, and only a transport failure means unreachable.
   * Results are cached briefly so rapid sync attempts cannot flap the status.
   */
  private async checkHealth(): Promise<BackendHealth> {
    if (this.healthCache && Date.now() - this.healthCache.at < 15_000) {
      return this.healthCache.value;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5_000);
    let value: BackendHealth;
    try {
      const res = await fetch(`${API_ORIGIN}/up`, {
        cache: "no-store",
        signal: controller.signal,
      });
      if (res.status === 401 || res.status === 403) value = "auth_required";
      else if (res.status >= 200 && res.status < 400) value = "ok";
      else value = "unhealthy";
    } catch {
      value = "unreachable";
    } finally {
      clearTimeout(timer);
    }
    this.healthCache = { at: Date.now(), value };
    return value;
  }

  async syncNow(opts: { manual?: boolean } = {}): Promise<void> {
    if (this.running) return;
    if (!this.userId) {
      await this.refreshCounts();
      return;
    }
    const session = getStoredSession();
    if (!session || session.user.id !== this.userId) {
      this.patch({ phase: "offline", reachable: false });
      return;
    }

    this.running = true;
    this.lastAttemptAt = Date.now();
    this.patch({ phase: "syncing", lastError: null });

    try {
      if (typeof navigator !== "undefined" && !navigator.onLine) {
        this.patch({ online: false, phase: "offline", reachable: false });
        return;
      }

      const health = await this.checkHealth();
      this.patch({
        reachable: health !== "unreachable",
        health,
        lastCheckAt: Date.now(),
      });
      if (health === "unreachable") {
        this.patch({
          phase: "offline",
          lastError: "Backend unreachable — this device keeps working locally",
        });
        return;
      }
      if (health === "auth_required") {
        this.markAuthExpired("Backend requires sign-in");
        return;
      }
      if (health === "unhealthy") {
        this.patch({ phase: "error", lastError: "Backend unhealthy — will retry" });
        return;
      }

      await this.ensureBootstrap(this.userId);
      if (this.status.authExpired) return;

      await this.pushAll(this.userId);
      if (this.status.authExpired) return;

      await this.pullAll(this.userId);
      if (this.status.authExpired) return;

      const now = Date.now();
      await metaSet(`last_sync:${this.userId}`, now);
      this.patch({ phase: "idle", lastSyncedAt: now, lastError: null });
      this.invalidator?.();
      this.channel?.postMessage("synced");
      if (opts.manual) this.channel?.postMessage("synced");
    } catch (e) {
      this.patch({ phase: "error", lastError: (e as Error).message });
    } finally {
      this.running = false;
      await this.refreshCounts().catch(() => undefined);
    }
  }

  private markAuthExpired(message = "Session expired — sign in again") {
    this.patch({ authExpired: true, phase: "error", lastError: message, health: "auth_required" });
  }

  private async ensureBootstrap(userId: string) {
    if (this.bootstrapping) return;
    if (await metaGet<boolean>(`bootstrap:${userId}`)) {
      if (this.status.initialSync !== "complete") this.patch({ initialSync: "complete" });
      return;
    }

    this.bootstrapping = true;
    this.patch({ initialSync: "in_progress", initialSyncError: null });
    try {
      const state = await this.api("/sync/state");
      if (state.status === 401) {
        this.markAuthExpired();
        return;
      }
      if (state.status !== 200 || !state.data) {
        this.patch({ initialSync: "failed", initialSyncError: `Sync state unavailable (${state.status})` });
        return;
      }

      const cursor = Number(state.data.cursor ?? 0);
      const plan: Array<{ table: string; extra?: Array<[string, string, string]> }> = [
        ...BOOTSTRAP_TABLES.map((t) => ({ table: t })),
        { table: "shifts", extra: [["eq", "cashier_id", userId], ["order", "", "opened_at.desc"], ["limit", "", "100"]] as Array<[string, string, string]> },
      ];

      // Resumable: each table is recorded as it completes, so an interrupted
      // bootstrap restarts at the first unfinished table instead of restarting
      // or — worse — being marked complete with missing data.
      const doneKey = `bootstrap_done:${userId}`;
      const done = new Set<string>((await metaGet<string[]>(doneKey)) ?? []);
      const failed: string[] = [];

      for (const { table, extra } of plan) {
        if (done.has(table)) continue;
        const ok = await this.bootstrapTable(userId, table, table, extra);
        if (this.status.authExpired) return;
        if (ok) {
          done.add(table);
          await metaSet(doneKey, [...done]);
        } else {
          failed.push(table);
        }
      }

      if (failed.length > 0) {
        this.patch({
          initialSync: "failed",
          initialSyncError: `Initial data sync incomplete — failed tables: ${failed.join(", ")}`,
        });
        return;
      }

      await metaSet(`cursor:${userId}`, cursor);
      await metaSet(`bootstrap:${userId}`, true);
      await metaDelete(doneKey);
      this.patch({ initialSync: "complete", initialSyncError: null });
    } finally {
      this.bootstrapping = false;
    }
  }

  /** Returns true only when every page of the table was fetched and stored. */
  private async bootstrapTable(
    userId: string,
    table: string,
    _resource: string,
    extra?: Array<[string, string, string]>,
  ): Promise<boolean> {
    if (extra) {
      // Filtered single-page bootstrap (e.g. own shifts).
      const params = new URLSearchParams();
      for (const [key, column, value] of extra) {
        if (key === "order" || key === "limit") params.set(key, value);
        else params.set(`${key}[${column}]`, value);
      }
      const res = await this.api(`/${table}?${params.toString()}`);
      if (res.status === 401) {
        this.markAuthExpired();
        return false;
      }
      if (res.status === 200 && Array.isArray(res.data)) {
        await replaceTableSnapshot(table, res.data as Array<Record<string, unknown>>);
        return true;
      }
      return false;
    }

    const rows: Array<Record<string, unknown>> = [];
    let offset = 0;
    const pageSize = 1000;
    let complete = true;

    for (let page = 0; page < 20; page++) {
      const params = new URLSearchParams();
      params.set("order", "id.asc");
      params.set("limit", String(pageSize));
      params.set("offset", String(offset));

      const res = await this.api(`/${table}?${params.toString()}`);
      if (res.status === 401) {
        this.markAuthExpired();
        return false;
      }
      if (res.status !== 200 || !Array.isArray(res.data)) {
        complete = false;
        break;
      }

      rows.push(...(res.data as Array<Record<string, unknown>>));
      if (res.data.length < pageSize) break;
      offset += pageSize;
    }

    // Only persist a snapshot when the whole table downloaded — a partial
    // page set must never be presented as a completed seed.
    if (complete) await replaceTableSnapshot(table, rows);
    return complete;
  }

  private async pushAll(userId: string) {
    for (let round = 0; round < 20; round++) {
      const all = await listOutbox(userId);
      const queue = all.filter(
        (op) =>
          op.status === "pending" &&
          (op.next_attempt_at ?? 0) <= Date.now(),
      );
      if (queue.length === 0) return;

      for (let i = 0; i < queue.length; i += PUSH_BATCH) {
        const batch = queue.slice(i, i + PUSH_BATCH);
        const ok = await this.pushBatch(batch);
        if (!ok) return;
        await this.refreshCounts();
      }
    }
  }

  /** Returns false when the caller should stop (auth expiry / network loss). */
  private async pushBatch(batch: OutboxOp[]): Promise<boolean> {
    for (const op of batch) {
      await updateOutbox({ ...op, status: "sending" });
    }

    const res = await this.api("/sync/push", {
      method: "POST",
      body: JSON.stringify({
        device_id: (await metaGet<string>("device_id")) ?? null,
        operations: batch.map((op) => ({
          op_id: op.op_id,
          type: op.type,
          payload: op.payload,
        })),
      }),
    });

    if (res.network) {
      for (const op of batch) await this.scheduleRetry(op, "Network unavailable");
      this.patch({ phase: "offline", reachable: false, lastError: "Network unavailable" });
      return false;
    }
    if (res.status === 401) {
      this.markAuthExpired();
      return false;
    }
    if (res.status !== 200 || !Array.isArray(res.data?.results)) {
      const message = res.message ?? `Sync push failed (${res.status})`;
      for (const op of batch) await this.scheduleRetry(op, message);
      this.patch({ phase: "error", lastError: message });
      return false;
    }

    const byId = new Map<string, any>();
    for (const result of res.data.results) byId.set(String(result.op_id), result);

    for (const op of batch) {
      const result = byId.get(op.op_id);
      if (!result) {
        await this.scheduleRetry(op, "Missing server acknowledgement");
        continue;
      }
      await this.applyResult(op, result);
    }

    return !this.status.authExpired;
  }

  private async scheduleRetry(op: OutboxOp, error: string) {
    const attempts = op.attempts + 1;
    await updateOutbox({
      ...op,
      status: "pending",
      attempts,
      last_error: error,
      next_attempt_at: Date.now() + backoffMs(attempts),
    });
  }

  private async applyResult(op: OutboxOp, result: any) {
    switch (result.status) {
      case "accepted":
      case "duplicate": {
        await removeOutbox(op.op_id);
        const record = result.result as Record<string, unknown> | null;
        if (op.type === "customer.create" || op.type === "customer.update") {
          await markRecordSynced("customers", String(op.payload.id), record ?? undefined);
        } else if (op.type === "customer.delete") {
          await markRecordDeleted("customers", String(op.payload.id));
        } else if (op.type === "shift.open" || op.type === "shift.close") {
          await markRecordSynced("shifts", String(op.payload.id), record ?? undefined);
        } else if (op.type === "product.create" || op.type === "product.update") {
          await markRecordSynced("products", String(op.payload.id), record ?? undefined);
        } else if (op.type === "profile.update") {
          await markRecordSynced("profiles", String(op.payload.id), record ?? undefined);
        } else if (op.type === "stock_movement.create") {
          await markRecordSynced("stock_movements", String(op.payload.id), record ?? undefined);
        } else if (op.type === "stock_count.create") {
          // The server returns only the applied delta; keep the full local
          // movement row and just clear its pending state.
          await markRecordSynced("stock_movements", String(op.payload.id));
        } else if (op.type === "credit_payment.create") {
          // The server acknowledges with the payment id only; the local row
          // already carries the method, amount and reference.
          await markRecordSynced("credit_payments", String(op.payload.id));
        } else if (op.type === "supplier.create" || op.type === "supplier.update") {
          await markRecordSynced("suppliers", String(op.payload.id), record ?? undefined);
        } else if (op.type === "store.create") {
          await markRecordSynced("stores", String(op.payload.id), record ?? undefined);
        } else if (op.type === "purchase_order.create") {
          await markRecordSynced("purchase_orders", String(op.payload.id), record ?? undefined);
          await this.markChildItemsSynced("purchase_order_items", record);
        } else if (op.type === "transfer.create") {
          await markRecordSynced("transfers", String(op.payload.id), record ?? undefined);
          await this.markChildItemsSynced("transfer_items", record);
        } else if (op.type === "delivery.create" || op.type === "delivery.status") {
          await markRecordSynced("deliveries", String(op.payload.id), record ?? undefined);
        } else if (op.type === "trip.create" || op.type === "trip.close") {
          await markRecordSynced("trips", String(op.payload.id), record ?? undefined);
        }
        break;
      }
      case "rejected": {
        await updateOutbox({
          ...op,
          status: "failed",
          attempts: op.attempts + 1,
          last_error: result.error ?? result.code ?? "Rejected by server",
        });
        if (op.target) {
          const [table, id] = op.target.split(":");
          await this.markTargetFailed(table, id);
        }
        await this.markChildItemsFailed(op);
        if (op.type === "customer.create") {
          await this.failDependentOps(op);
        }
        break;
      }
      case "conflict": {
        const serverRecord = (result.server ?? null) as Record<string, unknown> | null;
        const row: ConflictRow = {
          op_id: op.op_id,
          user_id: op.user_id,
          type: op.type,
          target: op.target,
          payload: op.payload,
          server: serverRecord,
          detected_at: Date.now(),
          error: result.error ?? result.code ?? null,
        };
        await addConflict(row);
        await updateOutbox({
          ...op,
          status: "conflict",
          last_error: result.code === "INSUFFICIENT_STOCK" ? "Stock changed on another device" : "Version conflict",
        });
        if (op.target) {
          const [table, id] = op.target.split(":");
          await this.markTargetFailed(table, id, "conflict");
        }
        await this.markChildItemsFailed(op, "conflict");
        break;
      }
      case "retryable":
        await this.scheduleRetry(op, result.error ?? result.code ?? "Server busy");
        break;
      default:
        await this.scheduleRetry(op, `Unknown status [${String(result.status)}]`);
    }
  }

  private async markTargetFailed(table: string, id: string, state: "failed" | "conflict" = "failed") {
    const row = await getRecordMeta(table, id);
    if (!row || row.deleted) return;
    await putRecord(table, id, row.data, state);
  }

  /** Child lines of a queued document share the parent's sync outcome. */
  private async markChildItemsSynced(table: string, parent: Record<string, unknown> | null) {
    const parentId = parent ? String((parent as any).id ?? "") : "";
    if (!parentId) return;
    const field = table === "purchase_order_items" ? "purchase_order_id" : "transfer_id";
    const rows = await listRecords<Record<string, unknown>>(table);
    for (const row of rows) {
      if (String(row[field] ?? "") !== parentId) continue;
      await markRecordSynced(table, String(row.id ?? ""));
    }
  }

  private async markChildItemsFailed(op: OutboxOp, state: "failed" | "conflict" = "failed") {
    const table =
      op.type === "purchase_order.create"
        ? "purchase_order_items"
        : op.type === "transfer.create"
          ? "transfer_items"
          : null;
    if (!table) return;
    const parentId = String(op.payload.id ?? "");
    const field = table === "purchase_order_items" ? "purchase_order_id" : "transfer_id";
    const rows = await listRecords<Record<string, unknown>>(table);
    for (const row of rows) {
      if (String(row[field] ?? "") !== parentId) continue;
      await this.markTargetFailed(table, String(row.id ?? ""), state);
    }
  }

  /** A rejected customer blocks queued sales that reference it. */
  private async failDependentOps(customerOp: OutboxOp) {
    const customerId = String(customerOp.payload.id ?? "");
    if (!customerId) return;
    const ops = await listOutbox(customerOp.user_id);
    for (const op of ops) {
      if (op.status !== "pending") continue;
      if (op.type === "sale.create" && op.payload._customer_id === customerId) {
        await updateOutbox({
          ...op,
          status: "failed",
          last_error: "Depends on a customer that failed to sync",
        });
      }
    }
  }

  private async pullAll(userId: string) {
    let cursor = await metaGet<number>(`cursor:${userId}`);
    if (cursor == null) return;

    for (let page = 0; page < MAX_PULL_PAGES; page++) {
      const res = await this.api(`/sync/pull?cursor=${cursor}&limit=${PULL_PAGE}`);

      if (res.network) {
        this.patch({ phase: "offline", reachable: false, lastError: "Network unavailable" });
        return;
      }
      if (res.status === 401) {
        this.markAuthExpired();
        return;
      }
      if (res.status === 409) {
        await this.fullRefresh(userId);
        return;
      }
      if (res.status !== 200 || !res.data) {
        throw new Error(res.message ?? `Pull failed (${res.status})`);
      }

      const changes = Array.isArray(res.data.changes) ? res.data.changes : [];
      await applyPullChanges(changes);

      const next: number = Number(res.data.cursor ?? cursor);
      if (next !== cursor) {
        cursor = next;
        await metaSet(`cursor:${userId}`, cursor);
      }

      if (!res.data.has_more) return;
    }
  }

  private async fullRefresh(userId: string) {
    await metaDelete(`bootstrap:${userId}`);
    await metaDelete(`cursor:${userId}`);
    await this.ensureBootstrap(userId);
  }
}

export const syncEngine = new SyncEngine();

// ---------------------------------------------------------------- UI helpers

export async function retryOperation(opId: string, userId: string) {
  const ops = await listOutbox(userId);
  const op = ops.find((o) => o.op_id === opId);
  if (!op) return;
  await updateOutbox({ ...op, status: "pending", attempts: 0, next_attempt_at: 0, last_error: undefined });
  syncEngine.notifyQueueChanged();
  void syncEngine.syncNow({ manual: true });
}

export async function discardOperation(opId: string, userId: string) {
  const ops = await listOutbox(userId);
  const op = ops.find((o) => o.op_id === opId);
  if (op?.type === "customer.create") {
    await markRecordDeleted("customers", String(op.payload.id));
  }
  await removeOutbox(opId);
  await removeConflict(opId);
  syncEngine.notifyQueueChanged();
}

export async function resolveConflictKeepLocal(opId: string) {
  const conflict = await getConflict(opId);
  if (!conflict) return;
  const server = conflict.server ?? {};
  const base =
    typeof server.updated_at === "string" ? server.updated_at : undefined;
  if (conflict.target) {
    const [table, id] = conflict.target.split(":");
    if (table && id) {
      const { _base_updated_at: _drop, ...data } = conflict.payload;
      void _drop;
      await putRecord(table, id, { ...data, ...(base ? { updated_at: base } : {}) }, "pending");
    }
  }
  const ops = await listOutbox(conflict.user_id);
  const op = ops.find((o) => o.op_id === opId);
  if (op) {
    await updateOutbox({
      ...op,
      status: "pending",
      attempts: 0,
      next_attempt_at: 0,
      last_error: undefined,
      payload: base ? { ...op.payload, _base_updated_at: base } : op.payload,
    });
  }
  await removeConflict(opId);
  syncEngine.notifyQueueChanged();
  void syncEngine.syncNow({ manual: true });
}

export async function resolveConflictUseServer(opId: string) {
  const conflict = await getConflict(opId);
  if (!conflict) return;
  if (conflict.server && conflict.target) {
    const [table, id] = conflict.target.split(":");
    if (table && id) await putRecord(table, id, conflict.server, "synced");
  }
  await removeOutbox(opId);
  await removeConflict(opId);
  syncEngine.notifyQueueChanged();
}

export async function pendingConflicts(userId: string): Promise<ConflictRow[]> {
  return listConflicts(userId);
}

/**
 * A sale rejected for insufficient stock is preserved. Retrying re-sends the
 * exact original sale (same op_id, items, prices, discounts, payments) against
 * fresh authoritative stock; the server claim table still guarantees that an
 * accepted retry can never debit stock or create a payment twice.
 */
export async function resolveSaleConflictRetry(opId: string) {
  const conflict = await getConflict(opId);
  if (!conflict) return;
  const ops = await listOutbox(conflict.user_id);
  const op = ops.find((o) => o.op_id === opId);
  if (!op) return;
  await updateOutbox({ ...op, status: "pending", attempts: 0, next_attempt_at: 0, last_error: undefined });
  await removeConflict(opId);
  syncEngine.notifyQueueChanged();
  void syncEngine.syncNow({ manual: true });
}

/**
 * Voiding means the sale is not sent, but the original sale and payment data
 * stay visible in the failed queue for authorized review. No refund or
 * financial adjustment is created automatically.
 */
export async function resolveSaleConflictVoid(opId: string) {
  const conflict = await getConflict(opId);
  if (!conflict) return;
  const ops = await listOutbox(conflict.user_id);
  const op = ops.find((o) => o.op_id === opId);
  if (op) {
    await updateOutbox({
      ...op,
      status: "failed",
      last_error: "Voided after stock conflict — no server sale or payment was created",
    });
  }
  await removeConflict(opId);
  syncEngine.notifyQueueChanged();
}

/** Bulk insert helper used by legacy screens that still write directly. */
export async function enqueueRawOperation(
  userId: string,
  type: string,
  payload: Record<string, unknown>,
  target: string | null = null,
  opId = uuid(),
): Promise<string> {
  await enqueueOp({ op_id: opId, user_id: userId, type, payload, target });
  syncEngine.notifyQueueChanged();
  return opId;
}
