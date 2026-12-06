import { describe, expect, it } from "vitest";
import { BridgeClient, BridgeApiException } from "./client";
import { MemoryDestination } from "./destination";
import { BridgeImporter } from "./importer";
import { dependencyOrder, projectRow, validateManifest } from "./manifest";
import type { BridgeBatch, BridgeManifest, BridgeTableManifest } from "./types";

// ---------- helpers ----------

function table(name: string, deps: string[] = [], fields?: string[]): BridgeTableManifest {
  return {
    name,
    cursor_column: "updated_at",
    mutation_tracking: "updated_at",
    fields: fields ?? ["id", "name", "updated_at"],
    depends_on: deps,
  };
}

function manifest(tables: BridgeTableManifest[]): BridgeManifest {
  return {
    contract_version: "1.0.0",
    api_version: "v1",
    generated_at: "2026-12-06T00:00:00Z",
    limits: { default_batch_size: 2, max_batch_size: 3 },
    tables,
  };
}

interface RecordedCall {
  table: string;
  cursor: string | null;
  requestId?: string;
}

/** Scripted fake bridge: queue of responses per table. */
function fakeBridge(m: BridgeManifest, script: Record<string, BridgeBatch[][]>) {
  const calls: RecordedCall[] = [];
  const acks: { batchId: string; status: string; detail?: string }[] = [];
  const pageIdx = new Map<string, number>();
  const fetchBatch = async (t: string, cursor: string | null, _limit: number, requestId?: string) => {
    calls.push({ table: t, cursor, requestId });
    const groups = script[t];
    if (!groups) throw new Error(`no script for ${t}`);
    const pages = groups.flat();
    // Real bridge semantics: the page served depends on the cursor passed,
    // not on call count — an unchanged cursor replays the same batch.
    const match = pages.find((p) => (p.cursor_in ?? null) === (cursor ?? null));
    const page = match ?? pages[pages.length - 1];
    if (!page) throw new Error(`no scripted page for ${t}`);
    return { ...page, rows: [...page.rows] } as BridgeBatch;
  };
  const client = {
    getManifest: async () => m,
    fetchBatch,
    ackBatch: async (batchId: string, status: string, detail?: string) => {
      acks.push({ batchId, status, detail });
    },
    getBatch: async () => ({ status: "issued", ack_status: null }),
  } as unknown as BridgeClient;
  return { client, calls, acks };
}

function batch(
  id: string,
  tableName: string,
  rows: Record<string, unknown>[],
  hasMore: boolean,
  cursorOut: string | null,
  replayed = false,
  cursorIn: string | null = null,
): BridgeBatch {
  return {
    batch_id: id,
    table: tableName,
    contract_version: "1.0.0",
    cursor_in: cursorIn,
    cursor_out: cursorOut,
    has_more: hasMore,
    row_count: rows.length,
    status: "issued",
    ack_status: null,
    replayed,
    rows: rows as BridgeBatch["rows"],
  };
}

// ---------- manifest ----------

describe("manifest validation and ordering", () => {
  it("rejects manifests without contract_version or tables", () => {
    expect(() => validateManifest({})).toThrow();
    expect(() => validateManifest({ contract_version: "1", tables: [] })).toThrow();
    expect(() =>
      validateManifest(manifest([{ ...table("x"), fields: ["name"] }])),
    ).toThrow(/id/);
  });

  it("orders parents before children regardless of listing order", () => {
    const m = manifest([table("sale_items", ["sales"]), table("sales", ["customers"]), table("customers")]);
    expect(dependencyOrder(m).map((t) => t.name)).toEqual(["customers", "sales", "sale_items"]);
  });

  it("detects dependency cycles", () => {
    const m = manifest([table("a", ["b"]), table("b", ["a"])]);
    expect(() => dependencyOrder(m)).toThrow(/cycle/);
  });

  it("projectRow strips unapproved fields", () => {
    const row = projectRow(["id", "name"], { id: "1", name: "n", password: "x", extra: 1 });
    expect(row).toEqual({ id: "1", name: "n" });
  });
});

