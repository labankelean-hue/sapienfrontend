import {
  enqueueOp,
  getRecord,
  getRecordMeta,
  listOutbox,
  openOfflineDb,
  putRecord,
  recordStorageKey,
} from "@/lib/offline-db";
import { syncEngine } from "@/lib/sync-engine";
import { uuid } from "@/lib/uuid";

/**
 * Offline-first write helpers. Every mutation is applied to the local mirror
 * immediately and queued durably; only the sync engine talks to the server.
 */

export interface CustomerInput {
  name: string;
  phone: string | null;
  email?: string | null;
  address?: string | null;
  credit_limit: number;
  notes?: string | null;
  is_active: boolean;
  is_wholesale_account?: boolean;
  wholesale_credit_limit?: number | null;
}

function nowIso() {
  return new Date().toISOString();
}

/** A row created locally has no server revision yet; a chained edit must not
 * send the local clock as `_base_updated_at` or the server flags a conflict
 * with the row it just accepted from this same device. */
async function chainedBase(
  userId: string,
  target: string,
  serverUpdatedAt: string | null | undefined,
): Promise<string | undefined> {
  if (!serverUpdatedAt) return undefined;
  const ops = await listOutbox(userId);
  const chained = ops.some(
    (op) =>
      op.target === target &&
      op.type.endsWith(".create") &&
      (op.status === "pending" || op.status === "sending"),
  );
  return chained ? undefined : serverUpdatedAt;
}

export async function createCustomerLocal(userId: string, input: CustomerInput): Promise<string> {
  const id = uuid();
  const data = {
    id,
    name: input.name,
    phone: input.phone,
    email: input.email ?? null,
    address: input.address ?? null,
    credit_limit: input.credit_limit,
    current_balance: 0,
    notes: input.notes ?? null,
    is_active: input.is_active,
    is_wholesale_account: input.is_wholesale_account ?? false,
    wholesale_credit_limit: input.wholesale_credit_limit ?? null,
    created_at: nowIso(),
    updated_at: nowIso(),
  };

  await putRecord("customers", id, data, "pending");
  await enqueueOp({
    op_id: uuid(),
    user_id: userId,
    type: "customer.create",
    target: `customers:${id}`,
    payload: data,
  });
  syncEngine.notifyQueueChanged();
  return id;
}

export async function updateCustomerLocal(
  userId: string,
  id: string,
  input: CustomerInput,
): Promise<void> {
  const local = await getRecord<Record<string, unknown>>("customers", id);
  const meta = await getRecordMeta("customers", id);
  const data = {
    ...(local ?? {}),
    ...input,
    id,
    updated_at: nowIso(),
  };

  await putRecord("customers", id, data, "pending");
  const base = await chainedBase(userId, `customers:${id}`, meta?.server_updated_at);
  await enqueueOp({
    op_id: uuid(),
    user_id: userId,
    type: "customer.update",
    target: `customers:${id}`,
    payload: {
      id,
      ...input,
      ...(base ? { _base_updated_at: base } : {}),
    },
  });
  syncEngine.notifyQueueChanged();
}

export async function deleteCustomerLocal(userId: string, id: string): Promise<void> {
  const meta = await getRecordMeta("customers", id);
  const d = await openOfflineDb();
  const key = recordStorageKey("customers", id);
  const existing = await d.get("records", key);
  if (existing) {
    await d.put("records", {
      ...existing,
      deleted: 1,
      data: { ...existing.data, is_active: false },
      sync_state: "pending",
      local_updated_at: Date.now(),
    });
  }

  const base = await chainedBase(userId, `customers:${id}`, meta?.server_updated_at);
  await enqueueOp({
    op_id: uuid(),
    user_id: userId,
    type: "customer.delete",
    target: `customers:${id}`,
    payload: {
      id,
      ...(base ? { _base_updated_at: base } : {}),
    },
  });
  syncEngine.notifyQueueChanged();
}

