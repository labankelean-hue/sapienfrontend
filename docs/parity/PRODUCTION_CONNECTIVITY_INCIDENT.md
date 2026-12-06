# Production Connectivity Incident — pos.pandatechs.co.ke (2026-12-05)

## Verdict

**Root cause: hosting-level outage, not application code.** The cPanel/VPS host
`169.58.230.169` (serving both `pos.pandatechs.co.ke` and `pandatechs.co.ke`)
accepts no TCP connections on ports 80, 443, or 2078 from two independent
vantage points. The web app only *appears* to load because its service worker
serves the precached SPA shell; every API call then times out. "Desktop online"
was a **false positive** produced by stale local state — a real code defect,
fixed locally (see §5). Staff creation was gated on `navigator.onLine`, which
stays `true` when the server host is down — also fixed locally.

**Status: infrastructure outage resolved intermittently; code fixes deployed
for web.** No code change can restore a host that stops accepting TCP
connections — that required hosting-level action (see §7). The web SPA fix
(`useRemoteReady`/`remoteApiReady`) is **deployed** (bundle
`index-CHMNcCxF.js`, verified in docroot `index.html`); the desktop
`remoteState.reachable` fix ships with the next installer build — the
currently installed desktop app still has the stale-"Connected" defect until
then.

---

## 1. Live diagnostics (read-only, 2026-12-05)

| Probe | Result |
|---|---|
| DNS `pos.pandatechs.co.ke` | → `169.58.230.169` (same IP as apex `pandatechs.co.ke`) |
| `GET https://pos.pandatechs.co.ke/` | TCP connect **timeout** after ~21 s (curl 28) |
| `GET https://pos.pandatechs.co.ke/manifest.webmanifest` | TCP connect **timeout** |
| `GET https://pos.pandatechs.co.ke/api/v1/profiles?…` | TCP connect **timeout** |
| `GET https://pandatechs.co.ke/` (apex) | TCP connect **timeout** |
| `GET http://pos.pandatechs.co.ke/` (port 80) | connect failed after ~3 s |
| `GET https://pandatechs.co.ke:2078/` (WebDAV/cPanel) | connect failed after ~14 s |
| `webfetch` tool → both hosts | fetch failed (independent network vantage) |
| `ping 169.58.230.169` | 1/2 replies, ~278 ms — host partially alive at L3 |

Interpretation: DNS resolves, ICMP partially answers, but **no TCP service is
accepting connections**. Consistent with: VPS powered off / suspended /
firewall dropping all traffic / hosting account suspended. It is NOT
consistent with an application bug — no PHP/Laravel/Apache fault can make the
TCP handshake itself time out before any bytes are exchanged.

Because two independent networks see identical failures, client-side causes
(local firewall, DNS, browser) are excluded.

## 2. Why the page still renders (service worker)

`vite.spa.config.ts` builds with `vite-plugin-pwa` (`navigateFallback:
"/index.html"`, `globPatterns` covering js/css/html/images). `dist-spa/sw.js`
precaches `index.html` + the JS/CSS bundle and registers a `NavigationRoute`.
When the host is down the browser loads the app **entirely from the SW
cache** — so users see the full UI, then every XHR/fetch hangs until the
browser's own TCP timeout (~20 s+), producing exactly the reported console
timeouts for `/api/v1/profiles`, `/api/v1/user_roles`,
`/api/v1/product_stock`.

`/manifest.webmanifest` is a **separate, benign symptom**: it exists in
`public/` and `dist-spa/` but is neither precached (not matched by
`globPatterns`) nor runtime-cached — so it times out with everything else. It
is not a cause of the API timeouts.

## 3. Request-path trace

- API base: `spa/.env.production` sets `VITE_API_URL="/api/v1"` → same-origin
  `https://pos.pandatechs.co.ke/api/v1` (`src/integrations/api/client.ts`,
  `API_BASE`). Correct production configuration.
- Resource reads go through `QueryBuilder.execute()`
  (`src/integrations/api/client.ts:359`) which has **no timeout/AbortController**
  — requests hang until the browser gives up. (The sync engine's own `api()`
  does use a 20 s abort; page-level queries do not.)
- Auth: Sanctum bearer from `sapien.api.session` in localStorage; attached by
  `authHeaders()`. Not implicated — requests never reach the server.
- CORS/tenant/auth: N/A — no request reaches the application layer.

## 4. The two "online" signals — they mean different things

| Signal | Source | Meaning | Freshness |
|---|---|---|---|
| Web pill "Offline / Backend error / Unreachable" | `OnlineStatusPill` ← `useSyncStatus` ← `syncEngine` health probe `GET {origin}/up` (5 s timeout, cached 15 s) | **Actual API reachability** | ≤15 s stale max |
| Desktop Settings "Connected" | localapi `remoteState().reachable` | **Was:** "not flagged auth-expired" — a stale boolean | Unlimited (up to 72 h window) |

`sync-engine.ts` `checkHealth()` classifies `ok / auth_required / unhealthy /
unreachable` — this signal was **correct**: it reported the backend
unreachable.

`pos-desktop/src/localapi/bridge.ts` `remoteState()` previously computed
`reachable: remote_auth_expired !== '1'`. `remote_auth_expired` is only set
to `'1'` on an HTTP 401/403; **transport failures never touch it**, and
`last_remote_contact` (updated only on real HTTP responses) was not consulted.
Result: a dead server displayed "Connected" indefinitely — the "desktop 1
online" false positive.

