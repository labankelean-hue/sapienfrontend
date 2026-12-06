# Lovable Bridge Importer — Dry-Run Report

Status: **implemented, tested against a mock bridge, NOT run against any real
deployment.** No production connection, no Laravel migration, no real token,
no real data transferred.

## What was delivered

| Piece | Location |
| --- | --- |
| Contract types | `src/bridge/types.ts` |
| Manifest validation + FK ordering + field projection | `src/bridge/manifest.ts` |
| HTTPS client (retry/429/backoff/timeout, no token logging) | `src/bridge/client.ts` |
| Importer (pagination, checkpoints, acks, partial failure) | `src/bridge/importer.ts` |
| Destination port + in-memory impl | `src/bridge/destination.ts` |
| Supabase destination adapter (server-side service role) | `src/bridge/supabaseDestination.ts` |
| Admin status source + page | `src/bridge/statusSource.ts`, `src/pages/BridgeSyncStatus.tsx`, route `/bridge-sync` (admins) |
| Tests | `src/bridge/importer.test.ts` — 13 tests, all passing |
| Destination schema | `docs/sync/BRIDGE_DESTINATION_SCHEMA.sql` |

## How it satisfies the requirements

- **Server-side only:** `BridgeClient`/`BridgeImporter`/`SupabaseDestination`
  are plain TS modules with injected `fetch` and an injected destination —
  run them in any server runtime (Node/Bun/edge function). Nothing in the
  SPA bundle imports the importer; the browser only reads
  `bridge_sync_state` via `statusSource.ts`.
- **Secrets:** URL + token come from constructor options / server env
  (`SAPIEN_BRIDGE_BASE_URL`, `SAPIEN_BRIDGE_TOKEN`). Never logged; a test
  asserts error paths don't leak the token.
- **Manifest-first:** `run()` fetches and validates the manifest before any
  import; unknown tables are rejected; rows are re-projected to approved
  fields defensively.
- **FK order:** `dependencyOrder()` topologically sorts `depends_on`
  (parents first), verified by test.
- **Durable checkpoints:** `TableSyncState` per table — cursor, pending
  request id, batch id, counters, error. Persisted via the destination port
  before/after every step, so restarts resume exactly.
- **Idempotency:** a `pending_request_id` is stored *before* each fetch and
  reused on retry — the POS replays the identical batch. Upserts are by `id`.
- **Acks:** `applied` is sent only after `upsertRows` resolves;
  `failed` (with detail, ≤2000 chars) on persistence failure, cursor NOT
  advanced, batch retryable. `received` is available but the importer goes
  straight to `applied` since upsert+ack is one atomic-ish step.
- **Limits/rate limits:** batch size clamped to manifest `max_batch_size`;
  client retries 429 (honours `Retry-After`) and 5xx with exponential
  backoff; 4xx fails fast.
- **Documented limitations implemented explicitly:** no delete inference;
  `mutation_tracking` is surfaced in the manifest (importer treats all
  tables identically — cursor-driven); snapshot/`none` tables are simply
  re-cursored like the rest, and the guide already tells operators to
  re-export them periodically.

## Contract gaps / ambiguities found (POS side should confirm)

1. **No unacked-batch listing.** The contract has `GET /batches/{id}` but no
   `GET /batches?table=&ack_status=` — the importer can't reconcile batches
   the POS issued but never got acked (e.g. crash between fetch and ack).
   Mitigated client-side by request-id replay + idempotent upsert, but a
   server-side "list pending acks" endpoint would close the loop.
2. **429 not in the contract's error table** for `/exports/{table}` (guide
   mentions it; contract JSON omits it). Client handles it anyway.
3. **`cursor_out: null` semantics** for empty tables aren't spelled out —
   importer treats null cursor_out as "no progress" and keeps the prior
   cursor; fine, but worth documenting.
4. **Row value types unspecified** — decimals may serialize as strings and
   JSON columns as objects/strings depending on Laravel casts. Destination
   schema must be tolerant (see SQL notes).
5. **`replayed` batch `has_more`** relies on the stored flag — contract
   implies it but doesn't guarantee replayed responses are identical beyond
   rows; importer only needs cursor_out/has_more which are stored.
6. **Destination database ambiguity (biggest gap):** the Lovable app's
   runtime DB is unclear. This repo's SPA talks to Laravel, not Supabase;
   `src/integrations/supabase/*` is a compatibility shim. If the real
   Lovable destination is a separate Supabase project, apply
   `BRIDGE_DESTINATION_SCHEMA.sql` there and wire `SupabaseDestination` with
   its service-role key (server-side only). If the destination is instead
   the Laravel DB itself, the whole importer is redundant — **owner must
   confirm the destination before any real run.**
7. **Admin status page data path** assumes the destination exposes
   PostgREST (`VITE_BRIDGE_STATUS_URL`/`VITE_BRIDGE_STATUS_KEY`). If the
   destination ends up being Laravel, the status page needs a different
   read path — flagged, not implemented.

## Dry-run usage (no real calls made)

```ts
import { BridgeClient } from "./client";
import { BridgeImporter } from "./importer";
import { SupabaseDestination } from "./supabaseDestination";
import { createClient } from "@supabase/supabase-js";

const client = new BridgeClient({
  baseUrl: process.env.SAPIEN_BRIDGE_BASE_URL!,   // e.g. https://pos.example.com/api/bridge/v1
  token: process.env.SAPIEN_BRIDGE_TOKEN!,        // secret — never commit/log
});
const destination = new SupabaseDestination(
  createClient(process.env.DEST_SUPABASE_URL!, process.env.DEST_SUPABASE_SERVICE_ROLE_KEY!),
);
const report = await new BridgeImporter(client, destination).run({ tables: ["customers"] });
```

## Tests

`npx vitest run src/bridge/importer.test.ts` → **13/13 passing**, covering:
manifest validation, FK ordering, cycle detection, field projection,
multi-page pagination, cursor continuity, idempotent request-id replay,
ack-failed-then-retry with cursor preservation, partial-failure continuation,
bounded runs, unapproved-table rejection, 429 Retry-After, no-4xx-retry,
and token non-disclosure.