export async function openShiftLocal(
  userId: string,
  input: { branchId: string; openingCash: number },
): Promise<Record<string, unknown>> {
  const id = uuid();
  const opened = nowIso();
  const data = {
    id,
    cashier_id: userId,
    branch_id: input.branchId,
    status: "open",
    opened_at: opened,
    closed_at: null,
    opening_cash: input.openingCash,
    closing_cash: null,
    expected_cash: input.openingCash,
    total_sales: 0,
    total_cash: 0,
    total_mpesa: 0,
    total_card: 0,
    total_credit: 0,
    notes: null,
    created_at: opened,
    updated_at: opened,
  };

  await putRecord("shifts", id, data, "pending");
  await enqueueOp({
    op_id: uuid(),
    user_id: userId,
    type: "shift.open",
    target: `shifts:${id}`,
    payload: {
      id,
      branch_id: input.branchId,
      opening_cash: input.openingCash,
      opened_at: opened,
    },
  });
  syncEngine.notifyQueueChanged();
  return data;
}

export async function closeShiftLocal(
  userId: string,
  shiftId: string,
  input: { closingCash: number; notes: string | null },
): Promise<void> {
  const existing = await getRecord<Record<string, unknown>>("shifts", shiftId);
  const closed = nowIso();
  const data = {
    ...(existing ?? {}),
    id: shiftId,
    status: "closed",
    closed_at: closed,
    closing_cash: input.closingCash,
    notes: input.notes,
    updated_at: closed,
  };

  await putRecord("shifts", shiftId, data, "pending");
  await enqueueOp({
    op_id: uuid(),
    user_id: userId,
    type: "shift.close",
    target: `shifts:${shiftId}`,
    payload: { id: shiftId, closing_cash: input.closingCash, notes: input.notes, closed_at: closed },
  });
  syncEngine.notifyQueueChanged();
}

/** Record an offline sale. Stock reservations are derived from this queue. */
export async function enqueueSaleLocal(
  userId: string,
  payload: Record<string, unknown>,
): Promise<string> {
  const opId = uuid();
  await enqueueOp({
    op_id: opId,
    user_id: userId,
    type: "sale.create",
    target: null,
    payload: { ...payload, _op_id: opId },
  });
  syncEngine.notifyQueueChanged();
  return opId;
}

const INBOUND_MOVEMENTS = new Set([
  "purchase",
  "return",
  "customer_return",
  "transfer_in",
  "opening",
  "inventory_count",
]);

function movementDelta(type: string, quantity: number): number {
  return type === "adjustment" || INBOUND_MOVEMENTS.has(type) ? quantity : -quantity;
}

/**
 * Pending stock effects that are not yet reflected in the server snapshot.
 * Includes queued sales and stock movements (including sales parked in a
 * stock conflict, which reserve their units until resolved).
 */
export async function getPendingStockDeltas(
  userId: string,
  branchId?: string,
): Promise<Map<string, number>> {
  const deltas = new Map<string, number>();
  if (!userId) return deltas;

  const ops = await listOutbox(userId);
  for (const op of ops) {
    if (op.status !== "pending" && op.status !== "sending" && op.status !== "conflict") continue;
    const payload = op.payload;
    const opBranch = String(payload._branch_id ?? payload.branch_id ?? "");
    if (branchId && opBranch !== branchId) continue;

    if (op.type === "sale.create") {
      const items = Array.isArray(payload._items) ? (payload._items as Array<Record<string, unknown>>) : [];
      for (const item of items) {
        const productId = String(item.product_id ?? "");
        if (!productId) continue;
        const key = `${opBranch}|${productId}`;
        deltas.set(key, (deltas.get(key) ?? 0) - Number(item.quantity ?? 0));
      }
    } else if (op.type === "stock_movement.create") {
      const productId = String(payload.product_id ?? payload._product_id ?? "");
      if (!productId) continue;
      const type = String(payload.movement_type ?? payload._movement_type ?? "adjustment");
      const key = `${opBranch}|${productId}`;
      deltas.set(key, (deltas.get(key) ?? 0) + movementDelta(type, Number(payload.quantity ?? 0)));
    } else if (op.type === "stock_count.create") {
      const productId = String(payload.product_id ?? "");
      if (!productId) continue;
      const counted = Number(payload.counted_quantity ?? 0);
      const snapshot = Number(payload.snapshot_quantity ?? 0);
      const key = `${opBranch}|${productId}`;
      deltas.set(key, (deltas.get(key) ?? 0) + (counted - snapshot));
    }
  }
  return deltas;
}

