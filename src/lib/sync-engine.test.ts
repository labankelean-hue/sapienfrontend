import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  enqueueOp,
  getRecord,
  getRecordMeta,
  listConflicts,
  listOutbox,
  metaSet,
  openOfflineDb,
  outboxCounts,
  putRecord,
  setActiveOwner,
  updateOutbox,
} from "@/lib/offline-db";
import {
  remoteApiReady,
  resolveConflictKeepLocal,
  syncEngine,
  type EngineStatus,
} from "@/lib/sync-engine";
import {
  createDeliveryLocal,
  openTripLocal,
  updateDeliveryStatusLocal,
} from "@/lib/offline-actions";

const SESSION_KEY = "sapien.api.session";

async function wipe() {
  const d = await openOfflineDb();
  for (const name of ["cache", "records", "outbox", "meta", "conflicts"]) {
    const tx = d.transaction(name as never, "readwrite");
    await tx.store.clear();
    await tx.done;
  }
  localStorage.clear();
  await setActiveOwner(null);
}

function signIn(userId: string) {
  localStorage.setItem(
    SESSION_KEY,
    JSON.stringify({
      access_token: `token-${userId}`,
      token_type: "Bearer",
      expires_at: new Date(Date.now() + 3_600_000).toISOString(),
      user: { id: userId, email: `${userId}@sapien.local` },
    }),
  );
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

interface MockOptions {
  stateStatus?: number;
  push?: (op: { op_id: string; type: string; payload: any }) => Record<string, unknown>;
  changes?: unknown[];
}

function mockApi(opts: MockOptions = {}) {
  const calls: string[] = [];
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    calls.push(`${init?.method ?? "GET"} ${url.pathname}${url.search}`);
    const path = url.pathname;

    if (path === "/up") return new Response("ok", { status: 200 });
    if (path.endsWith("/sync/state")) {
      if ((opts.stateStatus ?? 200) !== 200) return json({ message: "Unauthenticated" }, opts.stateStatus);
      return json({ data: { cursor: 42 } });
    }
    if (path.endsWith("/sync/pull")) {
      return json({
        data: { cursor: 42, has_more: false, changes: opts.changes ?? [] },
      });
    }
    if (path.endsWith("/sync/push")) {
      const body = JSON.parse(String(init?.body ?? "{}"));
      const results = (body.operations as Array<{ op_id: string; type: string; payload: any }>).map(
        (op) => ({
          op_id: op.op_id,
          type: op.type,
          ...(opts.push ? opts.push(op) : { status: "accepted", result: { id: op.payload.id } }),
        }),
      );
      return json({ data: { results } });
    }
    // Bootstrap resource reads: every core table is empty in these tests.
    return json({ data: [] });
  });

  vi.stubGlobal("fetch", fn);
  return { fn, calls };
}

async function waitFor(
  condition: () => boolean | void | Promise<boolean | void>,
  message: string,
  timeout = 4000,
) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (await condition()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  const status = syncEngine.getSnapshot() as EngineStatus;
  throw new Error(
    `Timed out: ${message} (phase=${status.phase}, pending=${status.pending}, error=${status.lastError})`,
  );
}

