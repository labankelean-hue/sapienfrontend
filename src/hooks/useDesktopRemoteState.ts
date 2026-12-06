import { useQuery } from "@tanstack/react-query";
import { API_BASE } from "@/integrations/api/client";
import { isDesktop, type RemoteState } from "@/lib/desktop";

/**
 * Full remote-link state for the Electron desktop, polled from the embedded
 * localapi (`/desktop/remote-state`). This is the ONLY signal allowed to
 * describe Laravel connectivity on desktop — the localapi itself is always
 * reachable, so the renderer sync engine's health probe cannot see a dead
 * server (production incident 2026-12-05).
 *
 * Returns `null` on the web or until the first successful poll.
 */
export function useDesktopRemoteState(): RemoteState | null {
  const { data } = useQuery<RemoteState | null>({
    queryKey: ["desktop_remote_state_full"],
    enabled: isDesktop(),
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
  return isDesktop() ? (data ?? null) : null;
}
