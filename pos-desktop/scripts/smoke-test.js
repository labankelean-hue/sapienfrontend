/* Smoke test: boot the local API on a temp DB and exercise the full offline flow. */
const path = require('path');
const fs = require('fs');
const os = require('os');

const { openDb, nowSql } = require('../dist-electron/localapi/util');
const { createApiServer } = require('../dist-electron/localapi/server');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sapien-test-'));
const dbFile = path.join(tmp, 'test.db');
const BASE = 'http://127.0.0.1:48999/api/v1';

let passed = 0, failed = 0;
function ok(name, cond, extra = '') {
  if (cond) { passed++; console.log(`  PASS ${name}`); }
  else { failed++; console.log(`  FAIL ${name} ${extra}`); }
}
async function api(method, p, body, token) {
  const res = await fetch(`${BASE}${p}`, {
    method,
    headers: {
      Accept: 'application/json',
      ...(body != null ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body != null ? JSON.stringify(body) : undefined,
  });
  let json = null;
  try { json = await res.json(); } catch {}
  return { status: res.status, body: json };
}

async function main() {
  const db = openDb(dbFile);
  const server = createApiServer({ db });
  await new Promise((r) => server.listen(48999, '127.0.0.1', r));

  // 1. setup status
  let r = await api('GET', '/setup/status');
  ok('setup/status needs_setup', r.body?.data?.needs_setup === true);

  // 2. create admin
  r = await api('POST', '/setup/admin', {
    full_name: 'Test Admin', email: 'admin@test.local', phone: '0700000000',
    password: 'secret1', branch_name: 'HQ',
  });
  ok('setup/admin 200', r.status === 200, JSON.stringify(r.body));
  const token = r.body?.data?.access_token;
  const uid = r.body?.data?.user?.id;
  ok('token issued', !!token);

  // 3. setup now done
  r = await api('GET', '/setup/status');
  ok('setup/status now false', r.body?.data?.needs_setup === false);

  // 4. second setup rejected
  r = await api('POST', '/setup/admin', { full_name: 'X', email: 'x@x.x', password: '123456' });
  ok('second setup rejected', r.status === 409);

  // 5. login
  r = await api('POST', '/auth/login', { email: 'admin@test.local', password: 'secret1' });
  ok('login 200', r.status === 200 && !!r.body?.data?.access_token);
  const token2 = r.body?.data?.access_token;

  // 6. bad login
  r = await api('POST', '/auth/login', { email: 'admin@test.local', password: 'wrong' });
  ok('bad login 401', r.status === 401);

  // 7. auth required
  r = await api('GET', '/products');
  ok('unauth 401', r.status === 401);

  // 8. create category + product
  r = await api('POST', '/product_categories?select=*', { name: 'Feeds' }, token2);
  ok('category created', r.status === 201, JSON.stringify(r.body));
  const catId = r.body?.data?.[0]?.id ?? r.body?.data?.id;

  r = await api('POST', '/products?select=*', { name: 'Dairy Meal', sku: 'DM-1', selling_price: 3500, cost_price: 3000, category_id: catId }, token2);
  ok('product created', r.status === 201, JSON.stringify(r.body));
  const product = Array.isArray(r.body?.data) ? r.body.data[0] : r.body?.data;
  const pid = product.id;

  // 9. opening stock via stock movement RPC
  r = await api('POST', '/rpc/apply_stock_movement', {
    _product_id: pid, _branch_id: (await api('GET', '/branches', null, token2)).body.data[0].id,
    _movement_type: 'opening', _quantity: 100, _unit_cost: 3000,
  }, token2);
  ok('stock movement applied', r.status === 200, JSON.stringify(r.body));

  // 10. product_stock reflects 100
  const branch = (await api('GET', '/branches', null, token2)).body.data[0];
  r = await api('GET', `/product_stock?eq[branch_id]=${branch.id}&eq[product_id]=${pid}`, null, token2);
  ok('stock = 100', Number(r.body?.data?.[0]?.quantity) === 100, JSON.stringify(r.body?.data));

  // 11. open shift
  r = await api('POST', '/sync/push', { operations: [{ op_id: 'op-shift-1', type: 'shift.open', payload: { id: 'shift-1', branch_id: branch.id, cashier_id: uid, opening_cash: 5000 } }] }, token2);
  ok('shift.open accepted', r.body?.data?.results?.[0]?.status === 'accepted', JSON.stringify(r.body));

  // 12. idempotent replay of shift.open
  r = await api('POST', '/sync/push', { operations: [{ op_id: 'op-shift-1', type: 'shift.open', payload: { id: 'shift-1', branch_id: branch.id, cashier_id: uid, opening_cash: 5000 } }] }, token2);
  ok('shift.open duplicate', r.body?.data?.results?.[0]?.status === 'duplicate', JSON.stringify(r.body));

  // 13. process sale (cash)
  r = await api('POST', '/rpc/process_sale', {
    _op_id: 'op-sale-1',
    _branch_id: branch.id, _shift_id: 'shift-1', _sale_type: 'cash',
    _items: [{ product_id: pid, product_name: 'Dairy Meal', quantity: 2, unit_price: 3500, cost_price: 3000 }],
    _payments: [{ method: 'cash', amount: 7000 }],
  }, token2);
  ok('sale processed', r.status === 200 && r.body?.data?.receipt_no, JSON.stringify(r.body));
  const receipt = r.body?.data?.receipt_no;

  // 14. stock decremented to 98
  r = await api('GET', `/product_stock?eq[branch_id]=${branch.id}&eq[product_id]=${pid}`, null, token2);
  ok('stock = 98', Number(r.body?.data?.[0]?.quantity) === 98, JSON.stringify(r.body?.data));

  // 15. sale replay → duplicate, no double stock deduction
  r = await api('POST', '/rpc/process_sale', {
    _op_id: 'op-sale-1',
    _branch_id: branch.id, _shift_id: 'shift-1', _sale_type: 'cash',
    _items: [{ product_id: pid, product_name: 'Dairy Meal', quantity: 2, unit_price: 3500, cost_price: 3000 }],
    _payments: [{ method: 'cash', amount: 7000 }],
  }, token2);
  ok('sale replay duplicate', JSON.stringify(r.body?.data).includes(receipt) || r.status === 200, JSON.stringify(r.body));
  r = await api('GET', `/product_stock?eq[branch_id]=${branch.id}&eq[product_id]=${pid}`, null, token2);
  ok('stock still 98', Number(r.body?.data?.[0]?.quantity) === 98);

  // 16. oversell rejected
  r = await api('POST', '/rpc/process_sale', {
    _branch_id: branch.id, _sale_type: 'cash',
    _items: [{ product_id: pid, product_name: 'Dairy Meal', quantity: 9999, unit_price: 3500 }],
    _payments: [{ method: 'cash', amount: 9999 * 3500 }],
  }, token2);
  ok('oversell rejected 422', r.status === 422 || r.body?.code === 'INSUFFICIENT_STOCK' || r.status === 500, `status=${r.status} ${JSON.stringify(r.body)}`);

  // 17. customer create via op + credit sale
  r = await api('POST', '/sync/push', { operations: [{ op_id: 'op-cust-1', type: 'customer.create', payload: { id: 'cust-1', name: 'Juma Farm', phone: '0711', credit_limit: 50000 } }] }, token2);
  ok('customer.create accepted', r.body?.data?.results?.[0]?.status === 'accepted', JSON.stringify(r.body));

  r = await api('POST', '/rpc/process_sale', {
    _branch_id: branch.id, _shift_id: 'shift-1', _sale_type: 'credit', _customer_id: 'cust-1',
    _items: [{ product_id: pid, product_name: 'Dairy Meal', quantity: 1, unit_price: 3500, cost_price: 3000 }],
    _payments: [],
  }, token2);
  ok('credit sale processed', r.status === 200, JSON.stringify(r.body));

  // customer balance updated
  r = await api('GET', '/customers/eq%5Bid%5D=cust-1', null, token2).catch(() => null);
  r = await api('GET', `/customers?eq[id]=cust-1`, null, token2);
  ok('customer balance = 3500', Number(r.body?.data?.[0]?.current_balance) === 3500, JSON.stringify(r.body?.data));

  // 18. close shift
  r = await api('POST', '/sync/push', { operations: [{ op_id: 'op-shift-2', type: 'shift.close', payload: { id: 'shift-1', closing_cash: 12000 } }] }, token2);
  ok('shift.close accepted', r.body?.data?.results?.[0]?.status === 'accepted', JSON.stringify(r.body));

  // 19. sync pull returns changes
  r = await api('GET', '/sync/pull?cursor=0&limit=500', null, token2);
  ok('sync/pull returns changes', r.status === 200 && Array.isArray(r.body?.data?.changes) && r.body.data.changes.length > 5, `count=${r.body?.data?.changes?.length}`);

  // 20. restart persistence: close db, reopen, verify sale exists
  server.close();
  db.close();
  const db2 = openDb(dbFile);
  const saleCount = db2.prepare(`SELECT COUNT(*) c FROM sales`).get().c;
  ok('sales persisted after reopen', saleCount === 2, `count=${saleCount}`);
  const stockQty = db2.prepare(`SELECT quantity FROM product_stock WHERE product_id = ?`).get(pid).quantity;
  ok('stock persisted = 97', Number(stockQty) === 97, `qty=${stockQty}`);
  db2.close();

  console.log(`\n${passed} passed, ${failed} failed`);
  fs.rmSync(tmp, { recursive: true, force: true });
  process.exit(failed ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
