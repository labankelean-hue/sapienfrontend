// Parity / invariant tests for the localapi canonical services.
// Run: npm run compile && node test/parity.test.js
// Uses an isolated temp SQLite DB — never touches the real app database.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { openDb } = require('../dist-electron/localapi/util');
const svc = require('../dist-electron/localapi/services');
const { canReadTable, scopedWhere, authorize } = require('../dist-electron/localapi/resources');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sapien-parity-'));
const db = openDb(path.join(tmp, 'test.db'));

const q = (sql, ...args) => db.prepare(sql).get(...args);
const qa = (sql, ...args) => db.prepare(sql).all(...args);
const now = new Date().toISOString().slice(0, 19).replace('T', ' ');

/* ---------------- seed ---------------- */
const uid = 'u-manager', bid = 'b1', pid = 'p1', cid = 'c1', sid = 's1', shid = 'sh1';
db.prepare(`INSERT INTO users (id,name,email,password,created_at) VALUES (?,?,?,?,?)`)
  .run(uid, 'Manager', 'm@test', 'x', now);
db.prepare(`INSERT INTO user_roles (id,user_id,role,created_at) VALUES (?,?,?,?)`)
  .run('r1', uid, 'manager', now);
db.prepare(`INSERT INTO branches (id,name,created_at) VALUES (?,?,?)`).run(bid, 'Main', now);
db.prepare(`INSERT INTO products (id,name,sku,cost_price,selling_price,created_at,updated_at) VALUES (?,?,?,?,?,?,?)`)
  .run(pid, 'Maize Flour 2kg', 'SKU-1', 50, 100, now, now);
db.prepare(`INSERT INTO product_stock (id,product_id,branch_id,quantity,updated_at) VALUES (?,?,?,?,?)`)
  .run('ps1', pid, bid, 20, now);
db.prepare(`INSERT INTO customers (id,name,phone,current_balance,created_at,updated_at) VALUES (?,?,?,?,?,?)`)
  .run(cid, 'Walk-in', '0700', 0, now, now);
db.prepare(`INSERT INTO suppliers (id,name,code,created_at,updated_at) VALUES (?,?,?,?,?)`)
  .run(sid, 'Supplier A', 'SUP-A', now, now);
const manager = { id: uid, roles: ['manager'] };
const cashier = { id: uid, roles: ['cashier'] };

let passed = 0;
function test(name, fn) {
  try { fn(); passed++; console.log(`PASS ${name}`); }
  catch (e) { console.log(`FAIL ${name}\n  ${e.message}`); process.exitCode = 1; }
}

/* ---------------- 1. cash sale ---------------- */
test('cash sale: totals, stock, payments, shift', () => {
  const before = q(`SELECT quantity FROM product_stock WHERE product_id=? AND branch_id=?`, pid, bid).quantity;
  const res = svc.processSale(db, manager, {
    branch_id: bid, shift_id: null, sale_type: 'cash',
    items: [{ product_id: pid, quantity: 2, unit_price: 100 }],
    payments: [{ method: 'cash', amount: 200 }],
  });
  const sale = q(`SELECT * FROM sales WHERE id=?`, res.sale_id);
  assert.equal(sale.total, 200);
  assert.equal(sale.subtotal, 200);
  assert.equal(sale.amount_paid, 200);
  assert.equal(sale.balance_due, 0);
  assert.equal(sale.payment_status, 'paid');
  const items = qa(`SELECT * FROM sale_items WHERE sale_id=?`, res.sale_id);
  assert.equal(items.length, 1);
  assert.equal(items[0].subtotal, 200);
  const stock = q(`SELECT quantity FROM product_stock WHERE product_id=? AND branch_id=?`, pid, bid).quantity;
  assert.equal(stock, before - 2);
  const pays = qa(`SELECT * FROM payments WHERE sale_id=?`, res.sale_id);
  assert.equal(pays.length, 1);
  assert.equal(pays[0].amount, 200);
  const mv = qa(`SELECT * FROM stock_movements WHERE product_id=? AND movement_type='sale'`, pid);
  assert.equal(mv.length, 1);
  assert.equal(mv[0].reference, res.receipt_no);
});

/* ---------------- 2. split payment ---------------- */
test('split payment cash+mpesa allocates to shift totals', () => {
  svc.processOperation(db, manager, { op_id: 'op-shift-1', type: 'shift.open', payload: { id: shid, branch_id: bid, opening_cash: 500 } });
  const res = svc.processSale(db, manager, {
    branch_id: bid, shift_id: shid, sale_type: 'cash',
    items: [{ product_id: pid, quantity: 1, unit_price: 150 }],
    payments: [{ method: 'cash', amount: 100 }, { method: 'mpesa', amount: 50, mpesa_status: 'confirmed' }],
  });
  const shift = q(`SELECT * FROM shifts WHERE id=?`, shid);
  assert.equal(shift.total_sales, 150);
  assert.equal(shift.total_cash, 100);
  assert.equal(shift.total_mpesa, 50);
  assert.equal(shift.total_credit, 0);
  assert.equal(shift.expected_cash, 600); // opening 500 + cash 100
  const pays = qa(`SELECT * FROM payments WHERE sale_id=? ORDER BY method`, res.sale_id);
  assert.equal(pays.length, 2);
});

/* ---------------- 3. credit sale + repayment ---------------- */
test('credit sale raises balance; repayment reduces it exactly once', () => {
  const res = svc.processSale(db, manager, {
    branch_id: bid, shift_id: null, sale_type: 'credit', customer_id: cid,
    items: [{ product_id: pid, quantity: 1, unit_price: 300 }],
    payments: [],
  });
  let cust = q(`SELECT current_balance FROM customers WHERE id=?`, cid);
  assert.equal(cust.current_balance, 300);
  let sale = q(`SELECT * FROM sales WHERE id=?`, res.sale_id);
  assert.equal(sale.payment_status, 'credit');
  assert.equal(sale.balance_due, 300);

  svc.processOperation(db, manager, { op_id: 'op-pay-1', type: 'credit_payment.create', payload: { customer_id: cid, sale_id: res.sale_id, amount: 100, method: 'cash' } });
  cust = q(`SELECT current_balance FROM customers WHERE id=?`, cid);
  assert.equal(cust.current_balance, 200);
  sale = q(`SELECT * FROM sales WHERE id=?`, res.sale_id);
  assert.equal(sale.amount_paid, 100);
  assert.equal(sale.balance_due, 200);
  assert.equal(sale.payment_status, 'partial');

  // idempotent replay of same op must not double-apply
  const again = svc.processOperation(db, manager, { op_id: 'op-pay-1', type: 'credit_payment.create', payload: { customer_id: cid, sale_id: res.sale_id, amount: 100, method: 'cash' } });
  assert.equal(again.status, 'duplicate');
  cust = q(`SELECT current_balance FROM customers WHERE id=?`, cid);
  assert.equal(cust.current_balance, 200);
});

/* ---------------- 4. purchase ---------------- */
test('purchase: items, stock-in, payment split, balance', () => {
  const before = q(`SELECT quantity FROM product_stock WHERE product_id=? AND branch_id=?`, pid, bid).quantity;
  const res = svc.purchaseCreate(db, manager, {
    supplier_id: sid, branch_id: bid,
    items: [{ product_id: pid, quantity: 5, unit_cost: 40 }],
    payments: [{ method: 'cash', amount: 100 }, { method: 'bank_transfer', amount: 100 }],
  });
  const po = q(`SELECT * FROM purchases WHERE id=?`, res.purchase_id);
  assert.equal(po.total, 200);
  assert.equal(po.amount_paid, 200);
  assert.equal(po.balance_due, 0);
  assert.equal(po.payment_status, 'paid');
  const pays = qa(`SELECT * FROM purchase_payments WHERE purchase_id=?`, res.purchase_id);
  assert.equal(pays.length, 2);
  const after = q(`SELECT quantity FROM product_stock WHERE product_id=? AND branch_id=?`, pid, bid).quantity;
  assert.equal(after, before + 5);
  const mv = qa(`SELECT * FROM stock_movements WHERE product_id=? AND movement_type='purchase' AND reference=?`, pid, po.purchase_no);
  assert.equal(mv.length, 1);
});

/* ---------------- 5. purchase on credit ---------------- */
test('credit purchase leaves balance_due and does not touch stock twice', () => {
  const before = q(`SELECT quantity FROM product_stock WHERE product_id=? AND branch_id=?`, pid, bid).quantity;
  const res = svc.purchaseCreate(db, manager, {
    supplier_id: sid, branch_id: bid,
    items: [{ product_id: pid, quantity: 3, unit_cost: 40 }],
    payments: [],
  });
  const po = q(`SELECT * FROM purchases WHERE id=?`, res.purchase_id);
  assert.equal(po.total, 120);
  assert.equal(po.payment_status, 'credit');
  assert.equal(po.balance_due, 120);
  const after = q(`SELECT quantity FROM product_stock WHERE product_id=? AND branch_id=?`, pid, bid).quantity;
  assert.equal(after, before + 3);
});

/* ---------------- 6. insufficient stock -> no partial writes ---------------- */
test('insufficient stock rejects whole sale atomically', () => {
  const stockBefore = q(`SELECT quantity FROM product_stock WHERE product_id=? AND branch_id=?`, pid, bid).quantity;
  const saleCount = q(`SELECT COUNT(*) c FROM sales`).c;
  const mvCount = q(`SELECT COUNT(*) c FROM stock_movements`).c;
  assert.throws(() => svc.processSale(db, manager, {
    branch_id: bid, sale_type: 'cash',
    items: [{ product_id: pid, quantity: 99999, unit_price: 100 }],
    payments: [{ method: 'cash', amount: 9999900 }],
  }), /Stock changed|INSUFFICIENT/);
  assert.equal(q(`SELECT COUNT(*) c FROM sales`).c, saleCount);
  assert.equal(q(`SELECT COUNT(*) c FROM stock_movements`).c, mvCount);
  assert.equal(q(`SELECT quantity FROM product_stock WHERE product_id=? AND branch_id=?`, pid, bid).quantity, stockBefore);
});

/* ---------------- 7. permission denial ---------------- */
test('cashier cannot record purchase; unknown op rejected', () => {
  assert.throws(() => svc.purchaseCreate(db, cashier, {
    items: [{ product_id: pid, quantity: 1, unit_cost: 10 }], payments: [],
  }), /Forbidden/);
  const out = svc.processOperation(db, manager, { op_id: 'op-x1', type: 'transfer.create', payload: {} });
  assert.equal(out.status, 'rejected');
});

/* ---------------- 8. op idempotency for sales ---------------- */
test('sale.create op replay is duplicate, stock applied once', () => {
  const stockBefore = q(`SELECT quantity FROM product_stock WHERE product_id=? AND branch_id=?`, pid, bid).quantity;
  const op = { op_id: 'op-sale-1', type: 'sale.create', payload: {
    branch_id: bid, sale_type: 'cash',
    items: [{ product_id: pid, quantity: 1, unit_price: 100 }],
    payments: [{ method: 'cash', amount: 100 }],
  }};
  const r1 = svc.processOperation(db, manager, op);
  assert.equal(r1.status, 'accepted');
  const r2 = svc.processOperation(db, manager, op);
  assert.equal(r2.status, 'duplicate');
  const stockAfter = q(`SELECT quantity FROM product_stock WHERE product_id=? AND branch_id=?`, pid, bid).quantity;
  assert.equal(stockAfter, stockBefore - 1);
});

/* ---------------- 9. stock count reconciliation ---------------- */
test('stock_count sets absolute quantity with movement record', () => {
  const before = q(`SELECT quantity FROM product_stock WHERE product_id=? AND branch_id=?`, pid, bid).quantity;
  svc.processOperation(db, manager, { op_id: 'op-count-1', type: 'stock_count.create', payload: {
    product_id: pid, branch_id: bid, counted_quantity: before - 1,
  }});
  const after = q(`SELECT quantity FROM product_stock WHERE product_id=? AND branch_id=?`, pid, bid).quantity;
  assert.equal(after, before - 1);
});

