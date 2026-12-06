/** Typed access to the Electron preload bridge (`window.sapienDesktop`). */

export interface RemoteState {
  linked: boolean;
  configured: boolean;
  reachable: boolean;
  authExpired: boolean;
  lastContactAt: string | null;
  hoursSinceContact: number | null;
  hoursRemaining: number | null;
  warning: "ok" | "warning" | "expired" | "never";
  pendingRemoteOps: number;
  failedRemoteOps?: number;
  oldestPendingAgeMinutes?: number | null;
  remoteCursor: number;
  deviceId?: string | null;
  bootstrap?: "done" | "pending" | "running" | "failed";
  bootstrapTable?: string | null;
  lastPushAt?: string | null;
  lastPullAt?: string | null;
  phase?: "idle" | "syncing";
  lastSyncAt?: string | null;
  lastError?: string | null;
  openConflicts?: number;
}

export interface DesktopApi {
  getApiBase(): Promise<string>;
  getRemoteState(): Promise<RemoteState | null>;
  backup(): Promise<{ ok: boolean; path?: string; error?: string }>;
  pickRestore(): Promise<{ ok: boolean; path?: string; cancelled?: boolean }>;
  restore(srcPath: string): Promise<{ ok: boolean; error?: string }>;
  openExternal(url: string): Promise<void>;
}

declare global {
  interface Window {
    sapienDesktop?: DesktopApi;
  }
}

export function isDesktop(): boolean {
  return typeof window !== "undefined" && !!window.sapienDesktop;
}

export function desktop(): DesktopApi | null {
  return typeof window !== "undefined" ? (window.sapienDesktop ?? null) : null;
}