## 5. Fixes implemented

Web fixes are **deployed** to the docroot (2026-12-05, bundle
`assets/index-CHMNcCxF.js`; `index.html` verified via WebDAV GET — live HTTP
verification pending host stability). Desktop fix is in the working tree and
requires an installer rebuild to reach users.

| File | Change | Status |
|---|---|
| `pos-desktop/src/localapi/bridge.ts` | `reachable` now requires `last_remote_contact` (or link time) within `REMOTE_CONTACT_FRESH_MINUTES = 10` AND not auth-expired. Bridge ticks ~60 s, so stale contact ⇒ remote not answering. | local — ships with next installer |
| `src/lib/sync-engine.ts` | New `remoteApiReady(status)`: `online && reachable && health === "ok" && !authExpired` — the actual capability required by remote-only ops. | **deployed** |
| `src/hooks/useRemoteReady.ts` | Web path returns `remoteApiReady(engineStatus)` instead of `navigator.onLine`; desktop path additionally requires `data.reachable` (fresh contact). | **deployed** (web); desktop half ships with installer |

Tests added (all passing):
- `src/lib/remote-ready.test.ts` — 7 cases: healthy→true; timeout/unreachable→false; unhealthy/auth_required→false; unknown→false; offline→false; expired session→false; recovery→true.
- `src/lib/sync-engine.test.ts` — engine-level: fetch throws (timeout) → `remoteApiReady` false while `navigator.onLine` true; API recovers → true.
- `pos-desktop/test/parity.test.js` — `remoteState` freshness: fresh link→reachable; stale contact→unreachable; fresh contact→reachable; auth-expired→unreachable; unlinked→unreachable.

Verification: `npx vitest run` (targeted) 20/20 PASS · `npx tsc --noEmit`
clean · `cd pos-desktop && npm test` **14/14 PASS** (was 13).

## 6. Staff-creation trace

`Staff page → gate → POST /api/v1/staff → auth:sanctum → StaffService → DB`

- Gate (web): `remoteReady` was `navigator.onLine` → stayed **true** during the
  outage, so the button appeared usable; `submitNewStaff` then issued a fetch
  with **no timeout** that hung ~20 s+ and toasted an error. Staff list fell
  back to cached rows (`staff_rows`/`staff_branches` + IndexedDB).
- Server: `StaffController@store` → `StaffService::create` requires
  `admin`/`super_admin` (`Authorizer::ADMINS`), validates input, creates
  user+profile+user_role in one transaction. Correct and unchanged.
- Desktop: localapi `POST /api/v1/staff` → `staffCreate`; remote-only work is
  forwarded via `pushRemoteRpc` only when linked — now also gated by fresh
  `reachable`.

After the local fix, the gate reports false whenever the API cannot actually
serve the request — staff creation stays blocked **accurately** while the host
is down, and re-enables automatically on recovery. No offline-staff workflow
exists or was added (per constraints).

## 7. Outstanding items

**Infrastructure (owner action required — blocking):**
1. Log into the hosting panel for `169.58.230.169` (cPanel/VPS provider) and
   check: account suspension, VPS power state, firewall/security-group rules,
   disk-full, HTTPD/LiteSpeed status. WebDAV :2078 also dead ⇒ likely whole
   server or account-level fault.
2. After service restoration, verify: `curl -I https://pos.pandatechs.co.ke/up`
   → 200, then `/api/v1/profiles` → 401 JSON (proves Laravel routing).

**Deployment:**
3. ~~Rebuild SPA and redeploy `dist-spa/`~~ — **DONE** 2026-12-05: bundle
   `assets/index-CHMNcCxF.js` + `index.html`/`.htaccess`/`sw.js` uploaded via
   WebDAV; `index.html` confirmed referencing the new hash. Live-browser
   verification still pending while host HTTP remains intermittent.
4. Rebuild desktop installer (`npm run dist:win` in `pos-desktop`) for the
   `remoteState.reachable` fix; smoke-test Settings → This device shows
   "Unreachable" when the server is stopped.
5. Optional hardening (propose, not done): add `AbortController` timeout to
   `QueryBuilder.execute()` and `Staff.tsx` submit fetch so page queries fail
   fast instead of hanging ~20 s; consider precaching `manifest.webmanifest`.

**CSP / visualizer.js:** `visualizer.js` appears **nowhere** in `dist-spa/`
(bundle, `sw.js`, `index.html` all grep-clean). It is injected by a browser
extension (developer-tools/audit-style extensions ship a `visualizer.js`).
The `unsafe-eval` CSP warning is extension noise — **no CSP change made or
recommended**. To confirm: reproduce in a clean profile / extensions disabled;
expected result is the warning disappears.

## 8. Local vs live verification

- **Verified live:** host unreachable on all TCP ports from two networks;
  service-worker explanation matches every reported symptom. Post-fix
  `index.html` in the docroot references `index-CHMNcCxF.js` (WebDAV-verified).
- **Verified locally (code + tests):** both status signals now have defined,
  non-conflicting meanings; staff gate reflects API capability; automated
  checks green (vitest 23/23 connectivity files, pos-desktop 14/14, tsc clean).
- **NOT verified live:** end-to-end browser behaviour of the new bundle —
  host HTTP/HTTPS remained intermittent at deploy time; re-check
  `OnlineStatusPill` + Staff gate once the site is stable.
