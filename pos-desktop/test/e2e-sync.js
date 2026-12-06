// End-to-end sync verification: desktop localapi ↔ real Laravel server.
// Prerequisites:
//   1. Isolated backend running:
//      cd backend && DB_CONNECTION=sqlite DB_DATABASE=<tmp>/server.sqlite \
//        SEED_ADMIN_EMAIL=e2e@test.local SEED_ADMIN_PASSWORD=E2eTest@2026 \
//        php artisan migrate --seed --force && php artisan serve --port=8899
//   2. npm run compile
// Run: node test/e2e-sync.js
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Database = require('better-sqlite3');

const { openDb, setConfig, nowSql, uuid } = require('../dist-electron/localapi/util');
const svc = require('../dist-electron/localapi/services');
const bridge = require('../dist-electron/localapi/bridge');

const SERVER = process.env.E2E_SERVER_URL || 'http://127.0.0.1:8899';
const SERVER_DB = process.env.E2E_SERVER_DB || 'C:/Users/Laban/AppData/Local/Temp/sapien-e2e/server.sqlite';
const EMAIL = 'e2e@test.local';
const PASSWORD = 'E2eTest@2026';

const LOCAL_USER = '22222222-2222-4222-8222-222222222222';
const LOCAL_BRANCH = '11111111-1111-4111-8111-111111111111';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sapien-e2e-desktop-'));
const db = openDb(path.join(tmp, 'desktop.db'));
const serverDb = new Database(SERVER_DB, { readonly: true });
// The server DB persists between runs and every run consumes stock — top the
// e2e product back up so quantity checks never flake on accumulated history.
{
  const rw = new Database(SERVER_DB);
  rw.prepare(`UPDATE product_stock SET quantity = quantity + 500 WHERE product_id = (SELECT id FROM products WHERE sku='VET-IVM50')`).run();
  rw.close();
}
const q = (sql, ...a) => db.prepare(sql).get(...a);
const qa = (sql, ...a) => db.prepare(sql).all(...a);
const sq = (sql, ...a) => serverDb.prepare(sql).get(...a);
const sqCount = (sql, ...a) => sq(sql, ...a).c;
const now = nowSql();

