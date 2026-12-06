# S0-003 — Project Instructions, Agent Rules, and Documentation Inventory

**Date:** 5 December 2026 · **Scope:** Discovery only.

## Agent / contributor instruction files

| File | Status | Content summary |
|---|---|---|
| `AGENTS.md` (root) | active | **Lovable integration warning** — project is connected to lovable.dev; do NOT rewrite pushed git history (no force-push/rebase/amend of pushed commits); commits pushed to the connected branch sync back to Lovable editor. |
| `backend/AGENTS.md` | boilerplate | Laravel Boost bootstrap instructions (install `laravel/boost`, run `boost:install`). **Not yet actioned** — prior session deliberately skipped it to avoid unrelated dev deps; flagged in sync-engine report. |
| `backend/CLAUDE.md` | boilerplate | Same Laravel Boost guidelines (duplicate of AGENTS.md content). |
| `.lovable/plan.md` | historical | Original offline-capabilities plan (PWA shell + IndexedDB sales queue) — largely superseded by the implemented sync engine but explains design intent. |
| `.lovable/project.json` | config | Lovable project metadata. |
| `src/routes/README.md` | **stale/misleading** | TanStack Start file-routing conventions — but the deployed app is a **react-router SPA** (`src/app/App.tsx` + `src/router.tsx`); `src/routes/` is leftover scaffold. Do not follow this for new work. |
| `pos-desktop/README.md` | accurate | Authoritative description of Electron architecture: main process embeds local HTTP API on `127.0.0.1` + SQLite implementing the same `/api/v1` contract; narrow `window.sapienDesktop` preload bridge; `localapi/` modules (schema/resources/services/auth/server/bridge); `renderer/` is generated. |
| `backend/README.md` | stock | Default Laravel README — no project-specific content. |
| `backend/API.md` | present | API documentation (not yet reviewed in detail — S0-011/1.1 scope). |

No `CONTRIBUTING`, `CHANGELOG`, `CODEOWNERS`, `.cursorrules`, or copilot instruction files exist. No `.devin/`, `.agents/`, or `.claude/` project config dirs.

## Architecture / plan / release notes

| File | Role |
|---|---|
| `docs/MASTER_IMPLEMENTATION_PLAN.md` | Original master implementation plan (referenced by tasklist as source; actual filename differs from tasklist's citation `SAPIEN_AGRO_SUITE_MASTER_REFINEMENT_IMPLEMENTATION_PLAN.md`) |
| `docs/RELEASE.md` | **Authoritative deploy runbook** — cPanel/WebDAV paths, SPA build command (`vite.spa.config.ts`, `root=spa/`, `envDir=spa/`), `VITE_API_URL="/api/v1"` requirement, desktop `npm run dist:win` + `verify` + `smoke-test.js`, SSH bridge section added this session |
| `docs/DISTRIBUTOR_POS.md` | Distributor POS documentation |
| `docs/parity/*.md` (12) | Prior audit evidence: AUDIT, CANONICAL_SOURCE_OF_TRUTH, CONNECTIVITY_STATE_MATRIX, DASHBOARD_CANONICAL_METRICS, DATA_INTEGRITY_GAPS, END_TO_END_GAPS, FINANCIAL_RECONCILIATION_AUDIT, PRODUCTION_CONNECTIVITY_INCIDENT, RELEASE_GATE, RETURNS_POLICY, RISK_REGISTER, RUNTIME_VERIFICATION_RUNBOOK, WHOLESALE_CHANNEL, ADMIN_PAGE_ACTION_MATRIX |
| `docs/sync/*.md` (8) | Sync engine docs: SYNC_ARCHITECTURE, SYNC_CONTRACT, SYNC_PROTOCOL, ENTITY_PARITY_MATRIX, BOOTSTRAP_AND_RECOVERY, CONFLICT_POLICY, PERFORMANCE_BENCHMARKS, END_TO_END_VERIFICATION, RISK_REGISTER |
| `SAPIEN_AGRO_SUITE_DEVELOPER_EXECUTION_TASKLIST.md` | This execution register (untracked) |
| `QODER_TASK_ELECTRON_POS_PARITY.md` | Prior parity task spec |
| `DOCUMENT_9_EXPENSE_MANAGEMENT.md` | Expense management partial spec (relevant to decision D-005) |
| `MIGRATION_INSTRUCTIONS.md` | Migration notes |

## Operational rules extracted for execution

1. **Git history is Lovable-synced** — no rewriting pushed history (root AGENTS.md).
2. **SPA prod build** = `npx vite build --config vite.spa.config.ts` → `dist-spa/`; must verify bundle uses `/api/v1`, never `127.0.0.1` (RELEASE.md).
3. **Desktop release** = `cd pos-desktop && npm run dist:win && npm run verify && node scripts/smoke-test.js`.
4. **Backend deploy** = SSH bridge (`release-upload/deploy-backend-ssh.sh`) or WebDAV; production app lives at `/home/pandatechsco/sapien-api`, docroot `/home/pandatechsco/public_html/pos.pandatechs.co.ke`.
5. **Laravel Boost not installed** — `backend/AGENTS.md` asks for it before backend changes; prior session deferred (adds dev deps). Needs owner decision before Phase 1 backend work.
6. TanStack Start/`src/routes/` scaffold is **dead weight** — real router is react-router in `src/app/`+`src/router.tsx` (confirms S0-021/S10-010 scope).

## Gaps

- Tasklist source file `SAPIEN_AGRO_SUITE_MASTER_REFINEMENT_IMPLEMENTATION_PLAN.md` is absent; `docs/MASTER_IMPLEMENTATION_PLAN.md` is the presumed original — content alignment to be confirmed in later discovery tasks.
- `backend/API.md` content not yet verified against actual routes (deferred to S0-011).