/* ---------------- 10. shift ownership guards (Authorizer parity) ---------------- */
test('cashier cannot open or close a shift owned by another user', () => {
  const other = { id: 'u-cashier2', roles: ['cashier'] };
  // shift.open: non-manager may only open a shift for themselves
  const open = svc.processOperation(db, other, { op_id: 'op-shift-x', type: 'shift.open', payload: {
    id: 'sh-x', branch_id: bid, cashier_id: uid, opening_cash: 0,
  }});
  assert.equal(open.status, 'rejected');
  assert.equal(q(`SELECT COUNT(*) c FROM shifts WHERE id='sh-x'`).c, 0);
  // shift.close: non-manager may only close their own shift
  const close = svc.processOperation(db, other, { op_id: 'op-shift-c', type: 'shift.close', payload: { id: shid } });
  assert.equal(close.status, 'rejected');
  assert.equal(q(`SELECT status FROM shifts WHERE id=?`, shid).status, 'open');
  // manager retains the ability to close it
  const mgr = svc.processOperation(db, manager, { op_id: 'op-shift-m', type: 'shift.close', payload: { id: shid, closing_cash: 700 } });
  assert.equal(mgr.status, 'accepted');
  assert.equal(q(`SELECT status FROM shifts WHERE id=?`, shid).status, 'closed');
});

/* ---------------- 11. credit reconciliation fixtures (canonical behavior) ---------------- */
// Documents the canonical CreditService::record semantics that the Sales-page
// discrepancy hinges on: a payment WITHOUT sale_id updates only the customer
// ledger; sales.balance_due changes only for sale-linked payments.
test('customer-level credit payment (no sale_id) reduces balance only', () => {
  const res = svc.processSale(db, manager, {
    branch_id: bid, sale_type: 'credit', customer_id: cid,
    items: [{ product_id: pid, quantity: 1, unit_price: 500 }],
    payments: [],
  });
  const saleId = res.sale_id;
  assert.equal(q(`SELECT balance_due FROM sales WHERE id=?`, saleId).balance_due, 500);

  // Partial customer-level payment — no sale linkage.
  svc.processOperation(db, manager, { op_id: 'op-cp-a', type: 'credit_payment.create', payload: {
    customer_id: cid, amount: 200, method: 'cash' } });
  assert.equal(q(`SELECT current_balance FROM customers WHERE id=?`, cid).current_balance, 500); // was 200 after test 3? recompute below
  // NOTE: customer balance carries over from earlier tests; assert delta instead.
  const bal1 = q(`SELECT current_balance FROM customers WHERE id=?`, cid).current_balance;
  svc.processOperation(db, manager, { op_id: 'op-cp-b', type: 'credit_payment.create', payload: {
    customer_id: cid, amount: 100, method: 'cash' } });
  const bal2 = q(`SELECT current_balance FROM customers WHERE id=?`, cid).current_balance;
  assert.equal(bal1 - bal2, 100);
  // Canonical: unlinked payments never touch sales.balance_due.
  assert.equal(q(`SELECT balance_due, payment_status FROM sales WHERE id=?`, saleId).balance_due, 500);
  assert.equal(q(`SELECT payment_status FROM sales WHERE id=?`, saleId).payment_status, 'credit');

  // Sale-linked payment DOES update the sale (canonical rule, already tested
  // in SaleFlowTest on Laravel; mirrored here for the local port).
  svc.processOperation(db, manager, { op_id: 'op-cp-c', type: 'credit_payment.create', payload: {
    customer_id: cid, sale_id: saleId, amount: 500, method: 'cash' } });
  const sale = q(`SELECT balance_due, amount_paid, payment_status FROM sales WHERE id=?`, saleId);
  assert.equal(sale.balance_due, 0);
  assert.equal(sale.payment_status, 'paid');
});

test('overpayment clamps customer balance at zero (canonical)', () => {
  const before = q(`SELECT current_balance FROM customers WHERE id=?`, cid).current_balance;
  svc.processOperation(db, manager, { op_id: 'op-cp-over', type: 'credit_payment.create', payload: {
    customer_id: cid, amount: 99999, method: 'cash' } });
  assert.equal(q(`SELECT current_balance FROM customers WHERE id=?`, cid).current_balance, 0);
  assert.ok(before >= 0);
});

/* ---------------- 11b. wholesale channel ---------------- */
test('wholesale sale records channel, price tier and enforced price', () => {
  db.prepare(`UPDATE products SET wholesale_price = 80 WHERE id = ?`).run(pid);
  const stockBefore = q(`SELECT quantity FROM product_stock WHERE product_id=? AND branch_id=?`, pid, bid).quantity;
  const res = svc.processSale(db, manager, {
    branch_id: bid, shift_id: null, sale_type: 'cash', channel: 'wholesale',
    items: [{ product_id: pid, quantity: 2, unit_price: 80 }],
    payments: [{ method: 'cash', amount: 160 }],
  });
  const sale = q(`SELECT * FROM sales WHERE id=?`, res.sale_id);
  assert.equal(sale.channel, 'wholesale');
  assert.equal(sale.sale_type, 'cash');
  assert.equal(sale.total, 160);
  const item = q(`SELECT * FROM sale_items WHERE sale_id=?`, res.sale_id);
  assert.equal(item.price_tier, 'wholesale');
  assert.equal(item.unit_price, 80);
  assert.equal(q(`SELECT quantity FROM product_stock WHERE product_id=? AND branch_id=?`, pid, bid).quantity, stockBefore - 2);
});

test('wholesale price mismatch rejected atomically; invalid channel rejected', () => {
  const saleCount = q(`SELECT COUNT(*) c FROM sales`).c;
  const stockBefore = q(`SELECT quantity FROM product_stock WHERE product_id=? AND branch_id=?`, pid, bid).quantity;
  assert.throws(() => svc.processSale(db, manager, {
    branch_id: bid, sale_type: 'cash', channel: 'wholesale',
    items: [{ product_id: pid, quantity: 1, unit_price: 1 }],
    payments: [{ method: 'cash', amount: 1 }],
  }), /Wholesale price mismatch/);
  assert.equal(q(`SELECT COUNT(*) c FROM sales`).c, saleCount);
  assert.equal(q(`SELECT quantity FROM product_stock WHERE product_id=? AND branch_id=?`, pid, bid).quantity, stockBefore);
  assert.throws(() => svc.processSale(db, manager, {
    branch_id: bid, sale_type: 'cash', channel: 'grey_market',
    items: [{ product_id: pid, quantity: 1, unit_price: 80 }],
    payments: [{ method: 'cash', amount: 80 }],
  }), /Invalid sale channel/);
});

test('wholesale falls back to selling_price when wholesale_price is null', () => {
  db.prepare(`INSERT INTO products (id,name,sku,cost_price,selling_price,created_at,updated_at) VALUES (?,?,?,?,?,?,?)`)
    .run('p-retail-only', 'Retail Only', 'SKU-RO', 10, 55, now, now);
  db.prepare(`INSERT INTO product_stock (id,product_id,branch_id,quantity,updated_at) VALUES (?,?,?,?,?)`)
    .run('ps-ro', 'p-retail-only', bid, 5, now);
  const ok = svc.processSale(db, manager, {
    branch_id: bid, sale_type: 'cash', channel: 'wholesale',
    items: [{ product_id: 'p-retail-only', quantity: 1, unit_price: 55 }],
    payments: [{ method: 'cash', amount: 55 }],
  });
  assert.equal(q(`SELECT channel FROM sales WHERE id=?`, ok.sale_id).channel, 'wholesale');
});

test('wholesale MOQ, customer eligibility and tax rules mirror the server', () => {
  db.prepare(`UPDATE products SET wholesale_price = 80, min_order_qty = 4 WHERE id = ?`).run(pid);
  const salesBefore = q(`SELECT COUNT(*) c FROM sales`).c;
  const stockBefore = q(`SELECT quantity FROM product_stock WHERE product_id=? AND branch_id=?`, pid, bid).quantity;

  // Under MOQ → rejected, no side effects.
  assert.throws(() => svc.processSale(db, manager, {
    branch_id: bid, sale_type: 'cash', channel: 'wholesale',
    items: [{ product_id: pid, quantity: 2, unit_price: 80 }],
    payments: [{ method: 'cash', amount: 160 }],
  }), /Minimum order quantity/);

  // Non-wholesale customer → rejected.
  db.prepare(`INSERT INTO customers (id,name,current_balance,is_wholesale_account,created_at,updated_at) VALUES (?,?,?,?,?,?)`)
    .run('c-retail', 'Retail Only', 0, 0, now, now);
  db.prepare(`INSERT INTO customers (id,name,current_balance,is_wholesale_account,created_at,updated_at) VALUES (?,?,?,?,?,?)`)
    .run('c-wh', 'Wholesale Depot', 0, 1, now, now);
  assert.throws(() => svc.processSale(db, manager, {
    branch_id: bid, sale_type: 'cash', channel: 'wholesale', customer_id: 'c-retail',
    items: [{ product_id: pid, quantity: 4, unit_price: 80 }],
    payments: [{ method: 'cash', amount: 320 }],
  }), /not a wholesale account/);

  // Wholesale tax → rejected.
  assert.throws(() => svc.processSale(db, manager, {
    branch_id: bid, sale_type: 'cash', channel: 'wholesale',
    items: [{ product_id: pid, quantity: 4, unit_price: 80 }],
    payments: [{ method: 'cash', amount: 320 }],
    _tax: 16,
  }), /untaxed/);

  // MOQ met + eligible customer → accepted.
  const ok = svc.processSale(db, manager, {
    branch_id: bid, sale_type: 'cash', channel: 'wholesale', customer_id: 'c-wh',
    items: [{ product_id: pid, quantity: 4, unit_price: 80 }],
    payments: [{ method: 'cash', amount: 320 }],
  });
  assert.equal(q(`SELECT channel FROM sales WHERE id=?`, ok.sale_id).channel, 'wholesale');

  // Walk-in wholesale (no customer) still allowed.
  const walkin = svc.processSale(db, manager, {
    branch_id: bid, sale_type: 'cash', channel: 'wholesale',
    items: [{ product_id: pid, quantity: 4, unit_price: 80 }],
    payments: [{ method: 'cash', amount: 320 }],
  });
  assert.equal(q(`SELECT channel FROM sales WHERE id=?`, walkin.sale_id).channel, 'wholesale');

  // Retail ignores MOQ and eligibility.
  const retail = svc.processSale(db, manager, {
    branch_id: bid, sale_type: 'cash', customer_id: 'c-retail',
    items: [{ product_id: pid, quantity: 1, unit_price: 100 }],
    payments: [{ method: 'cash', amount: 100 }],
  });
  assert.equal(q(`SELECT channel FROM sales WHERE id=?`, retail.sale_id).channel, 'retail');

  assert.equal(q(`SELECT COUNT(*) c FROM sales`).c, salesBefore + 3);
  assert.equal(q(`SELECT quantity FROM product_stock WHERE product_id=? AND branch_id=?`, pid, bid).quantity, stockBefore - 9);
});