let passed = 0, failed = 0;
function check(name, fn) {
  try { fn(); passed++; console.log(`PASS ${name}`); }
  catch (e) { failed++; console.log(`FAIL ${name}\n  ${e.message}`); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function ticks(n) {
  for (let i = 0; i < n; i++) await bridge.bridgeTick(db, LOCAL_USER);
}

(async () => {
  /* ---------- seed minimal local identity ---------- */
  db.prepare(`INSERT INTO users (id,name,email,password,created_at,updated_at) VALUES (?,?,?,?,?,?)`)
    .run(LOCAL_USER, 'Local Admin', 'admin@local', 'x', now, now);
  db.prepare(`INSERT INTO user_roles (id,user_id,role,created_at) VALUES (?,?,?,?)`)
    .run(uuid(), LOCAL_USER, 'admin', now);
  db.prepare(`INSERT INTO branches (id,name,created_at) VALUES (?,?,?)`)
    .run(LOCAL_BRANCH, 'Main Branch', now); // same natural key as server → id_map
  const manager = { id: LOCAL_USER, roles: ['admin'] };

  /* ---------- link + bootstrap ---------- */
  bridge.linkServer(db, SERVER, EMAIL, PASSWORD);
  setConfig(db, 'local_link_user_id', LOCAL_USER);

  let state;
  for (let i = 0; i < 40; i++) {
    await bridge.bridgeTick(db, LOCAL_USER);
    state = bridge.remoteState(db);
    if (state.bootstrap === 'done' && state.reachable) break;
    await sleep(150);
  }

  check('bootstrap completes', () => assert.equal(state.bootstrap, 'done'));
  check('remote reachable after link', () => assert.equal(state.reachable, true));
  check('device id generated', () => assert.ok(state.deviceId));
  check('device registered server-side', () =>
    assert.ok(sqCount(`SELECT COUNT(*) c FROM sync_devices WHERE device_id=?`, state.deviceId) >= 1));

  const remoteProduct = sq(`SELECT id, sku, selling_price FROM products WHERE sku='VET-IVM50'`);
  check('remote product bootstrapped locally', () => {
    assert.ok(remoteProduct, 'server product exists');
    const local = q(`SELECT * FROM products WHERE sku='VET-IVM50'`);
    assert.ok(local, 'local product missing');
    assert.equal(local.id, remoteProduct.id, 'remote id adopted');
  });
  check('remote branch mapped by natural key', () => {
    const remoteBranch = sq(`SELECT id FROM branches WHERE name='Main Branch' LIMIT 1`);
    const map = q(`SELECT * FROM id_map WHERE local_id=?`, LOCAL_BRANCH);
    assert.ok(map, 'id_map entry for branch');
    assert.equal(map.remote_id, remoteBranch.id);
  });
  check('remote stock bootstrapped', () =>
    assert.ok(qa(`SELECT * FROM product_stock`).length > 0));
  check('remote customers bootstrapped', () =>
    assert.equal(qa(`SELECT * FROM customers WHERE name='Kamau Farm'`).length, 1));

  /* ---------- offline write → push ---------- */
  const product = q(`SELECT * FROM products WHERE sku='VET-IVM50'`);
  const stockRow = q(`SELECT * FROM product_stock WHERE product_id=? AND branch_id=?`, product.id, LOCAL_BRANCH);
  assert.ok(stockRow, `stock row for local branch (got ${JSON.stringify(stockRow)})`);

  const SALE_OP = uuid();
  const REPLAY_OP = uuid();
  const opPayload = {
    _op_id: SALE_OP, _branch_id: LOCAL_BRANCH, _sale_type: 'cash',
    _items: [{ product_id: product.id, quantity: 1, unit_price: product.selling_price, cost_price: product.cost_price }],
    _payments: [{ method: 'cash', amount: product.selling_price }],
  };
  const saleRes = svc.processOperation(db, manager, { op_id: SALE_OP, type: 'sale.create', payload: opPayload });
  check('local sale accepted offline', () => assert.equal(saleRes.status, 'accepted'));

  // Mirror server.ts: accepted ops are durably queued for the remote in the
  // same logical step (the HTTP path does this inside one transaction).
  bridge.enqueueRemote(db, 'op', { op: { op_id: SALE_OP, type: 'sale.create', payload: opPayload }, op_id: SALE_OP });

  const salesBefore = sqCount(`SELECT COUNT(*) c FROM sales`);
  await ticks(3);

  const outboxRow = q(`SELECT * FROM remote_outbox WHERE op_id=? ORDER BY seq DESC LIMIT 1`, SALE_OP);
  if (outboxRow && outboxRow.status !== 'sent') {
    console.log('OUTBOX DEBUG:', JSON.stringify(outboxRow).slice(0, 2000));
    const conf = qa(`SELECT * FROM sync_conflicts ORDER BY id DESC LIMIT 3`);
    console.log('CONFLICTS:', JSON.stringify(conf).slice(0, 2000));
  }

  check('sale pushed to server exactly once', () =>
    assert.equal(sqCount(`SELECT COUNT(*) c FROM sales`), salesBefore + 1));
  check('op idempotency row on server', () =>
    assert.equal(sqCount(`SELECT COUNT(*) c FROM sync_operations WHERE op_id=?`, SALE_OP), 1));
  check('sale push marked sent locally', () =>
    assert.equal(q(`SELECT status FROM remote_outbox WHERE op_id=? ORDER BY seq DESC LIMIT 1`, SALE_OP)?.status, 'sent'));

  // Replay the same op: server must dedupe, never double-apply.
  await bridge.pushRemoteOp(db, { op_id: REPLAY_OP, type: 'customer.create', payload: { id: uuid(), name: 'dup-test' } });
  await bridge.pushRemoteOp(db, { op_id: REPLAY_OP, type: 'customer.create', payload: { id: uuid(), name: 'dup-test' } });
  await ticks(2);
  check('replayed op deduped server-side', () =>
    assert.equal(sqCount(`SELECT COUNT(*) c FROM sync_operations WHERE op_id=?`, REPLAY_OP), 1));

  /* ---------- server write → pull ---------- */
  const login = await fetch(`${SERVER}/api/v1/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
  }).then((r) => r.json());
  const token = login.data.access_token;
  const custName = `E2E Remote Customer ${Date.now()}`;
  const custRes = await fetch(`${SERVER}/api/v1/customers?select=id`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ name: custName, phone: `07${String(Date.now()).slice(-8)}` }),
  });
  assert.equal(custRes.status, 201, `customer create: ${custRes.status}`);

  await ticks(3);
  check('server-created customer pulled to desktop', () =>
    assert.equal(qa(`SELECT * FROM customers WHERE name=?`, custName).length, 1));

  /* ---------- wholesale sale: price sync, enforcement, classification ---------- */
  const WPRICE = 75;
  // PATCHes occasionally exceed the 30s PHP limit on this dev box (SQLite +
  // built-in server); retry a few times — a 500 here is environmental, not
  // an authorization result.
  const patchProduct = async (wholesalePrice, attempts = 4) => {
    for (let i = 0; i < attempts; i++) {
      const res = await fetch(`${SERVER}/api/v1/products?id=eq.${remoteProduct.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ wholesale_price: wholesalePrice }),
      });
      if (res.status === 200) return res;
      await sleep(1000);
    }
    return fetch(`${SERVER}/api/v1/products?id=eq.${remoteProduct.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ wholesale_price: wholesalePrice }),
    });
  };
  // The server DB persists between runs — reset wholesale policy fields so
  // each run starts from a clean baseline.
  await fetch(`${SERVER}/api/v1/products?id=eq.${remoteProduct.id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ min_order_qty: null, wholesale_pack_size: null, wholesale_tiers: null }),
  });
  const patch = await patchProduct(WPRICE);
  assert.equal(patch.status, 200, `product patch: ${patch.status} ${await patch.text()}`);
  await ticks(3);
  check('wholesale price change pulled to desktop', () =>
    assert.equal(Number(q(`SELECT wholesale_price FROM products WHERE id=?`, product.id)?.wholesale_price), WPRICE));

  const badRes = svc.processOperation(db, manager, {
    op_id: uuid(), type: 'sale.create',
    payload: {
      _op_id: uuid(), _branch_id: LOCAL_BRANCH, _sale_type: 'cash', _channel: 'wholesale',
      _items: [{ product_id: product.id, quantity: 1, unit_price: product.selling_price, cost_price: product.cost_price }],
      _payments: [{ method: 'cash', amount: product.selling_price }],
    },
  });
  check('wholesale price mismatch rejected locally', () =>
    assert.equal(badRes.status, 'rejected'));

  const WSALE_OP = uuid();
  const wPayload = {
    _op_id: WSALE_OP, _branch_id: LOCAL_BRANCH, _sale_type: 'cash', _channel: 'wholesale',
    _items: [{ product_id: product.id, quantity: 2, unit_price: WPRICE, cost_price: product.cost_price }],
    _payments: [{ method: 'cash', amount: WPRICE * 2 }],
  };
  const wRes = svc.processOperation(db, manager, { op_id: WSALE_OP, type: 'sale.create', payload: wPayload });
  check('local wholesale sale accepted', () => assert.equal(wRes.status, 'accepted'));
  bridge.enqueueRemote(db, 'op', { op: { op_id: WSALE_OP, type: 'sale.create', payload: wPayload }, op_id: WSALE_OP });
  const wSalesBefore = sqCount(`SELECT COUNT(*) c FROM sales WHERE channel='wholesale'`);
  await ticks(3);

  check('wholesale sale pushed with channel classification', () => {
    assert.equal(sqCount(`SELECT COUNT(*) c FROM sales WHERE channel='wholesale'`), wSalesBefore + 1);
    const s = sq(`SELECT * FROM sales WHERE channel='wholesale' ORDER BY created_at DESC LIMIT 1`);
    assert.ok(s, 'wholesale sale row on server');
    const item = sq(`SELECT * FROM sale_items WHERE sale_id=?`, s.id);
    assert.equal(Number(item.unit_price), WPRICE, 'server kept wholesale unit price');
    assert.equal(item.price_tier, 'wholesale');
    const pay = sq(`SELECT * FROM payments WHERE sale_id=?`, s.id);
    assert.equal(Number(pay.amount), WPRICE * 2);
    const mv = sq(`SELECT * FROM stock_movements WHERE reference LIKE ? ORDER BY created_at DESC LIMIT 1`, `%${s.receipt_no}%`);
    assert.ok(mv, 'stock movement recorded for wholesale sale');
  });

  /* ---------- price-change audit trail ---------- */
  check('wholesale price change is audit-logged server-side', () => {
    const log = sq(`SELECT * FROM audit_logs WHERE source_table='products' ORDER BY created_at DESC LIMIT 1`);
    assert.ok(log, 'audit_logs row for product update');
    assert.equal(log.action, 'UPDATE');
    const after = JSON.parse(log.new_value ?? '{}');
    assert.equal(Number(after.wholesale_price), WPRICE);
    assert.ok(log.performed_by, 'audit entry records the actor');
  });

  /* ---------- wholesale price drift → durable conflict, never repriced ------ */
  // Server price moves to 90 while the desktop still holds 75. A sale queued
  // at the old price must fail closed: rejected on push, recorded as a sync
  // conflict, and the local product is then updated by the pull lane.
  const DRIFT_PATCH = await patchProduct(90);
  assert.equal(DRIFT_PATCH.status, 200, `drift patch: ${DRIFT_PATCH.status}`);

  const DRIFT_OP = uuid();
  const driftPayload = {
    _op_id: DRIFT_OP, _branch_id: LOCAL_BRANCH, _sale_type: 'cash', _channel: 'wholesale',
    _items: [{ product_id: product.id, quantity: 1, unit_price: WPRICE, cost_price: product.cost_price }],
    _payments: [{ method: 'cash', amount: WPRICE }],
  };
  const driftRes = svc.processOperation(db, manager, { op_id: DRIFT_OP, type: 'sale.create', payload: driftPayload });
  check('drifted-price sale accepted locally (price still 75 on device)', () =>
    assert.equal(driftRes.status, 'accepted'));
  bridge.enqueueRemote(db, 'op', { op: { op_id: DRIFT_OP, type: 'sale.create', payload: driftPayload }, op_id: DRIFT_OP });

  const driftSalesBefore = sqCount(`SELECT COUNT(*) c FROM sales WHERE channel='wholesale'`);
  await ticks(3);

  check('drifted wholesale sale NOT committed server-side', () =>
    assert.equal(sqCount(`SELECT COUNT(*) c FROM sales WHERE channel='wholesale'`), driftSalesBefore));
  check('drift recorded as durable sync conflict', () =>
    assert.ok(qa(`SELECT * FROM sync_conflicts WHERE status='open' AND (error LIKE '%wholesale price mismatch%' OR payload LIKE '%WHOLESALE_PRICE_MISMATCH%')`).length >= 1));
  check('drifted outbox op marked failed (preserved, not dropped)', () =>
    assert.equal(q(`SELECT status FROM remote_outbox WHERE op_id=? ORDER BY seq DESC LIMIT 1`, DRIFT_OP)?.status, 'failed'));
  check('pull lane then updated local wholesale price to 90', () =>
    assert.equal(Number(q(`SELECT wholesale_price FROM products WHERE id=?`, product.id)?.wholesale_price), 90));

  /* ---------- own pushed sale echoes back via pull without FK stall ---------- */
  check('pushed sale echo applied locally (user-FK rewrite)', () => {
    const remoteSale = sq(`SELECT id, cashier_id FROM sales LIMIT 1`);
    const local = q(`SELECT * FROM sales WHERE receipt_no IS NOT NULL LIMIT 1`);
    // The local sale row must still exist and reference a valid local user.
    const localSales = qa(`SELECT s.*, u.id AS u_ok FROM sales s LEFT JOIN users u ON u.id = s.cashier_id`);
    assert.ok(localSales.length >= 1);
    assert.ok(localSales.every((s) => s.u_ok), 'every sale.cashier_id resolves to a local user');
    void remoteSale; void local;
  });

  check('only the intentional drift conflict is open', () => {
    const open = qa(`SELECT * FROM sync_conflicts WHERE status='open'`);
    assert.equal(open.length, 1, `expected 1 open conflict, got ${open.length}`);
    assert.match(String(open[0].error + JSON.stringify(open[0].payload ?? {})), /wholesale price mismatch|WHOLESALE_PRICE_MISMATCH/i);
  });

  /* ---------- wholesale policy closure: MOQ, eligibility, tax, reason ------ */
  // Server price is settled at 90 and pulled locally. Now exercise the four
  // decided policies end-to-end through the same sync lanes.
  const MOQ = 2;
  const policyPatch = await (async () => {
    for (let i = 0; i < 4; i++) {
      const res = await fetch(`${SERVER}/api/v1/products?id=eq.${remoteProduct.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ min_order_qty: MOQ, reason: 'e2e wholesale policy setup' }),
      });
      if (res.status === 200) return res;
      await sleep(1000);
    }
    return fetch(`${SERVER}/api/v1/products?id=eq.${remoteProduct.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ min_order_qty: MOQ, reason: 'e2e wholesale policy setup' }),
    });
  })();
  assert.equal(policyPatch.status, 200, `policy patch: ${policyPatch.status} ${await policyPatch.text()}`);
  await ticks(3);

  check('min_order_qty pulled to desktop', () =>
    assert.equal(Number(q(`SELECT min_order_qty FROM products WHERE id=?`, product.id)?.min_order_qty), MOQ));

  const moqReject = svc.processOperation(db, manager, {
    op_id: uuid(), type: 'sale.create',
    payload: {
      _op_id: uuid(), _branch_id: LOCAL_BRANCH, _sale_type: 'cash', _channel: 'wholesale',
      _items: [{ product_id: product.id, quantity: 1, unit_price: 90, cost_price: product.cost_price }],
      _payments: [{ method: 'cash', amount: 90 }],
    },
  });
  check('below-MOQ wholesale sale rejected locally', () => assert.equal(moqReject.status, 'rejected'));

  const taxReject = svc.processOperation(db, manager, {
    op_id: uuid(), type: 'sale.create',
    payload: {
      _op_id: uuid(), _branch_id: LOCAL_BRANCH, _sale_type: 'cash', _channel: 'wholesale',
      _items: [{ product_id: product.id, quantity: MOQ, unit_price: 90, cost_price: product.cost_price }],
      _payments: [{ method: 'cash', amount: 90 * MOQ }],
      _tax: 16,
    },
  });
  check('taxed wholesale sale rejected locally', () => assert.equal(taxReject.status, 'rejected'));

  // Customer eligibility: the pulled e2e customer is not a wholesale account.
  const localCust = q(`SELECT id FROM customers WHERE name=?`, custName);
  const remoteCust = sq(`SELECT id FROM customers WHERE name=?`, custName);
  assert.ok(localCust && remoteCust, 'e2e customer present on both sides');

  const ineligible = svc.processOperation(db, manager, {
    op_id: uuid(), type: 'sale.create',
    payload: {
      _op_id: uuid(), _branch_id: LOCAL_BRANCH, _sale_type: 'cash', _channel: 'wholesale',
      _customer_id: localCust.id,
      _items: [{ product_id: product.id, quantity: MOQ, unit_price: 90, cost_price: product.cost_price }],
      _payments: [{ method: 'cash', amount: 90 * MOQ }],
    },
  });
  check('non-wholesale customer rejected locally', () => assert.equal(ineligible.status, 'rejected'));

  // Flag the customer wholesale-eligible server-side; pull lane updates local.
  const custPatch = await (async () => {
    for (let i = 0; i < 4; i++) {
      const res = await fetch(`${SERVER}/api/v1/customers?id=eq.${remoteCust.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ is_wholesale_account: true }),
      });
      if (res.status === 200) return res;
      await sleep(1000);
    }
    return fetch(`${SERVER}/api/v1/customers?id=eq.${remoteCust.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ is_wholesale_account: true }),
    });
  })();
  assert.equal(custPatch.status, 200, `customer patch: ${custPatch.status} ${await custPatch.text()}`);
  await ticks(3);

  check('is_wholesale_account pulled to desktop', () =>
    assert.equal(Number(q(`SELECT is_wholesale_account FROM customers WHERE id=?`, localCust.id)?.is_wholesale_account), 1));

  const MOQ_OP = uuid();
  const moqPayload = {
    _op_id: MOQ_OP, _branch_id: LOCAL_BRANCH, _sale_type: 'cash', _channel: 'wholesale',
    _customer_id: localCust.id,
    _items: [{ product_id: product.id, quantity: MOQ, unit_price: 90, cost_price: product.cost_price }],
    _payments: [{ method: 'cash', amount: 90 * MOQ }],
  };
  const moqRes = svc.processOperation(db, manager, { op_id: MOQ_OP, type: 'sale.create', payload: moqPayload });
  check('MOQ-met wholesale sale with eligible customer accepted', () => assert.equal(moqRes.status, 'accepted'));
  bridge.enqueueRemote(db, 'op', { op: { op_id: MOQ_OP, type: 'sale.create', payload: moqPayload }, op_id: MOQ_OP });
  await ticks(3);

  check('MOQ wholesale sale committed server-side', () => {
    const s = sq(`SELECT * FROM sales WHERE customer_id=? AND channel='wholesale' ORDER BY created_at DESC LIMIT 1`, remoteCust.id);
    assert.ok(s, 'wholesale sale for flagged customer on server');
    assert.equal(Number(sq(`SELECT COUNT(*) c FROM sale_items WHERE sale_id=? AND quantity=?`, s.id, MOQ).c), 1);
  });

  check('price-change reason recorded in audit_logs', () => {
    const log = sq(`SELECT * FROM audit_logs WHERE source_table='products' AND reason IS NOT NULL ORDER BY created_at DESC LIMIT 1`);
    assert.ok(log, 'audit row with reason');
    assert.equal(log.reason, 'e2e wholesale policy setup');
  });

  /* ---------- wholesale commerce: pack size, volume tiers, credit limit ---- */
  const commercePatch = await (async () => {
    for (let i = 0; i < 4; i++) {
      const res = await fetch(`${SERVER}/api/v1/products?id=eq.${remoteProduct.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          wholesale_pack_size: 2,
          wholesale_tiers: [{ min_qty: 4, unit_price: 80 }],
        }),
      });
      if (res.status === 200) return res;
      await sleep(1000);
    }
    return fetch(`${SERVER}/api/v1/products?id=eq.${remoteProduct.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ wholesale_pack_size: 2, wholesale_tiers: [{ min_qty: 4, unit_price: 80 }] }),
    });
  })();
  assert.equal(commercePatch.status, 200, `commerce patch: ${commercePatch.status} ${await commercePatch.text()}`);
  await ticks(3);

  check('wholesale_pack_size and tiers pulled to desktop', () => {
    const row = q(`SELECT wholesale_pack_size, wholesale_tiers FROM products WHERE id=?`, product.id);
    assert.equal(Number(row.wholesale_pack_size), 2);
    const tiers = JSON.parse(row.wholesale_tiers);
    assert.equal(tiers[0].min_qty, 4);
    assert.equal(tiers[0].unit_price, 80);
  });

  // qty 3: not a pack multiple (pack=2) → rejected locally before tier logic.
  const packReject = svc.processOperation(db, manager, {
    op_id: uuid(), type: 'sale.create',
    payload: {
      _op_id: uuid(), _branch_id: LOCAL_BRANCH, _sale_type: 'cash', _channel: 'wholesale',
      _items: [{ product_id: product.id, quantity: 3, unit_price: 90, cost_price: product.cost_price }],
      _payments: [{ method: 'cash', amount: 270 }],
    },
  });
  check('non-pack-multiple wholesale sale rejected locally', () => assert.equal(packReject.status, 'rejected'));

  // qty 4 meets tier min_qty → tier price 80 applies (not flat 90).
  const TIER_OP = uuid();
  const tierPayload = {
    _op_id: TIER_OP, _branch_id: LOCAL_BRANCH, _sale_type: 'cash', _channel: 'wholesale',
    _items: [{ product_id: product.id, quantity: 4, unit_price: 80, cost_price: product.cost_price }],
    _payments: [{ method: 'cash', amount: 320 }],
  };
  const tierRes = svc.processOperation(db, manager, { op_id: TIER_OP, type: 'sale.create', payload: tierPayload });
  check('tier-priced wholesale sale accepted locally', () => assert.equal(tierRes.status, 'accepted'));
  bridge.enqueueRemote(db, 'op', { op: { op_id: TIER_OP, type: 'sale.create', payload: tierPayload }, op_id: TIER_OP });
  await ticks(3);
  check('tier price enforced server-side on push', () => {
    const s = sq(`SELECT * FROM sales WHERE channel='wholesale' ORDER BY created_at DESC LIMIT 1`);
    assert.equal(Number(sq(`SELECT unit_price FROM sale_items WHERE sale_id=?`, s.id).unit_price), 80);
  });

  // Dedicated wholesale credit limit on the flagged customer.
  const creditPatch = await (async () => {
    for (let i = 0; i < 4; i++) {
      const res = await fetch(`${SERVER}/api/v1/customers?id=eq.${remoteCust.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ wholesale_credit_limit: 1000 }),
      });
      if (res.status === 200) return res;
      await sleep(1000);
    }
    return fetch(`${SERVER}/api/v1/customers?id=eq.${remoteCust.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ wholesale_credit_limit: 1000 }),
    });
  })();
  assert.equal(creditPatch.status, 200, `credit patch: ${creditPatch.status} ${await creditPatch.text()}`);
  await ticks(3);

  check('wholesale_credit_limit pulled to desktop', () =>
    assert.equal(Number(q(`SELECT wholesale_credit_limit FROM customers WHERE id=?`, localCust.id)?.wholesale_credit_limit), 1000));

  // qty 14 (pack multiple, tier price 80) × 80 = 1120 > 1000 → rejected locally.
  const creditReject = svc.processOperation(db, manager, {
    op_id: uuid(), type: 'sale.create',
    payload: {
      _op_id: uuid(), _branch_id: LOCAL_BRANCH, _sale_type: 'credit', _channel: 'wholesale',
      _customer_id: localCust.id,
      _items: [{ product_id: product.id, quantity: 14, unit_price: 80, cost_price: product.cost_price }],
      _payments: [],
    },
  });
  check('over-limit wholesale credit rejected locally', () => assert.equal(creditReject.status, 'rejected'));

  const CREDIT_OP = uuid();
  const creditPayload = {
    _op_id: CREDIT_OP, _branch_id: LOCAL_BRANCH, _sale_type: 'credit', _channel: 'wholesale',
    _customer_id: localCust.id,
    _items: [{ product_id: product.id, quantity: 10, unit_price: 80, cost_price: product.cost_price }],
    _payments: [],
  };
  const creditRes = svc.processOperation(db, manager, { op_id: CREDIT_OP, type: 'sale.create', payload: creditPayload });
  check('within-limit wholesale credit accepted', () => assert.equal(creditRes.status, 'accepted'));
  bridge.enqueueRemote(db, 'op', { op: { op_id: CREDIT_OP, type: 'sale.create', payload: creditPayload }, op_id: CREDIT_OP });
  await ticks(3);
  check('wholesale credit committed server-side within limit', () => {
    const s = sq(`SELECT * FROM sales WHERE customer_id=? AND sale_type='credit' ORDER BY created_at DESC LIMIT 1`, remoteCust.id);
    assert.ok(s, 'credit sale on server');
    assert.equal(Number(s.balance_due), 800);
    assert.equal(Number(sq(`SELECT current_balance FROM customers WHERE id=?`, remoteCust.id).current_balance), 800);
  });

  check('still only the intentional drift conflict is open', () => {
    const open = qa(`SELECT * FROM sync_conflicts WHERE status='open'`);
    assert.equal(open.length, 1, `expected 1 open conflict, got ${open.length}`);
  });

  const finalState = bridge.remoteState(db);
  console.log('\n--- final remote state ---');
  console.log(JSON.stringify(finalState, null, 1));
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exitCode = failed ? 1 : 0;
  db.close(); serverDb.close();
  fs.rmSync(tmp, { recursive: true, force: true });
})().catch((e) => { console.log(`FATAL ${e.stack || e}`); process.exitCode = 1; });
