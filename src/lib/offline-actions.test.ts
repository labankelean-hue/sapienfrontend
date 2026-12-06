import { beforeEach, describe, expect, it } from "vitest";
import {
  enqueueOp,
  getRecord,
  listOutbox,
  openOfflineDb,
  putRecord,
  setActiveOwner,
  updateOutbox,
} from "@/lib/offline-db";
import {
  closeTripLocal,
  createCreditPaymentLocal,
  createDeliveryLocal,
  createProductLocal,
  createStockCountLocal,
  createStockMovementLocal,
  enqueueSaleLocal,
  getPendingSales,
  getPendingStockDeltas,
  openTripLocal,
  pendingCreditByCustomer,
  pendingStockFor,
  updateDeliveryStatusLocal,
  updateProductLocal,
  updateProfileLocal,
} from "@/lib/offline-actions";

const user = "user-offline";

async function wipe() {
  const d = await openOfflineDb();
  for (const name of ["cache", "records", "outbox", "meta", "conflicts"]) {
    const tx = d.transaction(name as never, "readwrite");
    await tx.store.clear();
    await tx.done;
  }
  await setActiveOwner(null);
}

beforeEach(async () => {
  await wipe();
});

describe("offline actions", () => {
  it("reserves queued sale and movement stock without mutating the confirmed snapshot", async () => {
    await putRecord(
      "product_stock",
      "st1",
      { id: "st1", product_id: "p1", branch_id: "b1", quantity: 10 },
      "synced",
    );

    await enqueueSaleLocal(user, {
      _branch_id: "b1",
      _sale_type: "cash",
      _items: [{ product_id: "p1", quantity: 3 }],
      _payments: [{ method: "cash", amount: 30 }],
    });
    await createStockMovementLocal(user, {
      product_id: "p1",
      branch_id: "b1",
      movement_type: "purchase",
      quantity: 4,
    });

    const deltas = await getPendingStockDeltas(user, "b1");
    expect(pendingStockFor(deltas, "b1", "p1")).toBe(1);

    const snapshot = await getRecord<{ quantity: number }>("product_stock", "st1");
    expect(snapshot?.quantity).toBe(10);

    // Failed operations stop reserving stock.
    const sale = (await listOutbox(user)).find((o) => o.type === "sale.create")!;
    await updateOutbox({ ...sale, status: "failed" });
    expect(pendingStockFor(await getPendingStockDeltas(user, "b1"), "b1", "p1")).toBe(4);
  });

  it("keeps stock conflict reservations until the conflict is resolved", async () => {
    await enqueueSaleLocal(user, {
      _branch_id: "b1",
      _items: [{ product_id: "p1", quantity: 2 }],
    });
    const sale = (await listOutbox(user)).find((o) => o.type === "sale.create")!;
    await updateOutbox({ ...sale, status: "conflict" });

    const deltas = await getPendingStockDeltas(user, "b1");
    expect(pendingStockFor(deltas, "b1", "p1")).toBe(-2);
  });

  it("queues product edits with a base timestamp for conflict detection", async () => {
    const id = "server-product";
    await putRecord(
      "products",
      id,
      { id, name: "Server Fertiliser", updated_at: "2026-01-01T00:00:00Z" },
      "synced",
    );
    await updateProductLocal(user, id, {
      name: "Offline Fertiliser v2",
      sku: "OFF-FERT",
      unit: "kg",
      pack_size: 1,
      cost_price: 10,
      selling_price: 18,
      reorder_level: 2,
      is_active: true,
    });

    const update = (await listOutbox(user)).find((o) => o.type === "product.update")!;
    expect(update.payload.name).toBe("Offline Fertiliser v2");
    expect(update.payload._base_updated_at).toBe("2026-01-01T00:00:00Z");
    expect((await getRecord<{ selling_price: number }>("products", id))?.selling_price).toBe(18);
  });

  it("omits the base timestamp when editing a product whose create is still queued", async () => {
    const id = await createProductLocal(user, {
      name: "Offline Fertiliser",
      sku: "OFF-FERT",
      unit: "kg",
      pack_size: 1,
      cost_price: 10,
      selling_price: 15,
      reorder_level: 2,
      is_active: true,
    });

    await updateProductLocal(user, id, {
      name: "Offline Fertiliser v2",
      sku: "OFF-FERT",
      unit: "kg",
      pack_size: 1,
      cost_price: 10,
      selling_price: 18,
      reorder_level: 2,
      is_active: true,
    });

    const update = (await listOutbox(user)).find((o) => o.type === "product.update")!;
    expect(update.payload.name).toBe("Offline Fertiliser v2");
    expect(update.payload._base_updated_at).toBeUndefined();
  });

  it("queues only the signed-in user's own profile update", async () => {
    await putRecord(
      "profiles",
      user,
      { id: user, full_name: "Old Name", updated_at: "2026-02-01T00:00:00Z" },
      "synced",
    );

    await updateProfileLocal(user, { full_name: "New Name", phone: "0700" });

    const op = (await listOutbox(user)).find((o) => o.type === "profile.update")!;
    expect(op.payload.id).toBe(user);
    expect(op.payload.full_name).toBe("New Name");
    expect(op.payload._base_updated_at).toBe("2026-02-01T00:00:00Z");
    expect((await getRecord<{ full_name: string }>("profiles", user))?.full_name).toBe("New Name");
  });

  it("scopes cached records and queued ops to the active account", async () => {
    await setActiveOwner("alice");
    const id = await createProductLocal("alice", {
      name: "Alice Product",
      sku: "AL-1",
      unit: "piece",
      pack_size: 1,
      cost_price: 1,
      selling_price: 2,
      reorder_level: 0,
      is_active: true,
    });
    expect((await getRecord<{ name: string }>("products", id))?.name).toBe("Alice Product");

    await setActiveOwner("bob");
    expect(await getRecord("products", id)).toBeNull();
    expect((await listOutbox("bob")).length).toBe(0);
    expect((await listOutbox("alice")).length).toBe(1);

    await setActiveOwner("alice");
    expect((await getRecord<{ name: string }>("products", id))?.name).toBe("Alice Product");
  });

  it("scopes pending stock reservations to the queued operation's account", async () => {
    await enqueueOp({
      op_id: "alice-sale",
      user_id: "alice",
      type: "sale.create",
      target: null,
      payload: { _branch_id: "b1", _items: [{ product_id: "p1", quantity: 5 }] },
    });

    expect(pendingStockFor(await getPendingStockDeltas("alice", "b1"), "b1", "p1")).toBe(-5);
    expect(pendingStockFor(await getPendingStockDeltas(user, "b1"), "b1", "p1")).toBe(0);
  });

  it("queues a delivery create with a stable id shared by the record and payload", async () => {
    const id = await createDeliveryLocal(user, {
      customer_id: "c1",
      branch_id: "b1",
      delivery_address: "Kisumu Road",
      amount_due: 450,
    });

    const op = (await listOutbox(user)).find((o) => o.type === "delivery.create")!;
    expect(op.target).toBe(`deliveries:${id}`);
    expect(op.payload.id).toBe(id);
    expect(op.status).toBe("pending");

    const record = await getRecord<{ id: string; status: string; amount_due: number }>(
      "deliveries",
      id,
    );
    expect(record?.id).toBe(id);
    expect(record?.status).toBe("pending");
    expect(record?.amount_due).toBe(450);
  });

  it("chains a delivery status update without a server base while its create is queued", async () => {
    const id = await createDeliveryLocal(user, { customer_id: "c1", branch_id: "b1" });
    await updateDeliveryStatusLocal(user, id, "in_transit");

    const status = (await listOutbox(user)).find((o) => o.type === "delivery.status")!;
    expect(status.target).toBe(`deliveries:${id}`);
    expect(status.payload.status).toBe("in_transit");
    expect(status.payload._base_updated_at).toBeUndefined();
    expect((await getRecord<{ status: string }>("deliveries", id))?.status).toBe("in_transit");
  });

  it("sends the server base timestamp when a synced delivery changes status", async () => {
    await putRecord(
      "deliveries",
      "d1",
      { id: "d1", status: "assigned", updated_at: "2026-03-01T08:00:00Z" },
      "synced",
    );

    await updateDeliveryStatusLocal(user, "d1", "in_transit");

    const status = (await listOutbox(user)).find((o) => o.type === "delivery.status")!;
    expect(status.payload._base_updated_at).toBe("2026-03-01T08:00:00Z");
    expect((await getRecord<{ status: string }>("deliveries", "d1"))?.status).toBe("in_transit");
  });

  it("summarises queued sales for local projections and skips failed ones", async () => {
    await enqueueSaleLocal(user, {
      _branch_id: "b1",
      _customer_id: "c1",
      _sale_type: "credit",
      _discount: 5,
      _items: [
        { product_id: "p1", product_name: "Feed", quantity: 2, unit_price: 50, cost_price: 30 },
        { product_id: "p2", product_name: "Salt", quantity: 1, unit_price: 20, cost_price: 8 },
      ],
      _payments: [{ method: "cash", amount: 40 }],
    });
    await enqueueSaleLocal(user, {
      _branch_id: "b1",
      _sale_type: "cash",
      _items: [{ product_id: "p1", product_name: "Feed", quantity: 1, unit_price: 50, cost_price: 30 }],
      _payments: [{ method: "cash", amount: 50 }],
    });

    const cash = (await listOutbox(user)).find(
      (o) => o.type === "sale.create" && o.payload._sale_type === "cash",
    )!;
    await updateOutbox({ ...cash, status: "failed" });

    const rows = await getPendingSales(user);
    expect(rows.length).toBe(1);
    expect(rows[0].customer_id).toBe("c1");
    expect(rows[0].sale_type).toBe("credit");
    expect(rows[0].total).toBe(115);
    expect(rows[0].paid).toBe(40);
    expect(rows[0].balance_due).toBe(75);
    expect(rows[0].items.reduce((s, i) => s + i.quantity, 0)).toBe(3);
  });

  it("keeps queued repayments out of the local balance until the server accepts them", async () => {
    await putRecord(
      "customers",
      "c1",
      { id: "c1", name: "Peter", current_balance: 120 },
      "synced",
    );

    await createCreditPaymentLocal(user, {
      customer_id: "c1",
      amount: 45,
      method: "mpesa",
      reference: "QK123",
    });

    const customer = await getRecord<{ current_balance: number }>("customers", "c1");
    expect(customer?.current_balance).toBe(120);

    const op = (await listOutbox(user)).find((o) => o.type === "credit_payment.create")!;
    expect(op.payload.method).toBe("mpesa");
    expect(op.payload.reference).toBe("QK123");

    const pending = await pendingCreditByCustomer(user);
    expect(pending.get("c1")).toBe(45);
  });

  it("projects a physical count as the delta against the device snapshot", async () => {
    const id = await createStockCountLocal(user, {
      product_id: "p1",
      branch_id: "b1",
      counted_quantity: 7,
      snapshot_quantity: 10,
    });

    const row = await getRecord<{ quantity: number; device_info: Record<string, number> }>(
      "stock_movements",
      id,
    );
    expect(row?.quantity).toBe(-3);
    expect(row?.device_info.counted_quantity).toBe(7);
    expect(row?.device_info.device_snapshot_quantity).toBe(10);

    const op = (await listOutbox(user)).find((o) => o.type === "stock_count.create")!;
    expect(op.target).toBe(`stock_movements:${id}`);
    expect(pendingStockFor(await getPendingStockDeltas(user, "b1"), "b1", "p1")).toBe(-3);
  });

  it("queues trip open and close as the signed-in driver", async () => {
    const tripId = await openTripLocal(user, { vehicle_id: "v1", start_odometer: 1500 });
    const opened = (await listOutbox(user)).find((o) => o.type === "trip.create")!;
    expect(opened.target).toBe(`trips:${tripId}`);
    expect(opened.payload.driver_id).toBe(user);
    expect(opened.payload.vehicle_id).toBe("v1");

    await closeTripLocal(user, tripId, { end_odometer: 1584, notes: "Round trip" });
    const closed = (await listOutbox(user)).find((o) => o.type === "trip.close")!;
    expect(closed.target).toBe(`trips:${tripId}`);
    expect(closed.payload.end_odometer).toBe(1584);

    const record = await getRecord<{ ended_at: string | null; end_odometer: number }>(
      "trips",
      tripId,
    );
    expect(record?.ended_at).toBeTruthy();
    expect(record?.end_odometer).toBe(1584);
  });
});
