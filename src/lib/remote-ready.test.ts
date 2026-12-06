import { describe, expect, it } from "vitest";
import { remoteApiReady, type EngineStatus } from "@/lib/sync-engine";

/**
 * Regression tests for the 2026-12-05 production incident: the app reported
 * "offline" while "desktop online" stayed green, and staff creation was gated
 * on navigator.onLine — which stays true when the API *host* is down.
 * remoteApiReady must reflect the actual API capability, not device
 * connectivity.
 */

function status(overrides: Partial<EngineStatus> = {}): EngineStatus {
  return {
    phase: "idle",
    online: true,
    reachable: true,
    authExpired: false,
    userId: "u1",
    pending: 0,
    failed: 0,
    conflicts: 0,
    lastSyncedAt: Date.now(),
    lastError: null,
    health: "ok",
    lastCheckAt: Date.now(),
    initialSync: "complete",
    initialSyncError: null,
    ...overrides,
  };
}

describe("remoteApiReady", () => {
  it("is true only when the API verifiably answered healthy", () => {
    expect(remoteApiReady(status())).toBe(true);
  });

  it("is false when the device is online but the API host is down (timeout/unreachable)", () => {
    // navigator.onLine === true, but the health probe got no response.
    expect(remoteApiReady(status({ health: "unreachable", reachable: false, phase: "offline" }))).toBe(false);
  });

  it("is false on backend errors even though the host answered", () => {
    expect(remoteApiReady(status({ health: "unhealthy", phase: "error" }))).toBe(false);
    expect(remoteApiReady(status({ health: "auth_required", phase: "error", authExpired: true }))).toBe(false);
  });

  it("is false before the first successful health check (unknown)", () => {
    expect(remoteApiReady(status({ health: "unknown", reachable: false, lastCheckAt: null }))).toBe(false);
  });

  it("is false when the device has no network at all", () => {
    expect(remoteApiReady(status({ online: false, phase: "offline", reachable: false }))).toBe(false);
  });

  it("is false with an expired session even if the API is healthy", () => {
    expect(remoteApiReady(status({ authExpired: true, health: "auth_required" }))).toBe(false);
  });

  it("recovers to true after the API comes back", () => {
    const down = status({ health: "unreachable", reachable: false, phase: "offline" });
    expect(remoteApiReady(down)).toBe(false);
    const recovered = status({ health: "ok", reachable: true, phase: "idle" });
    expect(remoteApiReady(recovered)).toBe(true);
  });
});
