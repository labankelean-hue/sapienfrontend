import type Database from 'better-sqlite3';
import { ApiError, hashPassword, nowSql, uuid, type Row } from './util';
import {
  audit, authorize, emitChange, emitForRow, isTsBoth, isTsCreated, isTsUpdatedOnly, rowToApi, type Ctx,
} from './resources';

const ADMINS = ['admin', 'super_admin'];
const MANAGERS = ['manager', 'admin', 'super_admin'];
const STAFF = ['cashier', 'manager', 'admin', 'super_admin'];
const INBOUND = new Set(['purchase', 'return', 'customer_return', 'transfer_in', 'opening', 'inventory_count']);

function hasRole(user: { roles: string[] }, list: string[]) {
  return (user.roles ?? []).some((r) => list.includes(r));
}
function getV(input: Row, ...keys: string[]): unknown {
  for (const k of keys) if (input[k] !== undefined) return input[k];
  return undefined;
}
function num(v: unknown, d = 0): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : d;
}
function str(v: unknown): string | null {
  return v === undefined || v === null ? null : String(v);
}

/** Parse a product's wholesale_tiers column (JSON text or array) into tiers. */
function wholesaleTiers(product: Row): { min_qty: number; unit_price: number }[] {
  const raw = product.wholesale_tiers;
  if (raw == null) return [];
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((t) => ({ min_qty: num((t as Row)?.min_qty, 0), unit_price: num((t as Row)?.unit_price, NaN) }))
      .filter((t) => t.min_qty > 0 && Number.isFinite(t.unit_price));
  } catch {
    return [];
  }
}

/** Server-mirrored wholesale unit price: best volume tier <= qty, else flat price. */
function wholesaleUnitPrice(product: Row, qty: number): number {
  let best: { min: number; price: number } | null = null;
  for (const t of wholesaleTiers(product)) {
    if (qty + 0.0005 >= t.min_qty && (!best || t.min_qty > best.min)) {
      best = { min: t.min_qty, price: t.unit_price };
    }
  }
  if (best) return best.price;
  return num(product.wholesale_price ?? product.selling_price, 0);
}

/** Normalize wholesale_tiers for SQLite storage (TEXT column). */
function normalizeTiers(v: unknown): string | null {
  if (v == null) return null;
  if (typeof v === 'string') {
    try { JSON.parse(v); return v; } catch { return null; }
  }
  if (Array.isArray(v)) return JSON.stringify(v);
  return null;
}
function rand6(): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  let s = '';
  for (let i = 0; i < 6; i++) s += chars[Math.floor(Math.random() * chars.length)];
  return s;
}
function ymd(): string {
  const d = new Date();
  return `${String(d.getUTCFullYear()).slice(2)}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}`;
}

function getRow(db: Database.Database, table: string, id: unknown): Row | null {
  if (!id) return null;
  return (db.prepare(`SELECT * FROM "${table}" WHERE id = ?`).get(String(id)) as Row) ?? null;
}

function insertRow(db: Database.Database, table: string, data: Row): Row {
  const now = nowSql();
  const out = { ...data };
  if (!out.id) out.id = uuid();
  if ((isTsBoth(table) || isTsCreated(table)) && !out.created_at) out.created_at = now;
  if (isTsBoth(table)) out.updated_at = now;
  if (isTsUpdatedOnly(table)) out.updated_at = now;
  const keys = Object.keys(out);
  db.prepare(`INSERT INTO "${table}" (${keys.map((k) => `"${k}"`).join(',')}) VALUES (${keys.map(() => '?').join(',')})`)
    .run(...keys.map((k) => toDb(table, k, out[k])));
  return db.prepare(`SELECT * FROM "${table}" WHERE id = ?`).get(out.id) as Row;
}

function toDb(table: string, col: string, v: unknown): unknown {
  if (v === undefined) return null;
  if (v === null) return null;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'object') return JSON.stringify(v);
  return v;
}

function updateRow(db: Database.Database, table: string, id: string, patch: Row): Row {
  const now = nowSql();
  const data = { ...patch };
  if (isTsBoth(table)) data.updated_at = now;
  const keys = Object.keys(data);
  if (keys.length) {
    db.prepare(`UPDATE "${table}" SET ${keys.map((k) => `"${k}" = ?`).join(', ')} WHERE id = ?`)
      .run(...keys.map((k) => toDb(table, k, data[k])), id);
  }
  return db.prepare(`SELECT * FROM "${table}" WHERE id = ?`).get(id) as Row;
}

/* ================================================================== */
/* StockService                                                         */
/* ================================================================== */

export function stockApply(db: Database.Database, user: { id: string; roles: string[] }, input: Row): string {
  const productId = str(getV(input, '_product_id', 'product_id'));
  const branchId = str(getV(input, '_branch_id', 'branch_id'));
  const type = String(getV(input, '_movement_type', 'movement_type') ?? 'adjustment');
  const quantity = num(getV(input, '_quantity', 'quantity'), NaN);
  const unitCost = num(getV(input, '_unit_cost', 'unit_cost'), 0);
  const reference = str(getV(input, '_reference', 'reference'));
  const notes = str(getV(input, '_notes', 'notes'));
  const approval = str(getV(input, '_approval_status')) ?? 'pending';
  const movementId = str(getV(input, '_id', 'id'));

  if (!productId || !getRow(db, 'products', productId)) throw new ApiError('Product not found', 422, 'VALIDATION_ERROR');
  if (!branchId || !getRow(db, 'branches', branchId)) throw new ApiError('Branch not found', 422, 'VALIDATION_ERROR');
  if (!Number.isFinite(quantity)) throw new ApiError('Quantity must be numeric', 422, 'VALIDATION_ERROR');
  if (movementId && !/^[0-9a-f-]{36}$/i.test(movementId)) throw new ApiError('Invalid stock movement id', 422, 'VALIDATION_ERROR');

  return db.transaction(() => {
    if (movementId && getRow(db, 'stock_movements', movementId)) return movementId;

    const delta = type === 'adjustment' || INBOUND.has(type) ? quantity : -quantity;

    let stock = db.prepare(`SELECT * FROM product_stock WHERE product_id = ? AND branch_id = ?`).get(productId, branchId) as Row | undefined;
    const next = num(stock?.quantity, 0) + delta;
    if (next < -0.0005) {
      throw new ApiError('Movement would make stock negative for this product at this branch', 422, 'INSUFFICIENT_STOCK');
    }

    const prefix = type === 'purchase' ? 'PUR' : type === 'sale' ? 'SAL' : type === 'adjustment' ? 'ADJ'
      : ['transfer_in', 'transfer_out', 'store_to_store', 'store_to_shop', 'branch_to_branch'].includes(type) ? 'TRF' : 'MOV';
    const txnNo = `${prefix}-${ymd()}-${rand6()}`;

    const movement = insertRow(db, 'stock_movements', {
      ...(movementId ? { id: movementId } : {}),
      transaction_no: txnNo,
      movement_type: type,
      product_id: productId,
      quantity,
      unit_cost: unitCost,
      branch_id: branchId,
      reference,
      notes,
      performed_by: user.id,
      user_id: user.id,
      approval_status: approval,
      created_at: nowSql(),
    });

    if (stock) {
      updateRow(db, 'product_stock', String(stock.id), { quantity: next });
    } else {
      insertRow(db, 'product_stock', { id: uuid(), product_id: productId, branch_id: branchId, quantity: next, updated_at: nowSql() });
    }
    const savedStock = db.prepare(`SELECT * FROM product_stock WHERE product_id = ? AND branch_id = ?`).get(productId, branchId) as Row;

    emitForRow(db, 'stock_movements', movement, 'insert', user.id);
    emitForRow(db, 'product_stock', savedStock, stock ? 'update' : 'insert', user.id);
    return String(movement.id);
  })();
}

