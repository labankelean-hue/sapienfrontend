# Canonical Receipt & Invoice Printing Engine

Terminal-local, Electron-owned silent printing for Sapien POS. The renderer
never prints; it enqueues canonical document jobs through the local API and
the Electron main process dispatches them to the configured OS printer queue.

## Architecture

```
POS.tsx checkout commit
  → localapi process_sale (sale.create op)
    → services.processSale (canonical sale/payments/invoice — unchanged)
    → bridge.applyLocalOpWithRemote → print.enqueueSalePrints
        → INSERT OR IGNORE print_jobs (idempotency_key = sale:{id}:{doc})
  → Electron print engine (processPrintQueue)
    → discoverPrinters (webContents.getPrintersAsync)
    → resolve role → printer_configs[role].printer_name
    → hidden BrowserWindow + webContents.print({silent:true})
    → markPrinted / markJobFailed (bounded retry)
```

### Files

| Layer | File |
|---|---|
| Schema | `pos-desktop/src/localapi/schema.ts` — v9: `print_jobs`, `printer_configs` (terminal-local, NOT in `TABLES`, never synced) |
| Job lifecycle | `pos-desktop/src/localapi/print.ts` — payload builder, enqueue/requeue/list, claim/print/fail transitions |
| API | `pos-desktop/src/localapi/server.ts` — `/api/v1/desktop/printers`, `/print-config` (GET/PUT), `/print-jobs` (GET/POST reprint), `/print-jobs/:id/retry` |
| Commit hook | `pos-desktop/src/localapi/bridge.ts` — `applyLocalOpWithRemote` enqueues on accepted `sale.create` only (covers offline outbox replay; remote pull/bootstrap never prints) |
| Electron | `pos-desktop/src/print/engine.ts` — discovery, silent dispatch, queue drain; `pos-desktop/src/print/docs.ts` — HTML templates |
| Wiring | `pos-desktop/src/main.ts` — engine init, drain on boot + interval + after enqueue |
| UI | `src/lib/print.ts` (reprint helper), `src/pages/POS.tsx` (auto-print removed on desktop — engine owns it; receipt modal reprint button), `src/pages/Settings.tsx` → Printers tab (desktop only) |

## Canonical document rules

`enqueueSalePrints` rebuilds the payload from canonical local rows
(sale, sale_items, payments, customers, branches, users, invoices) — the same
shape the web receipt/invoice modals render. Nothing financial is duplicated.

- **Cash / paid checkout** → `receipt` job (amount_paid > 0).
- **Credit checkout** → `invoice` job only (canonical invoice_no, balance_due).
- **Mixed tender** → `receipt` + `invoice` (paid part + credit balance).
- **Reprint** → requeues the *same* job row; no new sale, payment, stock
  movement, or document number is ever created.
- Unconfirmed/failed/cancelled/reversed payments are excluded from the printed
  tender breakdown.

## Printer roles & routing

`printer_configs` rows keyed by `role ∈ {receipt, invoice}` store
`printer_name`, `paper_size` (`80mm`/`58mm` receipt, `A4` invoice), `copies`
(1–5), `silent`. Per-terminal (local SQLite); never synced — sync must not
trigger prints on other devices.

Routing is strict: `doc_type → role → configured printer_name`. The engine
verifies the name still exists in the OS queue before dispatch. **No fallback**
to "first available printer" — a missing config or missing printer leaves the
job `queued` with an explanatory `last_error`, surfaced in Settings → Printers
with retry actions.

## Discovery & connection types

Discovery uses Electron `webContents.getPrintersAsync()` (15 s cache).
USB, Wi-Fi and Bluetooth printers all appear **through the OS print queue /
installed driver** — Electron exposes no transport-level distinction, so
"supported" means "installed in the OS print queue and selectable". Network
printers work via their OS queue/driver; there is no raw ESC/POS or direct
TCP/IP path. Bluetooth devices that only expose SPP (no OS queue entry) are
NOT reachable — do not assume discovery implies printability; use Test Print.

## Queue behavior

States: `queued → printing → printed | retrying → failed`.

- Idempotency: `UNIQUE(idempotency_key)` + `INSERT OR IGNORE` — checkout
  retries, op replays, and UI refreshes cannot duplicate jobs.
- Enqueue happens only after the sale op is **accepted** — never before
  commit, never on remote pull.
- Crash recovery: `releaseStuckJobs` returns `printing` → `queued` on drain.
- Retry: transient dispatch errors retry with bounded exponential backoff
  (5 s → 40 s, max 5 attempts) then `failed`. Checkout is never blocked.
- `printed` means **spooled without error** — Electron cannot confirm paper
  physically emerged.
- Jobs and printer config persist in SQLite across app restarts.

## Offline behavior

Fully offline: jobs, payloads, config and dispatch are all local. STK-pending
sales cannot commit (payment engine rejects unconfirmed STK), so no receipt
for unconfirmed money is possible. Web build keeps `window.print()` fallback;
`reprintSaleDocuments` no-ops off-desktop.

## Honest limitations

- No physical printer was attached during verification — silent dispatch,
  discovery, and queue lifecycle are code-verified and unit-tested; actual
  paper output on USB/Wi-Fi/Bluetooth hardware is **not physically verified**.
- `silent:true` print on some platforms/drivers may still honour OS-level
  dialogs; Windows queue-based printers are the tested path.
- Paper-size hints (`paper_size`) are advisory metadata passed to the HTML
  template; true page-size enforcement depends on the OS driver settings.
- Print jobs are terminal-local by design; there is intentionally no sync of
  print state.

## Test evidence

- `pos-desktop`: `npm run compile` clean; `test/parity.test.js` **72/72**
  (receipt/invoice routing for cash/credit/mixed, exactly-once enqueue across
  op replay, queue lifecycle incl. bounded retry→failed, config scoping,
  print tables excluded from sync); `sync-hardening` 30/30; `large-bootstrap`
  7/7.
- Web: `npx vitest run` 66/66; `npx tsc --noEmit` clean; `npm run build` clean.
