// Large-dataset bootstrap test: ~14k rows across 5 tables, keyset-paged at
// 500/page, max 10 pages/tick. Verifies bounded pages, durable checkpoint
// resume across a DB close/reopen (simulated crash), exact row counts (no
// omissions/duplicates), and snapshot→pull cursor handoff.
// Run: npm run compile && node test/large-bootstrap.test.js
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const { openDb, setConfig, getConfig, nowSql, uuid } = require('../dist-electron/localapi/util');
const bridge = require('../dist-electron/localapi/bridge');

const N_PRODUCTS = 5000, N_CUSTOMERS = 2000, N_STOCK = 5000, N_MOVEMENTS = 2000;
const SNAPSHOT_CURSOR = 500000;
const now = nowSql();

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sapien-largeboot-'));
const dbPath = path.join(tmp, 'large.db');

let passed = 0, failed = 0;
function check(name, fn) {
  try { fn(); passed++; console.log(`PASS ${name}`); }
  catch (e) { failed++; console.log(`FAIL ${name}\n  ${e.message}`); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* Deterministic dataset generators (sorted by id for keyset pagination). */
const pad = (n) => String(n).padStart(5, '0');
const genRows = (table) => {
  if (table === 'branches') return [{ id: 'rb-1', name: 'Remote Branch', is_active: 1, created_at: now }];
  if (table === 'products') {
    const rows = [];
    for (let i = 1; i <= N_PRODUCTS; i++) {
      rows.push({ id: `lp-${pad(i)}`, name: `Large Product ${i}`, sku: `LB-SKU-${pad(i)}`, is_active: 1, created_at: now, updated_at: now });
    }
    return rows;
  }
  if (table === 'customers') {
    const rows = [];
    for (let i = 1; i <= N_CUSTOMERS; i++) {
      rows.push({ id: `lc-${pad(i)}`, name: `Large Customer ${i}`, is_active: 1, created_at: now, updated_at: now });
    }
    return rows;
  }
  if (table === 'product_stock') {
    const rows = [];
    for (let i = 1; i <= N_STOCK; i++) {
      rows.push({ id: `lps-${pad(i)}`, product_id: `lp-${pad(((i - 1) % N_PRODUCTS) + 1)}`, branch_id: 'rb-1', quantity: i % 97, updated_at: now });
    }
    return rows;
  }
  if (table === 'stock_movements') {
    const rows = [];
    for (let i = 1; i <= N_MOVEMENTS; i++) {
      rows.push({
        id: `lm-${pad(i)}`, transaction_no: `TXN-LB-${pad(i)}`, movement_type: 'sale',
        product_id: `lp-${pad(((i - 1) % N_PRODUCTS) + 1)}`, quantity: -(i % 5) - 1,
        branch_id: 'rb-1', reference: `sale-lb-${i}`, created_at: now,
      });
    }
    return rows;
  }
  return [];
};
const TABLES = ['branches', 'products', 'customers', 'product_stock', 'stock_movements'];
const ROWS = Object.fromEntries(TABLES.map((t) => [t, genRows(t)]));

const metrics = { pages: 0, maxPageBytes: 0, tickRows: [] };

const server = http.createServer((req, res2) => {
  const u = new URL(req.url, 'http://x');
  const json = (status, body) => {
    res2.writeHead(status, { 'Content-Type': 'application/json' });
    res2.end(JSON.stringify(body));
  };
  const p = u.pathname;
  req.on('data', () => {});
  req.on('end', () => {
    if (p === '/api/v1/auth/login' && req.method === 'POST') {
      return json(200, { data: { access_token: 'tok-l', expires_at: new Date(Date.now() + 864e5).toISOString(), user: { id: 'remote-user-1' } } });
    }
    if ((req.headers.authorization ?? '') !== 'Bearer tok-l') return json(401, { message: 'Unauthenticated' });
    if (p === '/api/v1/auth/me') return json(200, { data: { user: { id: 'remote-user-1' } } });
    if (p === '/api/v1/sync/device') return json(200, { data: { ok: true } });
    if (p === '/api/v1/sync/bootstrap') {
      return json(200, { data: { snapshot_cursor: SNAPSHOT_CURSOR, tables: TABLES, excluded: {} } });
    }
    const bm = p.match(/^\/api\/v1\/sync\/bootstrap\/([a-z_]+)$/);
    if (bm && ROWS[bm[1]]) {
      const after = u.searchParams.get('after') ?? '';
      const limit = Math.min(Number(u.searchParams.get('limit') ?? 500), 500);
      const rows = ROWS[bm[1]];
      let lo = 0, hi = rows.length;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (rows[mid].id <= after) lo = mid + 1; else hi = mid; }
      const page = rows.slice(lo, lo + limit);
      const done = lo + page.length >= rows.length;
      const payload = JSON.stringify({ data: { rows: page, next_after: page.length ? page[page.length - 1].id : after, done } });
      metrics.pages++;
      metrics.maxPageBytes = Math.max(metrics.maxPageBytes, Buffer.byteLength(payload));
      res2.writeHead(200, { 'Content-Type': 'application/json' });
      res2.end(payload);
      return;
    }
    if (p === '/api/v1/sync/pull') {
      const cursor = parseInt(u.searchParams.get('cursor') ?? '0', 10) || 0;
      return json(200, { data: { cursor: Math.max(SNAPSHOT_CURSOR, cursor), has_more: false, changes: [] } });
    }
    if (p === '/api/v1/sync/push' && req.method === 'POST') {
      return json(200, { data: { results: [] } });
    }
    return json(404, { message: 'not found' });
  });
});

const seedUser = (db) => {
  const nowS = nowSql();
  db.prepare(`INSERT INTO users (id,name,email,password,created_at,updated_at) VALUES (?,?,?,?,?,?)`)
    .run('u-lb', 'LB Admin', 'lb@t', 'x', nowS, nowS);
  db.prepare(`INSERT INTO user_roles (id,user_id,role,created_at) VALUES (?,?,?,?)`).run(uuid(), 'u-lb', 'admin', nowS);
};

const runTicks = async (db, maxTicks, tag) => {
  const t0 = Date.now();
  let ticks = 0;
  for (let i = 0; i < maxTicks; i++) {
    const pagesBefore = metrics.pages;
    const rowBefore = db.prepare(`SELECT (SELECT COUNT(*) FROM products)+(SELECT COUNT(*) FROM customers)+(SELECT COUNT(*) FROM product_stock)+(SELECT COUNT(*) FROM stock_movements) c`).get().c;
    await bridge.bridgeTick(db, 'u-lb');
    ticks++;
    metrics.tickRows.push({
      tag, tick: ticks,
      pages: metrics.pages - pagesBefore,
      rows: db.prepare(`SELECT (SELECT COUNT(*) FROM products)+(SELECT COUNT(*) FROM customers)+(SELECT COUNT(*) FROM product_stock)+(SELECT COUNT(*) FROM stock_movements) c`).get().c - rowBefore,
      ms: Date.now() - t0,
    });
    if (bridge.remoteState(db).bootstrap === 'done') break;
    await sleep(20);
  }
  return ticks;
};

(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const base = `http://127.0.0.1:${port}`;
  let db = null;

  try {
    /* Phase 1: bootstrap until interrupted (close DB mid-stream). */
    db = openDb(dbPath);
    seedUser(db);
    bridge.linkServer(db, base, 'lb@t', 'pw');
    setConfig(db, 'local_link_user_id', 'u-lb');

    const tStart = Date.now();
    // Each tick applies ≤10 pages (≤5000 rows). 14.5k rows → done in ~3 ticks.
    // Interrupt after the FIRST tick to simulate a crash mid-bootstrap.
    await runTicks(db, 1, 'phase1');
    const midState = bridge.remoteState(db);
    check('bootstrap still in progress after first tick', () =>
      assert.ok(['pending', 'running'].includes(midState.bootstrap)));
    const midCounts = {
      products: db.prepare(`SELECT COUNT(*) c FROM products WHERE id LIKE 'lp-%'`).get().c,
      customers: db.prepare(`SELECT COUNT(*) c FROM customers WHERE id LIKE 'lc-%'`).get().c,
    };
    check('first tick made bounded partial progress', () => {
      assert.ok(midCounts.products + midCounts.customers > 0);
      assert.ok(midCounts.products + midCounts.customers < N_PRODUCTS + N_CUSTOMERS);
    });
    const pagesAfterTick1 = metrics.pages;
    console.log(`  [metric] tick1: ${pagesAfterTick1} pages, ${midCounts.products}p/${midCounts.customers}c rows, ${metrics.maxPageBytes}B max page`);

    // Simulate process crash: close DB, reopen, resume.
    db.close();
    db = openDb(dbPath);
    bridge.invalidateUserIdCache?.();
    const tResume = Date.now();
    // Effective throughput is 1 page (≤500 rows) per tick for multi-page
    // tables (bootstrapStep yields after each mid-table page). 29 pages
    // needed → allow up to 40 ticks.
    await runTicks(db, 40, 'phase2');
    const totalMs = Date.now() - tStart;

    check('bootstrap completes after crash+resume', () =>
      assert.equal(bridge.remoteState(db).bootstrap, 'done'));
    check('exact row counts — no omissions or duplicates', () => {
      const c = (sql) => db.prepare(sql).get().c;
      assert.equal(c(`SELECT COUNT(*) c FROM products WHERE id LIKE 'lp-%'`), N_PRODUCTS);
      assert.equal(c(`SELECT COUNT(*) c FROM customers WHERE id LIKE 'lc-%'`), N_CUSTOMERS);
      assert.equal(c(`SELECT COUNT(*) c FROM product_stock WHERE id LIKE 'lps-%'`), N_STOCK);
      assert.equal(c(`SELECT COUNT(*) c FROM stock_movements WHERE id LIKE 'lm-%'`), N_MOVEMENTS);
      assert.equal(c(`SELECT COUNT(*) c FROM branches WHERE id='rb-1'`), 1);
    });
    check('snapshot cursor adopted as pull cursor', () =>
      assert.equal(getConfig(db, 'remote_cursor'), String(SNAPSHOT_CURSOR)));
    check('last successful sync recorded', () =>
      assert.ok(bridge.remoteState(db).lastSyncAt));

    /* Snapshot→pull handoff: a change newer than the snapshot must arrive. */
    // The fake pull echoes cursor ≥ SNAPSHOT_CURSOR with no changes; simulate a
    // post-snapshot change by checking the pull path runs against the new cursor.
    const pullRes = await bridge.pullRemoteChanges(db, 'u-lb');
    check('pull lane runs from snapshot cursor', () =>
      assert.equal(pullRes.cursor, SNAPSHOT_CURSOR));

    console.log('\n--- measured limits ---');
    console.log(`dataset: ${N_PRODUCTS}+${N_CUSTOMERS}+${N_STOCK}+${N_MOVEMENTS}+1 rows = ${N_PRODUCTS + N_CUSTOMERS + N_STOCK + N_MOVEMENTS + 1}`);
    console.log(`pages fetched: ${metrics.pages} (limit 500/page → ${metrics.pages * 500} row capacity)`);
    console.log(`max page payload: ${(metrics.maxPageBytes / 1024).toFixed(1)} KiB`);
    console.log(`total bootstrap wall time (incl. simulated crash gap): ${totalMs} ms`);
    console.log(`phase2 resume wall time: ${Date.now() - tResume} ms`);
    for (const t of metrics.tickRows) console.log(`  ${t.tag} tick${t.tick}: +${t.pages} pages checkpoint, cumulative ${t.ms} ms`);
    console.log('-----------------------\n');

    console.log(`${passed} passed, ${failed} failed`);
    process.exitCode = failed ? 1 : 0;
  } finally {
    await new Promise((r) => server.close(r));
    try { db?.close(); } catch {}
    fs.rmSync(tmp, { recursive: true, force: true });
  }
})().catch((e) => { console.log(`FATAL ${e.stack || e}`); process.exitCode = 1; });