export function stockApplyCount(db: Database.Database, user: { id: string; roles: string[] }, input: Row): Row {
  const productId = str(getV(input, '_product_id', 'product_id'));
  const branchId = str(getV(input, '_branch_id', 'branch_id'));
  const countedRaw = input.counted_quantity ?? input._counted_quantity;
  const snapshot = input.snapshot_quantity ?? input._snapshot_quantity ?? null;
  const notes = str(getV(input, '_notes', 'notes'));
  const movementId = str(getV(input, '_id', 'id'));

  if (!productId || !getRow(db, 'products', productId)) throw new ApiError('Product not found', 422, 'VALIDATION_ERROR');
  if (!branchId || !getRow(db, 'branches', branchId)) throw new ApiError('Branch not found', 422, 'VALIDATION_ERROR');
  if (!Number.isFinite(Number(countedRaw)) || Number(countedRaw) < 0) throw new ApiError('Counted quantity must be zero or positive', 422, 'VALIDATION_ERROR');
  if (movementId && !/^[0-9a-f-]{36}$/i.test(movementId)) throw new ApiError('Invalid stock movement id', 422, 'VALIDATION_ERROR');

  const counted = Number(countedRaw);

  return db.transaction(() => {
    if (movementId) {
      const existing = getRow(db, 'stock_movements', movementId);
      if (existing) {
        const info = (typeof existing.device_info === 'string' ? JSON.parse(existing.device_info) : existing.device_info) as Row ?? {};
        return {
          id: existing.id,
          counted_quantity: num(info.counted_quantity ?? existing.quantity, 0),
          previous_quantity: num(info.server_quantity_before, 0),
          delta: num(existing.quantity, 0),
        };
      }
    }

    const stock = db.prepare(`SELECT * FROM product_stock WHERE product_id = ? AND branch_id = ?`).get(productId, branchId) as Row | undefined;
    const previous = num(stock?.quantity, 0);
    const delta = Math.round((counted - previous) * 1e6) / 1e6;

    const movement = insertRow(db, 'stock_movements', {
      ...(movementId ? { id: movementId } : {}),
      transaction_no: `MOV-${ymd()}-${rand6()}`,
      movement_type: 'inventory_count',
      product_id: productId,
      branch_id: branchId,
      quantity: delta,
      unit_cost: 0,
      reference: 'physical_count',
      reason: `Physical count: counted ${counted}, system showed ${previous}`,
      notes,
      performed_by: user.id,
      user_id: user.id,
      approval_status: 'approved',
      device_info: JSON.stringify({
        counted_quantity: counted,
        device_snapshot_quantity: Number.isFinite(Number(snapshot)) ? Number(snapshot) : null,
        server_quantity_before: previous,
        applied_delta: delta,
      }),
      created_at: nowSql(),
    });

    if (stock) updateRow(db, 'product_stock', String(stock.id), { quantity: counted });
    else insertRow(db, 'product_stock', { id: uuid(), product_id: productId, branch_id: branchId, quantity: counted, updated_at: nowSql() });
    const savedStock = db.prepare(`SELECT * FROM product_stock WHERE product_id = ? AND branch_id = ?`).get(productId, branchId) as Row;

    emitForRow(db, 'stock_movements', movement, 'insert', user.id);
    emitForRow(db, 'product_stock', savedStock, stock ? 'update' : 'insert', user.id);

    return { id: movement.id, counted_quantity: counted, previous_quantity: previous, delta };
  })();
}

/* ================================================================== */
/* CreditService                                                        */
/* ================================================================== */

export function creditRecord(db: Database.Database, user: { id: string; roles: string[] }, input: Row): string {
  if (!hasRole(user, STAFF)) throw new ApiError('Forbidden', 403, 'FORBIDDEN');
  const customerId = str(getV(input, '_customer_id', 'customer_id'));
  const saleId = str(getV(input, '_sale_id', 'sale_id'));
  const amount = num(getV(input, '_amount', 'amount'), 0);
  const method = String(getV(input, '_method', 'method') ?? 'cash');
  const reference = str(getV(input, '_reference', 'reference'));
  const notes = str(getV(input, '_notes', 'notes'));
  const id = str(getV(input, '_id', 'id'));

  if (!customerId || !getRow(db, 'customers', customerId)) throw new ApiError('Customer not found', 422, 'VALIDATION_ERROR');
  if (amount <= 0) throw new ApiError('Amount must be positive', 422, 'VALIDATION_ERROR');
  if (saleId) {
    const linkedSale = getRow(db, 'sales', saleId);
    if (!linkedSale) throw new ApiError('Sale not found', 422, 'VALIDATION_ERROR');
    // Repayments may only be allocated to a sale owned by the same customer
    // (mirrors CreditService) — prevents cross-customer balance corruption.
    if (linkedSale.customer_id && String(linkedSale.customer_id) !== customerId) {
      throw new ApiError('Sale belongs to a different customer', 422, 'VALIDATION_ERROR');
    }
  }
  if (id && !/^[0-9a-f-]{36}$/i.test(id)) throw new ApiError('Invalid credit payment id', 422, 'VALIDATION_ERROR');

  return db.transaction(() => {
    if (id && getRow(db, 'credit_payments', id)) return id;

    const payment = insertRow(db, 'credit_payments', {
      ...(id ? { id } : {}),
      customer_id: customerId,
      sale_id: saleId,
      amount,
      method,
      reference,
      notes,
      received_by: user.id,
      created_at: nowSql(),
    });

    const customer = getRow(db, 'customers', customerId)!;
    updateRow(db, 'customers', customerId, { current_balance: Math.max(num(customer.current_balance) - amount, 0) });
    emitForRow(db, 'customers', getRow(db, 'customers', customerId), 'update', user.id);

    if (saleId) {
      const sale = getRow(db, 'sales', saleId)!;
      const newPaid = num(sale.amount_paid) + amount;
      const newBalance = Math.max(num(sale.balance_due) - amount, 0);
      updateRow(db, 'sales', saleId, {
        amount_paid: newPaid,
        balance_due: newBalance,
        payment_status: newBalance <= 0 ? 'paid' : 'partial',
      });
      emitForRow(db, 'sales', getRow(db, 'sales', saleId), 'update', user.id);
    }

    emitForRow(db, 'credit_payments', payment, 'insert', user.id);
    audit(db, 'credit_payments', String(payment.id), 'INSERT', user.id, null, rowToApi('credit_payments', payment));
    return String(payment.id);
  })();
}

/* ================================================================== */
/* PurchaseService::process — direct purchase with split payments        */
/* ================================================================== */