test('wholesale pack size, volume tiers and credit limit mirror the server', () => {
  db.prepare(`UPDATE product_stock SET quantity = quantity + 200 WHERE product_id=? AND branch_id=?`).run(pid, bid);
  // Pack enforcement: wholesale_pack_size=10 → qty must be a multiple of 10.
  db.prepare(`UPDATE products SET wholesale_price=80, min_order_qty=NULL, wholesale_pack_size=10, wholesale_tiers=NULL WHERE id=?`).run(pid);
  const salesBefore = q(`SELECT COUNT(*) c FROM sales`).c;
  assert.throws(() => svc.processSale(db, manager, {
    branch_id: bid, sale_type: 'cash', channel: 'wholesale',
    items: [{ product_id: pid, quantity: 15, unit_price: 80 }],
    payments: [{ method: 'cash', amount: 1200 }],
  }), /multiples of 10/);
  const packed = svc.processSale(db, manager, {
    branch_id: bid, sale_type: 'cash', channel: 'wholesale',
    items: [{ product_id: pid, quantity: 20, unit_price: 80 }],
    payments: [{ method: 'cash', amount: 1600 }],
  });
  assert.equal(q(`SELECT channel FROM sales WHERE id=?`, packed.sale_id).channel, 'wholesale');

  // Volume tiers: highest min_qty <= qty wins; mismatch still rejected.
  db.prepare(`UPDATE products SET wholesale_pack_size=NULL, wholesale_tiers=? WHERE id=?`)
    .run(JSON.stringify([{ min_qty: 5, unit_price: 70 }, { min_qty: 10, unit_price: 60 }]), pid);
  assert.throws(() => svc.processSale(db, manager, {
    branch_id: bid, sale_type: 'cash', channel: 'wholesale',
    items: [{ product_id: pid, quantity: 7, unit_price: 80 }],
    payments: [{ method: 'cash', amount: 560 }],
  }), /Wholesale price mismatch/);
  const tiered = svc.processSale(db, manager, {
    branch_id: bid, sale_type: 'cash', channel: 'wholesale',
    items: [{ product_id: pid, quantity: 12, unit_price: 60 }],
    payments: [{ method: 'cash', amount: 720 }],
  });
  assert.equal(Number(q(`SELECT unit_price FROM sale_items WHERE sale_id=?`, tiered.sale_id).unit_price), 60);
  db.prepare(`UPDATE products SET wholesale_tiers=NULL WHERE id=?`).run(pid);

  // Dedicated wholesale credit limit overrides shared credit_limit.
  db.prepare(`INSERT INTO customers (id,name,current_balance,credit_limit,wholesale_credit_limit,is_wholesale_account,is_active,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)`)
    .run('c-credit', 'Credit Wholesale', 0, 100000, 500, 1, 1, now, now);
  const creditPayload = (qty) => ({
    branch_id: bid, sale_type: 'credit', channel: 'wholesale', customer_id: 'c-credit',
    items: [{ product_id: pid, quantity: qty, unit_price: 80 }],
    payments: [],
  });
  assert.throws(() => svc.processSale(db, manager, creditPayload(7)), /Wholesale credit limit exceeded/);
  const okCredit = svc.processSale(db, manager, creditPayload(5)); // 400 <= 500
  assert.equal(q(`SELECT channel FROM sales WHERE id=?`, okCredit.sale_id).channel, 'wholesale');
  assert.equal(q(`SELECT current_balance FROM customers WHERE id='c-credit'`).current_balance, 400);
  // Second sale would exceed: 400 outstanding + 200 new > 500.
  assert.throws(() => svc.processSale(db, manager, creditPayload(3)), /Wholesale credit limit exceeded/);

  // Shared credit_limit applies when no dedicated limit is set.
  db.prepare(`INSERT INTO customers (id,name,current_balance,credit_limit,is_wholesale_account,is_active,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)`)
    .run('c-shared', 'Shared Limit', 0, 300, 1, 1, now, now);
  assert.throws(() => svc.processSale(db, manager, {
    branch_id: bid, sale_type: 'credit', channel: 'wholesale', customer_id: 'c-shared',
    items: [{ product_id: pid, quantity: 4, unit_price: 80 }],
    payments: [],
  }), /Wholesale credit limit exceeded/);

  assert.equal(q(`SELECT COUNT(*) c FROM sales`).c, salesBefore + 3);
});

test('product/customer ops carry min_order_qty and is_wholesale_account', () => {
  const created = svc.processOperation(db, manager, { op_id: 'op-prod-moq', type: 'product.create', payload: {
    id: 'p-moq', name: 'MOQ Product', sku: 'SKU-M', unit: 'piece',
    cost_price: 10, selling_price: 20, wholesale_price: 15, min_order_qty: 6, is_active: true,
  }});
  assert.equal(created.status, 'accepted');
  assert.equal(q(`SELECT min_order_qty FROM products WHERE id='p-moq'`).min_order_qty, 6);
  const upd = svc.processOperation(db, manager, { op_id: 'op-prod-moq2', type: 'product.update', payload: {
    id: 'p-moq', min_order_qty: 12,
  }});
  assert.equal(upd.status, 'accepted');
  assert.equal(q(`SELECT min_order_qty FROM products WHERE id='p-moq'`).min_order_qty, 12);

  const cust = svc.processOperation(db, manager, { op_id: 'op-cust-wh', type: 'customer.create', payload: {
    id: 'c-wh2', name: 'Flagged Wholesale', is_active: true, is_wholesale_account: true,
  }});
  assert.equal(cust.status, 'accepted');
  assert.equal(q(`SELECT is_wholesale_account FROM customers WHERE id='c-wh2'`).is_wholesale_account, 1);
});

test('product.create/update ops carry wholesale_price', () => {
  const created = svc.processOperation(db, manager, { op_id: 'op-prod-w', type: 'product.create', payload: {
    id: 'p-wh', name: 'Wholesale Widget', sku: 'SKU-W', unit: 'piece',
    cost_price: 10, selling_price: 20, wholesale_price: 15, is_active: true,
  }});
  assert.equal(created.status, 'accepted');
  assert.equal(q(`SELECT wholesale_price FROM products WHERE id='p-wh'`).wholesale_price, 15);
  const upd = svc.processOperation(db, manager, { op_id: 'op-prod-w2', type: 'product.update', payload: {
    id: 'p-wh', wholesale_price: 12,
  }});
  assert.equal(upd.status, 'accepted');
  assert.equal(q(`SELECT wholesale_price FROM products WHERE id='p-wh'`).wholesale_price, 12);
});

test('negative discount/tax and non-positive payments rejected atomically', () => {
  const stockBefore = q(`SELECT quantity FROM product_stock WHERE product_id=? AND branch_id=?`, pid, bid).quantity;
  const salesBefore = q(`SELECT COUNT(*) AS c FROM sales`).c;
  const base = {
    branch_id: bid, sale_type: 'cash',
    items: [{ product_id: pid, quantity: 1, unit_price: 100 }],
    payments: [{ method: 'cash', amount: 100 }],
  };
  for (const bad of [
    { ...base, _discount: -1 },
    { ...base, _tax: -1 },
    { ...base, _discount: 500 },           // would make total negative
    { ...base, payments: [{ method: 'cash', amount: 0 }] },
    { ...base, payments: [{ method: 'cash', amount: -50 }] },
  ]) {
    assert.throws(() => svc.processSale(db, manager, bad), /negative|positive/i);
  }
  assert.equal(q(`SELECT COUNT(*) AS c FROM sales`).c, salesBefore);
  assert.equal(q(`SELECT quantity FROM product_stock WHERE product_id=? AND branch_id=?`, pid, bid).quantity, stockBefore);
});

/* ---------------- 11d. canonical credit invoices ---------------- */
test('credit sale auto-creates exactly one invoice; cash sale creates none', () => {
  const invBefore = q(`SELECT COUNT(*) c FROM invoices`).c;
  const cash = svc.processSale(db, manager, {
    branch_id: bid, sale_type: 'cash',
    items: [{ product_id: pid, quantity: 1, unit_price: 60 }],
    payments: [{ method: 'cash', amount: 60 }],
  });
  assert.equal(cash.invoice_id, null);
  assert.equal(cash.invoice_no, null);
  assert.equal(q(`SELECT COUNT(*) c FROM invoices`).c, invBefore);

  const credit = svc.processSale(db, manager, {
    branch_id: bid, sale_type: 'credit', customer_id: cid,
    items: [{ product_id: pid, quantity: 1, unit_price: 120 }],
    payments: [],
  });
  assert.ok(credit.invoice_id);
  assert.match(String(credit.invoice_no), /^INV-/);
  const inv = q(`SELECT * FROM invoices WHERE id=?`, credit.invoice_id);
  assert.equal(inv.sale_id, credit.sale_id);
  assert.equal(inv.customer_id, cid);
  assert.equal(inv.branch_id, bid);
  assert.equal(inv.cashier_id, uid);
  assert.equal(q(`SELECT COUNT(*) c FROM invoices WHERE sale_id=?`, credit.sale_id).c, 1);
});

test('repeated credit sales by the same customer get distinct invoices', () => {
  const before = q(`SELECT COUNT(*) c FROM invoices WHERE customer_id=?`, cid).c;
  const a = svc.processSale(db, manager, {
    branch_id: bid, sale_type: 'credit', customer_id: cid,
    items: [{ product_id: pid, quantity: 1, unit_price: 100 }],
    payments: [],
  });
  const b = svc.processSale(db, manager, {
    branch_id: bid, sale_type: 'credit', customer_id: cid,
    items: [{ product_id: pid, quantity: 1, unit_price: 200 }],
    payments: [],
  });
  assert.notEqual(a.invoice_id, b.invoice_id);
  assert.notEqual(a.invoice_no, b.invoice_no);
  assert.equal(q(`SELECT COUNT(*) c FROM invoices WHERE customer_id=?`, cid).c, before + 2);
});

test('mixed-tender credit sale invoices full value; paid/balance on sale', () => {
  const res = svc.processSale(db, manager, {
    branch_id: bid, sale_type: 'credit', customer_id: cid,
    items: [{ product_id: pid, quantity: 1, unit_price: 300 }],
    payments: [{ method: 'cash', amount: 100 }],
  });
  const sale = q(`SELECT total, amount_paid, balance_due, payment_status FROM sales WHERE id=?`, res.sale_id);
  assert.equal(sale.total, 300);
  assert.equal(sale.amount_paid, 100);
  assert.equal(sale.balance_due, 200);
  assert.equal(sale.payment_status, 'partial');
  assert.ok(q(`SELECT id FROM invoices WHERE sale_id=?`, res.sale_id));
});

test('client-minted _invoice_id/_invoice_no adopted verbatim (offline identity)', () => {
  const fixedId = '123e4567-e89b-42d3-a456-4266141740aa';
  const res = svc.processSale(db, manager, {
    branch_id: bid, sale_type: 'credit', customer_id: cid,
    _invoice_id: fixedId, _invoice_no: 'INV-OFFLINE-0001',
    items: [{ product_id: pid, quantity: 1, unit_price: 50 }],
    payments: [],
  });
  assert.equal(res.invoice_id, fixedId);
  assert.equal(res.invoice_no, 'INV-OFFLINE-0001');
  const inv = q(`SELECT * FROM invoices WHERE id=?`, fixedId);
  assert.equal(inv.sale_id, res.sale_id);
});

test('invoices.sale_id UNIQUE — a second invoice for one sale is impossible', () => {
  const res = svc.processSale(db, manager, {
    branch_id: bid, sale_type: 'credit', customer_id: cid,
    items: [{ product_id: pid, quantity: 1, unit_price: 10 }],
    payments: [],
  });
  const inv = q(`SELECT * FROM invoices WHERE sale_id=?`, res.sale_id);
  assert.throws(() => db.prepare(
    `INSERT INTO invoices (id, invoice_no, sale_id, customer_id, branch_id, cashier_id, created_at) VALUES (?,?,?,?,?,?,?)`
  ).run('inv-dup', 'INV-DUP-1', res.sale_id, cid, bid, uid, now), /UNIQUE/);
  assert.equal(inv.invoice_no !== 'INV-DUP-1', true);
});

test('invoice id bound to another sale conflicts instead of being adopted', () => {
  const first = svc.processSale(db, manager, {
    branch_id: bid, sale_type: 'credit', customer_id: cid,
    items: [{ product_id: pid, quantity: 1, unit_price: 10 }],
    payments: [],
  });
  const salesBefore = q(`SELECT COUNT(*) c FROM sales`).c;
  assert.throws(() => svc.processSale(db, manager, {
    branch_id: bid, sale_type: 'credit', customer_id: cid,
    _invoice_id: first.invoice_id, _invoice_no: 'INV-CONFLICT-1',
    items: [{ product_id: pid, quantity: 1, unit_price: 10 }],
    payments: [],
  }), /different sale|INVOICE_CONFLICT/);
  // Whole sale rolled back — no orphan sale row.
  assert.equal(q(`SELECT COUNT(*) c FROM sales`).c, salesBefore);
});

test('generic resource writes to invoices denied for every role', () => {
  for (const roles of [['super_admin'], ['manager'], ['cashier']]) {
    const ctx = { db, user: { id: uid, roles } };
    for (const action of ['insert', 'update', 'delete']) {
      assert.throws(
        () => authorize(ctx, 'invoices', action, null, {}),
        /credit-sale workflow/
      );
    }
  }
});

test('cashier invoice reads are scoped to own cashier_id', () => {
  const other = { db, user: { id: 'u-cashier-x', roles: ['cashier'] } };
  assert.equal(canReadTable(other, 'invoices'), true);
  const w = scopedWhere(other, 'invoices', { sql: '', params: [] });
  assert.match(w.sql, /cashier_id = \?/);
  assert.equal(w.params[w.params.length - 1], 'u-cashier-x');
  // Managers are unscoped.
  const mgr = scopedWhere({ db, user: { id: uid, roles: ['manager'] } }, 'invoices', { sql: '', params: [] });
  assert.equal(mgr.sql, '');
});