export function pendingStockFor(
  deltas: Map<string, number>,
  branchId: string,
  productId: string,
): number {
  return deltas.get(`${branchId}|${productId}`) ?? 0;
}

export interface PendingSaleRow {
  op_id: string;
  created_at: string;
  customer_id: string | null;
  total: number;
  paid: number;
  balance_due: number;
  sale_type: string;
  channel: string;
  status: "pending" | "sending" | "conflict";
  items: {
    product_id: string;
    product_name: string;
    quantity: number;
    unit_price: number;
    cost_price: number;
  }[];
}

/**
 * Queued sales that the server has not confirmed yet. Failed operations are
 * excluded because they will never post; conflicts stay reserved until the
 * operator resolves them. Used only for clearly-labelled local projections.
 */
export async function getPendingSales(userId: string): Promise<PendingSaleRow[]> {
  if (!userId) return [];
  const ops = await listOutbox(userId);
  const rows: PendingSaleRow[] = [];
  for (const op of ops) {
    if (op.type !== "sale.create") continue;
    if (op.status !== "pending" && op.status !== "sending" && op.status !== "conflict") continue;
    const payload = op.payload;
    const items = (Array.isArray(payload._items) ? payload._items : []).map((raw) => {
      const item = raw as Record<string, unknown>;
      return {
        product_id: String(item.product_id ?? ""),
        product_name: String(item.product_name ?? ""),
        quantity: Number(item.quantity ?? 0),
        unit_price: Number(item.unit_price ?? 0),
        cost_price: Number(item.cost_price ?? 0),
      };
    });
    const gross = items.reduce((s, i) => s + i.quantity * i.unit_price, 0);
    const total = Math.max(0, gross - Number(payload._discount ?? 0));
    const payments = (Array.isArray(payload._payments) ? payload._payments : []) as Array<
      Record<string, unknown>
    >;
    const paid = payments.reduce((s, p) => s + Number(p.amount ?? 0), 0);
    const saleType = String(payload._sale_type ?? "cash");
    rows.push({
      op_id: op.op_id,
      created_at: new Date(op.created_at).toISOString(),
      customer_id: payload._customer_id ? String(payload._customer_id) : null,
      total,
      paid,
      balance_due: saleType === "credit" ? Math.max(0, total - paid) : 0,
      sale_type: saleType,
      channel: String(payload._channel ?? "retail"),
      status: op.status,
      items,
    });
  }
  return rows;
}

// ---------------------------------------------------------------- products

export interface ProductInput {
  name: string;
  sku?: string | null;
  barcode?: string | null;
  category_id?: string | null;
  unit: string;
  pack_size: number;
  cost_price: number;
  selling_price: number;
  wholesale_price?: number | null;
  min_order_qty?: number | null;
  wholesale_pack_size?: number | null;
  wholesale_tiers?: { min_qty: number; unit_price: number }[] | null;
  reorder_level: number;
  description?: string | null;
  is_active: boolean;
}

export async function createProductLocal(userId: string, input: ProductInput): Promise<string> {
  const id = uuid();
  const data = {
    id,
    ...input,
    sku: input.sku || null,
    barcode: input.barcode || null,
    category_id: input.category_id || null,
    image_url: null,
    created_at: nowIso(),
    updated_at: nowIso(),
  };

  await putRecord("products", id, data, "pending");
  await enqueueOp({
    op_id: uuid(),
    user_id: userId,
    type: "product.create",
    target: `products:${id}`,
    payload: data,
  });
  syncEngine.notifyQueueChanged();
  return id;
}