export function purchaseCreate(db: Database.Database, user: { id: string; roles: string[] }, input: Row): Row {
  if (!hasRole(user, MANAGERS)) throw new ApiError('Forbidden', 403, 'FORBIDDEN');

  const supplierId = str(getV(input, '_supplier_id', 'supplier_id'));
  const storeId = str(getV(input, '_store_id', 'store_id'));
  const branchId = str(getV(input, '_branch_id', 'branch_id'));
  const invoiceNo = str(getV(input, '_invoice_no', 'invoice_no'));
  const dueDate = str(getV(input, '_due_date', 'due_date'));
  const items = (getV(input, '_items', 'items') ?? []) as Row[];
  const payments = (getV(input, '_payments', 'payments') ?? []) as Row[];

  if (supplierId && !getRow(db, 'suppliers', supplierId)) throw new ApiError('Supplier not found', 422, 'VALIDATION_ERROR');
  if (!Array.isArray(items) || items.length === 0) throw new ApiError('No items', 422, 'VALIDATION_ERROR');

  let subtotal = 0;
  for (const item of items) {
    const qty = num(item?.quantity, 0);
    const cost = num(item?.unit_cost, 0);
    if (qty <= 0 || !item?.product_id) {
      throw new ApiError('Each item requires product_id and a positive quantity', 422, 'VALIDATION_ERROR');
    }
    subtotal += qty * cost;
  }
  const total = Math.round(subtotal * 100) / 100;
  let paid = 0;
  for (const p of payments) {
    const amount = num(p?.amount, 0);
    if (amount <= 0) throw new ApiError('Payment amounts must be positive', 422, 'VALIDATION_ERROR');
    paid += amount;
  }
  paid = Math.round(paid * 100) / 100;
  const balance = Math.max(total - paid, 0);
  const status = paid >= total ? 'paid' : paid > 0 ? 'partial' : 'credit';
  const purchaseNo = `P-${ymd()}-${rand6().toUpperCase()}`;

  return db.transaction(() => {
    const purchase = insertRow(db, 'purchases', {
      purchase_no: purchaseNo,
      supplier_id: supplierId,
      store_id: storeId,
      branch_id: branchId,
      subtotal: Math.round(subtotal * 100) / 100,
      tax: 0,
      total,
      amount_paid: paid,
      balance_due: balance,
      payment_status: status,
      invoice_no: invoiceNo,
      due_date: dueDate,
      received_by: user.id,
      created_at: nowSql(),
    });
    const purchaseId = String(purchase.id);

    for (const item of items) {
      const productId = String(item.product_id);
      if (!getRow(db, 'products', productId)) throw new ApiError('Product not found', 422, 'VALIDATION_ERROR');
      const qty = num(item.quantity, 0);
      const cost = num(item.unit_cost, 0);
      const itemRow = insertRow(db, 'purchase_items', {
        purchase_id: purchaseId,
        product_id: productId,
        batch_number: str(item.batch_number),
        quantity: qty,
        unit_cost: cost,
        subtotal: Math.round(qty * cost * 100) / 100,
      });
      emitForRow(db, 'purchase_items', itemRow, 'insert', user.id);
      if (branchId) {
        stockApply(db, user, {
          product_id: productId,
          branch_id: branchId,
          movement_type: 'purchase',
          quantity: qty,
          unit_cost: cost,
          reference: purchaseNo,
          _approval_status: 'approved',
        });
      }
    }

    for (const p of payments) {
      const payRow = insertRow(db, 'purchase_payments', {
        purchase_id: purchaseId,
        method: String(p?.method ?? 'cash'),
        amount: num(p?.amount, 0),
        reference: str(p?.reference),
        received_by: user.id,
        created_at: nowSql(),
      });
      emitForRow(db, 'purchase_payments', payRow, 'insert', user.id);
    }

    emitForRow(db, 'purchases', purchase, 'insert', user.id);
    audit(db, 'purchases', purchaseId, 'INSERT', user.id, null, rowToApi('purchases', purchase));
    return { purchase_id: purchaseId, purchase_no: purchaseNo, total, amount_paid: paid };
  })();
}

/* ================================================================== */
/* SaleService                                                          */
/* ================================================================== */

