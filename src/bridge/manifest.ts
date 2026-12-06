import type { BridgeManifest, BridgeTableManifest } from "./types";

export class BridgeContractError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BridgeContractError";
  }
}

const MUTATION_TRACKING = new Set(["updated_at", "created_at", "none"]);

/** Validate a fetched manifest against the contract; throws on violation. */
export function validateManifest(raw: unknown): BridgeManifest {
  const m = raw as BridgeManifest;
  if (!m || typeof m !== "object") throw new BridgeContractError("manifest is not an object");
  if (typeof m.contract_version !== "string" || m.contract_version.length === 0) {
    throw new BridgeContractError("manifest missing contract_version");
  }
  if (!Array.isArray(m.tables) || m.tables.length === 0) {
    throw new BridgeContractError("manifest has no tables");
  }
  const names = new Set<string>();
  for (const t of m.tables) {
    if (!t || typeof t.name !== "string" || t.name.length === 0) {
      throw new BridgeContractError("manifest table missing name");
    }
    if (names.has(t.name)) throw new BridgeContractError(`duplicate table ${t.name}`);
    names.add(t.name);
    if (!Array.isArray(t.fields) || t.fields.length === 0 || !t.fields.includes("id")) {
      throw new BridgeContractError(`table ${t.name} fields must be a non-empty list containing id`);
    }
    if (typeof t.cursor_column !== "string" || t.cursor_column.length === 0) {
      throw new BridgeContractError(`table ${t.name} missing cursor_column`);
    }
    if (!MUTATION_TRACKING.has(t.mutation_tracking)) {
      throw new BridgeContractError(`table ${t.name} has invalid mutation_tracking`);
    }
    if (!Array.isArray(t.depends_on)) {
      throw new BridgeContractError(`table ${t.name} depends_on must be an array`);
    }
    for (const dep of t.depends_on) {
      if (!names.has(dep) && !m.tables.some((x) => x.name === dep)) {
        // depends_on may reference a table not exported; only warn via ordering skip.
      }
    }
  }
  return m;
}

/**
 * Order tables so every depends_on entry precedes its dependents.
 * Manifest order is already FK-safe on the POS side; this is a defensive
 * stable topological sort. Unknown deps are ignored. Throws on cycles.
 */
export function dependencyOrder(manifest: BridgeManifest): BridgeTableManifest[] {
  const byName = new Map(manifest.tables.map((t) => [t.name, t]));
  const result: BridgeTableManifest[] = [];
  const state = new Map<string, "visiting" | "done">();

  const visit = (t: BridgeTableManifest) => {
    const s = state.get(t.name);
    if (s === "done") return;
    if (s === "visiting") throw new BridgeContractError(`dependency cycle at ${t.name}`);
    state.set(t.name, "visiting");
    for (const dep of t.depends_on) {
      const d = byName.get(dep);
      if (d) visit(d);
    }
    state.set(t.name, "done");
    result.push(t);
  };

  for (const t of manifest.tables) visit(t);
  return result;
}

/** Strip row keys not present in the approved field list (defense in depth). */
export function projectRow(fields: readonly string[], row: Record<string, unknown>): Record<string, unknown> {
  const allowed = new Set(fields);
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) {
    if (allowed.has(k)) out[k] = v;
  }
  return out;
}

let counter = 0;
/** Unique, URL-safe request id for batch issue idempotency. */
export function newRequestId(prefix = "imp"): string {
  counter += 1;
  const rand =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${counter}-${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}-${rand}`;
}