// ---------- importer ----------

describe("BridgeImporter", () => {
  it("imports tables in FK-safe order with pagination and acks", async () => {
    const m = manifest([
      table("customers"),
      table("sales", ["customers"]),
    ]);
    const { client, calls, acks } = fakeBridge(m, {
      customers: [
        [batch("b1", "customers", [{ id: "c1" }, { id: "c2" }], true, "cur1")],
        [batch("b2", "customers", [{ id: "c3" }], false, "cur2", false, "cur1")],
      ],
      sales: [[batch("b3", "sales", [{ id: "s1" }], false, "curS")]],
    });
    const dest = new MemoryDestination();
    const importer = new BridgeImporter(client, dest);

    const report = await importer.run({ batchSize: 2 });

    // FK order: customers fully done before sales starts.
    const firstSale = calls.findIndex((c) => c.table === "sales");
    const lastCustomer = calls.map((c) => c.table).lastIndexOf("customers");
    expect(firstSale).toBeGreaterThan(lastCustomer);

    // Pagination: second customers call carried cursor_out of first.
    expect(calls[1]).toMatchObject({ table: "customers", cursor: "cur1" });

    // All rows upserted; acks all 'applied' after persistence.
    expect(dest.rows.get("customers")?.size).toBe(3);
    expect(dest.rows.get("sales")?.size).toBe(1);
    expect(acks.map((a) => a.status)).toEqual(["applied", "applied", "applied"]);

    // Checkpoints: cursor advanced, counts recorded.
    const cs = dest.states.get("customers")!;
    expect(cs.cursor).toBe("cur2");
    expect(cs.rows_imported).toBe(3);
    expect(cs.batches_imported).toBe(2);
    expect(cs.status).toBe("completed");
    expect(report.errors).toEqual([]);
  });

  it("reuses pending request id across restarts so replays do not duplicate", async () => {
    const m = manifest([table("customers")]);
    const { client, calls } = fakeBridge(m, {
      customers: [
        [batch("b1", "customers", [{ id: "c1" }], false, "cur1", true)], // replayed
      ],
    });
    const dest = new MemoryDestination();

    // Simulate a crashed prior run: pending request id persisted.
    await dest.saveState({
      table_name: "customers",
      cursor: null,
      pending_request_id: "imp-customers-crash",
      batch_id: null,
      status: "in_progress",
      rows_imported: 0,
      batches_imported: 0,
      failed_batches: 0,
      last_error: null,
      last_success_at: null,
      updated_at: new Date().toISOString(),
    });

    await new BridgeImporter(client, dest).run();

    expect(calls[0].requestId).toBe("imp-customers-crash");
    expect(dest.rows.get("customers")?.size).toBe(1);
    expect(dest.states.get("customers")?.pending_request_id).toBeNull();
  });

  it("acks failed and keeps cursor when destination upsert fails, then retries", async () => {
    const m = manifest([table("customers")]);
    let fail = true;
    const { client, acks } = fakeBridge(m, {
      customers: [
        [batch("b1", "customers", [{ id: "c1" }], true, "cur1")],
        [batch("b2", "customers", [{ id: "c2" }], false, "cur2", false, "cur1")],
      ],
    });
    const dest = new MemoryDestination();
    dest.onUpsert = () => {
      if (fail) {
        fail = false;
        throw new Error("destination unavailable");
      }
    };

    const importer = new BridgeImporter(client, dest);
    const first = await importer.run();
    expect(first.errors[0].table).toBe("customers");
    expect(acks).toEqual([{ batchId: "b1", status: "failed", detail: "destination unavailable" }]);
    expect(dest.states.get("customers")?.cursor).toBeNull(); // not advanced
    expect(dest.rows.get("customers")?.size ?? 0).toBe(0);

    const second = await importer.run();
    expect(second.errors).toEqual([]);
    // Retry re-fetched from the unchanged cursor.
    expect(dest.states.get("customers")?.cursor).toBe("cur2");
    expect(dest.rows.get("customers")?.size).toBe(2);
  });

  it("continues past a failing table and reports partial failure", async () => {
    const m = manifest([table("customers"), table("products")]);
    const { client } = fakeBridge(m, {
      customers: [[batch("b1", "customers", [{ id: "c1" }], false, "cur1")]],
      products: [[batch("b2", "products", [{ id: "p1" }], false, "curP")]],
    });
    const dest = new MemoryDestination();
    dest.onUpsert = (t) => {
      if (t === "products") throw new Error("products write denied");
    };

    const report = await new BridgeImporter(client, dest).run();
    expect(report.errors).toEqual([{ table: "products", error: "products write denied" }]);
    expect(dest.states.get("customers")?.status).toBe("completed");
    expect(dest.states.get("products")?.status).toBe("error");
  });

  it("respects maxBatchesPerTable for bounded runs", async () => {
    const m = manifest([table("customers")]);
    const { client, calls } = fakeBridge(m, {
      customers: [
        [batch("b1", "customers", [{ id: "c1" }], true, "cur1")],
        [batch("b2", "customers", [{ id: "c2" }], true, "cur2", false, "cur1")],
        [batch("b3", "customers", [{ id: "c3" }], false, "cur3", false, "cur2")],
      ],
    });
    const dest = new MemoryDestination();
    const state = await new BridgeImporter(client, dest).run({ maxBatchesPerTable: 2 });
    expect(calls.filter((c) => c.table === "customers")).toHaveLength(2);
    expect(state.tables[0].status).toBe("in_progress"); // more pages remain
    expect(dest.states.get("customers")?.cursor).toBe("cur2");
  });

  it("rejects tables outside the approved manifest", async () => {
    const m = manifest([table("customers")]);
    const { client } = fakeBridge(m, { customers: [[]] });
    const importer = new BridgeImporter(client, new MemoryDestination());
    await expect(importer.run({ tables: ["audit_logs"] })).rejects.toThrow(/not in approved manifest/);
  });
});