export function processSale(db: Database.Database, user: { id: string; roles: string[] }, input: Row): Row {
  if (!hasRole(user, STAFF)) throw new ApiError('Forbidden', 403, 'FORBIDDEN');

  const branchId = str(getV(input, '_branch_id', 'branch_id'));
  const shiftId = str(getV(input, '_shift_id', 'shift_id'));
  const customerId = str(getV(input, '_customer_id', 'customer_id'));
  const saleType = String(getV(input, '_sale_type', 'sale_type') ?? 'cash');
  const channel = String(getV(input, '_channel', 'channel') ?? 'retail').toLowerCase();
  const discount = num(getV(input, '_discount', 'discount'), 0);
  const tax = num(getV(input, '_tax', 'tax'), 0);
  if (discount < 0 || tax < 0) throw new ApiError('Discount and tax cannot be negative', 422, 'VALIDATION_ERROR');
  const notes = str(getV(input, '_notes', 'notes'));
  const items = (getV(input, '_items', 'items') ?? []) as Row[];
  const payments = (getV(input, '_payments', 'payments') ?? []) as Row[];

  if (!branchId || !getRow(db, 'branches', branchId)) throw new ApiError('Branch not found', 422, 'VALIDATION_ERROR');
  if (!['cash', 'credit'].includes(saleType)) throw new ApiError('Invalid sale type', 422, 'VALIDATION_ERROR');
  if (!['retail', 'wholesale'].includes(channel)) throw new ApiError('Invalid sale channel', 422, 'VALIDATION_ERROR');
  if (!Array.isArray(items) || items.length === 0) throw new ApiError('No items', 422, 'VALIDATION_ERROR');
  if (saleType === 'credit' && !customerId) throw new ApiError('Credit sale requires a customer', 422, 'VALIDATION_ERROR');
  if (customerId && !getRow(db, 'customers', customerId)) throw new ApiError('Customer not found', 422, 'VALIDATION_ERROR');
  if (shiftId && !getRow(db, 'shifts', shiftId)) throw new ApiError('Shift not found', 422, 'VALIDATION_ERROR');

  let subtotal = 0;
  const productIds: string[] = [];
  for (const item of items) {
    const qty = num(item.quantity, 0);
    const price = num(item.unit_price, 0);
    if (qty <= 0 || !item.product_id) throw new ApiError('Each item requires product_id and a positive quantity', 422, 'VALIDATION_ERROR');
    subtotal += qty * price;
    productIds.push(String(item.product_id));
  }

  const uniqueIds = [...new Set(productIds)];
  const products = new Map<string, Row>();
  for (const id of uniqueIds) {
    const p = getRow(db, 'products', id);
    if (!p) throw new ApiError('Product not found', 422, 'VALIDATION_ERROR');
    products.set(id, p);
  }

  // Wholesale policy rules mirror the server exactly so offline sales queue
  // with the same outcome the remote will produce on push.
  if (channel === 'wholesale') {
    if (tax !== 0) throw new ApiError('Wholesale sales are untaxed — tax must be 0', 422, 'WHOLESALE_TAX_NOT_ALLOWED');

    if (customerId) {
      const customer = getRow(db, 'customers', customerId);
      if (customer && num(customer.is_wholesale_account, 0) !== 1) {
        throw new ApiError(
          `Customer ${customer.name} is not a wholesale account`,
          422,
          'CUSTOMER_NOT_WHOLESALE_ELIGIBLE'
        );
      }
    }

    for (const item of items) {
      const product = products.get(String(item.product_id))!;
      const qty = num(item.quantity, 0);
      const expected = wholesaleUnitPrice(product, qty);
      const sent = num(item.unit_price, 0);
      if (Math.abs(sent - expected) > 0.005) {
        throw new ApiError(
          `Wholesale price mismatch for ${product.name}: expected ${expected}, got ${sent}`,
          422,
          'WHOLESALE_PRICE_MISMATCH'
        );
      }
      const moq = product.min_order_qty == null ? 0 : num(product.min_order_qty, 0);
      if (moq > 0 && qty + 0.0005 < moq) {
        throw new ApiError(
          `Minimum order quantity for ${product.name} is ${moq} (requested ${qty})`,
          422,
          'WHOLESALE_MOQ_NOT_MET'
        );
      }
      const pack = product.wholesale_pack_size == null ? 0 : num(product.wholesale_pack_size, 0);
      if (pack > 0) {
        const rem = qty % pack;
        if (rem > 0.0005 && Math.abs(rem - pack) > 0.0005) {
          throw new ApiError(
            `Wholesale sales of ${product.name} must be in multiples of ${pack} (requested ${qty})`,
            422,
            'WHOLESALE_PACK_SIZE'
          );
        }
      }
    }
  }

  const total = Math.round((subtotal - discount + tax) * 100) / 100;
  if (total < 0) throw new ApiError('Sale total cannot be negative', 422, 'VALIDATION_ERROR');
  let paid = 0;
  for (const p of payments) {
    const amount = num(p.amount, 0);
    if (amount <= 0) throw new ApiError('Payment amounts must be positive', 422, 'VALIDATION_ERROR');
    paid += amount;
  }
  paid = Math.round(paid * 100) / 100;
  const balance = Math.max(total - paid, 0);

  // Dedicated wholesale credit terms (mirrors SaleService): wholesale credit
  // sales check wholesale_credit_limit when set, else shared credit_limit.
  if (channel === 'wholesale' && saleType === 'credit' && customerId) {
    const customer = getRow(db, 'customers', customerId);
    if (customer) {
      const limit = customer.wholesale_credit_limit != null
        ? num(customer.wholesale_credit_limit, 0)
        : num(customer.credit_limit, 0);
      if (limit > 0 && num(customer.current_balance, 0) + balance > limit + 0.005) {
        throw new ApiError(
          `Wholesale credit limit exceeded for ${customer.name}: limit ${limit}, outstanding ${num(customer.current_balance, 0)}, this sale adds ${balance}`,
          422,
          'WHOLESALE_CREDIT_LIMIT_EXCEEDED'
        );
      }
    }
  }

  const status = saleType === 'credit' && paid <= 0 ? 'credit' : saleType === 'credit' && paid < total ? 'partial' : 'paid';
  if (saleType === 'cash' && paid < total) throw new ApiError('Cash sale not fully paid', 422, 'VALIDATION_ERROR');

  const receiptNo = `R-${ymd()}-${rand6()}`;

  // Canonical credit invoice: every credit sale owns exactly one invoice.
  // The id/number are minted here (before the transaction) and written back
  // onto `input` — which IS the op payload object — so the remote_outbox
  // entry queued after this call carries the same _invoice_id/_invoice_no
  // and the server adopts them verbatim (InvoiceService::issueForSale).
  // Offline-safe: UUID + random suffix cannot collide across devices.
  const isCreditSale = saleType === 'credit' && !!customerId;
  let invoiceId: string | null = null;
  let invoiceNo: string | null = null;
  if (isCreditSale) {
    invoiceId = str(getV(input, '_invoice_id', 'invoice_id')) ?? uuid();
    invoiceNo = str(getV(input, '_invoice_no', 'invoice_no')) ?? `INV-${ymd()}-${rand6()}`;
    input._invoice_id = invoiceId;
    input._invoice_no = invoiceNo;
  }

  return db.transaction(() => {
    // Stock assertion (SQLite serializes writers; still checked inside tx)
    const required = new Map<string, number>();
    for (const item of items) {
      const id = String(item.product_id);
      required.set(id, (required.get(id) ?? 0) + num(item.quantity, 0));
    }
    const shortages: Row[] = [];
    for (const [pid, qty] of required) {
      const st = db.prepare(`SELECT quantity FROM product_stock WHERE branch_id = ? AND product_id = ?`).get(branchId, pid) as Row | undefined;
      const available = num(st?.quantity, 0);
      if (qty > available + 0.0005) {
        shortages.push({
          product_id: pid,
          product_name: products.get(pid)?.name ?? pid,
          requested: qty,
          available,
        });
      }
    }
    if (shortages.length) {
      const labels = shortages.map((s) => `${s.product_name} (requested ${s.requested}, available ${s.available})`).join('; ');
      throw new ApiError(`Stock changed on another device: ${labels}`, 422, 'INSUFFICIENT_STOCK', { items: shortages });
    }

    const sale = insertRow(db, 'sales', {
      receipt_no: receiptNo,
      branch_id: branchId,
      cashier_id: user.id,
      shift_id: shiftId,
      customer_id: customerId,
      subtotal: Math.round(subtotal * 100) / 100,
      discount,
      tax,
      total,
      amount_paid: paid,
      balance_due: balance,
      sale_type: saleType,
      channel,
      payment_status: status,
      notes,
      created_at: nowSql(),
    });
    emitForRow(db, 'sales', sale, 'insert', user.id);

    for (const item of items) {
      const product = products.get(String(item.product_id))!;
      const qty = num(item.quantity, 0);
      const price = num(item.unit_price, 0);
      const cost = num(item.cost_price ?? product.cost_price, 0);

      const saleItem = insertRow(db, 'sale_items', {
        sale_id: sale.id,
        product_id: product.id,
        product_name: str(item.product_name) ?? String(product.name),
        quantity: qty,
        unit_price: price,
        price_tier: channel,
        cost_price: cost,
        subtotal: Math.round(qty * price * 100) / 100,
        created_at: nowSql(),
      });
      emitForRow(db, 'sale_items', saleItem, 'insert', user.id);

      // Stock movement 'sale' (emits stock_movements + product_stock changes)
      stockApply(db, user, {
        product_id: product.id,
        branch_id: branchId,
        movement_type: 'sale',
        quantity: qty,
        unit_cost: cost,
        reference: receiptNo,
      });
    }

    const validMethods = ['cash', 'mpesa', 'mpesa_till', 'mpesa_paybill', 'mpesa_stk', 'card', 'bank_transfer', 'credit', 'other', 'cheque', 'bank_deposit'];
    const CONFIG_REQUIRED = ['mpesa_till', 'mpesa_paybill', 'mpesa_stk'];
    let cash = 0, mpesa = 0, card = 0;
    for (const [pi, p] of payments.entries()) {
      const method = String(p.method ?? 'cash');
      if (!validMethods.includes(method)) throw new ApiError(`Invalid payment method [${method}]`, 422, 'VALIDATION_ERROR');
      const amount = num(p.amount, 0);
      if (amount <= 0) throw new ApiError('Payment amounts must be positive', 422, 'VALIDATION_ERROR');

      // Effective payment config: branch row wins over 'default'. Mirrors
      // PaymentConfigService::effective — empty map means legacy mode.
      const configs = db.prepare(
        `SELECT * FROM payment_configs WHERE method = ? AND scope_key IN (?, 'default') ORDER BY CASE WHEN scope_key = ? THEN 0 ELSE 1 END LIMIT 1`,
      ).all(method, branchId ?? 'default', branchId ?? '') as Row[];
      const config = configs[0] ?? null;

      let status = 'confirmed';
      let confirmation: string | null = 'manual';
      let provider = method.startsWith('mpesa') ? 'mpesa' : method;
      let destination: string | null = null;
      let transactionId = str(p.reference);
      let checkoutRequestId: string | null = null;

      if (CONFIG_REQUIRED.includes(method)) {
        if (!config) throw new ApiError(`Payment method [${method}] is not configured`, 422, 'PAYMENT_METHOD_NOT_CONFIGURED');
        if (num(config.enabled, 1) !== 1) throw new ApiError(`Payment method [${method}] is disabled by configuration`, 422, 'PAYMENT_METHOD_DISABLED');
        destination = str(config.destination_account);
        if (!destination) throw new ApiError(`No destination account configured for [${method}]`, 422, 'PAYMENT_DESTINATION_MISSING');
      } else if (config && num(config.enabled, 1) !== 1) {
        throw new ApiError(`Payment method [${method}] is disabled by configuration`, 422, 'PAYMENT_METHOD_DISABLED');
      } else if (config) {
        destination = str(config.destination_account);
      }

      if (method === 'mpesa_till' || method === 'mpesa_paybill') {
        const ref = str(p.reference);
        if (!ref) throw new ApiError('A transaction reference is required to confirm a Till/Paybill payment', 422, 'PAYMENT_REFERENCE_REQUIRED');
        transactionId = ref;
      } else if (method === 'mpesa_stk') {
        // STK is money only after provider confirmation: the local
        // stk_requests row must be 'success', amount-matched and unconsumed.
        checkoutRequestId = str(p.checkout_request_id);
        if (!checkoutRequestId) throw new ApiError('STK payment requires a confirmed checkout_request_id', 422, 'STK_NOT_CONFIRMED');
        const stk = db.prepare(`SELECT * FROM stk_requests WHERE checkout_request_id = ?`).get(checkoutRequestId) as Row | undefined;
        if (!stk) throw new ApiError('Unknown STK request', 422, 'STK_NOT_FOUND');
        if (stk.status !== 'success') throw new ApiError(`STK request is ${stk.status} — payment not confirmed`, 422, 'STK_NOT_CONFIRMED');
        if (stk.consumed_payment_id) throw new ApiError('STK request already consumed by another payment', 422, 'STK_ALREADY_USED');
        if (Math.abs(num(stk.amount) - amount) > 0.004) throw new ApiError('STK amount does not match payment amount', 422, 'STK_AMOUNT_MISMATCH');
        transactionId = str(stk.mpesa_receipt) ?? checkoutRequestId;
        confirmation = 'provider';
      } else if (method === 'mpesa') {
        // Legacy ambiguous channel: only an explicit confirmed status counts.
        const st = String(p.mpesa_status ?? '').toLowerCase();
        status = ['confirmed', 'success'].includes(st) ? 'confirmed' : 'pending';
      }

      const payment = insertRow(db, 'payments', {
        sale_id: sale.id,
        method,
        amount,
        status,
        provider,
        destination_account: destination,
        transaction_id: transactionId,
        checkout_request_id: checkoutRequestId,
        idempotency_key: str(p.idempotency_key) ?? `${str(getV(input, '_op_id')) ?? sale.id}:p${pi}`,
        confirmation: status === 'confirmed' ? confirmation : null,
        branch_id: branchId,
        confirmed_by: status === 'confirmed' ? user.id : null,
        confirmed_at: status === 'confirmed' ? nowSql() : null,
        reference: str(p.reference),
        mpesa_status: method === 'mpesa' ? str(p.mpesa_status) ?? 'stubbed' : null,
        received_by: user.id,
        created_at: nowSql(),
      });
      emitForRow(db, 'payments', payment, 'insert', user.id);

      if (method === 'mpesa_stk' && checkoutRequestId) {
        db.prepare(`UPDATE stk_requests SET consumed_payment_id = ?, updated_at = ? WHERE checkout_request_id = ?`)
          .run(String(payment.id), nowSql(), checkoutRequestId);
      }
      // Shift buckets count confirmed money only — mirrors SaleService.
      if (status === 'confirmed') {
        if (method === 'cash') cash += amount;
        else if (['mpesa', 'mpesa_till', 'mpesa_paybill', 'mpesa_stk'].includes(method)) mpesa += amount;
        else if (method === 'card') card += amount;
      }
    }

    if (saleType === 'credit' && balance > 0 && customerId) {
      const customer = getRow(db, 'customers', customerId)!;
      updateRow(db, 'customers', customerId, { current_balance: num(customer.current_balance) + balance });
      emitForRow(db, 'customers', getRow(db, 'customers', customerId), 'update', user.id);
    }

    // Invoice insert is inside the same transaction: a credit sale can never
    // commit without its invoice. Idempotent on sale_id/id so op retries and
    // pull-applied duplicates converge to one row. invoice_no collisions get
    // a fresh suffix (mirrors the server's retry loop).
    let invoice: Row | null = null;
    if (isCreditSale && invoiceId && invoiceNo) {
      const existing = db.prepare(`SELECT * FROM invoices WHERE sale_id = ? OR id = ?`).get(String(sale.id), invoiceId) as Row | undefined;
      if (existing) {
        // Mirrors InvoiceService::issueForSale — an invoice id already bound
        // to a different sale is a conflict, never silently adopted.
        if (String(existing.sale_id) !== String(sale.id)) {
          throw new ApiError('Invoice id belongs to a different sale', 409, 'INVOICE_CONFLICT');
        }
        invoice = existing;
      } else {
        let no = invoiceNo;
        for (let attempt = 0; attempt < 5; attempt++) {
          const clash = db.prepare(`SELECT id FROM invoices WHERE invoice_no = ?`).get(no) as Row | undefined;
          if (!clash) break;
          no = `INV-${ymd()}-${rand6()}`;
          if (attempt === 4) throw new ApiError('Could not allocate a unique invoice number', 500, 'INVOICE_NUMBER_EXHAUSTED');
        }
        invoice = insertRow(db, 'invoices', {
          id: invoiceId,
          invoice_no: no,
          sale_id: sale.id,
          customer_id: customerId,
          branch_id: branchId,
          cashier_id: user.id,
          created_at: nowSql(),
        });
        emitForRow(db, 'invoices', invoice, 'insert', user.id);
        audit(db, 'invoices', String(invoice.id), 'INSERT', user.id, null, rowToApi('invoices', invoice), String(invoice.invoice_no));
      }
    }

    if (shiftId) {
      const shift = getRow(db, 'shifts', shiftId)!;
      updateRow(db, 'shifts', shiftId, {
        total_sales: num(shift.total_sales) + total,
        total_cash: num(shift.total_cash) + cash,
        total_mpesa: num(shift.total_mpesa) + mpesa,
        total_card: num(shift.total_card) + card,
        total_credit: num(shift.total_credit) + balance,
        expected_cash: num(shift.expected_cash) + cash,
      });
      emitForRow(db, 'shifts', getRow(db, 'shifts', shiftId), 'update', user.id);
    }

    audit(db, 'sales', String(sale.id), 'INSERT', user.id, null, rowToApi('sales', sale), receiptNo);

    return { sale_id: sale.id, receipt_no: receiptNo, invoice_id: invoice?.id ?? null, invoice_no: invoice?.invoice_no ?? null, total, balance_due: balance };
  })();
}