test('creditRecord rejects payment allocated to another customer\'s sale', () => {
  db.prepare(`INSERT INTO customers (id,name,current_balance,is_active,created_at,updated_at) VALUES (?,?,?,?,?,?)`)
    .run('c-inv-other', 'Other Customer', 0, 1, now, now);
  const sale = svc.processSale(db, manager, {
    branch_id: bid, sale_type: 'credit', customer_id: cid,
    items: [{ product_id: pid, quantity: 1, unit_price: 75 }],
    payments: [],
  });
  const balBefore = q(`SELECT current_balance FROM customers WHERE id='c-inv-other'`).current_balance;
  assert.throws(() => svc.creditRecord(db, manager, {
    customer_id: 'c-inv-other', sale_id: sale.sale_id, amount: 10, method: 'cash',
  }), /different customer/);
  assert.equal(q(`SELECT current_balance FROM customers WHERE id='c-inv-other'`).current_balance, balBefore);
  assert.equal(q(`SELECT COUNT(*) c FROM credit_payments WHERE sale_id=?`, sale.sale_id).c, 0);
});

test('sale.create op carries minted _invoice_id/_invoice_no into remote_outbox', () => {
  const bridge = require('../dist-electron/localapi/bridge');
  const op = { op_id: 'op-inv-outbox', type: 'sale.create', payload: {
    _op_id: 'op-inv-outbox', _branch_id: bid, _sale_type: 'credit', _customer_id: cid,
    _items: [{ product_id: pid, quantity: 1, unit_price: 40 }], _payments: [],
  }};
  const r = bridge.applyLocalOpWithRemote(db, manager, op);
  assert.equal(r.status, 'accepted');
  const saleId = r.result.sale_id;
  const row = q(`SELECT body FROM remote_outbox WHERE op_id=? AND kind='op' ORDER BY seq DESC LIMIT 1`, 'op-inv-outbox');
  assert.ok(row, 'expected remote_outbox row');
  const body = JSON.parse(row.body);
  const p = body.op ? body.op.payload : body.payload;
  assert.equal(p._invoice_id, r.result.invoice_id);
  assert.equal(p._invoice_no, r.result.invoice_no);
  assert.match(String(p._invoice_no), /^INV-/);
  const inv = q(`SELECT * FROM invoices WHERE sale_id=?`, saleId);
  assert.equal(inv.id, r.result.invoice_id);
  // Leave no pending outbox row behind — later suites count pending ops.
  db.prepare(`DELETE FROM remote_outbox WHERE op_id=?`).run('op-inv-outbox');
});

/* ---------------- 12. rpc process_sale must queue remote_outbox ---------------- */
// Regression: POS calls /rpc/process_sale (not /sync/push). Before the fix the
// sale applied locally but was never enqueued for the remote server, so
// desktop sales silently never synced.
async function testHttp() {
  const { createApiServer } = require('../dist-electron/localapi/server');
  const { hashPassword } = require('../dist-electron/localapi/util');
  const http = require('node:http');

  // Give the seeded manager a real password + active profile for login.
  db.prepare(`UPDATE users SET password = ? WHERE id = ?`).run(hashPassword('secret'), uid);
  db.prepare(`INSERT INTO profiles (id, full_name, email, is_active, created_at, updated_at) VALUES (?,?,?,?,?,?)`)
    .run(uid, 'Manager', 'm@test', 1, now, now);

  const server = createApiServer({ db });
  await new Promise((res) => server.listen(0, '127.0.0.1', res));
  const port = server.address().port;
  const call = (method, path, body, token) => new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path, method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) } },
      (res) => { let d = ''; res.on('data', (c) => (d += c)); res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(d || '{}') })); });
    req.on('error', reject);
    if (body) req.write(JSON.stringify(body));
    req.end();
  });

  try {
    const login = await call('POST', '/api/v1/auth/login', { email: 'm@test', password: 'secret' });
    assert.equal(login.status, 200);
    const token = login.body.data.access_token;

    const stockBefore = q(`SELECT quantity FROM product_stock WHERE product_id=? AND branch_id=?`, pid, bid).quantity;
    const opId = 'rpc-sale-op-1';
    const saleBody = {
      _op_id: opId, _branch_id: bid, _sale_type: 'cash',
      _items: [{ product_id: pid, quantity: 1, unit_price: 100 }],
      _payments: [{ method: 'cash', amount: 100 }],
    };
    const r1 = await call('POST', '/api/v1/rpc/process_sale', saleBody, token);
    assert.equal(r1.status, 200, JSON.stringify(r1.body));
    const outbox = qa(`SELECT * FROM remote_outbox WHERE op_id = ? AND kind = 'op'`, opId);
    assert.equal(outbox.length, 1, 'rpc sale must be queued for remote sync');
    const parsed = JSON.parse(outbox[0].body);
    assert.equal(parsed.op.type, 'sale.create');
    assert.equal(parsed.op.op_id, opId);

    // Replay with the same op_id: duplicate, no second outbox row, stock once.
    const r2 = await call('POST', '/api/v1/rpc/process_sale', saleBody, token);
    assert.equal(r2.status, 200);
    assert.equal(qa(`SELECT * FROM remote_outbox WHERE op_id = ?`, opId).length, 1);
    assert.equal(q(`SELECT COUNT(*) c FROM sales WHERE receipt_no = ?`, r1.body.data.receipt_no).c, 1);
    const stockAfter = q(`SELECT quantity FROM product_stock WHERE product_id=? AND branch_id=?`, pid, bid).quantity;
    assert.equal(stockAfter, stockBefore - 1);

    // /sync/push entry path: sale.create ops get the same local+remote treatment.
    const pushOpId = 'push-sale-op-1';
    const push = await call('POST', '/api/v1/sync/push', { operations: [{
      op_id: pushOpId, type: 'sale.create',
      payload: {
        _branch_id: bid, _sale_type: 'cash',
        _items: [{ product_id: pid, quantity: 1, unit_price: 100 }],
        _payments: [{ method: 'cash', amount: 100 }],
      },
    }] }, token);
    assert.equal(push.status, 200, JSON.stringify(push.body));
    assert.equal(push.body.data.results[0].status, 'accepted');
    assert.equal(qa(`SELECT * FROM remote_outbox WHERE op_id = ? AND kind = 'op'`, pushOpId).length, 1);

    // Absent _op_id: the server generates a stable uuid per request and still
    // queues remote_outbox — a committed sale can never lack its sync op.
    const noOpId = await call('POST', '/api/v1/rpc/process_sale', {
      _branch_id: bid, _sale_type: 'cash',
      _items: [{ product_id: pid, quantity: 1, unit_price: 40 }],
      _payments: [{ method: 'cash', amount: 40 }],
    }, token);
    assert.equal(noOpId.status, 200, JSON.stringify(noOpId.body));
    const generated = qa(`SELECT * FROM remote_outbox WHERE kind = 'op' AND json_extract(body, '$.op.payload._op_id') IS NOT NULL`);
    assert.ok(generated.length >= 1, 'sale without _op_id must still enqueue a remote op');
    const known = new Set(['rpc-sale-op-1', 'push-sale-op-1', 'op-sale-1']);
    const genOp = generated
      .map((r) => JSON.parse(r.body).op)
      .find((o) => o.type === 'sale.create' && !known.has(o.op_id));
    assert.ok(genOp && /^[0-9a-f-]{36}$/i.test(genOp.op_id), 'generated op_id must be a uuid');

    // Rejected sale: no local sale AND no phantom outbox row (atomic apply+enqueue).
    const salesBefore = q(`SELECT COUNT(*) c FROM sales`).c;
    const bad = await call('POST', '/api/v1/rpc/process_sale', {
      _op_id: 'rpc-sale-bad', _branch_id: bid, _sale_type: 'cash',
      _items: [{ product_id: pid, quantity: 1, unit_price: 100 }],
      _payments: [{ method: 'cash', amount: 50 }], // underpaid cash sale → rejected
    }, token);
    assert.equal(bad.status, 422);
    assert.equal(q(`SELECT COUNT(*) c FROM sales`).c, salesBefore);
    assert.equal(qa(`SELECT * FROM remote_outbox WHERE op_id = 'rpc-sale-bad'`).length, 0);

    passed++;
    console.log('PASS rpc+push sale.create queue remote_outbox; replays idempotent; rejects leave no outbox row');
  } finally {
    await new Promise((res) => server.close(res));
  }
}

/* ---------------- remote-state reachability freshness ---------------- */
// Regression for the 2026-12-05 incident: "Connected" must mean the remote
// answered recently, not merely "linked and not auth-expired".
{
  const bridge = require('../dist-electron/localapi/bridge');
  const { setConfig } = require('../dist-electron/localapi/util');

  test('remoteState: reachable requires fresh remote contact', () => {
    bridge.linkServer(db, 'https://pos.example.com', 'a@b.c', 'pw');
    // Fresh link timestamp acts as recent contact → reachable.
    assert.equal(bridge.remoteState(db).reachable, true);

    // Stale contact (remote stopped answering) → unreachable even though linked.
    setConfig(db, 'last_remote_contact', '2020-01-01 00:00:00');
    const stale = bridge.remoteState(db);
    assert.equal(stale.linked, true);
    assert.equal(stale.reachable, false);
    assert.ok(stale.hoursSinceContact > bridge.REMOTE_CONTACT_FRESH_MINUTES / 60);

    // Fresh contact again → reachable (recovery).
    setConfig(db, 'last_remote_contact', now);
    assert.equal(bridge.remoteState(db).reachable, true);

    // Auth-expired overrides freshness → unreachable + authExpired flag.
    setConfig(db, 'remote_auth_expired', '1');
    const expired = bridge.remoteState(db);
    assert.equal(expired.reachable, false);
    assert.equal(expired.authExpired, true);

    bridge.unlinkServer(db);
    const unlinked = bridge.remoteState(db);
    assert.equal(unlinked.linked, false);
    assert.equal(unlinked.reachable, false);
  });
}