export async function updateProductLocal(
  userId: string,
  id: string,
  input: ProductInput,
  reason?: string,
): Promise<void> {
  const local = await getRecord<Record<string, unknown>>("products", id);
  const meta = await getRecordMeta("products", id);
  const data = {
    ...(local ?? {}),
    ...input,
    id,
    sku: input.sku || null,
    barcode: input.barcode || null,
    category_id: input.category_id || null,
    updated_at: nowIso(),
  };

  await putRecord("products", id, data, "pending");
  const base = await chainedBase(userId, `products:${id}`, meta?.server_updated_at);
  await enqueueOp({
    op_id: uuid(),
    user_id: userId,
    type: "product.update",
    target: `products:${id}`,
    payload: {
      id,
      ...input,
      sku: input.sku || null,
      barcode: input.barcode || null,
      category_id: input.category_id || null,
      ...(reason?.trim() ? { reason: reason.trim() } : {}),
      ...(base ? { _base_updated_at: base } : {}),
    },
  });
  syncEngine.notifyQueueChanged();
}

// ---------------------------------------------------------------- settings

export async function updateProfileLocal(
  userId: string,
  input: { full_name: string | null; phone: string | null },
): Promise<void> {
  const local = await getRecord<Record<string, unknown>>("profiles", userId);
  const meta = await getRecordMeta("profiles", userId);
  const data = {
    ...(local ?? { id: userId }),
    ...input,
    id: userId,
    updated_at: nowIso(),
  };

  await putRecord("profiles", userId, data, "pending");
  await enqueueOp({
    op_id: uuid(),
    user_id: userId,
    type: "profile.update",
    target: `profiles:${userId}`,
    payload: {
      id: userId,
      ...input,
      ...(meta?.server_updated_at ? { _base_updated_at: meta.server_updated_at } : {}),
    },
  });
  syncEngine.notifyQueueChanged();
}

// ---------------------------------------------------------------- inventory

export interface StockMovementInput {
  id?: string;
  product_id: string;
  branch_id: string;
  movement_type: string;
  quantity: number;
  unit_cost?: number;
  reference?: string | null;
  notes?: string | null;
}

/**
 * Queue a stock movement. The local snapshot is not mutated directly: the
 * effective quantity shown by the UI is the server snapshot plus
 * getPendingStockDeltas(), so a later pull cannot silently lose the movement.
 */
export async function createStockMovementLocal(
  userId: string,
  input: StockMovementInput,
): Promise<string> {

  if (!input.product_id || !input.branch_id) throw new Error("Product and branch are required");
  if (!Number.isFinite(input.quantity) || input.quantity === 0) {
    throw new Error("Quantity must be a non-zero number");
  }

  const id = input.id ?? uuid();
  const createdAt = nowIso();
  const data = {
    id,
    movement_type: input.movement_type,
    product_id: input.product_id,
    branch_id: input.branch_id,
    quantity: input.quantity,
    unit_cost: input.unit_cost ?? 0,
    reference: input.reference ?? "offline",
    notes: input.notes ?? null,
    approval_status: "pending",
    created_at: createdAt,
  };

  await putRecord("stock_movements", id, data, "pending");
  await enqueueOp({
    op_id: uuid(),
    user_id: userId,
    type: "stock_movement.create",
    target: `stock_movements:${id}`,
    payload: {
      id,
      product_id: input.product_id,
      branch_id: input.branch_id,
      movement_type: input.movement_type,
      quantity: input.quantity,
      unit_cost: input.unit_cost ?? 0,
      reference: input.reference ?? "offline",
      notes: input.notes ?? null,
    },
  });
  syncEngine.notifyQueueChanged();
  return id;
}

/**
 * Physical stock count. `snapshot_quantity` is what this device believed the
 * stock was; the server applies the counted quantity against live stock when
 * the operation syncs, so movements from other devices during the count are
 * preserved and the result can never go negative.
 */