/* ================================================================== */
/* Store-level stock workflows + offline queue (mirror Laravel         */
/* StockService::adjustForStore / transferBetweenStores and            */
/* OfflineService::enqueue)                                            */
/* ================================================================== */

export function stockAdjustForStore(db: Database.Database, user: { id: string; roles: string[] }, input: Row): Row {
  if (!hasRole(user, MANAGERS)) throw new ApiError('Forbidden', 403, 'FORBIDDEN');

  const storeId = input._store_id;
  const store = storeId ? getRow(db, 'stores', storeId) : null;
  if (!store) throw new ApiError('Store not found', 404, 'NOT_FOUND');
  if (!store.branch_id) throw new ApiError('Store is not linked to a branch', 422, 'VALIDATION_ERROR');

  const change = Number(input._quantity_change ?? 0);
  const movementId = stockApply(db, user, {
    product_id: input._product_id,
    branch_id: store.branch_id,
    movement_type: 'adjustment',
    quantity: change,
    reference: input._reason ?? null,
    notes: input._reason ?? null,
  });

  const st = db.prepare(`SELECT quantity FROM product_stock WHERE product_id = ? AND branch_id = ?`)
    .get(String(input._product_id), String(store.branch_id)) as Row | undefined;

  return { success: true, new_quantity: num(st?.quantity, 0), movement_id: movementId, message: 'Stock adjusted' };
}

