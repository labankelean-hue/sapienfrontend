import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openOfflineDb, putRecord, setActiveOwner } from "@/lib/offline-db";

const state = vi.hoisted(() => ({ online: false }));

vi.mock("@/lib/auth", () => ({
  useAuth: () => ({ user: { id: "u-offline" }, hasAnyRole: () => true }),
}));

vi.mock("@/components/OfflineNotice", () => ({
  useOnlineStatus: () => state.online,
}));

vi.mock("@/hooks/useSyncStatus", () => ({
  useSyncStatus: () => ({
    lastSyncedAt: 0,
    pending: 0,
    failed: 0,
    phase: state.online ? "idle" : "offline",
    online: state.online,
    reachable: state.online,
    health: state.online ? "ok" : "unreachable",
    authExpired: false,
  }),
}));

vi.mock("@/integrations/api/client", () => ({
  supabase: {
    from: () => {
      throw new Error("network unavailable");
    },
  },
}));

const erp = vi.hoisted(() => ({
  approveTransfer: vi.fn(),
  dispatchTransfer: vi.fn(),
  receiveTransfer: vi.fn(),
}));
vi.mock("@/lib/erp", () => ({ default: erp }));

import Stores from "@/pages/Stores";
import Transfers from "@/pages/Transfers";

interface Deferred {
  root: Root;
  unmount: () => Promise<void>;
}

const mounted: Deferred[] = [];

async function flush(ms = 40) {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}

async function mount(node: Parameters<Root["render"]>[0]): Promise<Deferred> {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  const root = createRoot(container);
  await act(async () => {
    root.render(createElement(QueryClientProvider, { client: qc }, node));
  });
  const handle: Deferred = {
    root,
    unmount: async () => {
      await act(async () => root.unmount());
      container.remove();
    },
  };
  mounted.push(handle);
  return handle;
}

async function waitUntil(predicate: () => boolean, label: string, timeout = 3000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (predicate()) return;
    await flush(50);
  }
  throw new Error(`Timed out waiting for ${label}: ${document.body.textContent?.slice(0, 400)}`);
}

function button(label: string): HTMLButtonElement | undefined {
  return [...document.querySelectorAll("button")].find(
    (b) => b.textContent?.trim() === label,
  ) as HTMLButtonElement | undefined;
}

beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  state.online = false;
  localStorage.clear();
  const db = await openOfflineDb();
  for (const name of ["cache", "records", "outbox", "meta", "conflicts"]) {
    const tx = db.transaction(name as never, "readwrite");
    await tx.store.clear();
    await tx.done;
  }
  await setActiveOwner(null);
});

afterEach(async () => {
  for (const handle of mounted.splice(0)) await handle.unmount();
  document.body.innerHTML = "";
});

describe("offline page behaviour", () => {
  it("renders the cached store list with an offline freshness banner", async () => {
    await putRecord(
      "stores",
      "s1",
      { id: "s1", name: "Main Warehouse", code: "MW-001", type: "Main Warehouse", address: null },
      "synced",
    );

    await mount(createElement(Stores));
    await waitUntil(
      () => (document.body.textContent ?? "").includes("Main Warehouse (MW-001)"),
      "cached store",
    );

    const text = document.body.textContent ?? "";
    expect(text).toContain("Offline — showing the last synced store list");
    expect(button("New Store")?.disabled).toBe(false);
  });

  it("disables transfer state changes offline and never calls the server", async () => {
    await putRecord(
      "transfers",
      "t1",
      {
        id: "t1",
        transfer_no: "TR-0001",
        status: "draft",
        from_store_id: "s1",
        to_store_id: "s2",
      },
      "synced",
    );

    await mount(createElement(Transfers));
    await waitUntil(() => !!button("Approve"), "approve button");

    expect(document.body.textContent).toContain("Offline — showing the last synced transfers");
    expect(button("Approve")?.disabled).toBe(true);
    expect(button("Approve")?.title).toContain("requires a connection");

    await act(async () => {
      button("Approve")?.click();
    });
    expect(erp.approveTransfer).not.toHaveBeenCalled();
  });

  it("re-enables remote transfer actions once the connection returns", async () => {
    await putRecord(
      "transfers",
      "t1",
      {
        id: "t1",
        transfer_no: "TR-0001",
        status: "draft",
        from_store_id: "s1",
        to_store_id: "s2",
      },
      "synced",
    );

    const page = await mount(createElement(Transfers));
    await waitUntil(() => !!button("Approve"), "approve button");
    expect(button("Approve")?.disabled).toBe(true);

    state.online = true;
    await act(async () => {
      page.root.render(
        createElement(
          QueryClientProvider,
          { client: new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } }) },
          createElement(Transfers),
        ),
      );
    });
    await waitUntil(() => button("Approve")?.disabled === false, "approve re-enabled");
    expect(document.body.textContent).not.toContain("Offline — showing the last synced transfers");
  });
});
