# Connectivity State Matrix — Sapien POS

Defines every "online/offline/connected" signal in the product, what it
actually measures, its freshness, and what it may legitimately gate.
Created for the 2026-12-05 incident; see
`PRODUCTION_CONNECTIVITY_INCIDENT.md`.

## Signals

| # | Signal | UI location | Source | Measures | Freshness | Gates |
|---|---|---|---|---|---|---|
| S1 | `navigator.onLine` | browser primitive | OS network state | Device has *some* network route | event-driven | nothing critical (used only as engine input) |
| S2 | `EngineStatus.online` | sync engine state | mirror of S1 + online/offline events | Same as S1 | event-driven | sync engine early-exit |
| S3 | `EngineStatus.reachable` | pill detail "Connection" | `checkHealth()` → `GET {origin}/up`, 5 s timeout | API host answered *any* HTTP response | ≤15 s cache | — (display) |
| S4 | `EngineStatus.health` | pill "Backend" row | same probe, classified `ok/auth_required/unhealthy/unreachable` | API capability tier | ≤15 s cache | sync pipeline decisions |
| S5 | `EngineStatus.phase` | pill label | sync run outcome | `idle/syncing/error/offline` | per sync (≤20 s tick) | pill label |
| S6 | `EngineStatus.lastSyncedAt` | pill "Last successful sync" | `meta last_sync:{user}` | Last completed push+pull | persistent | display only |
| S7 | `remoteApiReady(status)` | `useRemoteReady` (web) | S2+S3+S4+`authExpired` | **Remote-only ops can succeed** | ≤15 s | staff creation, server RPCs, remote-gated UI (web) |
| S8 | `remoteState.linked` | desktop Settings | localapi config | Server credentials configured | static | link UI |
| S9 | `remoteState.reachable` | desktop Settings "Status" | `last_remote_contact` ≤ `REMOTE_CONTACT_FRESH_MINUTES` (10 min) AND not auth-expired | **Remote answered recently** | ≤10 min (bridge ticks ~60 s) | remote-only ops on desktop (via `useRemoteReady`) |
| S10 | `remoteState.warning` | desktop Settings | hours since contact vs 72 h rule | Offline-window budget | computed | warning text only |
| S11 | `remoteState.authExpired` | desktop Settings | `remote_auth_expired` flag | Remote rejected credentials (401/403) | until next success | relink prompt |

## Rules

- **S1/S2 never gate remote-only operations.** Device connectivity ≠ server
  capability (the incident: host down, `navigator.onLine === true`).
- **S7 (web) and S9 (desktop) are the only signals allowed to gate**
  staff creation and other remote-only operations.
- **S3–S6 describe the sync pipeline**, not permission to mutate remote-only
  resources. A healthy `/up` (`health: "ok"`) is required for S7 because
  `unhealthy`/`auth_required` cannot serve authenticated writes.
- **Presence/heartbeat is not reachability.** S9 uses *fresh contact evidence*
  (any HTTP response refreshes `last_remote_contact`), not a heartbeat flag.
- Every status surface must show **what** is online (device / API / remote
  link) and **when** it was last verified (`lastCheckAt`, `lastContactAt`,
  `lastSyncedAt`) — never a bare "online".

## Failure-mode coverage

| Scenario | S3/S4 health | S7 web ready | S9 desktop reachable |
|---|---|---|---|
| Device offline (no route) | unreachable (probe fails) | false | n/a (localapi up; remoteFetch fails → contact stales → false) |
| API host down, device online | unreachable | **false** (was: true pre-fix) | false after ≤10 min staleness (was: true indefinitely pre-fix) |
| API up, bad/expired token | auth_required | false (`authExpired`) | false (`remote_auth_expired=1`) |
| API up, 5xx | unhealthy | false | true* — host answered; writes will fail server-side |
| Healthy | ok | true | true (with fresh contact) |
| App closed >10 min, server fine | n/a until next probe | false until probe | false until next bridge tick/user action |

\* S9 intentionally measures *reachability*, not write-success; per-op errors
still surface via `pushRemoteRpc`/sync results.
