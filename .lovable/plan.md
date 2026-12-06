## Offline Capabilities — Phase 1

Making Sapien Farmcare work when the internet drops (common in rural agrovet locations). Two independent layers.

### Layer A — Installable app shell (works offline)

- Install `vite-plugin-pwa` and add a manifest so the app can be added to phone/tablet home screens with the Sapien logo.
- Generate a service worker (`/sw.js`, `autoUpdate`) that caches the app shell and static assets on first visit so the interface still loads with no signal.
- Register the SW only in production and only outside Lovable preview / iframes, with a `?sw=off` kill switch (per Lovable's PWA safety rules).
- HTML uses `NetworkFirst` so deploys don't get stuck; hashed JS/CSS use `CacheFirst`.

### Layer B — Offline sales queue

Cashiers can keep ringing up sales when offline; sales sync automatically when the connection returns.

- **Local cache of reference data** — products (with stock), categories, customers, and the open shift saved to IndexedDB on every successful fetch. POS reads from cache when offline.
- **Pending sales queue** — when `navigator.onLine === false` (or the `process_sale` RPC fails with a network error), the sale is written to an IndexedDB `pending_sales` store with all the same payload fields, a locally-generated temp receipt number (`OFFLINE-…`), and a thermal receipt is still printed immediately so the customer walks away with proof.
- **Auto-sync** — a small sync worker (runs on page load, on `online` event, and on a 30s interval) drains the queue by calling `process_sale` in order; successful entries are removed and their real receipt number is stored for reprint.
- **Status indicator** — a small pill in the header shows `Online`, `Offline`, or `Syncing (N pending)` so the cashier always knows the state.
- **Stock caveat** — offline sales cannot verify live stock, so we use the last cached quantity and clearly flag if the item was low at cache time. Overselling is reconciled when sync runs (server RPC is the source of truth).

### What ships in this step

To keep the change reviewable, this first pass delivers:

1. PWA install + offline app shell (Layer A, complete).
2. IndexedDB helper (`src/lib/offline-db.ts`) and the online/offline status pill in the header.
3. Reference-data cache for products, categories, customers, and open shift, wired into POS so the terminal still loads offline.

The pending-sales queue and auto-sync worker (the write side of Layer B) come next once you've confirmed the shell and read cache work well on your devices.

### Technical notes

- `vite-plugin-pwa` with `generateSW`, `injectRegister: null`, `devOptions.enabled: false`.
- Registration wrapper `src/pwa/register.ts` guards against dev, iframes, `id-preview--*`, `preview--*`, `*.lovableproject.com`, `*.lovableproject-dev.com`, `beta.lovable.dev`, and `?sw=off`; unregisters existing SWs in those contexts.
- IndexedDB via the tiny `idb` package (typed, no bundled polyfills).
- No new backend changes yet — `process_sale` already accepts everything we need. When we add the write queue, we'll add a client-side idempotency key column to `sales` so retries can't double-post.

Approve to proceed with steps 1–3.
