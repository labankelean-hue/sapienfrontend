# Phase 1.3 — Models, Queries, and Responses Review (S1-030 … S1-039)

**Date:** 5 December 2026 · Review-only; no code changed.

## S1-030 — Model relationships vs migrations/FKs — PASS

All 30 models use `$keyType='string'` (UUID PKs matching migrations). BelongsTo/HasMany relations match FK columns (spot-verified Sale→branch/cashier/customer/shift/items/payments; embeds in TableRegistry resolve through these relations — exercised by ResourceApiTest embeds). Append-only tables correctly declare `UPDATED_AT = null` (Sale, AuditLog, Payments, Purchase*, Expense, CreditPayment…).

## S1-031 — Casts — PASS with note

Casts present where needed: `User.password→hashed`, `email_verified_at→datetime`, `Product.is_active→boolean`, `StockMovement.device_info→array`, Profile/Customer/Branch/Expense/OfflineQueue/AuditLog casts blocks. **Note:** monetary columns rely on DB `decimal(12,2)` returning strings — no explicit `decimal` casts; client parses floats (works, but `S1-031` strictness would prefer casts — P3 consistency item, not a defect since arithmetic happens in services with `(float)` casts). Date filters normalized server-side in `normalizeValue` (ISO→`Y-m-d H:i:s`) — deliberate SQLite-compat fix.

## S1-032 — Mass-assignment — PASS (defense-in-depth noted)

All models `$guarded = []`, BUT every write path is protected: `ResourceController::cleanPayload` whitelists `TableRegistry::columns($table)` minus `id/created_at/updated_at` and **rejects unknown keys with 422**; services build explicit field lists. `users`/`personal_access_tokens`/`api_tokens` are NOT in TableRegistry → unreachable via `{resource}`. Residual: a future TableRegistry addition must re-audit — noted in register (R-BE-1).

## S1-033 — N+1 — PASS

`buildEagerLoads` resolves `select` embeds into constrained `with()` queries (selects only needed columns + FK); nested embeds recurse. PostgREST-style embeds like `products(name),branches(name)` are covered by ResourceApiTest. Dashboard client-side aggregates fetch bounded sets (`limit=5000`) — scale note already in canonical doc (E11).

## S1-034 — Query efficiency — PASS for current scale

List endpoints bounded (≤5000); `applyFilters` uses parameterized wheres; `order` whitelisted; `index` uses eager loads not lazy. No evidence of pathological queries at current data volume (~10k stock_movements). Server-side aggregation NOT needed yet (S10-006 gate).

## S1-035 — Bounded lists — PASS

`limit` cap 5000 / default 1000 on index; sync pull `limit` cap 1000 / default 500; bootstrap pages cap 1000. Store/update/destroy unbounded row targets — F-API-1 already recorded.

## S1-036 — Response standardisation — PASS

Uniform `{data: …}` envelope; errors `{message, code, errors?}`; status codes consistent (200/201/401/403/404/409/422/429/503). Compatibility preserved — no changes made.

## S1-037 — Error leakage — PASS

`bootstrap/app.php` exception rendering: `shouldRenderJsonWhen(api/*|expectsJson)`; `ApiException`→message+code only (no trace); `ValidationException`→first error + field map; `AuthenticationException`→generic 401. Unexpected exceptions → Laravel default (debug-dependent; production `.env` APP_DEBUG value not printed — verified indirectly: prod errors return clean JSON). `SyncLog`/`AuditLogger` don't log secrets (payload logging reviewed in prior audits — no passwords/tokens in audit paths; login never logs password).

## S1-038 — Regression tests for changed endpoints — N/A

No endpoints changed in Phase 1 review; existing 75-test suite covers routes (see S0-019/S1-007). New tests will be added per-defect in Phase 2.

## S1-039 — Backend suite + diff — DONE

`php artisan test` → **75/75 PASS** (run today, sqlite :memory:). `git status` confirms no backend source files modified by this review — only `docs/discovery/*` additions.

## Phase 1.3 findings

- **F-MODEL-1 (P3):** no explicit `decimal`/`date` casts on monetary/date columns — works via string decimals + service-side `(float)`; consistency improvement only.
- **F-MODEL-2 (P3):** `TableRegistry` + `$guarded=[]` combination is safe today but fragile to future table additions — recommend a registry-level column audit note (already in R-BE-1).
- No P0/P1 defects found in models/queries/responses.