/* ---------------- sync engine: device id, conflicts, pull apply ---------------- */
{
  const bridge = require('../dist-electron/localapi/bridge');
  const { setConfig } = require('../dist-electron/localapi/util');

  test('ensureDeviceId generates once and persists', () => {
    const d1 = bridge.ensureDeviceId(db);
    const d2 = bridge.ensureDeviceId(db);
    assert.equal(d1, d2);
    assert.match(d1, /^[0-9a-f-]{36}$/);
  });

  test('schema v3: sync_conflicts + sync_cursors exist', () => {
    const tables = qa(`SELECT name FROM sqlite_master WHERE type='table'`).map((r) => r.name);
    assert.ok(tables.includes('sync_conflicts'));
    assert.ok(tables.includes('sync_cursors'));
  });

  test('applyRemoteChange: remote sale gets shadow user for remote cashier', () => {
    const remoteCashier = '99999999-9999-9999-9999-999999999999';
    const saleId = '88888888-8888-8888-8888-888888888888';
    const tx = db.transaction(() => bridge.applyRemoteChange(db, {
      table: 'sales', action: 'upsert', id: saleId,
      data: {
        id: saleId, receipt_no: 'R-REMOTE-1', branch_id: bid, cashier_id: remoteCashier,
        subtotal: 100, total: 100, amount_paid: 100, balance_due: 0,
        sale_type: 'cash', payment_status: 'paid', channel: 'retail', created_at: now,
      },
    }, { direction: 'pull' }));
    tx();
    const sale = q(`SELECT * FROM sales WHERE id=?`, saleId);
    assert.ok(sale, 'sale applied');
    assert.equal(sale.cashier_id, remoteCashier);
    const shadow = q(`SELECT * FROM users WHERE id=?`, remoteCashier);
    assert.ok(shadow, 'shadow user created for FK integrity');
    // Shadow users must never be login-capable: no profile, no roles.
    assert.equal(q(`SELECT COUNT(*) c FROM profiles WHERE id=?`, remoteCashier).c, 0);
    assert.equal(q(`SELECT COUNT(*) c FROM user_roles WHERE user_id=?`, remoteCashier).c, 0);
  });

  test('applyRemoteChange: linking remote user maps to local link user', () => {
    const remoteUser = '77777777-7777-7777-7777-777777777777';
    setConfig(db, 'remote_user_id', remoteUser);
    setConfig(db, 'local_link_user_id', uid);
    const saleId = '66666666-6666-6666-6666-666666666666';
    const tx = db.transaction(() => bridge.applyRemoteChange(db, {
      table: 'sales', action: 'upsert', id: saleId,
      data: {
        id: saleId, receipt_no: 'R-REMOTE-2', branch_id: bid, cashier_id: remoteUser,
        subtotal: 50, total: 50, amount_paid: 50, balance_due: 0,
        sale_type: 'cash', payment_status: 'paid', channel: 'retail', created_at: now,
      },
    }, { direction: 'pull' }));
    tx();
    assert.equal(q(`SELECT cashier_id FROM sales WHERE id=?`, saleId).cashier_id, uid);
  });

  test('applyRemoteChange: id_map rewrites FK columns remote→local', () => {
    // Remote customer rc1 maps onto local customer c1.
    db.prepare(`INSERT INTO id_map (local_id, remote_id, kind) VALUES (?,?,?)`).run(cid, 'aaaaaaaa-0000-0000-0000-0000000000c1', 'customers');
    const saleId = '55555555-5555-5555-5555-555555555555';
    const tx = db.transaction(() => bridge.applyRemoteChange(db, {
      table: 'sales', action: 'upsert', id: saleId,
      data: {
        id: saleId, receipt_no: 'R-REMOTE-3', branch_id: bid, cashier_id: uid,
        customer_id: 'aaaaaaaa-0000-0000-0000-0000000000c1',
        subtotal: 10, total: 10, amount_paid: 10, balance_due: 0,
        sale_type: 'cash', payment_status: 'paid', channel: 'retail', created_at: now,
      },
    }, { direction: 'pull' }));
    tx();
    assert.equal(q(`SELECT customer_id FROM sales WHERE id=?`, saleId).customer_id, cid);
  });

  test('applyRemoteChange: older remote row is skipped and recorded as conflict', () => {
    // Local customer c1 has a newer updated_at than the incoming remote row.
    db.prepare(`UPDATE customers SET updated_at = '2999-01-01 00:00:00' WHERE id = ?`).run(cid);
    const tx = db.transaction(() => bridge.applyRemoteChange(db, {
      table: 'customers', action: 'upsert', id: cid,
      data: { id: cid, name: 'Stale Remote Name', phone: '999', updated_at: '2001-01-01 00:00:00' },
    }, { direction: 'pull' }));
    const outcome = tx();
    assert.equal(outcome, 'skipped');
    assert.equal(q(`SELECT name FROM customers WHERE id=?`, cid).name, 'Walk-in');
    const conflicts = bridge.listConflicts(db);
    assert.ok(conflicts.some((c) => c.error === 'remote_older_than_local' && c.record_id === cid));
    db.prepare(`UPDATE customers SET updated_at = ? WHERE id = ?`).run(now, cid);
  });

  test('applyRemoteChange: FK violation throws for caller to record (no silent stall)', () => {
    const saleId = '44444444-4444-4444-4444-444444444444';
    assert.throws(() => {
      const tx = db.transaction(() => bridge.applyRemoteChange(db, {
        table: 'sales', action: 'upsert', id: saleId,
        data: {
          id: saleId, receipt_no: 'R-BAD-FK', branch_id: 'no-such-branch', cashier_id: uid,
          subtotal: 1, total: 1, amount_paid: 1, balance_due: 0,
          sale_type: 'cash', payment_status: 'paid', channel: 'retail', created_at: now,
        },
      }, { direction: 'pull' }));
      tx();
    });
    assert.equal(q(`SELECT COUNT(*) c FROM sales WHERE id=?`, saleId).c, 0);
  });

  test('conflict lifecycle: record → list → resolve', () => {
    bridge.recordConflict(db, { direction: 'push', table: 'customers', recordId: 'x1', error: 'test conflict' });
    const mine = bridge.listConflicts(db).find((c) => c.record_id === 'x1' && c.error === 'test conflict');
    assert.ok(mine, 'recorded conflict is listed');
    assert.equal(mine.status, 'open');
    assert.equal(bridge.resolveConflicts(db, [mine.id]), 1);
    assert.ok(!bridge.listConflicts(db).some((c) => c.id === mine.id && c.status === 'open'));
  });
}