// ---------- client retry/rate-limit ----------

describe("BridgeClient resilience", () => {
  it("retries 429 honoring Retry-After then succeeds", async () => {
    let n = 0;
    const sleeps: number[] = [];
    const fetchImpl = (async () => {
      n += 1;
      if (n === 1) {
        return new Response("rate limited", { status: 429, headers: { "Retry-After": "2" } });
      }
      return new Response(
        JSON.stringify({ data: { contract_version: "1", api_version: "v1", generated_at: "", limits: { default_batch_size: 1, max_batch_size: 1 }, tables: [] } }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as typeof fetch;

    const client = new BridgeClient({
      baseUrl: "https://pos.example.test/api/bridge/v1",
      token: "tok",
      fetchImpl,
      sleep: async (ms) => {
        sleeps.push(ms);
      },
    });
    await client.getManifest();
    expect(n).toBe(2);
    expect(sleeps).toEqual([2000]);
  });

  it("does not retry 4xx client errors", async () => {
    let n = 0;
    const fetchImpl = (async () => {
      n += 1;
      return new Response(JSON.stringify({ message: "nope", code: "FORBIDDEN" }), { status: 403 });
    }) as typeof fetch;
    const client = new BridgeClient({
      baseUrl: "https://pos.example.test",
      token: "tok",
      fetchImpl,
      sleep: async () => {},
    });
    await expect(client.getManifest()).rejects.toMatchObject({ status: 403, code: "FORBIDDEN" });
    expect(n).toBe(1);
  });

  it("never logs or exposes the token in errors", async () => {
    const fetchImpl = (async () => new Response("bad", { status: 500 })) as typeof fetch;
    const client = new BridgeClient({
      baseUrl: "https://pos.example.test",
      token: "super-secret-token",
      fetchImpl,
      sleep: async () => {},
      maxAttempts: 1,
    });
    await expect(client.getManifest()).rejects.toThrow(BridgeApiException);
    await expect(client.getManifest()).rejects.not.toThrow("super-secret-token");
  });
});