export async function createStockCountLocal(
  userId: string,
  input: {
    product_id: string;
    branch_id: string;
    counted_quantity: number;
    snapshot_quantity: number;
    notes?: string | null;
  },
): Promise<string> {
  if (!input.product_id || !input.branch_id) throw new Error("Product and branch are required");
  if (!Number.isFinite(input.counted_quantity) || input.counted_quantity < 0) {
    throw new Error("Counted quantity must be zero or positive");
  }

  const id = uuid();
  const createdAt = nowIso();
  const delta = input.counted_quantity - input.snapshot_quantity;
  const data = {
    id,
    movement_type: "inventory_count",
    product_id: input.product_id,
    branch_id: input.branch_id,
    quantity: delta,
    unit_cost: 0,
    reference: "physical_count",
    reason: `Physical count: counted ${input.counted_quantity}, system showed ${input.snapshot_quantity}`,
    notes: input.notes ?? null,
    approval_status: "pending",
    device_info: {
      counted_quantity: input.counted_quantity,
      device_snapshot_quantity: input.snapshot_quantity,
      server_quantity_before: null,
    },
    created_at: createdAt,
  };

  await putRecord("stock_movements", id, data, "pending");
  await enqueueOp({
    op_id: uuid(),
    user_id: userId,
    type: "stock_count.create",
    target: `stock_movements:${id}`,
    payload: {
      id,
      product_id: input.product_id,
      branch_id: input.branch_id,
      counted_quantity: input.counted_quantity,
      snapshot_quantity: input.snapshot_quantity,
      notes: input.notes ?? null,
    },
  });
  syncEngine.notifyQueueChanged();
  return id;
}

// ---------------------------------------------------------------- credits

export interface CreditPaymentInput {
  customer_id: string;
  amount: number;
  method: string;
  reference?: string | null;
  notes?: string | null;
  sale_id?: string | null;
}

/**
 * Queue a customer repayment. The local balance is never mutated: confirmed
 * balances come from the server and queued repayments are subtracted as a
 * projected overlay. The repayment only becomes confirmed when the server
 * accepts the operation, which claims the op id and applies it once.
 */
export async function createCreditPaymentLocal(
  userId: string,
  input: CreditPaymentInput,
): Promise<string> {
  if (!input.customer_id) throw new Error("Customer is required");
  if (!Number.isFinite(input.amount) || input.amount <= 0) {
    throw new Error("Amount must be positive");
  }

  const id = uuid();
  const createdAt = nowIso();
  const data = {
    id,
    customer_id: input.customer_id,
    sale_id: input.sale_id ?? null,
    amount: input.amount,
    method: input.method,
    reference: input.reference || null,
    notes: input.notes || null,
    received_by: userId,
    created_at: createdAt,
  };

  await putRecord("credit_payments", id, data, "pending");
  await enqueueOp({
    op_id: uuid(),
    user_id: userId,
    type: "credit_payment.create",
    target: `credit_payments:${id}`,
    payload: {
      id,
      customer_id: input.customer_id,
      sale_id: input.sale_id ?? null,
      amount: input.amount,
      method: input.method,
      reference: input.reference || null,
      notes: input.notes || null,
    },
  });
  syncEngine.notifyQueueChanged();
  return id;
}

export interface PendingCreditPayment {
  id: string;
  customer_id: string;
  amount: number;
  method: string;
  created_at: string;
}

/** Queued repayments not yet accepted by the server (never counts failures). */
export async function getPendingCreditPayments(userId: string): Promise<PendingCreditPayment[]> {
  if (!userId) return [];
  const ops = await listOutbox(userId);
  return ops
    .filter((op) => op.type === "credit_payment.create" && (op.status === "pending" || op.status === "sending"))
    .map((op) => ({
      id: String(op.payload.id ?? op.op_id),
      customer_id: String(op.payload.customer_id ?? ""),
      amount: Number(op.payload.amount ?? 0),
      method: String(op.payload.method ?? "cash"),
      created_at: new Date(op.created_at).toISOString(),
    }));
}

export async function pendingCreditByCustomer(userId: string): Promise<Map<string, number>> {
  const map = new Map<string, number>();
  for (const payment of await getPendingCreditPayments(userId)) {
    if (!payment.customer_id) continue;
    map.set(payment.customer_id, (map.get(payment.customer_id) ?? 0) + payment.amount);
  }
  return map;
}

// ---------------------------------------------------------------- suppliers / stores

export interface SupplierInput {
  name: string;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  contact_person?: string | null;
  notes?: string | null;
  is_active: boolean;
}