beforeEach(async () => {
  // Let any in-flight sync from the previous test settle before wiping state.
  for (let i = 0; i < 200 && syncEngine.getSnapshot().phase === "syncing"; i++) {
    await new Promise((r) => setTimeout(r, 10));
  }
  await wipe();
  (syncEngine as unknown as { healthCache: unknown }).healthCache = null;
  vi.stubGlobal("fetch", vi.fn(async () => json({ data: [] })));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("sync engine", () => {
  it("keeps queued work local while offline and does not call the server", async () => {
    Object.defineProperty(window.navigator, "onLine", { value: false, configurable: true });
    await enqueueOp({
      op_id: "offline-1",
      user_id: "u-offline",
      type: "customer.create",
      target: "customers:c-offline",
      payload: { id: "c-offline", name: "Offline" },
    });
    const { fn } = mockApi();
    signIn("u-offline");

    syncEngine.setUser("u-offline");
    await syncEngine.syncNow();

    await waitFor(
      async () => (await listOutbox("u-offline"))[0]?.status === "pending",
      "operation stays pending",
    );
    expect(syncEngine.getSnapshot().phase).toBe("offline");
    expect((await outboxCounts("u-offline")).pending).toBe(1);
    expect(fn).not.toHaveBeenCalled();

    Object.defineProperty(window.navigator, "onLine", { value: true, configurable: true });
  });

  it("pushes in order, clears the outbox on acknowledgement and marks records synced", async () => {
    signIn("u-accept");
    await enqueueOp({
      op_id: "op-cust",
      user_id: "u-accept",
      type: "customer.create",
      target: "customers:c-accept",
      payload: { id: "c-accept", name: "Accepted Farm" },
      created_at: 1000,
    });
    await enqueueOp({
      op_id: "op-shift",
      user_id: "u-accept",
      type: "shift.open",
      target: "shifts:s-accept",
      payload: { id: "s-accept", branch_id: "b1", opening_cash: 0 },
      created_at: 2000,
    });

    const { calls } = mockApi();
    syncEngine.setUser("u-accept");

    await waitFor(async () => (await listOutbox("u-accept")).length === 0, "outbox drained");
    await waitFor(() => syncEngine.getSnapshot().phase === "idle", "phase idle");

    const pushBody = calls.find((c) => c.includes("/sync/push"));
    expect(pushBody).toBeTruthy();
    expect((await getRecordMeta("customers", "c-accept"))?.sync_state).toBe("synced");
    expect((await getRecordMeta("shifts", "s-accept"))?.sync_state).toBe("synced");
    expect(syncEngine.getSnapshot().lastSyncedAt).toBeGreaterThan(0);
    expect((await outboxCounts("u-accept")).pending).toBe(0);
  });

  it("treats a duplicate acknowledgement like success (at-least-once delivery)", async () => {
    signIn("u-dup");
    await enqueueOp({
      op_id: "op-dup",
      user_id: "u-dup",
      type: "customer.create",
      target: "customers:c-dup",
      payload: { id: "c-dup", name: "Dup" },
    });

    mockApi({ push: (op) => ({ status: "duplicate", result: { id: op.payload.id } }) });
    syncEngine.setUser("u-dup");

    await waitFor(async () => (await listOutbox("u-dup")).length === 0, "duplicate op cleared");
    expect((await getRecordMeta("customers", "c-dup"))?.sync_state).toBe("synced");
  });

  it("keeps queued delivery and trip work local until reconnect, then pushes it in order", async () => {
    signIn("u-driver");
    Object.defineProperty(window.navigator, "onLine", { value: false, configurable: true });

    const deliveryId = await createDeliveryLocal("u-driver", { customer_id: "c1", branch_id: "b1" });
    await updateDeliveryStatusLocal("u-driver", deliveryId, "in_transit");
    const tripId = await openTripLocal("u-driver", { vehicle_id: "v1", start_odometer: 10 });

    const pushed: string[] = [];
    const { fn, calls } = mockApi({
      push: (op) => {
        pushed.push(op.type);
        return { status: "accepted", result: { id: op.payload.id } };
      },
    });

    syncEngine.setUser("u-driver");
    await syncEngine.syncNow();
    expect((await listOutbox("u-driver")).length).toBe(3);
    expect(fn).not.toHaveBeenCalled();

    Object.defineProperty(window.navigator, "onLine", { value: true, configurable: true });
    await syncEngine.syncNow();

    await waitFor(async () => (await listOutbox("u-driver")).length === 0, "delivery/trip queue drained");
    expect(pushed).toEqual(["delivery.create", "delivery.status", "trip.create"]);
    expect(calls.some((c) => c.includes("/sync/push"))).toBe(true);
    expect((await getRecordMeta("deliveries", deliveryId))?.sync_state).toBe("synced");
    expect((await getRecordMeta("trips", tripId))?.sync_state).toBe("synced");
  });

  it("marks rejected operations failed without touching confirmed sale stock", async () => {
    signIn("u-reject");
    // Skip bootstrap so the seeded stock mirror is not replaced by the empty server tables.
    await metaSet("bootstrap:u-reject", true);
    await metaSet("cursor:u-reject", 42);
    await putRecord(
      "product_stock",
      "st1",
      { id: "st1", product_id: "p1", branch_id: "b1", quantity: 8 },
      "synced",
    );
    await enqueueOp({
      op_id: "op-sale",
      user_id: "u-reject",
      type: "sale.create",
      target: "sales:s1",
      payload: {
        id: "s1",
        _branch_id: "b1",
        _items: [{ product_id: "p1", quantity: 2 }],
      },
    });

    mockApi({
      push: () => ({ status: "rejected", error: "Product not found", code: "VALIDATION_ERROR" }),
    });

    syncEngine.setUser("u-reject");
    await waitFor(
      async () => (await listOutbox("u-reject"))[0]?.status === "failed",
      "rejection processed",
    );
    await waitFor(() => syncEngine.getSnapshot().phase !== "syncing", "sync finished");

    const sale = (await listOutbox("u-reject"))[0];
    expect(sale.status).toBe("failed");
    expect(sale.last_error).toContain("Product not found");
    expect((await getRecord<{ quantity: number }>("product_stock", "st1"))?.quantity).toBe(8);
    expect((await outboxCounts("u-reject")).failed).toBe(1);
  });

  it("fails dependent sales that reference a rejected customer", async () => {
    signIn("u-dependent");
    await enqueueOp({
      op_id: "op-cust-bad",
      user_id: "u-dependent",
      type: "customer.create",
      target: "customers:c-bad",
      payload: { id: "c-bad", name: "" },
      created_at: 1000,
    });
    const sale = await enqueueOp({
      op_id: "op-sale",
      user_id: "u-dependent",
      type: "sale.create",
      target: "sales:s1",
      payload: {
        id: "s1",
        _branch_id: "b1",
        _customer_id: "c-bad",
        _items: [{ product_id: "p1", quantity: 2 }],
      },
      created_at: 2000,
    });
    // Backed off: this sale is not in the batch that carries the rejection.
    await updateOutbox({ ...sale, next_attempt_at: Date.now() + 60_000 });

    mockApi({
      push: () => ({ status: "rejected", error: "Customer name is required", code: "VALIDATION_ERROR" }),
    });

    syncEngine.setUser("u-dependent");
    await waitFor(
      async () =>
        (await listOutbox("u-dependent")).every((o) => o.status === "failed"),
      "customer rejection blocks dependent sale",
    );

    const dependentSale = (await listOutbox("u-dependent")).find((o) => o.op_id === "op-sale")!;
    expect(dependentSale.status).toBe("failed");
    expect(dependentSale.last_error).toContain("failed to sync");
    expect((await outboxCounts("u-dependent")).failed).toBe(2);
  });

  it("preserves a conflict and lets keep-local rebase and resend it", async () => {
    signIn("u-conflict");
    await putRecord("customers", "c1", { id: "c1", name: "Mine" }, "pending");
    await enqueueOp({
      op_id: "op-conflict",
      user_id: "u-conflict",
      type: "customer.update",
      target: "customers:c1",
      payload: { id: "c1", name: "Mine" },
    });

    mockApi({
      push: () => ({
        status: "conflict",
        server: { id: "c1", name: "Server", updated_at: "2026-05-01T10:00:00Z" },
      }),
    });
    syncEngine.setUser("u-conflict");

    await waitFor(
      async () =>
        (await listConflicts("u-conflict")).length === 1 &&
        (await listOutbox("u-conflict"))[0]?.status === "conflict" &&
        (await getRecordMeta("customers", "c1"))?.sync_state === "conflict",
      "conflict stored and markers applied",
    );

    await resolveConflictKeepLocal("op-conflict");
    expect(await listConflicts("u-conflict")).toHaveLength(0);

    const rebased = (await listOutbox("u-conflict"))[0];
    expect(rebased.status).toBe("pending");
    expect(rebased.payload._base_updated_at).toBe("2026-05-01T10:00:00Z");

    mockApi({ push: () => ({ status: "accepted", result: { id: "c1", name: "Mine" } }) });
    await syncEngine.syncNow({ manual: true });
    await waitFor(async () => (await listOutbox("u-conflict")).length === 0, "rebased op accepted");
  });

  it("flags expired authentication without discarding the queue", async () => {
    signIn("u-expired");
    await enqueueOp({
      op_id: "op-auth",
      user_id: "u-expired",
      type: "customer.create",
      target: "customers:c-auth",
      payload: { id: "c-auth", name: "Auth" },
    });

    mockApi({ stateStatus: 401 });
    syncEngine.setUser("u-expired");

    await waitFor(() => syncEngine.getSnapshot().authExpired, "auth expiry detected");
    expect(syncEngine.getSnapshot().phase).toBe("error");
    expect((await listOutbox("u-expired"))[0].status).toBe("pending");
  });

  it("refreshes an expired bearer once after a 401 and resumes the queue", async () => {
    signIn("u-refresh");
    await enqueueOp({
      op_id: "op-refresh",
      user_id: "u-refresh",
      type: "customer.create",
      target: "customers:c-refresh",
      payload: { id: "c-refresh", name: "Refresh Farm" },
    });

    let refreshed = false;
    const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = new URL(String(input)).pathname;
      if (path === "/up") return new Response("ok", { status: 200 });
      if (path.endsWith("/auth/refresh")) {
        refreshed = true;
        return json({
          data: {
            access_token: "token-refreshed",
            token_type: "bearer",
            expires_at: new Date(Date.now() + 3_600_000).toISOString(),
            user: { id: "u-refresh", email: "u-refresh@sapien.local" },
            profile: null,
            roles: ["cashier"],
          },
        });
      }
      const auth = new Headers(init?.headers).get("Authorization");
      if (path.endsWith("/sync/state")) {
        if (!refreshed || auth !== "Bearer token-refreshed") {
          return json({ message: "Unauthenticated" }, 401);
        }
        return json({ data: { cursor: 42 } });
      }
      if (path.endsWith("/sync/pull")) {
        return json({ data: { cursor: 42, has_more: false, changes: [] } });
      }
      if (path.endsWith("/sync/push")) {
        const body = JSON.parse(String(init?.body ?? "{}"));
        return json({
          data: {
            results: (body.operations as Array<{ op_id: string; type: string; payload: any }>).map((op) => ({
              op_id: op.op_id,
              type: op.type,
              status: "accepted",
              result: { id: op.payload.id },
            })),
          },
        });
      }
      return json({ data: [] });
    });
    vi.stubGlobal("fetch", fn);

    syncEngine.setUser("u-refresh");

    await waitFor(async () => (await listOutbox("u-refresh")).length === 0, "queue resumed after refresh");
    expect(refreshed).toBe(true);
    expect(syncEngine.getSnapshot().authExpired).toBe(false);
    const stored = JSON.parse(localStorage.getItem(SESSION_KEY) ?? "{}");
    expect(stored.access_token).toBe("token-refreshed");
  });

  it("synchronizes only the active account's operations", async () => {
    signIn("alice");
    await enqueueOp({
      op_id: "alice-op",
      user_id: "alice",
      type: "customer.create",
      target: "customers:a",
      payload: { id: "a", name: "Alice Co" },
    });
    await enqueueOp({
      op_id: "bob-op",
      user_id: "bob",
      type: "customer.create",
      target: "customers:b",
      payload: { id: "b", name: "Bob Co" },
    });

    mockApi();
    syncEngine.setUser("alice");
    await waitFor(async () => (await listOutbox("alice")).length === 0, "alice synced");
    expect((await listOutbox("bob")).length).toBe(1);
    expect(await getRecord("customers", "b")).toBeNull();

    signIn("bob");
    syncEngine.setUser("bob");
    await waitFor(async () => (await listOutbox("bob")).length === 0, "bob synced");
    expect((await getRecordMeta("customers", "b"))?.sync_state).toBe("synced");
  });

  it("classifies backend health: ok, auth_required, unhealthy, unreachable", async () => {
    signIn("u-health");
    syncEngine.setUser("u-health");

    // Healthy backend → health "ok", phase idle.
    mockApi();
    await syncEngine.syncNow();
    await waitFor(() => syncEngine.getSnapshot().phase === "idle", "healthy sync");
    expect(syncEngine.getSnapshot().health).toBe("ok");
    expect(syncEngine.getSnapshot().initialSync).toBe("complete");

    // 5xx on /up → unhealthy, not offline, queue preserved.
    await enqueueOp({
      op_id: "h-op",
      user_id: "u-health",
      type: "customer.create",
      target: "customers:h",
      payload: { id: "h", name: "H" },
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = new URL(String(input));
        if (url.pathname === "/up") return new Response("err", { status: 503 });
        return json({ data: [] });
      }),
    );
    (syncEngine as unknown as { healthCache: unknown }).healthCache = null;
    await syncEngine.syncNow();
    await waitFor(() => syncEngine.getSnapshot().health === "unhealthy", "unhealthy classified");
    expect(syncEngine.getSnapshot().phase).not.toBe("offline");
    expect((await outboxCounts("u-health")).pending).toBe(1);

    // Transport failure → unreachable → offline phase, local work kept.
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("fetch failed");
      }),
    );
    (syncEngine as unknown as { healthCache: unknown }).healthCache = null;
    await syncEngine.syncNow();
    await waitFor(() => syncEngine.getSnapshot().health === "unreachable", "unreachable classified");
    expect(syncEngine.getSnapshot().phase).toBe("offline");
    expect((await outboxCounts("u-health")).pending).toBe(1);
  });

  it("remoteApiReady tracks real API capability: timeout → false, recovery → true", async () => {
    Object.defineProperty(window.navigator, "onLine", { value: true, configurable: true });
    signIn("u-ready");
    syncEngine.setUser("u-ready");

    // Timeout / server unavailable: fetch throws → unreachable → not ready,
    // even though navigator.onLine is still true.
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("fetch failed");
      }),
    );
    (syncEngine as unknown as { healthCache: unknown }).healthCache = null;
    await syncEngine.syncNow();
    await waitFor(() => syncEngine.getSnapshot().health === "unreachable", "unreachable");
    expect(window.navigator.onLine).toBe(true);
    expect(remoteApiReady(syncEngine.getSnapshot())).toBe(false);

    // Recovery: API answers /up again → ready without any code change.
    // (The engine's `online` flag only flips via online/offline events or an
    // explicit patch — tests set it directly like healthCache above.)
    mockApi();
    (syncEngine as unknown as { patch(p: Partial<EngineStatus>): void }).patch({ online: true });
    (syncEngine as unknown as { healthCache: unknown }).healthCache = null;
    await syncEngine.syncNow();
    await waitFor(() => syncEngine.getSnapshot().phase === "idle", "recovered sync");
    expect(remoteApiReady(syncEngine.getSnapshot())).toBe(true);
  });

  it("does not mark initial sync complete when a bootstrap table fails, and resumes", async () => {
    signIn("u-boot");

    // Fail every resource read except allow /sync/* endpoints.
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = new URL(String(input));
        const path = url.pathname;
        if (path === "/up") return new Response("ok", { status: 200 });
        if (path.endsWith("/sync/state")) return json({ data: { cursor: 1 } });
        if (path.endsWith("/sync/pull")) return json({ data: { cursor: 1, has_more: false, changes: [] } });
        if (path.endsWith("/sync/push")) return json({ data: { results: [] } });
        return json({ message: "boom" }, 500);
      }),
    );
    (syncEngine as unknown as { healthCache: unknown }).healthCache = null;
    syncEngine.setUser("u-boot");

    await syncEngine.syncNow();
    await waitFor(() => syncEngine.getSnapshot().initialSync === "failed", "initial sync failed state");
    expect(syncEngine.getSnapshot().initialSyncError).toContain("products");

    // Second attempt with healthy reads completes bootstrap exactly once.
    const { fn } = mockApi();
    (syncEngine as unknown as { healthCache: unknown }).healthCache = null;
    await syncEngine.syncNow();
    await waitFor(() => syncEngine.getSnapshot().initialSync === "complete", "initial sync completes on retry");
    expect(syncEngine.getSnapshot().phase).toBe("idle");
    // products was fetched during the successful bootstrap.
    expect(fn.mock.calls.some((c) => String(c[0]).includes("/products?"))).toBe(true);
  });
});
