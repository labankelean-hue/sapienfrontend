-- Destination schema changes for the Lovable-side Sapien POS bridge importer.
-- Apply to the DESTINATION database (e.g. the Lovable/Supabase project),
-- NOT to the POS MariaDB database.
--
-- 1) Checkpoint table: durable per-table cursors, counters and error state.
--    Read by the admin status page (RLS: admins only).

create table if not exists public.bridge_sync_state (
  table_name        text primary key,
  cursor            text,
  pending_request_id text,
  batch_id          text,
  status            text not null default 'pending'
                    check (status in ('pending','in_progress','completed','error')),
  rows_imported     bigint not null default 0,
  batches_imported  bigint not null default 0,
  failed_batches    bigint not null default 0,
  last_error        text,
  last_success_at   timestamptz,
  updated_at        timestamptz not null default now()
);

alter table public.bridge_sync_state enable row level security;

-- Admin-only reads for the status page; writes go through the service role
-- (importer) which bypasses RLS. Adjust the role check to the destination's
-- admin convention.
create policy "bridge_sync_state admin read"
  on public.bridge_sync_state for select
  using (auth.jwt() ->> 'role' = 'admin' or auth.jwt() -> 'app_metadata' ->> 'role' in ('admin','super_admin'));

-- 2) Data tables: one table per approved manifest table, mirroring the
--    exportable fields with `id` as primary key. Generate from the live
--    manifest (GET /api/bridge/v1/manifest -> tables[].fields) rather than
--    hand-writing 28 tables. Example shape:
--
--   create table public.customers (
--     id uuid primary key,
--     name text,
--     phone text,
--     email text,
--     address text,
--     credit_limit numeric,
--     current_balance numeric,
--     notes text,
--     is_active boolean,
--     created_at timestamptz,
--     updated_at timestamptz
--   );
--
-- Notes:
--  - Keep ONLY the fields listed in the manifest; do not add columns the
--    bridge does not send (upsert would leave them null anyway).
--  - `id` must be the primary key / onConflict target for upserts.
--  - Types: UUID ids; numeric(14,2)-ish for decimals (the bridge may emit
--    decimals as strings — cast on write if your client is strict); jsonb
--    for json columns; timestamptz for timestamps.
--  - No deletes: the bridge never emits tombstones. Do not infer deletes
--    from missing rows; reconcile via periodic full re-export instead.
