import { useQuery } from "@tanstack/react-query";
import { API_BASE } from "@/integrations/api/client";
import { remoteApiReady } from "@/lib/sync-engine";
import { useSyncStatus } from "@/hooks/useSyncStatus";

const IS_DESKTOP =
  typeof window !== "undefined" &&
  !!(window as unknown as { sapienDesktop?: unknown }).sapienDesktop;

interface RemoteState {
  linked?: boolean;
  warning?: string;
  reachable?: boolean;
}

/**
 * Whether remote-only operations (server RPCs such as receive_purchase_order,
 * transfer approve/dispatch/receive, complete_delivery, staff creation) can
 * actually reach the Laravel server right now.
 *
 * - Browser/web: the API *is* the remote server, so readiness is derived from
 *   the sync engine's health probe (`remoteApiReady`) — device connectivity
 *   alone (navigator.onLine) is NOT sufficient because the host can be down
 *   while the device still has internet (this exact incident).
 * - Electron: asks the embedded localapi for /desktop/remote-state; requires a
 *   linked server whose 72h offline window has not expired AND whose remote
 *   answered recently (fresh `reachable`). navigator.onLine is meaningless here
 *   because the local API is always reachable.
 */
export function useRemoteReady(): boolean {
  const engineStatus = useSyncStatus();
  const { data } = useQuery<RemoteState | null>({
    queryKey: ["desktop_remote_state"],
    enabled: IS_DESKTOP,
    retry: false,
    refetchInterval: 15_000,
    queryFn: async () => {
      try {
        const session = JSON.parse(localStorage.getItem("sapien.api.session") ?? "null");
        const res = await fetch(`${API_BASE}/desktop/remote-state`, {
          headers: {
            Accept: "application/json",
            ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}),
          },
        });
        if (!res.ok) return null;
        return ((await res.json())?.data ?? null) as RemoteState | null;
      } catch {
        return null;
      }
    },
  });

  if (!IS_DESKTOP) return remoteApiReady(engineStatus);
  if (!data) return false;
  // `reachable` is freshness-based: the localapi only reports it when the
  // remote answered within the last few minutes — a dead server can no
  // longer masquerade as "Connected".
  return !!data.linked && data.warning !== "expired" && data.reachable !== false;
}