export async function createSupplierLocal(userId: string, input: SupplierInput): Promise<string> {
  const id = uuid();
  const data = { id, ...input, created_at: nowIso(), updated_at: nowIso() };
  await putRecord("suppliers", id, data, "pending");
  await enqueueOp({
    op_id: uuid(),
    user_id: userId,
    type: "supplier.create",
    target: `suppliers:${id}`,
    payload: data,
  });
  syncEngine.notifyQueueChanged();
  return id;
}

export async function updateSupplierLocal(
  userId: string,
  id: string,
  input: SupplierInput,
): Promise<void> {
  const local = await getRecord<Record<string, unknown>>("suppliers", id);
  const meta = await getRecordMeta("suppliers", id);
  const data = { ...(local ?? {}), ...input, id, updated_at: nowIso() };
  await putRecord("suppliers", id, data, "pending");
  const base = await chainedBase(userId, `suppliers:${id}`, meta?.server_updated_at);
  await enqueueOp({
    op_id: uuid(),
    user_id: userId,
    type: "supplier.update",
    target: `suppliers:${id}`,
    payload: { id, ...input, ...(base ? { _base_updated_at: base } : {}) },
  });
  syncEngine.notifyQueueChanged();
}

export async function createStoreLocal(
  userId: string,
  input: { name: string; code?: string | null; type: string; address?: string | null },
): Promise<string> {
  const id = uuid();
  const data = {
    id,
    name: input.name,
    code: input.code || null,
    type: input.type || "Main Warehouse",
    address: input.address || null,
    status: "active",
    created_at: nowIso(),
    updated_at: nowIso(),
  };
  await putRecord("stores", id, data, "pending");
  await enqueueOp({
    op_id: uuid(),
    user_id: userId,
    type: "store.create",
    target: `stores:${id}`,
    payload: data,
  });
  syncEngine.notifyQueueChanged();
  return id;
}

// ---------------------------------------------------------------- purchasing / transfers

export interface PurchaseOrderLineInput {
  product_id: string;
  quantity: number;
  unit_cost: number;
}

export async function createPurchaseOrderLocal(
  userId: string,
  input: {
    supplier_id: string;
    branch_id: string;
    payment_type: "paid_on_delivery" | "credit";
    payment_period?: number | null;
    due_date?: string | null;
    expected_date?: string | null;
    notes?: string | null;
    lines: PurchaseOrderLineInput[];
  },
): Promise<string> {
  const lines = input.lines.filter((l) => l.product_id && Number(l.quantity) > 0);
  if (!input.supplier_id || !input.branch_id) throw new Error("Supplier and branch required");
  if (!lines.length) throw new Error("Add at least one line");

  const id = uuid();
  const orderNo = `PO-${Date.now().toString().slice(-8)}`;
  const subtotal = lines.reduce((s, l) => s + Number(l.quantity) * Number(l.unit_cost), 0);
  const createdAt = nowIso();
  const order = {
    id,
    order_no: orderNo,
    supplier_id: input.supplier_id,
    branch_id: input.branch_id,
    status: "ordered",
    payment_type: input.payment_type,
    payment_period: input.payment_type === "credit" ? input.payment_period ?? null : null,
    due_date: input.payment_type === "credit" ? input.due_date ?? null : null,
    order_date: createdAt.slice(0, 10),
    expected_date: input.expected_date ?? null,
    received_date: null,
    subtotal,
    tax: 0,
    total: subtotal,
    notes: input.notes ?? null,
    created_by: userId,
    created_at: createdAt,
    updated_at: createdAt,
  };
  await putRecord("purchase_orders", id, order, "pending");

  const items = lines.map((line) => {
    const itemId = uuid();
    return {
      id: itemId,
      purchase_order_id: id,
      product_id: line.product_id,
      quantity: Number(line.quantity),
      unit_cost: Number(line.unit_cost),
      received_qty: 0,
      subtotal: Number(line.quantity) * Number(line.unit_cost),
      created_at: createdAt,
    };
  });
  for (const item of items) await putRecord("purchase_order_items", item.id, item, "pending");

  await enqueueOp({
    op_id: uuid(),
    user_id: userId,
    type: "purchase_order.create",
    target: `purchase_orders:${id}`,
    payload: {
      id,
      order_no: orderNo,
      supplier_id: input.supplier_id,
      branch_id: input.branch_id,
      payment_type: input.payment_type,
      payment_period: order.payment_period,
      due_date: order.due_date,
      expected_date: order.expected_date,
      notes: order.notes,
      items: items.map((i) => ({
        id: i.id,
        product_id: i.product_id,
        quantity: i.quantity,
        unit_cost: i.unit_cost,
      })),
    },
  });
  syncEngine.notifyQueueChanged();
  return id;
}

