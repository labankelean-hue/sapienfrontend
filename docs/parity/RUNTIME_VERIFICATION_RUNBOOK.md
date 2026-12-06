# Isolated Packaged-Runtime Verification Runbook (v1.0.2 rebuild)

Status: **EXECUTED 2026-12-05 — PASS (with noted caveats below).**

## Execution notes / deviations from plan

- `APPDATA=` env override does NOT isolate Electron `userData` on Windows
  (Chromium uses the known-folder API). First launch attempt therefore
  opened the **real** `%APPDATA%\Sapien POS` profile read/write for ~1 minute
  (only `GET /api/v1/setup/status` was sent — no mutations). Instance was
  killed immediately after detection; real DB WAL files were touched by
  normal open/close only. **Lesson recorded: use `SAPIEN_USER_DATA_DIR`.**
- Added `SAPIEN_USER_DATA_DIR` env hook in `pos-desktop/src/main.ts`
  (`app.setPath('userData', …)` before ready) — env-gated, no effect in
  normal use. Rebuilt `release-verify` with it.
- Single-instance lock is per-userData: isolated instance coexists with the
  user's app on a different port (user's=47831, test=47832).
- A stale "Smoke Admin" profile was found in the reused temp dir; wiped and
  re-run fresh.

## Results (isolated profile, port 47832, unlinked device)

| Step | Result |
|---|---|
| First-run | `setup/status`→`needs_setup:true`; DB created ONLY under temp profile |
| Setup admin | `POST /setup/admin` → session issued (full_name/email/password/branch) |
| Login | good creds → token (64 chars); bad creds → 401; `/auth/me` OK |
| Seed data | category/product/customer/product_stock=20 created via REST |
| Shift | `shift.open` op accepted (opening_cash 500) |
| Sale 1 (no shift) | `rpc/process_sale` → receipt `R-261205-XH4ZGC`, total 7000, split cash 4000 + mpesa 3000 (`mpesa_status:"stubbed"`) |
| Sale 1 replay | same `sale_id`/receipt returned — idempotent, no duplicate |
| Sale 2 (with `_shift_id`) | receipt `R-261205-Q3T2HO`, total 3500 cash |
| Reconciliation | stock 20→18→**17** (exactly −3 for 3 units); payments sum 7000+3500; shift `total_sales`3500/`total_cash`3500/`expected_cash`4000 (=500+3500) |
| Remote queue | `remote-state`: `linked:false`, `pendingRemoteOps:7` after all ops incl. replay (no dup op enqueued) |
| Kill + relaunch | `needs_setup:false`; login token still valid; both receipts, stock 17, shift totals, pendingRemoteOps:7 all persisted |
| Status pill UI | NOT visually verified (no remote-debugging port); engine classification covered by vitest 42/42 |
| Live remote sync | NOT TESTED (no test tenant/backend provided; device left unlinked by design) |
| NSIS clean-machine install | NOT TESTED (installer built; current SHA256 `cb0e160b…84ac`, exe `028b0481…ec95` — hashes changed after `SAPIEN_USER_DATA_DIR` rebuild; `release/` artifacts untouched) |

Cleanup: temp profiles `sapien-verify-APPDATA`, `sapien-verify-pkg` deleted.
Other pre-existing temp dirs (`sapien-iso-appdata`, `sapien-smoke-*`) left
untouched — not created by this run.

---

## Addendum — wrapper lifecycle + NSIS installer (2026-12-05, second pass)

### Packaged app lifecycle (win-unpacked, `SAPIEN_USER_DATA_DIR` isolated profile)

Commands:

```
cd pos-desktop/release-verify/win-unpacked
env -u ELECTRON_RUN_AS_NODE SAPIEN_USER_DATA_DIR="C:\...\Temp\sapien-final-APPDATA\Sapien POS" "./Sapien POS.exe"
```

Results:

