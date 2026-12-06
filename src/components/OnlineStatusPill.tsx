import { useState } from "react";
import { Link } from "react-router-dom";
import { Wifi, WifiOff, RefreshCw, AlertTriangle, CloudCheck, CloudOff } from "lucide-react";
import { useSyncStatus } from "@/hooks/useSyncStatus";
import { useDesktopRemoteState } from "@/hooks/useDesktopRemoteState";
import { syncEngine } from "@/lib/sync-engine";
import { isDesktop } from "@/lib/desktop";
import { API_BASE } from "@/integrations/api/client";
import { dateTime } from "@/lib/format";

const BOOTSTRAP_LABEL: Record<string, string> = {
  done: "Complete",
  pending: "Waiting",
  running: "Downloading history",
  failed: "Failed — retrying",
};

export function OnlineStatusPill() {
  const status = useSyncStatus();
  const remote = useDesktopRemoteState();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const desktop = isDesktop();
  const remoteLinked = desktop && !!remote?.linked;

  const backendDown = status.health === "unreachable" || status.health === "unhealthy";
  const localOffline = !status.online || status.phase === "offline" || backendDown;

  // On desktop the meaningful connectivity signal is the Laravel link, not the
  // embedded localapi (which is always up). Derive the label from remote state
  // when a server is linked; otherwise fall back to the local engine view.
  const remoteProblems = (remote?.openConflicts ?? 0) + (remote?.failedRemoteOps ?? 0);
  const remotePending =
    (remote?.pendingRemoteOps ?? 0) + (remote?.bootstrap && remote.bootstrap !== "done" ? 1 : 0);
  const remoteBusy = remote?.phase === "syncing" || remote?.bootstrap === "running";

  let label = "Synced";
  let tone = "text-[color:var(--success)]";
  let Icon = CloudCheck;

  if (remoteLinked && remote!.authExpired) {
    label = "Sign in again";
    tone = "text-destructive";
    Icon = AlertTriangle;
  } else if (remoteLinked && (remote!.warning === "expired" || !remote!.reachable)) {
    label = "Offline";
    tone = "text-[color:var(--warning)]";
    Icon = WifiOff;
  } else if (remoteLinked && remoteBusy) {
    label = "Syncing";
    tone = "text-primary";
    Icon = RefreshCw;
  } else if (remoteLinked && remoteProblems > 0) {
    label = "Sync error";
    tone = "text-destructive";
    Icon = AlertTriangle;
  } else if (remoteLinked && remotePending > 0) {
    label = "Sync pending";
    tone = "text-primary";
    Icon = CloudOff;
  } else if (remoteLinked && !remote!.lastSyncAt) {
    label = "Online";
    tone = "text-[color:var(--success)]";
    Icon = Wifi;
  } else if (!remoteLinked) {
    if (status.authExpired) {
      label = "Sign in again";
      tone = "text-destructive";
      Icon = AlertTriangle;
    } else if (localOffline) {
      label = status.health === "unhealthy" ? "Backend error" : "Offline";
      tone = "text-[color:var(--warning)]";
      Icon = WifiOff;
    } else if (status.phase === "syncing" || busy) {
      label = "Syncing";
      tone = "text-primary";
      Icon = RefreshCw;
    } else {
      const problems = status.failed + status.conflicts;
      const unsynced = status.pending + problems;
      if (problems > 0) {
        label = `${problems} need attention`;
        tone = "text-destructive";
        Icon = AlertTriangle;
      } else if (unsynced > 0) {
        label = "Saved locally";
        tone = "text-primary";
        Icon = CloudOff;
      } else if (!status.lastSyncedAt) {
        label = "Online";
        tone = "text-[color:var(--success)]";
        Icon = Wifi;
      }
    }
  }

  const problems = status.failed + status.conflicts + remoteProblems;
  const unsynced = status.pending + problems + (remote?.pendingRemoteOps ?? 0);

  const runSync = async () => {
    setBusy(true);
    try {
      await syncEngine.syncNow({ manual: true });
      // On desktop also kick the remote bridge immediately.
      if (desktop) {
        try {
          const session = JSON.parse(localStorage.getItem("sapien.api.session") ?? "null");
          await fetch(`${API_BASE}/desktop/sync-now`, {
            method: "POST",
            headers: {
              Accept: "application/json",
              ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}),
            },
          });
        } catch {
          /* best effort */
        }
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className={`neu-inset-sm flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold ${tone}`}
        title="Synchronization status"
      >
        <Icon className={`h-3.5 w-3.5 ${label === "Syncing" ? "animate-spin" : ""}`} />
        <span className="hidden sm:inline">{label}</span>
        {unsynced > 0 && <span>· {unsynced}</span>}
      </button>

      {open && (
        <>
          <div className="fixed inset-0 z-30" onClick={() => setOpen(false)} />
          <div className="absolute right-0 mt-2 z-40 w-80 neu p-4 text-sm">
            <div className="font-bold mb-2">Sync status</div>
            <div className="space-y-1 text-xs text-muted-foreground">
              {remoteLinked && remote && (
                <>
                  <div className="font-semibold text-foreground pt-1">Server link</div>
                  <Row
                    label="API connection"
                    value={
                      remote.authExpired
                        ? "Sign-in required"
                        : remote.reachable
                          ? "Online"
                          : remote.warning === "expired"
                            ? "Offline window expired"
                            : "Unreachable"
                    }
                  />
                  <Row
                    label="Last server contact"
                    value={
                      remote.lastContactAt
                        ? dateTime(
                            new Date(remote.lastContactAt.replace(" ", "T") + "Z").toISOString(),
                          )
                        : "Never"
                    }
                  />
                  <Row
                    label="Last successful sync"
                    value={
                      remote.lastSyncAt
                        ? dateTime(
                            new Date(remote.lastSyncAt.replace(" ", "T") + "Z").toISOString(),
                          )
                        : "Never"
                    }
                  />
                  <Row
                    label="Pending uploads"
                    value={`${remote.pendingRemoteOps}${remote.oldestPendingAgeMinutes != null ? ` (oldest ${Math.round(remote.oldestPendingAgeMinutes)}m)` : ""}`}
                  />
                  {(remote.failedRemoteOps ?? 0) > 0 && (
                    <Row label="Failed uploads" value={String(remote.failedRemoteOps)} />
                  )}
                  <Row
                    label="History bootstrap"
                    value={BOOTSTRAP_LABEL[remote.bootstrap ?? "done"] ?? remote.bootstrap ?? "—"}
                  />
                  {(remote.openConflicts ?? 0) > 0 && (
                    <Row label="Sync conflicts" value={String(remote.openConflicts)} />
                  )}
                  {remote.lastError && (
                    <div className="pt-1 text-[color:var(--warning)]">{remote.lastError}</div>
                  )}
                  <div className="font-semibold text-foreground pt-2">This device</div>
                </>
              )}
              <Row
                label="Backend"
                value={
                  status.health === "ok"
                    ? "Healthy"
                    : status.health === "auth_required"
                      ? "Sign-in required"
                      : status.health === "unhealthy"
                        ? "Unhealthy"
                        : status.health === "unreachable"
                          ? "Unreachable (local POS active)"
                          : status.health === "unknown"
                            ? "Not checked"
                            : "—"
                }
              />
              <Row
                label="Last check"
                value={
                  status.lastCheckAt
                    ? dateTime(new Date(status.lastCheckAt).toISOString())
                    : "Never"
                }
              />
              <Row
                label="Connection"
                value={
                  status.online ? (status.reachable ? "Online" : "API unreachable") : "No network"
                }
              />
              <Row label="Pending changes" value={String(status.pending)} />
              <Row label="Failed" value={String(status.failed)} />
              <Row label="Conflicts" value={String(status.conflicts)} />
              <Row
                label="Last successful sync"
                value={
                  status.lastSyncedAt
                    ? dateTime(new Date(status.lastSyncedAt).toISOString())
                    : "Never"
                }
              />
              {status.lastError && (
                <div className="pt-1 text-[color:var(--warning)]">{status.lastError}</div>
              )}
              {status.authExpired && (
                <div className="pt-1 text-destructive">
                  Your session expired. Sign out and sign in again; unsynced changes are kept.
                </div>
              )}
            </div>
            <div className="flex gap-2 pt-3">
              <button
                type="button"
                disabled={busy || !status.online}
                onClick={runSync}
                className="neu-pressable flex-1 py-2 text-xs font-semibold disabled:opacity-50"
              >
                Sync now
              </button>
              <Link
                to="/offline-queue"
                onClick={() => setOpen(false)}
                className="neu-pressable flex-1 py-2 text-xs font-semibold text-center"
              >
                Review queue
              </Link>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span>{label}</span>
      <span className="font-semibold text-foreground text-right">{value}</span>
    </div>
  );
}