export function stockTransferStores(db: Database.Database, user: { id: string; roles: string[] }, input: Row): Row {
  if (!hasRole(user, MANAGERS)) throw new ApiError('Forbidden', 403, 'FORBIDDEN');

  const from = input._from_store_id ? getRow(db, 'stores', input._from_store_id) : null;
  const to = input._to_store_id ? getRow(db, 'stores', input._to_store_id) : null;
  if (!from || !to) throw new ApiError('Store not found', 404, 'NOT_FOUND');
  if (!from.branch_id || !to.branch_id) throw new ApiError('Stores must be linked to branches', 422, 'VALIDATION_ERROR');

  const quantity = Number(input._quantity ?? 0);
  if (quantity <= 0) throw new ApiError('Quantity must be positive', 422, 'VALIDATION_ERROR');

  let movementNo: string | null = null;
  db.transaction(() => {
    movementNo = stockApply(db, user, {
      product_id: input._product_id,
      branch_id: from.branch_id,
      movement_type: 'transfer_out',
      quantity,
      reference: 'store-to-store',
    });
    stockApply(db, user, {
      product_id: input._product_id,
      branch_id: to.branch_id,
      movement_type: 'transfer_in',
      quantity,
      reference: 'store-to-store',
    });
  })();

  return { success: true, movement_no: movementNo, message: 'Stock transferred' };
}

export function offlineEnqueue(db: Database.Database, user: { id: string; roles: string[] }, input: Row): Row {
  // Mirrors OfflineService::enqueue — callers may only queue for their own
  // user_id unless they are an admin.
  const actionType = input._action_type ?? input.action_type;
  const payload = input._payload ?? input.payload;
  if (!actionType) throw new ApiError('Action type required', 422, 'VALIDATION_ERROR');
  if (payload === undefined || payload === null) throw new ApiError('Payload required', 422, 'VALIDATION_ERROR');

  const requestedUser = str(input._user_id ?? input.user_id);
  const isAdmin = hasRole(user, ADMINS);
  if (requestedUser && requestedUser !== user.id && !isAdmin) {
    throw new ApiError('Forbidden', 403, 'FORBIDDEN');
  }

  const id = uuid();
  db.prepare(`INSERT INTO offline_queue (id, device_id, user_id, action_type, payload, status, attempts, created_at, updated_at) VALUES (?,?,?,?,?, 'pending', 0, ?, ?)`)
    .run(id, str(input._device_id ?? input.device_id), requestedUser ?? user.id, String(actionType), JSON.stringify(payload), nowSql(), nowSql());

  return { id };
}

/* ================================================================== */
/* StaffService                                                         */
/* ================================================================== */

export function staffCreate(db: Database.Database, actor: { id: string; roles: string[] }, input: Row): Row {
  if (!hasRole(actor, ADMINS)) throw new ApiError('Forbidden: admin only', 403, 'FORBIDDEN');

  const fullName = String(input.full_name ?? '').trim();
  const email = String(input.email ?? '').trim().toLowerCase();
  const phone = String(input.phone ?? '').trim();
  const password = String(input.password ?? '');
  const role = String(input.role ?? '');
  const branchId = str(input.branch_id);
  const ROLES = ['super_admin', 'admin', 'manager', 'cashier', 'distributor', 'driver'];

  if (!fullName) throw new ApiError('Full name required', 422, 'VALIDATION_ERROR');
  if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new ApiError('A valid email is required', 422, 'VALIDATION_ERROR');
  if (!phone) throw new ApiError('Phone required', 422, 'VALIDATION_ERROR');
  if (password.length < 6) throw new ApiError('Password must be at least 6 characters', 422, 'VALIDATION_ERROR');
  if (!ROLES.includes(role)) throw new ApiError('Invalid role', 422, 'VALIDATION_ERROR');
  if (getRow(db, 'users', '') === null && db.prepare(`SELECT id FROM users WHERE email = ?`).get(email)) {
    throw new ApiError('A user with this email already exists', 422, 'VALIDATION_ERROR');
  }

  return db.transaction(() => {
    const user = insertRow(db, 'users', { name: fullName, email, password: hashPassword(password) });
    insertRow(db, 'profiles', {
      id: user.id, full_name: fullName, phone, email, branch_id: branchId, is_active: true,
    });
    insertRow(db, 'user_roles', { user_id: user.id, role, created_at: nowSql() });
    audit(db, 'profiles', String(user.id), 'INSERT', actor.id, null, { email, role });
    return { id: user.id };
  })();
}

/* ================================================================== */
/* SyncService — offline operation handlers                             */
/* ================================================================== */

const OP_ONLY_FIELDS = /^_/;

function stripInternal(payload: Row): Row {
  const out: Row = {};
  for (const [k, v] of Object.entries(payload)) if (!OP_ONLY_FIELDS.test(k)) out[k] = v;
  return out;
}

function pick(payload: Row, keys: string[]): Row {
  const out: Row = {};
  for (const k of keys) if (k in payload) out[k] = payload[k];
  return out;
}

function baseConflictCheck(db: Database.Database, table: string, payload: Row): void {
  const base = payload._base_updated_at;
  const id = payload.id;
  if (!base || !id) return;
  const row = getRow(db, table, id);
  if (!row) throw new ApiError(`${table} not found`, 404, 'NOT_FOUND');
  const current = row.updated_at ? String(row.updated_at).replace(' ', 'T') + 'Z' : null;
  const baseNorm = String(base).replace('T', ' ').slice(0, 19);
  const curNorm = current ? current.replace('T', ' ').slice(0, 19) : null;
  if (curNorm && baseNorm !== curNorm) {
    throw new ApiError('Version conflict', 409, 'CONFLICT', { server: rowToApi(table, row) });
  }
}

/** Op types the local engine can fully process. Others are remote-only. */
export const LOCAL_OP_TYPES = new Set([
  'customer.create', 'customer.update', 'customer.delete',
  'product.create', 'product.update',
  'profile.update',
  'shift.open', 'shift.close',
  'sale.create',
  'credit_payment.create',
  'stock_movement.create', 'stock_count.create',
  'supplier.create', 'supplier.update', 'store.create',
  'purchase.create',
]);