- Launch → local API bound 127.0.0.1:**47831** (first free; user's app closed)
- `GET /api/v1/setup/status` → `needs_setup:true` (fresh profile)
- `GET /` → SPA HTML 200 (`<title>Sapien Farmcare — Agrovet ERP & POS</title>`)
- `GET /assets/index-BLxyVFBF.js` → 200, 1,162,048 bytes (new bundle w/ status model)
- `POST /setup/admin` → 200; login → 64-char token; bad login → 401 (prior run)
- `POST /customers` (`FINAL-Persist Check`) → 201
- `taskkill /PID <main> /T /F` → clean exit, all processes gone
- Relaunch same `SAPIEN_USER_DATA_DIR` → `needs_setup:false`, login OK,
  customer record persisted → **launch/SPA/storage/relaunch cycle PASS**

Artifact hashes (current `release-verify/` build, includes
`SAPIEN_USER_DATA_DIR` hook — inert unless env var set):

- `win-unpacked/Sapien POS.exe` SHA256 `028b04817695886e86aaf75bdd1f3a6d0f2b328f356f329465c33cf18df5ec95`
- `win-unpacked/resources/app.asar` SHA256 `6a4190dd341979cd6d941edace971468b49534a2ca2961ab3a979ee97964b196`
- `SapienPOS-Setup-1.0.2-x64.exe` SHA256 `cb0e160bec830d445e2700165f7309d9c65f52cb5fed066bba0f0fa0908884ac`

### NSIS installer — payload verified, install/uninstall BLOCKED on profile isolation

Verified WITHOUT executing (7-Zip 22.01, read-only extraction to Temp):

```
"C:\Program Files\7-Zip\7z.exe" l SapienPOS-Setup-1.0.2-x64.exe
"C:\Program Files\7-Zip\7z.exe" e <exe> "$PLUGINSDIR\app-64.7z" -y
"C:\Program Files\7-Zip\7z.exe" e app-64.7z "resources\app.asar" "Sapien POS.exe" -y
```

- Installer is NSIS-3 Unicode, assisted wizard (per `electron-builder.yml`:
  `oneClick:false`, `perMachine:false`, `allowToChangeInstallationDirectory:true`)
- `app-64.7z` payload extracted: **140 files** incl. `resources\app.asar`
  (SHA256 `6a4190dd…b196`) and `Sapien POS.exe` (SHA256 `028b0481…ec95`) —
  **byte-identical to tested `win-unpacked`** → installer ships the verified build.
- Uninstaller embedded: `$R0\Uninstall Sapien POS.exe`.
- `deleteAppDataOnUninstall:false` in config → uninstall will NOT remove
  `%APPDATA%\Sapien POS` user data (by design; preserves DB/outbox/receipts).

**NOT TESTED — requires owner decision:** actually running the installer.
This per-user NSIS install writes to the real profile regardless of flags:
install dir under `%LOCALAPPDATA%\Programs\`, Desktop + Start Menu
shortcuts, and an HKCU uninstall registry entry. `/S` (silent) and `/D=dir`
still write those. There is no supported way to redirect them to an isolated
profile on this machine. Options:

1. Owner approves a real install/uninstall cycle on this machine (uninstaller
   removes program files + shortcuts + registry; app data preserved).
2. Run `SapienPOS-Setup-1.0.2-x64.exe` inside a clean Windows VM/sandbox.
3. Accept payload-identity verification (above) as sufficient for this gate.

Exact commands ready for option 1/2:

```
# install (assisted wizard or silent)
SapienPOS-Setup-1.0.2-x64.exe            # wizard
SapienPOS-Setup-1.0.2-x64.exe /S /D=C:\isolated\sapien-pos   # silent, custom dir
# launch installed exe, repeat lifecycle checks above
# uninstall via "Uninstall Sapien POS.exe" in install dir or Settings → Apps
```

## Artifact under test

- Build output dir: `pos-desktop/release-verify/` (separate from `release/`)
- Binary: `pos-desktop/release-verify/win-unpacked/Sapien POS.exe`
  - SHA256 `e9330fe189becc3a3a55d74050cd074144e376d0c5881967e3c8d785ff497f71`
- Installer (not used in this run): `pos-desktop/release-verify/SapienPOS-Setup-1.0.2-x64.exe`
  - SHA256 `24ef80ea725203fbd3b9c595d2de230726ee160270c976ca92019071ec8df2be`
- New-code proof inside `resources/app.asar`: contains `index-DEwZcmt8.js`
  bundle markers `initialSync` and `auth_required` (verified 2026-12-05).

## Test profile (isolated)

- `APPDATA=C:\Users\Laban\AppData\Local\Temp\sapien-verify-APPDATA`
  (currently exists, empty — safe to reuse; delete contents if rerun)
- Expected app data dir: `%APPDATA%\Sapien POS\data\sapien-pos.db` under that
  redirected APPDATA → `...\Temp\sapien-verify-APPDATA\Sapien POS\data\`
- Launch (agent shells must NOT have `ELECTRON_RUN_AS_NODE` set):

  ```
  cd pos-desktop/release-verify/win-unpacked
  env -u ELECTRON_RUN_AS_NODE APPDATA="C:\Users\Laban\AppData\Local\Temp\sapien-verify-APPDATA" "./Sapien POS.exe"
  ```

## Port discovery

Local API binds 127.0.0.1:47831–47840, first free port. While the user's app
is closed all ports are free → expect **47831**. Confirm with:

```
for p in 47831..47840: curl -s http://127.0.0.1:$p/up
```

## Test sequence & assertions

All calls are HTTP against the local API; no remote backend is contacted
(unlinked device → remote ops stay queued, which is itself an assertion).

1. **Fresh profile / first-run**
   - `GET /api/v1/setup/status` → `{"data":{"needs_setup":true}}`
   - Assert DB dir created under temp APPDATA only.
2. **Setup + login**
   - `POST /api/v1/setup/admin` (test-only name/email/password) → 200/201
   - `POST /api/v1/auth/login` good creds → token; bad creds → 401.
   - `GET /api/v1/auth/me` with token → user row.
3. **Seed/reference data (local, offline-capable)**
   - `POST /api/v1/product_categories`, `POST /api/v1/products`,
     `POST /api/v1/customers` (test-only rows, e.g. name prefix `VERIFY-`).
   - Assert `GET` list returns them; stock via product_stock/resource path
     used by previous verification (see AUDIT.md §11 for exact payload shapes).
4. **Status model (new code)**
   - With local API up and no remote link: renderer status should classify
     backend as unreachable/`offline`-phase ONLY for remote; local POS usable.
     (UI check via screenshot or `OnlineStatusPill` text; engine state via
     devtools console `syncEngine.getSnapshot()` if accessible.)
   - `POST /api/v1/desktop/sync-now` → 200; `GET /api/v1/desktop/remote-state`
     → `linked:false`, pending remote ops counted.
5. **Offline sale → receipt → queued op**
   - Open shift (`shift.open` via `/api/v1/sync/push` op or UI), then
     `sale.create` op via `/api/v1/sync/push` with cash+mpesa split (reuse
     payload shape from prior run: receipt `R-…`, total e.g. 300).
   - Assert: receipt issued, stock decremented once, payment rows sum = total,
     shift totals updated, `remote_outbox`/pending ops incremented.
6. **Idempotent replay**
   - Re-POST the identical `sale.create` op (same `op_id`) → expect
     `status:"duplicate"`; assert NO second sale/payment/stock movement.
7. **Reconnect path (no live remote in this run)**
   - Device stays unlinked → ops remain `pendingRemoteOps`; assert count stable
     after restart and after `sync-now`. Live remote round-trip remains
     NOT TESTED unless a test tenant/backend is provided.
8. **Restart persistence**
   - Kill process (taskkill PID), relaunch with same APPDATA →
     `setup/status` → `needs_setup:false`; login works; product/customer/
     sale/receipt/shift all present; pending ops preserved.
9. **Failure-injection (bounded)**
   - Block port 47831 (e.g. suspend via firewall is overkill — instead stop
     app, restart, confirm recovery) — restart-after-kill covers crash
     recovery. Slow/5xx/expired-login remote scenarios are NOT reproducible
     without a remote; mark NOT TESTED.

## Reconciliation queries (read-only, on test DB only)

Open `...\sapien-verify-APPDATA\Sapien POS\data\sapien-pos.db` with sqlite
(e.g. `sqlite3` if available, else via API GETs):

- `SELECT COUNT(*) FROM sales` — expect exactly the ops created.
- `SELECT COUNT(*) FROM payments` grouped by `method` — sum equals sale totals.
- `SELECT quantity FROM product_stock WHERE product_id=?` — initial minus sold.
- `SELECT COUNT(*) FROM remote_outbox WHERE kind='op' AND status='pending'` —
  equals accepted local ops count.

## Cleanup boundaries

- DELETE only: `C:\Users\Laban\AppData\Local\Temp\sapien-verify-APPDATA\`
  and `C:\Users\Laban\AppData\Local\Temp\sapien-verify-pkg\` (stale copy).
- NEVER touch: real `%APPDATA%\Sapien POS`, `pos-desktop/release/`,
  `pos-desktop/release-verify/` (keep as evidence until gate closes),
  `.env`, `sapien-api.zip`, `seed-import.php`, any DB under repo.
- Test DB contains only `VERIFY-` prefixed test rows — safe to delete whole
  temp profile.

## Evidence to capture

- Exact curl request/response log (save to `docs/parity/evidence/` if desired).
- Counts: products/customers/sales/payments/stock_movements/remote_outbox
  before & after replay & after restart.
- Screenshots of status pill offline/online states if UI check performed.
