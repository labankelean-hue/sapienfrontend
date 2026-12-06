# Bootstrap & Recovery

## Bootstrap protocol (implemented)

1. `GET /sync/bootstrap?device_id=` → `{snapshot_cursor, tables[]}`.
   `snapshot_cursor` = max `sync_changes.seq` at manifest time; `tables` is
   the FK-safe order filtered by the caller's read authorization.
2. `GET /sync/bootstrap/{table}?after=<last-id>&limit≤1000` → `{rows,
   next_after, done}` — keyset pagination on `id`, same read scope as pull
   (incl. shift scoping for non-managers).
3. Desktop `bootstrapStep()` applies ≤10 pages per bridge tick (60 s loop),
   each row in its own savepoint via `applyRemoteChange`, checkpointing
   `{index, after}` in `app_config.bootstrap_progress` after every page.
4. When all tables report `done`: `remote_cursor = snapshot_cursor`,
   `bootstrap_state = done`; the normal pull lane then delivers every change
   committed after the snapshot — no gap, no overlap hazard (upserts are
   idempotent by id).

### Properties

- **Resumable**: progress is durable in `app_config`; restart/mid-page
  network loss resumes at the last checkpointed `after` cursor.
- **FK-safe**: table order mirrors the schema REFERENCES graph
  (branches/categories/suppliers/stores/vehicles/customers → products →
  stock → purchases → shifts → sales → children → logistics → expenses).
- **Bounded**: ≤500 rows/request, ≤10 pages/tick, per-row transactions —
  never one giant request or transaction.
- **Pre-change-feed history**: covered — bootstrap reads table state, not
  the feed, so rows that predate `sync_changes` are included.
- **Authorization**: identical scope as pull; denied/system tables excluded.

### Trigger rules (desktop)

- Fresh link (`remote_cursor == 0`, no prior bootstrap state) →
  `bootstrap_state = pending` automatically.
- Existing installs keep `bootstrap_state = done` (grandfathered); a full
  re-bootstrap is available via `POST /api/v1/desktop/bootstrap`.
- `409 INVALID_CURSOR` from pull (pruned/expired cursor) → automatic
  `resetBootstrap()` → full re-bootstrap.
- `bootstrap_state = failed` (network/server error mid-run) → retried on
  the next tick.

## Recovery paths

| Failure | Behavior |
|---|---|
| Network loss mid-bootstrap | Progress checkpointed per page; resumes next tick. |
| App/machine restart | All state durable (SQLite + app_config); resumes. |
| Server commits, response lost | Op replay → `duplicate` (sync_operations ledger); pull cursor only advances after local apply. |
| Corrupt/expired cursor | `INVALID_CURSOR` → auto re-bootstrap. |
| Poison pull change | Per-change savepoint → `sync_conflicts` row; feed continues. |
| Push conflict/rejected | Outbox row → `failed` + `sync_conflicts`; never retried blindly. |
| >72 h offline | Sync pauses (`warning=expired`); queue preserved; reconnect or re-link (re-bootstrap) to recover. |

## Retention (server)

`php artisan sync:prune --days=30 --active-days=90` deletes `sync_changes`
rows older than `--days` AND below every recently-active device's
`last_pull_seq`. Devices that never completed a pull pin the floor at 0
(nothing is pruned — never strand a device). Devices unseen for
`--active-days` are treated as retired. Schedule via cron/Task Scheduler;
NOT run automatically.