export const REMOTE_ONLY_OP_TYPES = new Set([
  'purchase_order.create', 'transfer.create',
  'delivery.create', 'delivery.status',
  'trip.create', 'trip.close',
]);

export interface OpOutcome {
  status: 'accepted' | 'duplicate' | 'rejected' | 'conflict' | 'retryable';
  result?: unknown;
  error?: string;
  code?: string;
  server?: unknown;
}

export function executeOnce(db: Database.Database, user: { id: string; roles: string[] }, opId: string, type: string, fn: () => unknown): OpOutcome {
  const existing = db.prepare(`SELECT * FROM sync_operations WHERE op_id = ?`).get(opId) as Row | undefined;
  if (existing && existing.status === 'done') {
    return { status: 'duplicate', result: existing.response ? JSON.parse(String(existing.response)) : null };
  }
  try {
    return db.transaction(() => {
      db.prepare(`INSERT INTO sync_operations (op_id, user_id, type, status, created_at) VALUES (?,?,?,?,?)`)
        .run(opId, user.id, type, 'processing', nowSql());
      const result = fn();
      db.prepare(`UPDATE sync_operations SET status = 'done', response = ?, processed_at = ? WHERE op_id = ?`)
        .run(JSON.stringify(result ?? null), nowSql(), opId);
      return { status: 'accepted' as const, result };
    })();
  } catch (e) {
    const err = e as ApiError & { status?: number };
    if (err instanceof ApiError) {
      const code = err.code ?? 'ERROR';
      if (code === 'CONFLICT' || code === 'INSUFFICIENT_STOCK' || err.status === 409) {
        return { status: 'conflict', error: err.message, code, server: err.extra?.server ?? err.extra ?? null };
      }
      return {
        status: err.status >= 500 ? 'retryable' : 'rejected',
        error: err.message,
        code,
      };
    }
    return { status: 'retryable', error: 'Server error while processing operation', code: 'SERVER_ERROR' };
  }
}

export function processOperation(db: Database.Database, user: { id: string; roles: string[] }, op: { op_id: string; type: string; payload: Row }): OpOutcome {
  const opId = String(op.op_id ?? '');
  const type = String(op.type ?? '');
  const payload = (op.payload ?? {}) as Row;
  if (!opId || !type) return { status: 'rejected', error: 'op_id and type are required', code: 'VALIDATION_ERROR' };
  if (!LOCAL_OP_TYPES.has(type)) {
    return { status: 'rejected', error: `Unknown operation type [${type}]`, code: 'UNKNOWN_OPERATION' };
  }

  return executeOnce(db, user, opId, type, () => applyOp(db, user, type, payload));
}