/* ---------------- stock_movements schema parity (v6) ---------------- */
{
  const bridge = require('../dist-electron/localapi/bridge');
  const Database = require('better-sqlite3');

  const smRow = (over = {}) => ({
    id: 'sm-' + Math.random().toString(36).slice(2, 10),
    transaction_no: null,
    movement_type: 'adjustment',
    product_id: pid,
    quantity: -3,
    unit_cost: null,
    branch_id: bid,
    reason: 'test',
    created_at: now,
    ...over,
  });

  test('stock_movements: unit_cost NULL accepted and preserved (not coerced to 0)', () => {
    const row = smRow({ id: 'sm-null-cost' });
    const tx = db.transaction(() => bridge.applyRemoteChange(db, {
      table: 'stock_movements', action: 'upsert', id: row.id, data: row,
    }, { direction: 'pull' }));
    tx();
    const stored = q(`SELECT unit_cost FROM stock_movements WHERE id='sm-null-cost'`);
    assert.ok(stored, 'row stored');
    assert.equal(stored.unit_cost, null, 'NULL preserved verbatim');
  });

  test('stock_movements: orphan product_id stored verbatim, no product fabricated', () => {
    const orphan = 'deleted-product-' + Date.now();
    const row = smRow({ id: 'sm-orphan', product_id: orphan, unit_cost: 12.5 });
    const tx = db.transaction(() => bridge.applyRemoteChange(db, {
      table: 'stock_movements', action: 'upsert', id: row.id, data: row,
    }, { direction: 'bootstrap' }));
    tx();
    const stored = q(`SELECT product_id, unit_cost FROM stock_movements WHERE id='sm-orphan'`);
    assert.equal(stored.product_id, orphan, 'original product_id preserved');
    assert.equal(stored.unit_cost, 12.5);
    assert.equal(q(`SELECT COUNT(*) c FROM products WHERE id=?`, orphan).c, 0, 'no product row fabricated');
  });

  test('stock_movements: unrelated FK (branch_id) still enforced', () => {
    const row = smRow({ id: 'sm-bad-branch', branch_id: 'no-such-branch' });
    assert.throws(() => {
      const tx = db.transaction(() => bridge.applyRemoteChange(db, {
        table: 'stock_movements', action: 'upsert', id: row.id, data: row,
      }, { direction: 'pull' }));
      tx();
    }, /FOREIGN KEY/);
    assert.equal(q(`SELECT COUNT(*) c FROM stock_movements WHERE id='sm-bad-branch'`).c, 0);
  });

  test('stock_movements: re-apply is idempotent (no duplicates)', () => {
    const row = smRow({ id: 'sm-idem', product_id: pid, unit_cost: 7 });
    const change = { table: 'stock_movements', action: 'upsert', id: row.id, data: row };
    for (let i = 0; i < 3; i++) {
      db.transaction(() => bridge.applyRemoteChange(db, change, { direction: 'pull' }))();
    }
    assert.equal(q(`SELECT COUNT(*) c FROM stock_movements WHERE id='sm-idem'`).c, 1);
  });

  test('retryOpenInboundConflicts: resolves stored bootstrap conflict idempotently', () => {
    const row = smRow({ id: 'sm-retry', product_id: 'gone-product-x', unit_cost: null });
    bridge.recordConflict(db, {
      direction: 'bootstrap', stream: 'stock_movements', table: 'stock_movements',
      recordId: row.id, payload: row, error: 'NOT NULL constraint failed: stock_movements.unit_cost',
    });
    const conflict = bridge.listConflicts(db).find((c) => c.record_id === 'sm-retry');
    assert.ok(conflict && conflict.status === 'open');
    const res = bridge.retryOpenInboundConflicts(db);
    assert.ok(res.resolved >= 1);
    const stored = q(`SELECT product_id, unit_cost FROM stock_movements WHERE id='sm-retry'`);
    assert.equal(stored.product_id, 'gone-product-x');
    assert.equal(stored.unit_cost, null);
    assert.ok(!bridge.listConflicts(db).some((c) => c.id === conflict.id && c.status === 'open'),
      'conflict marked resolved after verified persistence');
    // Second run: row already exists → upsert, still exactly one, conflict stays resolved.
    const res2 = bridge.retryOpenInboundConflicts(db);
    assert.equal(q(`SELECT COUNT(*) c FROM stock_movements WHERE id='sm-retry'`).c, 1);
    assert.ok(res2.resolved >= 0);
  });

  test('retryOpenInboundConflicts: unresolvable conflict stays open with evidence', () => {
    const row = smRow({ id: 'sm-still-bad', branch_id: 'no-such-branch' });
    bridge.recordConflict(db, {
      direction: 'pull', stream: 'feed', table: 'stock_movements',
      recordId: row.id, payload: { table: 'stock_movements', action: 'upsert', id: row.id, data: row },
      error: 'FOREIGN KEY constraint failed',
    });
    bridge.retryOpenInboundConflicts(db);
    const c = bridge.listConflicts(db).find((x) => x.record_id === 'sm-still-bad');
    assert.ok(c && c.status === 'open', 'still-open conflict preserved');
    assert.equal(c.error, 'FOREIGN KEY constraint failed', 'original error preserved');
    assert.equal(q(`SELECT COUNT(*) c FROM stock_movements WHERE id='sm-still-bad'`).c, 0);
  });

  test('migration v5→v9: preserves rows, drops product FK, nullable unit_cost', () => {
    const migPath = path.join(tmp, 'mig-v5.db');
    const raw = new Database(migPath);
    raw.pragma('journal_mode = WAL');
    raw.pragma('foreign_keys = ON');
    raw.exec(`CREATE TABLE schema_meta (key TEXT PRIMARY KEY, value TEXT)`);
    raw.prepare(`INSERT INTO schema_meta (key,value) VALUES ('schema_version','5')`).run();
    // FK parents must exist for the v6 table rebuild (SQLite validates them
    // on RENAME); contents irrelevant to this fixture. v8 ALTERs payments,
    // so a stub is required for the later migrations to apply cleanly.
    raw.exec(`CREATE TABLE branches (id TEXT PRIMARY KEY);
              CREATE TABLE products (id TEXT PRIMARY KEY);
              CREATE TABLE payments (id TEXT PRIMARY KEY, method TEXT);`);
    raw.exec(`CREATE TABLE stock_movements (
      id TEXT PRIMARY KEY, transaction_no TEXT UNIQUE, movement_type TEXT NOT NULL,
      product_id TEXT REFERENCES products(id) ON DELETE CASCADE,
      batch_number TEXT, quantity REAL NOT NULL, unit_cost REAL NOT NULL DEFAULT 0,
      branch_id TEXT REFERENCES branches(id) ON DELETE CASCADE,
      from_store_id TEXT, to_store_id TEXT, user_id TEXT, performed_by TEXT,
      device_info TEXT, reason TEXT, notes TEXT,
      approval_status TEXT NOT NULL DEFAULT 'pending', approved_by TEXT,
      reference TEXT, created_at TEXT)`);
    raw.prepare(`INSERT INTO products (id) VALUES ('p-old')`).run();
    raw.prepare(`INSERT INTO stock_movements (id, movement_type, product_id, quantity, unit_cost, created_at)
      VALUES ('sm-old-1','sale','p-old',5,3.25,'2026-01-01 00:00:00')`).run();
    raw.close();

    const migDb = openDb(migPath);
    try {
      assert.equal(q2(migDb, `SELECT value FROM schema_meta WHERE key='schema_version'`).value, '9');
      // v7 invoices table created by the same migration run.
      assert.ok(migDb.prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name='invoices'`).get());
      const fks = migDb.prepare(`PRAGMA foreign_key_list(stock_movements)`).all().map((f) => f.from);
      assert.ok(!fks.includes('product_id'), 'product_id FK removed');
      assert.ok(fks.includes('branch_id'), 'branch_id FK retained');
      // Pre-existing row preserved verbatim.
      const old = migDb.prepare(`SELECT * FROM stock_movements WHERE id='sm-old-1'`).get();
      assert.equal(old.unit_cost, 3.25);
      assert.equal(old.product_id, 'p-old');
      // New schema accepts NULL cost + orphan product at the storage layer
      // (applyRemoteChange issues a plain INSERT — same path, verified on the
      // full-schema DB above; this minimal v5 fixture lacks sibling tables).
      migDb.prepare(`INSERT INTO stock_movements (id, movement_type, product_id, quantity, unit_cost, created_at)
        VALUES ('sm-mig-orphan','adjustment','gone-1',-1,NULL,'2026-01-02 00:00:00')`).run();
      const stored = migDb.prepare(`SELECT product_id, unit_cost FROM stock_movements WHERE id='sm-mig-orphan'`).get();
      assert.equal(stored.product_id, 'gone-1');
      assert.equal(stored.unit_cost, null);
    } finally {
      migDb.close();
    }
  });
}

function q2(database, sql, ...args) {
  return database.prepare(sql).get(...args);
}

/* ---------------- read-scope parity (D-008) ---------------- */
{
  const cashierCtx = { db, user: { id: 'u-cashier', roles: ['cashier'] } };
  const driverCtx = { db, user: { id: 'u-driver', roles: ['driver'] } };
  const distCtx = { db, user: { id: 'u-dist', roles: ['distributor'] } };

  test('cashier read scope: catalogue+own sales ok, financial tables denied', () => {
    for (const t of ['products', 'product_categories', 'product_stock', 'customers', 'branches', 'sales', 'shifts', 'profiles', 'user_roles', 'offline_queue'])
      assert.equal(canReadTable(cashierCtx, t), true, t);
    for (const t of ['sale_items', 'payments', 'credit_payments', 'stock_movements', 'purchases',
      'purchase_orders', 'suppliers', 'stores', 'transfers', 'expenses', 'vehicles',
      'deliveries', 'trips', 'audit_logs'])
      assert.equal(canReadTable(cashierCtx, t), false, t);
  });

  test('cashier scopedWhere limits sales+shifts to own cashier_id', () => {
    for (const t of ['sales', 'shifts']) {
      const w = scopedWhere(cashierCtx, t, { sql: '', params: [] });
      assert.ok(w.sql.includes('cashier_id = ?'), t);
      assert.deepEqual(w.params, ['u-cashier']);
    }
    const w2 = scopedWhere(cashierCtx, 'products', { sql: '', params: [] });
    assert.equal(w2.sql, '');
  });

  test('driver read scope: deliveries/trips/vehicles ok and own-scoped, catalogue denied', () => {
    for (const t of ['deliveries', 'trips', 'vehicles'])
      assert.equal(canReadTable(driverCtx, t), true, t);
    for (const t of ['sales', 'shifts', 'products', 'customers', 'product_stock', 'credit_payments', 'audit_logs'])
      assert.equal(canReadTable(driverCtx, t), false, t);
    for (const t of ['deliveries', 'trips']) {
      const w = scopedWhere(driverCtx, t, { sql: '', params: [] });
      assert.ok(w.sql.includes('driver_id = ?'), t);
      assert.deepEqual(w.params, ['u-driver']);
    }
  });

  test('distributor read scope: delivery tables ok, financials denied', () => {
    for (const t of ['deliveries', 'trips', 'vehicles', 'customers', 'products', 'branches'])
      assert.equal(canReadTable(distCtx, t), true, t);
    for (const t of ['sales', 'shifts', 'credit_payments', 'stock_movements', 'purchases', 'suppliers', 'audit_logs'])
      assert.equal(canReadTable(distCtx, t), false, t);
  });

  test('manager read scope: unrestricted', () => {
    const mgrCtx = { db, user: { id: uid, roles: ['manager'] } };
    for (const t of ['sales', 'sale_items', 'credit_payments', 'stock_movements', 'purchases', 'suppliers', 'audit_logs', 'vehicles', 'deliveries'])
      assert.equal(canReadTable(mgrCtx, t), true, t);
    const w = scopedWhere(mgrCtx, 'sales', { sql: '', params: [] });
    assert.equal(w.sql, '');
  });
}

/* ---------------- controller-refactor extractions ---------------- */
{
  const { canPullRow } = require('../dist-electron/localapi/resources');

  test('stockAdjustForStore: adjusts via store branch, manager-only', () => {
    db.prepare(`INSERT INTO branches (id,name,created_at) VALUES (?,?,?)`).run('b-adj', 'Adj Branch', now);
    db.prepare(`INSERT INTO stores (id,name,type,branch_id,created_at,updated_at) VALUES (?,?,?,?,?,?)`)
      .run('st-adj', 'Adj Store', 'shop', 'b-adj', now, now);
    const before = Number(q(`SELECT quantity FROM product_stock WHERE product_id=? AND branch_id=?`, pid, 'b-adj')?.quantity ?? 0);
    const res = svc.stockAdjustForStore(db, manager, { _store_id: 'st-adj', _product_id: pid, _quantity_change: 5, _reason: 'count fix' });
    assert.equal(res.success, true);
    const after = Number(q(`SELECT quantity FROM product_stock WHERE product_id=? AND branch_id=?`, pid, 'b-adj').quantity);
    assert.equal(after - before, 5);
    assert.throws(() => svc.stockAdjustForStore(db, cashier, { _store_id: 'st-adj', _product_id: pid, _quantity_change: 1 }), /Forbidden/);
    assert.throws(() => svc.stockAdjustForStore(db, manager, { _store_id: 'nope', _product_id: pid, _quantity_change: 1 }), /Store not found/);
  });

  test('stockTransferStores: atomic pair of movements across branches', () => {
    db.prepare(`INSERT INTO branches (id,name,created_at) VALUES (?,?,?)`).run('b-src', 'Src', now);
    db.prepare(`INSERT INTO branches (id,name,created_at) VALUES (?,?,?)`).run('b-dst', 'Dst', now);
    db.prepare(`INSERT INTO stores (id,name,type,branch_id,created_at,updated_at) VALUES (?,?,?,?,?,?)`)
      .run('st-src', 'Src Store', 'shop', 'b-src', now, now);
    db.prepare(`INSERT INTO stores (id,name,type,branch_id,created_at,updated_at) VALUES (?,?,?,?,?,?)`)
      .run('st-dst', 'Dst Store', 'shop', 'b-dst', now, now);
    db.prepare(`INSERT INTO product_stock (id,product_id,branch_id,quantity,updated_at) VALUES (?,?,?,?,?)`)
      .run('ps-src', pid, 'b-src', 10, now);
    const res = svc.stockTransferStores(db, manager, { _from_store_id: 'st-src', _to_store_id: 'st-dst', _product_id: pid, _quantity: 4 });
    assert.equal(res.success, true);
    assert.equal(Number(q(`SELECT quantity FROM product_stock WHERE product_id=? AND branch_id=?`, pid, 'b-src').quantity), 6);
    assert.equal(Number(q(`SELECT quantity FROM product_stock WHERE product_id=? AND branch_id=?`, pid, 'b-dst').quantity), 4);
    const moves = qa(`SELECT movement_type FROM stock_movements WHERE product_id=? AND branch_id IN ('b-src','b-dst')`, pid);
    assert.deepEqual(moves.map((m) => m.movement_type).sort(), ['transfer_in', 'transfer_out']);
    assert.throws(() => svc.stockTransferStores(db, manager, { _from_store_id: 'st-src', _to_store_id: 'st-dst', _product_id: pid, _quantity: 0 }), /positive/);
    assert.throws(() => svc.stockTransferStores(db, cashier, { _from_store_id: 'st-src', _to_store_id: 'st-dst', _product_id: pid, _quantity: 1 }), /Forbidden/);
  });

  test('offlineEnqueue: own-user queue, admin cross-user, validation', () => {
    const own = svc.offlineEnqueue(db, cashier, { _action_type: 'x', _payload: { a: 1 } });
    assert.ok(own.id);
    const row = q(`SELECT user_id, status FROM offline_queue WHERE id=?`, own.id);
    assert.equal(row.user_id, uid); // cashier ctx id is uid in fixtures
    assert.equal(row.status, 'pending');
    assert.throws(() => svc.offlineEnqueue(db, cashier, { _action_type: 'x' }), /Payload required/);
    assert.throws(() => svc.offlineEnqueue(db, cashier, { _payload: {} }), /Action type required/);
  });

  test('canPullRow mirrors Laravel canPull row rules', () => {
    const cashierCtx = { db, user: { id: 'u-cash', roles: ['cashier'] } };
    const driverCtx = { db, user: { id: 'u-drv', roles: ['driver'] } };
    const distCtx = { db, user: { id: 'u-dist', roles: ['distributor'] } };
    const mgrCtx = { db, user: { id: uid, roles: ['manager'] } };

    // sales: cashier sees own only
    assert.equal(canPullRow(cashierCtx, 'sales', 's1', { cashier_id: 'u-cash' }), true);
    assert.equal(canPullRow(cashierCtx, 'sales', 's2', { cashier_id: 'other' }), false);
    assert.equal(canPullRow(mgrCtx, 'sales', 's2', { cashier_id: 'other' }), true);
    // financial tables denied to cashier entirely
    assert.equal(canPullRow(cashierCtx, 'payments', 'p1', {}), false);
    assert.equal(canPullRow(cashierCtx, 'audit_logs', 'a1', {}), false);
    assert.equal(canPullRow(cashierCtx, 'offline_queue', 'o1', {}), false);
    // shifts own-only
    assert.equal(canPullRow(cashierCtx, 'shifts', 'sh1', { cashier_id: 'u-cash' }), true);
    assert.equal(canPullRow(cashierCtx, 'shifts', 'sh2', { cashier_id: 'other' }), false);
    // profiles/user_roles own-only for cashier
    assert.equal(canPullRow(cashierCtx, 'profiles', 'u-cash', {}), true);
    assert.equal(canPullRow(cashierCtx, 'profiles', 'other', {}), false);
    assert.equal(canPullRow(cashierCtx, 'user_roles', 'r1', { user_id: 'u-cash' }), true);
    assert.equal(canPullRow(cashierCtx, 'user_roles', 'r2', { user_id: 'other' }), false);
    // deliveries/trips: driver own-only, distributor all, cashier denied
    assert.equal(canPullRow(driverCtx, 'deliveries', 'd1', { driver_id: 'u-drv' }), true);
    assert.equal(canPullRow(driverCtx, 'deliveries', 'd2', { driver_id: 'other' }), false);
    assert.equal(canPullRow(distCtx, 'deliveries', 'd2', { driver_id: 'other' }), true);
    assert.equal(canPullRow(cashierCtx, 'deliveries', 'd1', { driver_id: 'x' }), false);
  });
}

/* ---------------- remote bridge: scheduling backoff + state fields ---------------- */
{
  const bridge = require('../dist-electron/localapi/bridge');

  test('nextBridgeDelayMs: base cadence, exponential backoff, jitter, cap', () => {
    assert.equal(bridge.nextBridgeDelayMs(0), 60000);
    const d1 = bridge.nextBridgeDelayMs(1);
    assert.ok(d1 >= 48000 && d1 <= 72000, `d1=${d1}`);
    const d3 = bridge.nextBridgeDelayMs(3);
    assert.ok(d3 >= 192000 && d3 <= 288000, `d3=${d3}`);
    const dMax = bridge.nextBridgeDelayMs(50);
    assert.ok(dMax >= 720000 && dMax <= 1080000, `dMax=${dMax}`);
  });

  test('remoteState exposes phase/lastSync/pending-age/failed fields', () => {
    db.prepare(`INSERT INTO remote_outbox (kind, op_id, body, status, created_at) VALUES ('op','age-test-1','{}','pending','2020-01-01 00:00:00')`).run();
    db.prepare(`INSERT INTO remote_outbox (kind, op_id, body, status, created_at) VALUES ('op','age-test-2','{}','failed',?)`).run(now);
    const rs = bridge.remoteState(db);
    assert.ok(rs.pendingRemoteOps >= 1, 'pending counted');
    assert.ok(rs.failedRemoteOps >= 1, 'failed counted');
    assert.ok(rs.oldestPendingAgeMinutes > 60 * 24 * 300, `oldest=${rs.oldestPendingAgeMinutes}`);
    assert.ok(['idle', 'syncing'].includes(rs.phase), `phase=${rs.phase}`);
    assert.ok(rs.lastError === null || typeof rs.lastError === 'string');
    db.prepare(`DELETE FROM remote_outbox WHERE op_id IN ('age-test-1','age-test-2')`).run();
  });
}

/* ---------------- remote bridge end-to-end against a fake Laravel API ---------------- */
async function testRemoteBridge() {
  const http = require('node:http');
  const bridge = require('../dist-electron/localapi/bridge');
  const { setConfig, getConfig } = require('../dist-electron/localapi/util');

  const remoteProduct = { id: 'rp-0001', name: 'Remote Product', sku: 'R-SKU-1', is_active: 1, created_at: now, updated_at: now };
  const remoteCustomer = { id: 'rc-0001', name: 'Remote Customer', phone: '0700000001', is_active: 1, created_at: now, updated_at: now };
  const stats = { login: 0, me: 0, device: 0, push: 0, pull: 0, rejectPullOnce: false };
  const OP_ID = '11111111-2222-4333-8444-555555555555';

  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    const json = (status, body) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    const p = u.pathname;
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      let body = null;
      try { body = raw ? JSON.parse(raw) : null; } catch { body = null; }

      if (p === '/api/v1/auth/login' && req.method === 'POST') {
        stats.login++;
        return json(200, { data: { access_token: 'tok-remote-1', expires_at: new Date(Date.now() + 864e5).toISOString(), user: { id: 'remote-user-1' } } });
      }
      if ((req.headers.authorization ?? '') !== 'Bearer tok-remote-1') {
        return json(401, { message: 'Unauthenticated' });
      }
      if (p === '/api/v1/auth/me') { stats.me++; return json(200, { data: { user: { id: 'remote-user-1' } } }); }
      if (p === '/api/v1/sync/device') { stats.device++; return json(200, { data: { ok: true } }); }
      if (p === '/api/v1/sync/bootstrap') {
        return json(200, { data: { snapshot_cursor: 7, tables: ['products', 'customers'], excluded: { users: 'device_local_identity' } } });
      }
      if (p === '/api/v1/sync/bootstrap/products') {
        return json(200, { data: { rows: [remoteProduct], next_after: 'rp-0001', done: true } });
      }
      if (p === '/api/v1/sync/bootstrap/customers') {
        return json(200, { data: { rows: [remoteCustomer], next_after: 'rc-0001', done: true } });
      }
      if (p === '/api/v1/sync/pull') {
        stats.pull++;
        if (stats.rejectPullOnce) { stats.rejectPullOnce = false; return json(401, { message: 'Token expired' }); }
        return json(200, { data: { cursor: 7, has_more: false, changes: [] } });
      }
      if (p === '/api/v1/sync/push' && req.method === 'POST') {
        stats.push++;
        const ops = Array.isArray(body?.operations) ? body.operations : [];
        return json(200, { data: { results: ops.map((o) => ({ op_id: o.op_id, type: o.type, status: 'accepted', result: { id: 'srv-' + o.op_id } })) } });
      }
      return json(404, { message: 'not found' });
    });
  });

  await new Promise((res) => server.listen(0, '127.0.0.1', res));
  const port = server.address().port;

  try {
    // Isolate from earlier tests: clear remote link state and the outbox.
    bridge.unlinkServer(db);
    db.prepare(`DELETE FROM remote_outbox`).run();
    setConfig(db, 'remote_cursor', '0');
    setConfig(db, 'bootstrap_state', '');
    setConfig(db, 'bootstrap_progress', '');
    setConfig(db, 'last_remote_contact', '');
    setConfig(db, 'last_remote_fail_at', '');
    setConfig(db, 'remote_auth_expired', '0');

    // One pending typed op → must be pushed as a batch and acked.
    db.prepare(`INSERT INTO remote_outbox (kind, op_id, body, status, created_at) VALUES ('op', ?, ?, 'pending', ?)`)
      .run(OP_ID, JSON.stringify({ op: { op_id: OP_ID, type: 'customer.create', payload: { name: 'Pushed Customer' } }, op_id: OP_ID }), now);

    bridge.linkServer(db, `http://127.0.0.1:${port}`, 'e2e@fake.local', 'pw');

    const out = await bridge.bridgeTick(db);
    assert.equal(out.contacted, true, 'tick should contact remote');
    assert.equal(out.synced, true, 'tick should complete push+pull');
    assert.equal(getConfig(db, 'remote_cursor'), '7');
    assert.ok(q(`SELECT id FROM products WHERE id = 'rp-0001'`), 'bootstrap product applied');
    assert.ok(q(`SELECT id FROM customers WHERE id = 'rc-0001'`), 'bootstrap customer applied');
    assert.equal(q(`SELECT status FROM remote_outbox WHERE op_id = ?`, OP_ID).status, 'sent');
    assert.ok(stats.login >= 1 && stats.me >= 1, 'login + /auth/me validation');
    assert.ok(stats.push >= 1, 'batched push sent');
    assert.ok(stats.pull >= 1, 'pull executed');

    const rs = bridge.remoteState(db);
    assert.equal(rs.bootstrap, 'done');
    assert.equal(rs.phase, 'idle');
    assert.equal(rs.reachable, true);
    assert.ok(rs.lastSyncAt, 'last successful sync recorded');
    assert.equal(rs.pendingRemoteOps, 0);
    assert.equal(getConfig(db, 'remote_auth_expired'), '0');

    // A 401 on pull must trigger transparent re-login + one retry — not a
    // permanent auth-expired wedge.
    stats.rejectPullOnce = true;
    const out2 = await bridge.bridgeTick(db);
    assert.equal(out2.synced, true);
    assert.ok(stats.login >= 2, 're-authenticated after 401');
    assert.ok(stats.me >= 2);
    assert.equal(getConfig(db, 'remote_auth_expired'), '0');
    assert.equal(bridge.remoteState(db).reachable, true);

    passed++;
    console.log('PASS remote bridge: bootstrap→push→pull→sync-state; 401 triggers re-login+retry');
  } finally {
    await new Promise((res) => server.close(res));
    bridge.unlinkServer(db);
  }
}

/* ---------------- canonical stock source-of-truth fixes ---------------- */
{
  const { authorize, canReadTable } = require('../dist-electron/localapi/resources');
  const bridge = require('../dist-electron/localapi/bridge');

  test('generic resource writes to product_stock/stock_movements denied for all roles', () => {
    const mgrCtx = { db, user: { id: uid, roles: ['manager'] } };
    const stockRow = q(`SELECT * FROM product_stock WHERE id='ps1'`);
    const moveRow = q(`SELECT * FROM stock_movements LIMIT 1`) ?? { id: 'm-x' };
    for (const action of ['insert', 'update', 'delete']) {
      assert.throws(() => authorize(mgrCtx, 'product_stock', action, action === 'insert' ? null : stockRow, action === 'insert' ? { quantity: 1 } : {}), /stock workflows/i);
      assert.throws(() => authorize(mgrCtx, 'stock_movements', action, action === 'insert' ? null : moveRow, action === 'insert' ? {} : {}), /stock workflows/i);
    }
    // Reads and other manager tables unaffected.
    assert.equal(canReadTable(mgrCtx, 'product_stock'), true);
    assert.doesNotThrow(() => authorize(mgrCtx, 'products', 'update', null, { name: 'x' }));
  });

  test('pull product_stock merges pending outbox deductions instead of overwriting', () => {
    // Pending offline sale of 3 units not yet pushed.
    const opId = 'op-pending-sale-1';
    db.prepare(`INSERT INTO remote_outbox (kind, op_id, body, status, created_at) VALUES ('op', ?, ?, 'pending', ?)`)
      .run(opId, JSON.stringify({ op: { op_id: opId, type: 'sale.create', payload: { _op_id: opId, _branch_id: bid, _items: [{ product_id: pid, quantity: 3, unit_price: 1 }] } } }), now);

    const stockRow = q(`SELECT * FROM product_stock WHERE product_id=? AND branch_id=?`, pid, bid);
    const remoteQty = 500;
    const change = {
      seq: 999001, table: 'product_stock', action: 'update', id: String(stockRow.id),
      data: { id: stockRow.id, product_id: pid, branch_id: bid, quantity: remoteQty, updated_at: '2999-01-01 00:00:00' },
      changed_at: now,
    };
    bridge.applyRemoteChange(db, change, { direction: 'pull' });
    // Remote 500 minus pending local deduction of 3 → 497, not 500.
    assert.equal(Number(q(`SELECT quantity FROM product_stock WHERE id=?`, stockRow.id).quantity), remoteQty - 3);

    // Once the op is sent, the next remote absolute applies cleanly.
    db.prepare(`UPDATE remote_outbox SET status='sent' WHERE op_id=?`).run(opId);
    bridge.applyRemoteChange(db, { ...change, seq: 999002, data: { ...change.data, quantity: remoteQty + 10 } }, { direction: 'pull' });
    assert.equal(Number(q(`SELECT quantity FROM product_stock WHERE id=?`, stockRow.id).quantity), remoteQty + 10);
    db.prepare(`DELETE FROM remote_outbox WHERE op_id=?`).run(opId);
  });

  test('pending stock_count stays authoritative over remote absolute', () => {
    const opId = 'op-pending-count-1';
    db.prepare(`INSERT INTO remote_outbox (kind, op_id, body, status, created_at) VALUES ('op', ?, ?, 'pending', ?)`)
      .run(opId, JSON.stringify({ op: { op_id: opId, type: 'stock_count.create', payload: { _op_id: opId, _product_id: pid, _branch_id: bid, counted_quantity: 42 } } }), now);
    const stockRow = q(`SELECT * FROM product_stock WHERE product_id=? AND branch_id=?`, pid, bid);
    bridge.applyRemoteChange(db, {
      seq: 999003, table: 'product_stock', action: 'update', id: String(stockRow.id),
      data: { id: stockRow.id, product_id: pid, branch_id: bid, quantity: 777, updated_at: '2999-01-01 00:00:00' },
      changed_at: now,
    }, { direction: 'pull' });
    assert.equal(Number(q(`SELECT quantity FROM product_stock WHERE id=?`, stockRow.id).quantity), 42);
    db.prepare(`DELETE FROM remote_outbox WHERE op_id=?`).run(opId);
  });

  test('rejected sale.create reverses stock once, keeps audit trail', () => {
    const before = Number(q(`SELECT quantity FROM product_stock WHERE product_id=? AND branch_id=?`, pid, bid).quantity);
    const op = { op_id: 'op-rej-1', type: 'sale.create', payload: { _op_id: 'op-rej-1', _branch_id: bid, _items: [{ product_id: pid, quantity: 4, unit_price: 1 }] } };
    bridge.reconcileRejectedStockOp(db, op, 'conflict: INSUFFICIENT_STOCK');
    const after = Number(q(`SELECT quantity FROM product_stock WHERE product_id=? AND branch_id=?`, pid, bid).quantity);
    assert.equal(after - before, 4, 'rejected sale stock restored');
    const mov = q(`SELECT * FROM stock_movements WHERE reference='reversal:op-rej-1'`);
    assert.ok(mov, 'reversal movement recorded');
    assert.equal(mov.notes.includes('Rejected by server'), true);
    // Replay-safe: second call must not double-restore.
    bridge.reconcileRejectedStockOp(db, op, 'conflict: INSUFFICIENT_STOCK');
    assert.equal(Number(q(`SELECT quantity FROM product_stock WHERE product_id=? AND branch_id=?`, pid, bid).quantity), after);
    // Non-stock op types are ignored.
    bridge.reconcileRejectedStockOp(db, { op_id: 'x', type: 'customer.create', payload: {} }, 'rejected');
  });

  test('rejected stock_count.create restores pre-count snapshot', () => {
    const before = Number(q(`SELECT quantity FROM product_stock WHERE product_id=? AND branch_id=?`, pid, bid).quantity);
    // Simulate a count that set absolute 1 (delta applied locally already).
    db.prepare(`UPDATE product_stock SET quantity=1 WHERE product_id=? AND branch_id=?`).run(pid, bid);
    const op = { op_id: 'op-rej-count', type: 'stock_count.create', payload: { _op_id: 'op-rej-count', _product_id: pid, _branch_id: bid, counted_quantity: 1, snapshot_quantity: before } };
    bridge.reconcileRejectedStockOp(db, op, 'rejected: VALIDATION_ERROR');
    assert.equal(Number(q(`SELECT quantity FROM product_stock WHERE product_id=? AND branch_id=?`, pid, bid).quantity), before);
    assert.ok(q(`SELECT id FROM stock_movements WHERE reference='reversal:op-rej-count'`));
    bridge.reconcileRejectedStockOp(db, op, 'rejected: VALIDATION_ERROR');
    assert.equal(Number(q(`SELECT quantity FROM product_stock WHERE product_id=? AND branch_id=?`, pid, bid).quantity), before);
  });

  test('rejected credit sale rolls back customer balance and shift totals', () => {
    // Seed: customer with balance, open shift, then a credit sale via processSale.
    db.prepare(`INSERT INTO customers (id,name,current_balance,is_active,created_at,updated_at) VALUES (?,?,?,?,?,?)`)
      .run('c-rej', 'Rejected Buyer', 0, 1, now, now);
    db.prepare(`INSERT INTO shifts (id,cashier_id,branch_id,status,opened_at,opening_cash,expected_cash,total_sales,total_cash,total_mpesa,total_card,total_credit,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
      .run('sh-rej', uid, bid, 'open', now, 0, 0, 0, 0, 0, 0, 0, now, now);
    const sale = svc.processSale(db, manager, {
      branch_id: bid, shift_id: 'sh-rej', customer_id: 'c-rej', sale_type: 'credit',
      items: [{ product_id: pid, quantity: 2, unit_price: 50 }],
      payments: [],
    });
    assert.equal(Number(q(`SELECT current_balance FROM customers WHERE id='c-rej'`).current_balance), 100);
    assert.equal(Number(q(`SELECT total_sales FROM shifts WHERE id='sh-rej'`).total_sales), 100);

    // Simulate the op claim row the bridge uses to find the sale.
    db.prepare(`INSERT INTO sync_operations (op_id,user_id,type,status,response,created_at,processed_at) VALUES (?,?,?,?,?,?,?)`)
      .run('op-rej-sale2', uid, 'sale.create', 'done', JSON.stringify({ sale_id: sale.sale_id }), now, now);
    const op = { op_id: 'op-rej-sale2', type: 'sale.create', payload: { _op_id: 'op-rej-sale2', _branch_id: bid, _items: [{ product_id: pid, quantity: 2, unit_price: 50 }] } };
    const stockBefore = Number(q(`SELECT quantity FROM product_stock WHERE product_id=? AND branch_id=?`, pid, bid).quantity);
    bridge.reconcileRejectedStockOp(db, op, 'conflict: INSUFFICIENT_STOCK');

    assert.equal(Number(q(`SELECT current_balance FROM customers WHERE id='c-rej'`).current_balance), 0);
    assert.equal(Number(q(`SELECT total_sales FROM shifts WHERE id='sh-rej'`).total_sales), 0);
    assert.equal(Number(q(`SELECT total_credit FROM shifts WHERE id='sh-rej'`).total_credit), 0);
    // Stock restored by the item reversal.
    assert.equal(Number(q(`SELECT quantity FROM product_stock WHERE product_id=? AND branch_id=?`, pid, bid).quantity), stockBefore + 2);
    // Sale row preserved for audit — not deleted.
    assert.ok(q(`SELECT id FROM sales WHERE id=?`, sale.sale_id));
    bridge.reconcileRejectedStockOp(db, op, 'conflict: INSUFFICIENT_STOCK');
    assert.equal(Number(q(`SELECT current_balance FROM customers WHERE id='c-rej'`).current_balance), 0);
  });
}

/* ---------------- payment engine mirror ---------------- */
test('till payment requires config + reference; records destination', () => {
  const sale = (payments) => svc.processSale(db, manager, {
    branch_id: bid, sale_type: 'cash',
    items: [{ product_id: pid, quantity: 1, unit_price: 40 }],
    payments,
  });
  // No config → rejected.
  assert.throws(() => sale([{ method: 'mpesa_till', amount: 40, reference: 'T1' }]), /not configured/);
  // Config enabled but no destination → rejected.
  db.prepare(`INSERT INTO payment_configs (id,scope_key,method,enabled,destination_account,created_at,updated_at) VALUES (?,?,?,?,?,?,?)`)
    .run('pc1', 'default', 'mpesa_till', 1, null, now, now);
  assert.throws(() => sale([{ method: 'mpesa_till', amount: 40, reference: 'T1' }]), /destination/);
  db.prepare(`UPDATE payment_configs SET destination_account='Till dest' WHERE id='pc1'`).run();
  // Missing reference → rejected.
  assert.throws(() => sale([{ method: 'mpesa_till', amount: 40 }]), /reference/i);
  // Valid → confirmed with destination + transaction id.
  const res = sale([{ method: 'mpesa_till', amount: 40, reference: 'NLJ123' }]);
  const pay = q(`SELECT * FROM payments WHERE sale_id=?`, res.sale_id);
  assert.equal(pay.method, 'mpesa_till');
  assert.equal(pay.status, 'confirmed');
  assert.equal(pay.confirmation, 'manual');
  assert.equal(pay.destination_account, 'Till dest');
  assert.equal(pay.transaction_id, 'NLJ123');
});

test('stk payment requires provider-confirmed, amount-matched, unconsumed request', () => {
  db.prepare(`INSERT INTO payment_configs (id,scope_key,method,enabled,destination_account,created_at,updated_at) VALUES (?,?,?,?,?,?,?)`)
    .run('pc2', 'default', 'mpesa_stk', 1, 'STK dest', now, now);
  const sale = (checkoutId) => svc.processSale(db, manager, {
    branch_id: bid, sale_type: 'cash',
    items: [{ product_id: pid, quantity: 1, unit_price: 60 }],
    payments: [{ method: 'mpesa_stk', amount: 60, checkout_request_id: checkoutId }],
  });
  // Pending → rejected.
  db.prepare(`INSERT INTO stk_requests (id,checkout_request_id,phone,amount,status,created_by,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)`)
    .run('sr1', 'co-1', '254700000000', 60, 'pending', uid, now, now);
  assert.throws(() => sale('co-1'), /not confirmed/);
  // Failed → rejected.
  db.prepare(`UPDATE stk_requests SET status='failed' WHERE id='sr1'`).run();
  assert.throws(() => sale('co-1'), /not confirmed/);
  // Success but wrong amount → rejected.
  db.prepare(`UPDATE stk_requests SET status='success', mpesa_receipt='RCP1' WHERE id='sr1'`).run();
  db.prepare(`UPDATE stk_requests SET amount=59.99 WHERE id='sr1'`).run();
  assert.throws(() => sale('co-1'), /does not match/);
  // Correct success → confirmed once, consumed.
  db.prepare(`UPDATE stk_requests SET amount=60 WHERE id='sr1'`).run();
  const res = sale('co-1');
  const pay = q(`SELECT * FROM payments WHERE sale_id=?`, res.sale_id);
  assert.equal(pay.status, 'confirmed');
  assert.equal(pay.confirmation, 'provider');
  assert.equal(pay.transaction_id, 'RCP1');
  assert.equal(q(`SELECT consumed_payment_id FROM stk_requests WHERE id='sr1'`).consumed_payment_id, pay.id);
  // Reuse → rejected.
  assert.throws(() => sale('co-1'), /already consumed/);
});

test('legacy mpesa pending excluded from shift mpesa total', () => {
  const shid2 = 'sh-pay';
  svc.processOperation(db, manager, { op_id: 'op-shift-pay', type: 'shift.open', payload: { id: shid2, branch_id: bid, opening_cash: 0 } });
  const res = svc.processSale(db, manager, {
    branch_id: bid, shift_id: shid2, sale_type: 'cash',
    items: [{ product_id: pid, quantity: 1, unit_price: 30 }],
    payments: [{ method: 'mpesa', amount: 30, mpesa_status: 'initiated' }],
  });
  const pay = q(`SELECT * FROM payments WHERE sale_id=?`, res.sale_id);
  assert.equal(pay.status, 'pending');
  const shift = q(`SELECT * FROM shifts WHERE id=?`, shid2);
  assert.equal(shift.total_mpesa, 0); // pending never counts as received
});

/* ---------------- print engine ---------------- */
const print = require('../dist-electron/localapi/print');

test('cash sale via op pipeline enqueues exactly one receipt job', () => {
  const bridge = require('../dist-electron/localapi/bridge');
  const opId = '11111111-2222-3333-4444-555555555555';
  const out = bridge.applyLocalOpWithRemote(db, manager, {
    op_id: opId, type: 'sale.create',
    payload: {
      _op_id: opId, _branch_id: bid, _sale_type: 'cash',
      _items: [{ product_id: pid, quantity: 1, unit_price: 25 }],
      _payments: [{ method: 'cash', amount: 25 }],
    },
  });
  assert.equal(out.status, 'accepted');
  const saleId = out.result.sale_id;
  const jobs = qa(`SELECT * FROM print_jobs WHERE sale_id=?`, saleId);
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].doc_type, 'receipt');
  assert.equal(jobs[0].status, 'queued');
  const payload = JSON.parse(jobs[0].payload);
  assert.equal(payload.receipt_no, out.result.receipt_no);
  assert.equal(payload.payments.length, 1);

  // Op replay / duplicate → still exactly one job.
  bridge.applyLocalOpWithRemote(db, manager, {
    op_id: opId, type: 'sale.create',
    payload: { _op_id: opId, _branch_id: bid, _sale_type: 'cash', _items: [{ product_id: pid, quantity: 1, unit_price: 25 }], _payments: [{ method: 'cash', amount: 25 }] },
  });
  assert.equal(qa(`SELECT * FROM print_jobs WHERE sale_id=?`, saleId).length, 1);
});

test('credit sale enqueues invoice only; mixed tender enqueues receipt+invoice', () => {
  // Pure credit (no payments) → invoice job only.
  const credit = svc.processSale(db, manager, {
    branch_id: bid, customer_id: cid, sale_type: 'credit',
    items: [{ product_id: pid, quantity: 1, unit_price: 30 }],
    payments: [],
  });
  let jobs = print.enqueueSalePrints(db, credit.sale_id);
  assert.deepEqual(jobs.map((j) => j.doc_type).sort(), ['invoice']);
  const invPayload = JSON.parse(jobs[0].payload);
  assert.ok(invPayload.invoice_no, 'invoice payload carries canonical invoice number');
  assert.equal(invPayload.balance_due, 30);

  // Mixed tender → both docs.
  db.prepare(`INSERT INTO customers (id,name,current_balance,is_active,created_at,updated_at) VALUES (?,?,?,?,?,?)`)
    .run('c-mix', 'Mixed Buyer', 0, 1, now, now);
  const mixed = svc.processSale(db, manager, {
    branch_id: bid, customer_id: 'c-mix', sale_type: 'credit',
    items: [{ product_id: pid, quantity: 1, unit_price: 50 }],
    payments: [{ method: 'cash', amount: 20 }],
  });
  jobs = print.enqueueSalePrints(db, mixed.sale_id);
  assert.deepEqual(jobs.map((j) => j.doc_type).sort(), ['invoice', 'receipt']);
});

test('print queue lifecycle: claim/print/fail/retry/requeue', () => {
  const job = print.enqueueTestPrint(db, 'test_receipt');
  assert.ok(print.claimJob(db, job.id));
  // Claimed job is no longer due.
  const due = print.nextQueuedJob(db);
  assert.notEqual(due?.id, job.id);
  print.markPrinted(db, job.id);
  assert.equal(q(`SELECT status FROM print_jobs WHERE id=?`, job.id).status, 'printed');

  // Reprint requeues the SAME job — no new document/number.
  const again = print.requeueJob(db, job.id);
  assert.equal(again.id, job.id);
  assert.equal(again.status, 'queued');
  assert.equal(qa(`SELECT * FROM print_jobs WHERE sale_id IS NULL AND doc_type='test_receipt'`).length >= 1, true);

  // Failure → bounded retrying → failed after MAX_ATTEMPTS.
  const j2 = print.enqueueTestPrint(db, 'test_invoice');
  for (let i = 0; i < print.MAX_ATTEMPTS; i++) {
    print.claimJob(db, j2.id);
    print.markJobFailed(db, j2.id, 'printer offline', true);
    // Simulate backoff elapsing so the job becomes due again — unless it is
    // already terminally failed.
    db.prepare(`UPDATE print_jobs SET next_retry_at='2000-01-01 00:00:00' WHERE id=? AND status='retrying'`).run(j2.id);
  }
  const final = q(`SELECT status, attempts FROM print_jobs WHERE id=?`, j2.id);
  assert.equal(final.status, 'failed');
  assert.equal(final.attempts, print.MAX_ATTEMPTS);
});

test('printer config is manager-scoped per role and terminal-local', () => {
  const cfg = print.savePrinterConfig(db, 'receipt', { printer_name: 'XP-80', paper_size: '80mm', copies: 2 });
  assert.equal(cfg.printer_name, 'XP-80');
  print.savePrinterConfig(db, 'invoice', { printer_name: 'HP LaserJet', paper_size: 'A4', copies: 1 });
  const all = print.listPrinterConfigs(db);
  assert.equal(all.length, 2);
  assert.equal(print.getPrinterConfig(db, 'receipt').printer_name, 'XP-80');
  // Not a synced table — must not appear in TABLES.
  const { TABLES } = require('../dist-electron/localapi/util');
  assert.equal(TABLES.has('print_jobs'), false);
  assert.equal(TABLES.has('printer_configs'), false);
});

testHttp()
  .catch((e) => { console.log(`FAIL rpc process_sale remote queue\n  ${e.message}`); process.exitCode = 1; })
  .then(() => testRemoteBridge())
  .catch((e) => { console.log(`FAIL remote bridge suite\n  ${e.message}`); process.exitCode = 1; })
  .finally(() => {
    console.log(`\n${passed} tests passed${process.exitCode ? ' (with failures)' : ''}`);
    db.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  });
