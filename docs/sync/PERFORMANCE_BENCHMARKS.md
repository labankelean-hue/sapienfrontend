# Performance Benchmarks

Environment: Windows dev machine, Laravel `artisan serve` (PHP built-in
server, single-threaded) + SQLite backend; Electron localapi on
better-sqlite3. Dataset = DatabaseSeeder contents (~18 products, 5
customers, 1 branch, stock rows, small ledger). Numbers are
**indicative, not production targets** — the PHP dev server dominates
request latency; a real FPM/nginx deployment will be substantially faster.

## Measured (2026-12-05, isolated test tenant)

| Metric | Value | Notes |
|---|---|---|
| Full bootstrap (25 tables, ~60 requests) | ~20–22 s over 3 bridge ticks | ≤10 pages/tick, ≤500 rows/page; seeded dataset is small — most time is per-request PHP overhead (~700–800 ms/req on `artisan serve`) |
| First pull after bootstrap | included above | snapshot→catch-up handoff verified |
| Incremental pull page (≤500 changes) | 1 request per tick loop, ≤10 pages | cursor-based, bounded |
| Push drain | ops batched ≤20/request (was 1 op/request) | ~20× fewer requests on reconnect |
| Record parity after bootstrap | **0 mismatches across all 25 tables** | local vs server COUNT(*) identical |
| Idempotent replay | duplicate op → `duplicate`, no double stock/sale | verified e2e + unit |

## Before vs after (this work)

| Area | Before | After |
|---|---|---|
| Initial load | none (empty POS until incidental feed rows) | full authorized snapshot, resumable |
| Push throughput | 1 HTTP request per op | ≤20 ops/request |
| Pull robustness | one bad row stalled feed forever | per-change savepoint + conflict record |
| User-FK rows | guaranteed FK violation → stall | rewritten + shadow users |
| Stale remote overwrites | silent (dead `localNewer` check) | skipped + conflict recorded |
| Device identity | never initialized | UUID persisted + registered |
| Change-log growth | unbounded | `sync:prune` with device-cursor floor |

## Targets (proposed, to be re-measured on staging hardware)

- Bootstrap: ≥95% of time in transfer/apply, p95 page apply < 2 s.
- Incremental: change→desktop < 1 tick interval (60 s) for typical volume.
- Push drain: ≥10 ops/s sustained on broadband; backoff on 5xx/429.
- Memory: bounded by page size (500 rows) — no full-table materialization.

## Known scaling limits

- `findLocalByNatural` scans the local table per row (O(n) per lookup) —
  fine at POS catalog sizes; add an index-backed lookup if catalogs grow
  into the hundreds of thousands.
- Pull page size cap 1000 server-side; desktop requests 500.
- `sync_changes.data` stores full row snapshots — adequate now; consider
  column projection if rows grow large (e.g., JSON attachments).
