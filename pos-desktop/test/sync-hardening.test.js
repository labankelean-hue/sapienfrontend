// Sync hardening tests: crash boundaries, cursor recovery, stock merge,
// rejected-op reversal, resource write deny. Isolated temp SQLite DB +
// fake Laravel-shaped HTTP server. Run: npm run compile && node test/sync-hardening.test.js
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const { openDb, setConfig, getConfig, nowSql, uuid } = require('../dist-electron/localapi/util');
const svc = require('../dist-electron/localapi/services');
const res = require('../dist-electron/localapi/resources');
const bridge = require('../dist-electron/localapi/bridge');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sapien-hardening-'));
const db = openDb(path.join(tmp, 'test.db'));
const q = (sql, ...a) => db.prepare(sql).get(...a);
const qa = (sql, ...a) => db.prepare(sql).all(...a);
const now = nowSql();

let passed = 0, failed = 0;
function check(name, fn) {
  try { fn(); passed++; console.log(`PASS ${name}`); }
  catch (e) { failed++; console.log(`FAIL ${name}\n  ${e.message}`); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---------------- seed ---------------- */
const UID = 'u-admin', BID = 'b-local', PID = 'p-local', SID = 'ps-local', CID = 'c-local';
db.prepare(`INSERT INTO users (id,name,email,password,created_at,updated_at) VALUES (?,?,?,?,?,?)`)
  .run(UID, 'Admin', 'a@t', 'x', now, now);
db.prepare(`INSERT INTO user_roles (id,user_id,role,created_at) VALUES (?,?,?,?)`).run(uuid(), UID, 'admin', now);
db.prepare(`INSERT INTO branches (id,name,created_at) VALUES (?,?,?)`).run(BID, 'Local Branch', now);
db.prepare(`INSERT INTO products (id,name,sku,cost_price,selling_price,created_at,updated_at) VALUES (?,?,?,?,?,?,?)`)
  .run(PID, 'Local Product', 'L-SKU', 10, 20, now, now);
db.prepare(`INSERT INTO product_stock (id,product_id,branch_id,quantity,updated_at) VALUES (?,?,?,?,?)`)
  .run(SID, PID, BID, 10, now);
db.prepare(`INSERT INTO customers (id,name,created_at,updated_at) VALUES (?,?,?,?)`).run(CID, 'Local Cust', now, now);
const manager = { id: UID, roles: ['admin'] };

/* ---------------- fake Laravel API ---------------- */
const REMOTE = {
  down: false,
  pullMode: 'empty', // empty | mixed | stockpage | netfail | cursor409
  pullCalls: 0,
  appliedOps: [],
  lostAckOnce: new Set(),
  retryableOps: new Set(),
};
const remoteProduct = { id: 'rp-1', name: 'Remote Product', sku: 'R-SKU-1', is_active: 1, created_at: now, updated_at: now };
const remoteCustomer = { id: 'rc-1', name: 'Remote Customer', is_active: 1, created_at: now, updated_at: now };
const remoteBranch = { id: 'rb-1', name: 'Remote Branch', is_active: 1, created_at: now };
const remoteStock = { id: 'rps-1', product_id: 'rp-1', branch_id: 'rb-1', quantity: 10, updated_at: now };

const PAGES = {
  branches: [remoteBranch],
  products: [remoteProduct],
  customers: [remoteCustomer],
  product_stock: [remoteStock],
};

const server = http.createServer((req, res2) => {
  const u = new URL(req.url, 'http://x');
  const json = (status, body) => {
    res2.writeHead(status, { 'Content-Type': 'application/json' });
    res2.end(JSON.stringify(body));
  };
  const p = u.pathname;
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    if (REMOTE.down) { req.socket.destroy(); return; }
    let body = null;
    try { body = JSON.parse(Buffer.concat(chunks).toString('utf8') || 'null'); } catch { body = null; }

    if (p === '/api/v1/auth/login' && req.method === 'POST') {
      return json(200, { data: { access_token: 'tok-h', expires_at: new Date(Date.now() + 864e5).toISOString(), user: { id: 'remote-user-1' } } });
    }
    if ((req.headers.authorization ?? '') !== 'Bearer tok-h') return json(401, { message: 'Unauthenticated' });
    if (p === '/api/v1/auth/me') return json(200, { data: { user: { id: 'remote-user-1' } } });
    if (p === '/api/v1/sync/device') return json(200, { data: { ok: true } });

    if (p === '/api/v1/sync/bootstrap') {
      return json(200, { data: { snapshot_cursor: 50, tables: ['branches', 'products', 'customers', 'product_stock'], excluded: { users: 'device_local_identity' } } });
    }
    const bm = p.match(/^\/api\/v1\/sync\/bootstrap\/([a-z_]+)$/);
    if (bm && PAGES[bm[1]]) {
      const after = u.searchParams.get('after') ?? '';
      const rows = PAGES[bm[1]].filter((r) => !after || String(r.id) > after);
      const limit = Math.min(Number(u.searchParams.get('limit') ?? 500), 500);
      const page = rows.slice(0, limit);
      const done = page.length < limit || rows.length <= limit;
      return json(200, { data: { rows: page, next_after: page.length ? String(page[page.length - 1].id) : after, done } });
    }

    if (p === '/api/v1/sync/pull') {
      REMOTE.pullCalls++;
      if (REMOTE.pullMode === 'netfail') { req.socket.destroy(); return; }
      if (REMOTE.pullMode === 'cursor409') return json(409, { message: 'Invalid synchronization cursor', code: 'INVALID_CURSOR', max_seq: 50 });
      if (REMOTE.pullMode === 'mixed') {
        return json(200, { data: { cursor: 52, has_more: false, changes: [
          { seq: 51, table: 'products', action: 'upsert', id: 'rp-2', data: { ...remoteProduct, id: 'rp-2', sku: 'R-SKU-2', name: 'Second Remote' } },
          { seq: 52, table: 'bogus_table', action: 'upsert', id: 'x1', data: { id: 'x1' } },
        ] } });
      }
      if (REMOTE.pullMode === 'stockpage') {
        return json(200, { data: { cursor: 53, has_more: false, changes: [
          { seq: 53, table: 'product_stock', action: 'upsert', id: 'rps-1', data: { ...remoteStock } },
        ] } });
      }
      const reqCursor = parseInt(u.searchParams.get('cursor') ?? '0', 10) || 0;
      return json(200, { data: { cursor: Math.max(50, reqCursor), has_more: false, changes: [] } });
    }

    if (p === '/api/v1/sync/push' && req.method === 'POST') {
      const ops = Array.isArray(body?.operations) ? body.operations : [];
      // Lost-ack simulation: first attempt applies server-side then drops the
      // connection — the client must retry and receive 'duplicate'.
      const results = ops.map((o) => {
        const oid = String(o.op_id);
        REMOTE.appliedOps.push(oid);
        if (REMOTE.lostAckOnce.has(oid)) {
          REMOTE.lostAckOnce.delete(oid);
          req.socket.destroy();
          return null;
        }
        if (oid === 'op-reject-sale' || REMOTE.conflictOps?.has(oid)) return { op_id: oid, type: o.type, status: 'conflict', error: 'stock conflict', code: 'INSUFFICIENT_STOCK' };
        if (REMOTE.retryableOps.has(oid)) return { op_id: oid, type: o.type, status: 'retryable', error: 'simulated' };
        return { op_id: oid, type: o.type, status: 'accepted', result: { id: 'srv-' + oid } };
      });
      if (results.includes(null)) return; // socket already destroyed
      // Replays of a previously applied op report 'duplicate', like the real ledger.
      const seen = new Set();
      const deduped = results.map((r) => {
        if (!r) return r;
        const count = REMOTE.appliedOps.filter((x) => x === r.op_id).length;
        if (count > 1 && !seen.has(r.op_id)) { seen.add(r.op_id); return { ...r, status: 'duplicate' }; }
        return r;
      });
      return json(200, { data: { results: deduped } });
    }
    return json(404, { message: 'not found' });
  });
});