export interface PurchasePaymentInput {
  method: string;
  amount: number;
  reference?: string | null;
}

/**
 * Direct purchase (canonical PurchaseService::process): creates the purchase,
 * its lines and payments, and applies 'purchase' stock movements — locally via
 * the purchase.create op, remotely through SyncService → PurchaseService::process.
 */
export async function createPurchaseLocal(
  userId: string,
  input: {
    supplier_id?: string | null;
    store_id?: string | null;
    branch_id?: string | null;
    invoice_no?: string | null;
    due_date?: string | null;
    items: PurchaseOrderLineInput[];
    payments?: PurchasePaymentInput[];
  },
): Promise<void> {
  const items = input.items.filter((l) => l.product_id && Number(l.quantity) > 0);
  if (!items.length) throw new Error("Add at least one line");
  const payments = (input.payments ?? []).filter((p) => Number(p.amount) > 0);

  await enqueueOp({
    op_id: uuid(),
    user_id: userId,
    type: "purchase.create",
    target: null,
    payload: {
      supplier_id: input.supplier_id ?? null,
      store_id: input.store_id ?? null,
      branch_id: input.branch_id ?? null,
      invoice_no: input.invoice_no ?? null,
      due_date: input.due_date ?? null,
      items: items.map((l) => ({
        product_id: l.product_id,
        quantity: Number(l.quantity),
        unit_cost: Number(l.unit_cost),
      })),
      payments: payments.map((p) => ({
        method: p.method,
        amount: Number(p.amount),
        reference: p.reference ?? null,
      })),
    },
  });
  syncEngine.notifyQueueChanged();
}

export async function createTransferLocal(
  userId: string,
  input: {
    from_store_id: string;
    to_store_id: string;
    notes?: string | null;
    items: { product_id: string; quantity: number; unit_cost?: number }[];
  },
): Promise<string> {
  if (!input.from_store_id || !input.to_store_id) throw new Error("Select stores");
  if (input.from_store_id === input.to_store_id) throw new Error("Stores must differ");
  const lines = input.items.filter((i) => i.product_id && Number(i.quantity) > 0);
  if (!lines.length) throw new Error("Add at least one item");

  const id = uuid();
  const transferNo = `T-${Date.now().toString().slice(-8)}`;
  const createdAt = nowIso();
  const transfer = {
    id,
    transfer_no: transferNo,
    requested_by: userId,
    from_store_id: input.from_store_id,
    to_store_id: input.to_store_id,
    status: "draft",
    notes: input.notes ?? null,
    created_at: createdAt,
    updated_at: createdAt,
  };
  await putRecord("transfers", id, transfer, "pending");

  const items = lines.map((line) => ({
    id: uuid(),
    transfer_id: id,
    product_id: line.product_id,
    quantity: Number(line.quantity),
    unit_cost: Number(line.unit_cost ?? 0),
  }));
  for (const item of items) await putRecord("transfer_items", item.id, item, "pending");

  await enqueueOp({
    op_id: uuid(),
    user_id: userId,
    type: "transfer.create",
    target: `transfers:${id}`,
    payload: {
      id,
      transfer_no: transferNo,
      from_store_id: input.from_store_id,
      to_store_id: input.to_store_id,
      notes: input.notes ?? null,
      items: items.map((i) => ({ id: i.id, product_id: i.product_id, quantity: i.quantity, unit_cost: i.unit_cost })),
    },
  });
  syncEngine.notifyQueueChanged();
  return id;
}

// ---------------------------------------------------------------- deliveries / trips

