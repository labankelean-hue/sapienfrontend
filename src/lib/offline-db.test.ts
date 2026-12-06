import { beforeEach, describe, expect, it } from "vitest";
import {
  addConflict,
  applyPullChanges,
  enqueueOp,
  getRecord,
  getRecordMeta,
  listConflicts,
  listOutbox,
  listRecords,
  markRecordDeleted,
  markRecordSynced,
  openOfflineDb,
  outboxCounts,
  putRecord,
  recoverInterruptedOps,
  removeConflict,
  replaceTableSnapshot,
  updateOutbox,
} from "@/lib/offline-db";

const user = "user-1";

async function wipe() {
  const d = await openOfflineDb();
  const stores = ["cache", "records", "outbox", "meta", "conflicts", "pending_sales", "pending_customers"];
  for (const name of stores) {
    const tx = d.transaction(name as never, "readwrite");
    await tx.store.clear();
    await tx.done;
  }
}

beforeEach(async () => {
  await wipe();
});

describe("offline database", () => {
  it("creates the v3 stores and persists records across transactions (refresh simulation)", async () => {
    const d = await openOfflineDb();
    expect(d.version).toBe(3);
    expect(Array.from(d.objectStoreNames)).toEqual(
      expect.arrayContaining(["records", "outbox", "meta", "conflicts"]),
    );

    await putRecord("customers", "c1", { id: "c1", name: "Local Farm" }, "pending");

    // A fresh transaction represents an app reload reading durable state.
    const reloaded = await getRecord<{ name: string }>("customers", "c1");
    expect(reloaded?.name).toBe("Local Farm");
    expect((await getRecordMeta("customers", "c1"))?.sync_state).toBe("pending");
    expect(await listRecords("customers")).toHaveLength(1);
  });

  it("orders the outbox by creation time and recovers interrupted sends", async () => {
    await enqueueOp({ op_id: "op-late", user_id: user, type: "customer.create", target: "customers:c", payload: {}, created_at: 300 });
    await enqueueOp({ op_id: "op-early", user_id: user, type: "customer.create", target: "customers:a", payload: {}, created_at: 100 });
    await enqueueOp({ op_id: "op-mid", user_id: user, type: "sale.create", target: "sales:s", payload: {}, created_at: 200 });

    expect((await listOutbox(user)).map((o) => o.op_id)).toEqual(["op-early", "op-mid", "op-late"]);

    const mid = (await listOutbox(user)).find((o) => o.op_id === "op-mid")!;
    await updateOutbox({ ...mid, status: "sending" });
    await recoverInterruptedOps();

    const recovered = (await listOutbox(user)).find((o) => o.op_id === "op-mid")!;
    expect(recovered.status).toBe("pending");
    expect((await outboxCounts(user)).pending).toBe(3);
  });

  it("isolates queued operations per user account", async () => {
    await enqueueOp({ op_id: "a1", user_id: "alice", type: "customer.create", target: "customers:a", payload: {} });
    await enqueueOp({ op_id: "b1", user_id: "bob", type: "customer.create", target: "customers:b", payload: {} });

    expect(await listOutbox("alice")).toHaveLength(1);
    expect((await outboxCounts("alice")).pending).toBe(1);
    expect((await outboxCounts("bob")).pending).toBe(1);
  });

  it("does not let a pull overwrite a pending local edit", async () => {
    await putRecord("customers", "c1", { id: "c1", name: "Mine" }, "pending");
    await enqueueOp({
      op_id: "op-c1",
      user_id: user,
      type: "customer.update",
      target: "customers:c1",
      payload: { id: "c1", name: "Mine" },
    });

    await applyPullChanges([
      { seq: 1, table: "customers", action: "upsert", id: "c1", data: { id: "c1", name: "Server" } },
    ]);

    expect((await getRecord<{ name: string }>("customers", "c1"))?.name).toBe("Mine");
  });

  it("applies server pulls and tombstones once the local edit is acknowledged", async () => {
    await putRecord("customers", "c1", { id: "c1", name: "Mine" }, "pending");
    await markRecordSynced("customers", "c1", { id: "c1", name: "Mine", updated_at: "2026-01-01T00:00:00Z" });

    const applied = await applyPullChanges([
      { seq: 2, table: "customers", action: "upsert", id: "c1", data: { id: "c1", name: "Server" } },
      { seq: 3, table: "customers", action: "delete", id: "c2", data: null },
    ]);

    expect(applied).toBe(2);
    expect((await getRecord<{ name: string }>("customers", "c1"))?.name).toBe("Server");
    expect(await getRecord("customers", "c2")).toBeNull();
    const tombstone = await getRecordMeta("customers", "c2");
    expect(tombstone?.deleted).toBe(1);
    expect(await listRecords("customers")).toHaveLength(1);
  });

  it("preserves local pending rows when a table snapshot is replaced", async () => {
    await putRecord("products", "p1", { id: "p1", name: "Local pending" }, "pending");
    await putRecord("products", "p2", { id: "p2", name: "Old server row" }, "synced");
    await enqueueOp({
      op_id: "op-p1",
      user_id: user,
      type: "customer.update",
      target: "products:p1",
      payload: { id: "p1" },
    });

    await replaceTableSnapshot("products", [
      { id: "p2", name: "New server row" },
      { id: "p3", name: "New product" },
    ]);

    expect((await getRecord<{ name: string }>("products", "p1"))?.name).toBe("Local pending");
    expect((await getRecord<{ name: string }>("products", "p2"))?.name).toBe("New server row");
    expect((await getRecord<{ name: string }>("products", "p3"))?.name).toBe("New product");
  });

  it("stores, lists and clears conflicts; tombstoned deletes stay hidden", async () => {
    await putRecord("customers", "c9", { id: "c9", name: "Local" }, "pending");
    await addConflict({
      op_id: "op-conflict",
      user_id: user,
      type: "customer.update",
      target: "customers:c9",
      payload: { id: "c9", name: "Local" },
      server: { id: "c9", name: "Server" },
      detected_at: Date.now(),
    });

    expect(await listConflicts(user)).toHaveLength(1);
    await removeConflict("op-conflict");
    expect(await listConflicts(user)).toHaveLength(0);

    await markRecordDeleted("customers", "c9");
    expect(await getRecord("customers", "c9")).toBeNull();
  });
});