function applyOp(db: Database.Database, user: { id: string; roles: string[] }, type: string, payload: Row): unknown {
  const ctx: Ctx = { db, user };

  switch (type) {
    case 'customer.create': {
      const id = str(payload.id) ?? uuid();
      if (getRow(db, 'customers', id)) return rowToApi('customers', getRow(db, 'customers', id)!);
      const clean = pick(stripInternal(payload), ['name', 'phone', 'email', 'address', 'credit_limit', 'current_balance', 'notes', 'is_active', 'is_wholesale_account', 'wholesale_credit_limit']);
      if (!clean.name || String(clean.name).trim() === '') throw new ApiError('Customer name is required', 422, 'VALIDATION_ERROR');
      authorize(ctx, 'customers', 'insert', null, clean);
      const row = insertRow(db, 'customers', {
        ...clean,
        id,
        credit_limit: num(clean.credit_limit, 0),
        current_balance: num(clean.current_balance, 0),
        is_active: clean.is_active ?? true,
        is_wholesale_account: clean.is_wholesale_account ?? 0,
        wholesale_credit_limit: clean.wholesale_credit_limit ?? null,
      });
      emitForRow(db, 'customers', row, 'insert', user.id);
      audit(db, 'customers', id, 'INSERT', user.id, null, rowToApi('customers', row));
      return rowToApi('customers', row);
    }
    case 'customer.update': {
      const id = String(payload.id ?? '');
      const row = getRow(db, 'customers', id);
      if (!row) throw new ApiError('Customer not found', 404, 'NOT_FOUND');
      baseConflictCheck(db, 'customers', payload);
      const clean = pick(stripInternal(payload), ['name', 'phone', 'email', 'address', 'credit_limit', 'notes', 'is_active', 'is_wholesale_account', 'wholesale_credit_limit']);
      authorize(ctx, 'customers', 'update', rowToApi('customers', row), clean);
      const before = rowToApi('customers', row);
      const saved = updateRow(db, 'customers', id, clean);
      emitForRow(db, 'customers', saved, 'update', user.id);
      audit(db, 'customers', id, 'UPDATE', user.id, before, rowToApi('customers', saved));
      return rowToApi('customers', saved);
    }
    case 'customer.delete': {
      const id = String(payload.id ?? '');
      const row = getRow(db, 'customers', id);
      if (!row) return { id, deleted: true };
      authorize(ctx, 'customers', 'delete', rowToApi('customers', row), {});
      const before = rowToApi('customers', row);
      db.prepare(`DELETE FROM customers WHERE id = ?`).run(id);
      emitChange(db, 'customers', id, 'delete', null, user.id);
      audit(db, 'customers', id, 'DELETE', user.id, before, null);
      return { id, deleted: true };
    }
    case 'product.create': {
      const id = str(payload.id) ?? uuid();
      if (getRow(db, 'products', id)) return rowToApi('products', getRow(db, 'products', id)!);
      const clean = pick(stripInternal(payload), ['name', 'sku', 'barcode', 'category_id', 'unit', 'pack_size', 'cost_price', 'selling_price', 'wholesale_price', 'min_order_qty', 'wholesale_pack_size', 'wholesale_tiers', 'reorder_level', 'description', 'image_url', 'is_active']);
      if ('wholesale_tiers' in clean) clean.wholesale_tiers = normalizeTiers(clean.wholesale_tiers);
      if (!clean.name || String(clean.name).trim() === '') throw new ApiError('Product name is required', 422, 'VALIDATION_ERROR');
      const sku = clean.sku != null ? String(clean.sku).trim() : '';
      if (sku) {
        const dup = db.prepare(`SELECT id FROM products WHERE sku = ? AND id != ?`).get(sku, id);
        if (dup) throw new ApiError('SKU already exists', 422, 'VALIDATION_ERROR');
      }
      authorize(ctx, 'products', 'insert', null, clean);
      const row = insertRow(db, 'products', { ...clean, id, unit: clean.unit ?? 'piece', is_active: clean.is_active ?? true });
      emitForRow(db, 'products', row, 'insert', user.id);
      audit(db, 'products', id, 'INSERT', user.id, null, rowToApi('products', row));
      return rowToApi('products', row);
    }
    case 'product.update': {
      const id = String(payload.id ?? '');
      const row = getRow(db, 'products', id);
      if (!row) throw new ApiError('Product not found', 404, 'NOT_FOUND');
      baseConflictCheck(db, 'products', payload);
      const clean = pick(stripInternal(payload), ['name', 'sku', 'barcode', 'category_id', 'unit', 'pack_size', 'cost_price', 'selling_price', 'wholesale_price', 'min_order_qty', 'wholesale_pack_size', 'wholesale_tiers', 'reorder_level', 'description', 'image_url', 'is_active']);
      if ('wholesale_tiers' in clean) clean.wholesale_tiers = normalizeTiers(clean.wholesale_tiers);
      if ('name' in clean && String(clean.name).trim() === '') throw new ApiError('Product name is required', 422, 'VALIDATION_ERROR');
      const sku = clean.sku != null ? String(clean.sku).trim() : '';
      if (sku) {
        const dup = db.prepare(`SELECT id FROM products WHERE sku = ? AND id != ?`).get(sku, id);
        if (dup) throw new ApiError('SKU already exists', 422, 'VALIDATION_ERROR');
      }
      authorize(ctx, 'products', 'update', rowToApi('products', row), clean);
      const before = rowToApi('products', row);
      const saved = updateRow(db, 'products', id, clean);
      emitForRow(db, 'products', saved, 'update', user.id);
      audit(db, 'products', id, 'UPDATE', user.id, before, rowToApi('products', saved));
      return rowToApi('products', saved);
    }
    case 'profile.update': {
      const profile = getRow(db, 'profiles', user.id);
      if (!profile) throw new ApiError('Profile not found', 404, 'NOT_FOUND');
      const clean = pick(stripInternal(payload), ['full_name', 'phone', 'photo_url']);
      const before = rowToApi('profiles', profile);
      const saved = updateRow(db, 'profiles', user.id, clean);
      emitForRow(db, 'profiles', saved, 'update', user.id);
      audit(db, 'profiles', user.id, 'UPDATE', user.id, before, rowToApi('profiles', saved));
      return rowToApi('profiles', saved);
    }
    case 'shift.open': {
      const id = str(payload.id) ?? uuid();
      if (getRow(db, 'shifts', id)) return rowToApi('shifts', getRow(db, 'shifts', id)!);
      const cashierId = str(payload.cashier_id) ?? user.id;
      const branchId = str(payload.branch_id);
      const openingCash = num(payload.opening_cash, 0);
      if (!branchId) throw new ApiError('Branch is required to open a shift', 422, 'VALIDATION_ERROR');
      authorize(ctx, 'shifts', 'insert', null, { cashier_id: cashierId });
      const openedAt = str(payload.opened_at) ?? nowSql();
      const row = insertRow(db, 'shifts', {
        id, cashier_id: cashierId, branch_id: branchId, status: 'open',
        opened_at: openedAt, opening_cash: openingCash, expected_cash: openingCash,
      });
      emitForRow(db, 'shifts', row, 'insert', user.id);
      audit(db, 'shifts', id, 'INSERT', user.id, null, rowToApi('shifts', row));
      return rowToApi('shifts', row);
    }
    case 'shift.close': {
      const id = String(payload.id ?? '');
      const shift = getRow(db, 'shifts', id);
      if (!shift) throw new ApiError('Shift not found', 404, 'NOT_FOUND');
      authorize(ctx, 'shifts', 'update', rowToApi('shifts', shift), {});
      const before = rowToApi('shifts', shift);
      const saved = updateRow(db, 'shifts', id, {
        status: 'closed',
        closed_at: str(payload.closed_at) ?? nowSql(),
        closing_cash: num(payload.closing_cash ?? shift.closing_cash, 0),
        ...(payload.notes !== undefined ? { notes: payload.notes } : {}),
      });
      emitForRow(db, 'shifts', saved, 'update', user.id);
      audit(db, 'shifts', id, 'UPDATE', user.id, before, rowToApi('shifts', saved));
      return rowToApi('shifts', saved);
    }
    case 'sale.create': {
      const result = processSale(db, user, payload);
      return result;
    }
    case 'credit_payment.create': {
      const id = creditRecord(db, user, payload);
      return { id };
    }
    case 'stock_movement.create': {
      if (!hasRole(user, MANAGERS)) throw new ApiError('Forbidden', 403, 'FORBIDDEN');
      const id = stockApply(db, user, payload);
      return rowToApi('stock_movements', getRow(db, 'stock_movements', id)!) ?? { id };
    }
    case 'stock_count.create': {
      if (!hasRole(user, MANAGERS)) throw new ApiError('Forbidden', 403, 'FORBIDDEN');
      return stockApplyCount(db, user, payload);
    }
    case 'supplier.create': {
      const id = str(payload.id) ?? uuid();
      if (getRow(db, 'suppliers', id)) return rowToApi('suppliers', getRow(db, 'suppliers', id)!);
      const clean = pick(stripInternal(payload), ['name', 'code', 'contact_person', 'phone', 'phone_alt', 'email', 'website', 'kra_pin', 'registration_no', 'bank_details', 'payment_terms', 'credit_limit', 'payment_period', 'due_days', 'address', 'notes', 'status', 'is_active']);
      if (!clean.name || String(clean.name).trim() === '') throw new ApiError('Supplier name is required', 422, 'VALIDATION_ERROR');
      authorize(ctx, 'suppliers', 'insert', null, clean);
      const row = insertRow(db, 'suppliers', { ...clean, id, is_active: clean.is_active ?? true });
      emitForRow(db, 'suppliers', row, 'insert', user.id);
      audit(db, 'suppliers', id, 'INSERT', user.id, null, rowToApi('suppliers', row));
      return rowToApi('suppliers', row);
    }
    case 'supplier.update': {
      const id = String(payload.id ?? '');
      const row = getRow(db, 'suppliers', id);
      if (!row) throw new ApiError('Supplier not found', 404, 'NOT_FOUND');
      baseConflictCheck(db, 'suppliers', payload);
      const clean = pick(stripInternal(payload), ['name', 'code', 'contact_person', 'phone', 'phone_alt', 'email', 'website', 'kra_pin', 'registration_no', 'bank_details', 'payment_terms', 'credit_limit', 'payment_period', 'due_days', 'address', 'notes', 'status', 'is_active']);
      if ('name' in clean && String(clean.name).trim() === '') throw new ApiError('Supplier name is required', 422, 'VALIDATION_ERROR');
      authorize(ctx, 'suppliers', 'update', rowToApi('suppliers', row), clean);
      const before = rowToApi('suppliers', row);
      const saved = updateRow(db, 'suppliers', id, clean);
      emitForRow(db, 'suppliers', saved, 'update', user.id);
      audit(db, 'suppliers', id, 'UPDATE', user.id, before, rowToApi('suppliers', saved));
      return rowToApi('suppliers', saved);
    }
    case 'purchase.create': {
      return purchaseCreate(db, user, payload);
    }
    case 'store.create': {
      const id = str(payload.id) ?? uuid();
      if (getRow(db, 'stores', id)) return rowToApi('stores', getRow(db, 'stores', id)!);
      const clean = pick(stripInternal(payload), ['name', 'code', 'type', 'branch_id', 'manager', 'phone', 'email', 'address', 'capacity', 'status']);
      if (!clean.name || String(clean.name).trim() === '') throw new ApiError('Store name is required', 422, 'VALIDATION_ERROR');
      authorize(ctx, 'stores', 'insert', null, clean);
      const row = insertRow(db, 'stores', { ...clean, id, type: clean.type ?? 'Main Warehouse', status: clean.status ?? 'active' });
      emitForRow(db, 'stores', row, 'insert', user.id);
      audit(db, 'stores', id, 'INSERT', user.id, null, rowToApi('stores', row));
      return rowToApi('stores', row);
    }
    default:
      throw new ApiError(`Unknown operation type [${type}]`, 422, 'UNKNOWN_OPERATION');
  }
}