(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const base = `http://127.0.0.1:${port}`;

  try {
    /* ---------- T1: link + bootstrap ---------- */
    bridge.linkServer(db, base, 'h@t.local', 'pw');
    setConfig(db, 'local_link_user_id', UID);
    let state;
    for (let i = 0; i < 30; i++) {
      await bridge.bridgeTick(db, UID);
      state = bridge.remoteState(db);
      if (state.bootstrap === 'done' && state.reachable) break;
      await sleep(50);
    }
    check('bootstrap completes against fake API', () => assert.equal(state.bootstrap, 'done'));
    check('snapshot cursor adopted', () => assert.equal(getConfig(db, 'remote_cursor'), '50'));
    check('bootstrap rows materialized', () => {
      assert.ok(q(`SELECT id FROM products WHERE id='rp-1'`));
      assert.ok(q(`SELECT id FROM customers WHERE id='rc-1'`));
      assert.ok(q(`SELECT id FROM branches WHERE id='rb-1'`));
      assert.ok(q(`SELECT id FROM product_stock WHERE id='rps-1'`));
    });
    check('last successful sync recorded', () => assert.ok(state.lastSyncAt));

    /* ---------- T2: outage preserves queue; recovery drains it ---------- */
    const OP_PENDING = uuid();
    bridge.enqueueRemote(db, 'op', { op: { op_id: OP_PENDING, type: 'customer.create', payload: { name: 'Queued Cust' } }, op_id: OP_PENDING });
    REMOTE.down = true;
    await bridge.bridgeTick(db, UID);
    check('network loss keeps op pending (no loss)', () =>
      assert.equal(q(`SELECT status FROM remote_outbox WHERE op_id=?`, OP_PENDING)?.status, 'pending'));
    check('unreachable reported while down', () => assert.equal(bridge.remoteState(db).reachable, false));
    REMOTE.down = false;
    await bridge.bridgeTick(db, UID);
    check('recovery auto-resumes and sends queued op', () =>
      assert.equal(q(`SELECT status FROM remote_outbox WHERE op_id=?`, OP_PENDING)?.status, 'sent'));
    check('reachable again after recovery', () => assert.equal(bridge.remoteState(db).reachable, true));

    /* ---------- T3: response lost after server acceptance ---------- */
    const OP_LOST = uuid();
    REMOTE.lostAckOnce.add(OP_LOST);
    bridge.enqueueRemote(db, 'op', { op: { op_id: OP_LOST, type: 'customer.create', payload: { name: 'Lost Ack' } }, op_id: OP_LOST });
    await bridge.bridgeTick(db, UID); // applies server-side, drops response
    check('lost ack leaves op pending for retry', () =>
      assert.equal(q(`SELECT status FROM remote_outbox WHERE op_id=?`, OP_LOST)?.status, 'pending'));
    await bridge.bridgeTick(db, UID); // retry → duplicate
    check('retry after lost ack resolves as sent, applied once', () => {
      assert.equal(q(`SELECT status FROM remote_outbox WHERE op_id=?`, OP_LOST)?.status, 'sent');
      assert.equal(REMOTE.appliedOps.filter((x) => x === OP_LOST).length, 2, 'server saw it twice (apply+retry)');
    });

    /* ---------- T4: pull page with a poison change ---------- */
    REMOTE.pullMode = 'mixed';
    await bridge.bridgeTick(db, UID);
    check('good change in mixed page applied', () =>
      assert.ok(q(`SELECT id FROM products WHERE id='rp-2'`)));
    check('poison change recorded as conflict, feed continued', () => {
      const c = qa(`SELECT * FROM sync_conflicts WHERE direction='pull' ORDER BY id DESC LIMIT 1`)[0];
      assert.ok(c, 'conflict row exists');
      assert.equal(c.table_name, 'bogus_table');
      // Type-specific policy: a table with no local schema is structurally
      // unappliable → acknowledged 'resolved', payload retained for audit.
      assert.equal(c.status, 'resolved');
    });
    check('conflict policy: real-table pull failure and push stay open', () => {
      bridge.recordConflict(db, { direction: 'pull', table: 'products', recordId: 'p-x', error: 'fk violation' });
      bridge.recordConflict(db, { direction: 'push', table: 'sale.create', recordId: 'op-x', error: 'conflict' });
      bridge.recordConflict(db, { direction: 'pull', table: 'customers', recordId: 'c-x', error: 'remote_older_than_local' });
      const rows = qa(`SELECT * FROM sync_conflicts ORDER BY id DESC LIMIT 3`);
      assert.equal(rows[0].status, 'resolved'); // remote_older_than_local — local wins by rule
      assert.equal(rows[1].status, 'open');   // push — server rejected work
      assert.equal(rows[2].status, 'open');   // pull on real table — needs review
    });
    check('cursor advanced past recorded bad change', () =>
      assert.equal(getConfig(db, 'remote_cursor'), '52'));

    /* ---------- T5: pull transport failure does not move cursor ---------- */
    const cursorBefore = getConfig(db, 'remote_cursor');
    REMOTE.pullMode = 'netfail';
    await bridge.bridgeTick(db, UID);
    check('network-failed pull leaves cursor untouched', () =>
      assert.equal(getConfig(db, 'remote_cursor'), cursorBefore));
    REMOTE.pullMode = 'empty';

    /* ---------- T6: INVALID_CURSOR → automatic re-bootstrap ---------- */
    REMOTE.pullMode = 'cursor409';
    await bridge.bridgeTick(db, UID);
    check('expired cursor triggers re-bootstrap state', () =>
      assert.equal(getConfig(db, 'bootstrap_state'), 'pending'));
    REMOTE.pullMode = 'empty';
    for (let i = 0; i < 20; i++) {
      await bridge.bridgeTick(db, UID);
      if (bridge.remoteState(db).bootstrap === 'done') break;
      await sleep(30);
    }
    check('re-bootstrap completes without duplicating rows', () => {
      const st = bridge.remoteState(db);
      assert.equal(st.bootstrap, 'done');
      assert.equal(qa(`SELECT COUNT(*) c FROM products WHERE id='rp-1'`).length ? q(`SELECT COUNT(*) c FROM products WHERE id='rp-1'`).c : 0, 1);
      assert.equal(getConfig(db, 'remote_cursor'), '50');
    });

    /* ---------- T7: pending local stock survives remote absolute upsert ---------- */
    const OP_STOCK = uuid();
    REMOTE.retryableOps.add(OP_STOCK); // server keeps deferring → stays pending
    bridge.enqueueRemote(db, 'op', {
      op: { op_id: OP_STOCK, type: 'sale.create', payload: { _op_id: OP_STOCK, _branch_id: 'rb-1', _items: [{ product_id: 'rp-1', quantity: 2 }], _payments: [] } },
      op_id: OP_STOCK,
    });
    // Server keeps answering 'retryable' for this op → stays pending.
    REMOTE.pullMode = 'stockpage';
    await bridge.bridgeTick(db, UID);
    check('remote absolute stock merged with pending deduction', () =>
      assert.equal(Number(q(`SELECT quantity FROM product_stock WHERE id='rps-1'`).quantity), 8));

    // Pending stock_count is authoritative over the remote figure. Enqueue it
    // and pull directly (bypassing the outbox drain) so it stays 'pending'.
    db.prepare(`UPDATE remote_outbox SET status='sent', sent_at=? WHERE op_id=?`).run(now, OP_STOCK);
    const OP_COUNT = uuid();
    bridge.enqueueRemote(db, 'op', {
      op: { op_id: OP_COUNT, type: 'stock_count.create', payload: { _op_id: OP_COUNT, _product_id: 'rp-1', _branch_id: 'rb-1', counted_quantity: 7 } },
      op_id: OP_COUNT,
    });
    REMOTE.pullMode = 'stockpage';
    await bridge.pullRemoteChanges(db, UID); // pull only — outbox untouched
    check('pending stock_count overrides remote absolute', () =>
      assert.equal(Number(q(`SELECT quantity FROM product_stock WHERE id='rps-1'`).quantity), 7));
    db.prepare(`DELETE FROM remote_outbox WHERE op_id=?`).run(OP_COUNT);
    REMOTE.pullMode = 'empty';

    /* ---------- T8: server-rejected stock op → compensating reversal ---------- */
    // Reset stock to 10, make a real local sale (deducts to 7), then have the
    // server reject the matching op → reconcile must restore stock exactly once.
    db.prepare(`UPDATE product_stock SET quantity=10 WHERE id='rps-1'`).run();
    const sale = svc.processSale(db, manager, {
      branch_id: 'rb-1', shift_id: null, sale_type: 'cash',
      items: [{ product_id: 'rp-1', quantity: 3, unit_price: 5 }],
      payments: [{ method: 'cash', amount: 15 }],
    });
    assert.equal(Number(q(`SELECT quantity FROM product_stock WHERE id='rps-1'`).quantity), 7);
    const OP_REJECT = 'op-reject-sale';
    bridge.enqueueRemote(db, 'op', {
      op: { op_id: OP_REJECT, type: 'sale.create', payload: { _op_id: OP_REJECT, _branch_id: 'rb-1', _items: [{ product_id: 'rp-1', quantity: 3 }], _payments: [{ method: 'cash', amount: 15 }] } },
      op_id: OP_REJECT,
    });
    await bridge.bridgeTick(db, UID);
    check('rejected op preserved as failed + conflict (not dropped)', () => {
      assert.equal(q(`SELECT status FROM remote_outbox WHERE op_id=?`, OP_REJECT)?.status, 'failed');
      assert.ok(qa(`SELECT * FROM sync_conflicts WHERE status='open' AND direction='push'`).length >= 1);
    });
    check('rejected sale stock effect reversed locally', () =>
      assert.equal(Number(q(`SELECT quantity FROM product_stock WHERE id='rps-1'`).quantity), 10));
    check('reversal movement recorded once (idempotent)', () => {
      const mv = qa(`SELECT * FROM stock_movements WHERE reference='reversal:op-reject-sale'`);
      assert.equal(mv.length, 1);
      assert.equal(mv[0].movement_type, 'adjustment');
      // Local sale row intentionally kept (documented policy: no auto-void).
      assert.ok(q(`SELECT id FROM sales WHERE id=?`, sale.sale_id));
    });
    // Re-invoking reconciliation must not double-restore.
    bridge.reconcileRejectedStockOp(db, { type: 'sale.create', payload: { _op_id: OP_REJECT, _branch_id: 'rb-1', _items: [{ product_id: 'rp-1', quantity: 3 }] } }, 'again');
    check('re-reconciliation is a no-op', () =>
      assert.equal(qa(`SELECT * FROM stock_movements WHERE reference='reversal:op-reject-sale'`).length, 1));

    /* ---------- T10: two devices, same record offline → conflict preserved ---------- */
    // Device B is a second isolated desktop profile pushing its own op for the
    // same remote stock row. Server rejects B's op as a conflict; B must keep
    // the op identity, record a visible conflict, and not silently drop it.
    const dbPath2 = path.join(tmp, 'device-b.db');
    const db2 = openDb(dbPath2);
    const now2 = nowSql();
    db2.prepare(`INSERT INTO users (id,name,email,password,created_at,updated_at) VALUES (?,?,?,?,?,?)`)
      .run('u-b', 'Device B', 'b@t', 'x', now2, now2);
    db2.prepare(`INSERT INTO user_roles (id,user_id,role,created_at) VALUES (?,?,?,?)`).run(uuid(), 'u-b', 'admin', now2);
    bridge.linkServer(db2, base, 'b@t', 'pw');
    setConfig(db2, 'local_link_user_id', 'u-b');
    // Minimal bootstrap data on device B so rewriteForRemote has context.
    db2.prepare(`INSERT INTO branches (id,name,created_at) VALUES (?,?,?)`).run('rb-1', 'Remote Branch', now2);
    db2.prepare(`INSERT INTO products (id,name,sku,created_at,updated_at) VALUES (?,?,?,?,?)`)
      .run('rp-1', 'Remote Product', 'R-SKU-1', now2, now2);
    db2.prepare(`INSERT INTO product_stock (id,product_id,branch_id,quantity,updated_at) VALUES (?,?,?,?,?)`)
      .run('rps-1', 'rp-1', 'rb-1', 4, now2);
    setConfig(db2, 'remote_cursor', '50');
    setConfig(db2, 'bootstrap_state', 'done');

    const OP_B = 'op-device-b-stock';
    REMOTE.retryableOps.delete(OP_B);
    // Server-side rule under test: second device's stock_count on the same
    // (product,branch) conflicts with device A's already-applied deduction.
    const origMap = REMOTE.appliedOps.length;
    void origMap;
    bridge.enqueueRemote(db2, 'op', {
      op: { op_id: OP_B, type: 'stock_count.create', payload: { _op_id: OP_B, _product_id: 'rp-1', _branch_id: 'rb-1', counted_quantity: 2 } },
      op_id: OP_B,
    });
    // Make the fake server conflict specifically for this op.
    const conflictOps = new Set([OP_B]);
    // (push handler consults conflictOps via a hook below)
    REMOTE.conflictOps = conflictOps;
    await bridge.bridgeTick(db2, 'u-b');
    check('device B conflicting op preserved as failed, not dropped', () => {
      assert.equal(db2.prepare(`SELECT status FROM remote_outbox WHERE op_id=?`).get(OP_B)?.status, 'failed');
      const c = db2.prepare(`SELECT * FROM sync_conflicts WHERE status='open' AND direction='push'`).all();
      assert.ok(c.length >= 1, 'conflict row exists on device B');
    });
    check('device B conflict remains visible in remoteState', () =>
      assert.ok(bridge.remoteState(db2).openConflicts >= 1));
    check('device B local stock untouched by rejected remote op', () =>
      assert.equal(Number(db2.prepare(`SELECT quantity FROM product_stock WHERE id='rps-1'`).get().quantity), 4));
    db2.close();

    /* ---------- T9: generic CRUD cannot write stock tables ---------- */
    const resCtx = { db, user: { id: UID, roles: ['admin'] } };
    check('product_stock PATCH denied even for admin', () =>
      assert.throws(() => res.updateResources(resCtx, 'product_stock', new URLSearchParams('id=eq.rps-1'), { quantity: 999 }, false), /Stock is managed/));
    check('stock_movements DELETE denied even for admin', () =>
      assert.throws(() => res.deleteResources(resCtx, 'stock_movements', new URLSearchParams('id=eq.any')), /Stock is managed/));
    check('product_stock INSERT denied even for admin', () =>
      assert.throws(() => res.insertResources(resCtx, 'product_stock', { product_id: 'rp-1', branch_id: 'rb-1', quantity: 5 }, false), /Stock is managed/));
    check('stock balance untouched by denied writes', () =>
      assert.equal(Number(q(`SELECT quantity FROM product_stock WHERE id='rps-1'`).quantity), 10));

    console.log(`\n${passed} passed, ${failed} failed`);
    process.exitCode = failed ? 1 : 0;
  } finally {
    await new Promise((r) => server.close(r));
    db.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
})().catch((e) => { console.log(`FATAL ${e.stack || e}`); process.exitCode = 1; });