export async function createDeliveryLocal(
  userId: string,
  input: {
    customer_id?: string | null;
    branch_id?: string | null;
    delivery_address?: string | null;
    contact_phone?: string | null;
    amount_due?: number;
    scheduled_for?: string | null;
    notes?: string | null;
  },
): Promise<string> {
  const id = uuid();
  const createdAt = nowIso();
  const data = {
    id,
    sale_id: null,
    customer_id: input.customer_id ?? null,
    branch_id: input.branch_id ?? null,
    driver_id: null,
    vehicle_id: null,
    status: "pending",
    delivery_address: input.delivery_address ?? null,
    contact_phone: input.contact_phone ?? null,
    scheduled_for: input.scheduled_for ?? null,
    dispatched_at: null,
    delivered_at: null,
    amount_due: Number(input.amount_due ?? 0),
    amount_collected: 0,
    notes: input.notes ?? null,
    created_by: userId,
    created_at: createdAt,
    updated_at: createdAt,
  };
  await putRecord("deliveries", id, data, "pending");
  await enqueueOp({
    op_id: uuid(),
    user_id: userId,
    type: "delivery.create",
    target: `deliveries:${id}`,
    payload: {
      id,
      customer_id: data.customer_id,
      branch_id: data.branch_id,
      delivery_address: data.delivery_address,
      contact_phone: data.contact_phone,
      amount_due: data.amount_due,
      scheduled_for: data.scheduled_for,
      notes: data.notes,
    },
  });
  syncEngine.notifyQueueChanged();
  return id;
}

export async function updateDeliveryStatusLocal(
  userId: string,
  id: string,
  status: "in_transit" | "cancelled" | "failed",
): Promise<void> {
  const local = await getRecord<Record<string, unknown>>("deliveries", id);
  const meta = await getRecordMeta("deliveries", id);
  const data = {
    ...(local ?? { id }),
    id,
    status,
    ...(status === "in_transit" ? { dispatched_at: nowIso() } : {}),
    updated_at: nowIso(),
  };
  await putRecord("deliveries", id, data, "pending");
  const base = await chainedBase(userId, `deliveries:${id}`, meta?.server_updated_at);
  await enqueueOp({
    op_id: uuid(),
    user_id: userId,
    type: "delivery.status",
    target: `deliveries:${id}`,
    payload: { id, status, ...(base ? { _base_updated_at: base } : {}) },
  });
  syncEngine.notifyQueueChanged();
}

export async function openTripLocal(
  userId: string,
  input: { vehicle_id?: string | null; start_odometer?: number | null; notes?: string | null },
): Promise<string> {
  const id = uuid();
  const startedAt = nowIso();
  const data = {
    id,
    driver_id: userId,
    vehicle_id: input.vehicle_id ?? null,
    started_at: startedAt,
    ended_at: null,
    start_odometer: input.start_odometer ?? null,
    end_odometer: null,
    notes: input.notes ?? null,
    created_at: startedAt,
    updated_at: startedAt,
  };
  await putRecord("trips", id, data, "pending");
  await enqueueOp({
    op_id: uuid(),
    user_id: userId,
    type: "trip.create",
    target: `trips:${id}`,
    payload: {
      id,
      driver_id: userId,
      vehicle_id: data.vehicle_id,
      started_at: startedAt,
      start_odometer: data.start_odometer,
      notes: data.notes,
    },
  });
  syncEngine.notifyQueueChanged();
  return id;
}

export async function closeTripLocal(
  userId: string,
  id: string,
  input: { end_odometer?: number | null; notes?: string | null },
): Promise<void> {
  const local = await getRecord<Record<string, unknown>>("trips", id);
  const endedAt = nowIso();
  const data = {
    ...(local ?? { id }),
    id,
    ended_at: endedAt,
    end_odometer: input.end_odometer ?? null,
    notes: input.notes ?? local?.notes ?? null,
    updated_at: endedAt,
  };
  await putRecord("trips", id, data, "pending");
  await enqueueOp({
    op_id: uuid(),
    user_id: userId,
    type: "trip.close",
    target: `trips:${id}`,
    payload: { id, ended_at: endedAt, end_odometer: input.end_odometer ?? null, notes: input.notes ?? null },
  });
  syncEngine.notifyQueueChanged();
}
