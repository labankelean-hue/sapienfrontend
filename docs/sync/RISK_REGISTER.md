# Sync Risk Register

| ID | Risk | Severity | Mitigation / status |
|----|------|----------|----------------------|
| R1 | Pull stall on user-FK rows (sales/shifts/trips cashier_id) | Critical | Fixed: user-ref rewrite + shadow users + per-change conflict capture (Gate D). |
| R2 | FK fields inside pulled rows pointing at unmapped remote ids | Critical | Fixed: `rewriteForLocal` maps `*_id` values through `id_map`; missing parents → conflict record, cursor still advances. |
| R3 | Silent overwrite of newer local edits by older remote rows | High | Fixed: `localNewer` guard now records a `sync_conflicts` entry and skips the remote write. |
| R4 | One malformed change stalls the entire feed | High | Fixed: per-change savepoint; failures land in `sync_conflicts`, cursor advances. |
| R5 | No initial data load on fresh install | High | Fixed: `/sync/bootstrap` snapshot + FK-ordered pages + catch-up pull. |
| R6 | Raw REST resource writes are not idempotent server-side | Medium | Open: catalog writes forwarded as REST can duplicate on retry. POLICY REQUIRED — migrate to typed ops or add client op_id dedupe. |
| R7 | `sync_changes` unbounded growth | Medium | `sync:prune` artisan command prunes only below every registered device's `last_pull_seq` and older than N days. |
| R8 | Long-offline device (>72 h) pauses sync | Medium | Policy rule retained; state surfaced via `remoteState.warning`; recovery = reconnect within window or re-link (re-bootstrap). |
| R9 | Deletes cascade differently local vs server | Medium | Local SQLite FK cascades may delete children the server kept (or vice versa). Tombstones applied as hard deletes; child rows rely on feed order. Monitor via conflict counts. |
| R10 | Concurrent edit conflicts on mutable catalog rows | Medium | `_base_updated_at` optimistic concurrency → `conflict` status preserved in outbox + `sync_conflicts`; no silent LWW for pushed ops. Pull-side LWW only when local row is older. |
| R11 | Cross-tenant/branch leakage | Low (single-tenant) | Server scopes by role only; no tenant concept exists. If multi-tenant deployment is required → POLICY REQUIRED before rollout. |
| R12 | Bootstrap on large catalogs | Medium | Keyset pagination ≤1000 rows/page, per-page tx, resumable `after` cursor; bounded memory. |
| R13 | Clock skew on `updated_at` comparisons | Low | `localNewer` compares second-precision SQL timestamps; ties → remote applies. Documented limitation. |
| R14 | Shadow users for remote staff | Low | Read-only placeholders (random password, no roles/profile) so FK integrity holds without granting access. Attribution shows placeholder name — POLICY REQUIRED for display name source. |
