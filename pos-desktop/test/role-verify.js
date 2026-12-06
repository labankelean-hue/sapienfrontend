// Role verification for the Distributor POS workspace (API level).
// Requires the isolated e2e backend running (see e2e-sync.js header) with
// staff users e2e-{manager,cashier,distributor,driver}@test.local.
// Run: node test/role-verify.js
const assert = require('node:assert/strict');

const SERVER = process.env.E2E_SERVER_URL || 'http://127.0.0.1:8899';
const PASSWORD = 'E2eTest@2026';
const ROLES = ['admin', 'manager', 'cashier', 'distributor', 'driver'];
const MANAGERS = ['admin', 'super_admin', 'manager'];
const CATALOGUE = ['admin', 'super_admin', 'manager', 'cashier', 'distributor']; // driver excluded
const STAFF = ['admin', 'super_admin', 'manager', 'cashier'];

let passed = 0, failed = 0;
function check(name, fn) {
  try { fn(); passed++; console.log(`PASS ${name}`); }
  catch (e) { failed++; console.log(`FAIL ${name}\n  ${e.message}`); }
}
const can = (r, list) => list.includes(r);

async function login(email) {
  const res = await fetch(`${SERVER}/api/v1/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: PASSWORD }),
  });
  const body = await res.json();
  return body?.data?.access_token ? { token: body.data.access_token, id: body.data.user?.id } : null;
}

async function req(method, path, token, body) {
  const res = await fetch(`${SERVER}/api/v1${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  let json = null;
  try { json = await res.json(); } catch { /* empty */ }
  return { status: res.status, json };
}

(async () => {
  const tokens = {};
  for (const r of ROLES) {
    const email = r === 'admin' ? 'e2e@test.local' : `e2e-${r}@test.local`;
    tokens[r] = (await login(email))?.token ?? null;
    check(`login as ${r}`, () => assert.ok(tokens[r], `no token for ${email}`));
  }
  const ids = {};
  for (const r of ROLES) {
    const email = r === 'admin' ? 'e2e@test.local' : `e2e-${r}@test.local`;
    ids[r] = (await login(email))?.id ?? null;
  }

  const products = await req('GET', '/products?select=id&limit=1', tokens.admin);
  const productId = products.json?.data?.[0]?.id;
  check('admin can read products', () => assert.ok(productId));

  // --- Product (wholesale price) write: managers+ only ---------------------
  for (const r of ROLES) {
    const res = await req('PATCH', `/products?id=eq.${productId}`, tokens[r], { wholesale_price: 1 });
    check(`${r} ${can(r, MANAGERS) ? 'CAN' : 'CANNOT'} update wholesale price`, () =>
      assert.equal(res.status === 200, can(r, MANAGERS), `got ${res.status}`));
    if (can(r, MANAGERS)) {
      await req('PATCH', `/products?id=eq.${productId}`, tokens[r], { wholesale_price: null });
    }
  }

  // --- process_sale wholesale: STAFF roles only ----------------------------
  for (const r of ROLES) {
    const res = await req('POST', '/rpc/process_sale', tokens[r], {
      _channel: 'wholesale', _sale_type: 'cash', _items: [], _payments: [],
    });
    check(`${r} ${can(r, STAFF) ? 'passes' : 'blocked at'} wholesale sale role gate`, () => {
      if (can(r, STAFF)) assert.equal(res.status, 422, `expected 422, got ${res.status}`);
      else assert.equal(res.status, 403, `expected 403, got ${res.status}`);
    });
  }

  // --- Read scoping (Authorizer::canRead) ------------------------------------
  // sales: managers + cashier (own rows only); distributor/driver denied.
  for (const r of ROLES) {
    const res = await req('GET', '/sales?select=id&limit=5', tokens[r]);
    const expectOk = can(r, MANAGERS) || r === 'cashier';
    check(`${r} ${expectOk ? 'CAN' : 'CANNOT'} read sales`, () =>
      assert.equal(res.status === 200, expectOk, `got ${res.status}`));
  }
  // Cashier row-scope: only own sales returned.
  const cashierSales = await req('GET', '/sales?select=id,cashier_id&limit=50', tokens.cashier);
  check('cashier sales are scoped to own rows', () => {
    const rows = cashierSales.json?.data ?? [];
    assert.ok(rows.every((s) => s.cashier_id === ids.cashier), 'non-owned sale leaked');
  });
  // audit_logs: managers only.
  for (const r of ROLES) {
    const res = await req('GET', '/audit_logs?limit=1', tokens[r]);
    check(`${r} ${can(r, MANAGERS) ? 'CAN' : 'CANNOT'} read audit_logs`, () =>
      assert.equal(res.status === 200, can(r, MANAGERS), `got ${res.status}`));
  }
  // products/catalogue read: all except driver.
  for (const r of ROLES) {
    const res = await req('GET', '/products?select=id&limit=1', tokens[r]);
    check(`${r} ${can(r, CATALOGUE) ? 'CAN' : 'CANNOT'} read products`, () =>
      assert.equal(res.status === 200, can(r, CATALOGUE), `got ${res.status}`));
  }
  // sale_items / payments embeds are manager+ only.
  for (const r of ['cashier', 'distributor', 'driver']) {
    const res = await req('GET', '/sale_items?select=id&limit=1', tokens[r]);
    check(`${r} CANNOT read sale_items directly`, () => assert.equal(res.status, 403));
    const pay = await req('GET', '/payments?select=id&limit=1', tokens[r]);
    check(`${r} CANNOT read payments directly`, () => assert.equal(pay.status, 403));
  }

  // --- Staff creation: admin only -------------------------------------------
  const staffAttempt = await req('POST', '/staff', tokens.manager, {
    full_name: 'Nope', email: 'nope@test.local', password: 'secret1', role: 'cashier',
  });
  check('manager CANNOT create staff', () => assert.equal(staffAttempt.status, 403));

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exitCode = failed ? 1 : 0;
})().catch((e) => { console.log(`FATAL ${e.stack || e}`); process.exitCode = 1; });
