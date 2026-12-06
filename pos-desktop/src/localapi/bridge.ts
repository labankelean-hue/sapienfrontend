import type Database from 'better-sqlite3';
import { getConfig, setConfig, nowSql, columns, uuid, type Row } from './util';
import { audit, emitChange, emitForRow, rowToApi } from './resources';
import { COLUMN_TYPES, SCHEMA_VERSION } from './schema';
import { LOCAL_OP_TYPES, REMOTE_ONLY_OP_TYPES, processOperation, stockApply } from './services';
import { enqueueSalePrints } from './print';

/**
 * Remote bridge: forwards queued work to the Laravel server and pulls remote
 * changes into the local database. The desktop stays fully usable offline;
 * remote sync is best-effort and never blocks local operation.
 */

export const REMOTE_MAX_OFFLINE_HOURS = 72; // product rule: reconnect ≤ 3 days
const WARN_HOURS = 24;
// `reachable` requires fresh evidence: the bridge ticks every ~60s while the
// app runs, so a contact older than this means the remote is NOT currently
// answering (server down, network loss, or app closed long enough to go stale).
export const REMOTE_CONTACT_FRESH_MINUTES = 10;

/* ------------------------------------------------------------------ */
/* Bridge scheduling                                                   */
/* ------------------------------------------------------------------ */

export const BRIDGE_BASE_DELAY_MS = 60_000;
export const BRIDGE_MAX_DELAY_MS = 15 * 60_000;

/**
 * Adaptive delay between bridge ticks. A healthy tick runs every 60 s; each
 * consecutive tick that made no remote contact doubles the wait (with ±20%
 * jitter to avoid synchronised retry storms) up to 15 min. Any successful
 * contact resets the counter to the base cadence.
 */
export function nextBridgeDelayMs(consecutiveFailures: number): number {
  if (consecutiveFailures <= 0) return BRIDGE_BASE_DELAY_MS;
  const exp = Math.min(BRIDGE_BASE_DELAY_MS * 2 ** (consecutiveFailures - 1), BRIDGE_MAX_DELAY_MS);
  const jitter = 0.8 + Math.random() * 0.4;
  return Math.round(exp * jitter);
}

/** Per-tick outcome counters, populated while a bridgeTick is in flight. */
interface TickStats {
  contacted: boolean;
  pushNetworkFail: boolean;
  pullNetworkFail: boolean;
  pullFailed: boolean;
  authFailed: boolean;
  lastError: string | null;
}
let activeTick: TickStats | null = null;
function noteTickError(msg: string) {
  if (activeTick && !activeTick.lastError) activeTick.lastError = msg;
}

export interface RemoteConfig {
  url: string | null;
  email: string | null;
  hasPassword: boolean;
}

export interface RemoteState {
  linked: boolean;
  configured: boolean;
  reachable: boolean;
  authExpired: boolean;
  lastContactAt: string | null;
  hoursSinceContact: number | null;
  hoursRemaining: number | null;
  warning: 'ok' | 'warning' | 'expired' | 'never';
  pendingRemoteOps: number;
  failedRemoteOps: number;
  oldestPendingAgeMinutes: number | null;
  remoteCursor: number;
  deviceId: string | null;
  bootstrap: 'done' | 'pending' | 'running' | 'failed';
  bootstrapTable: string | null;
  lastPushAt: string | null;
  lastPullAt: string | null;
  /** 'syncing' while a bridge tick is in flight, 'idle' otherwise. */
  phase: 'idle' | 'syncing';
  /** Last tick that completed push AND pull against a reachable API. */
  lastSyncAt: string | null;
  /** Human-readable reason the last tick could not complete, if any. */
  lastError: string | null;
  openConflicts: number;
}

interface Crypto {
  encrypt(s: string): string;
  decrypt(s: string): string;
  available: boolean;
}

let cryptoImpl: Crypto = {
  available: false,
  encrypt: (s) => Buffer.from(s, 'utf8').toString('base64'),
  decrypt: (s) => Buffer.from(s, 'base64').toString('utf8'),
};

export function setCrypto(c: Crypto) {
  cryptoImpl = c;
}

/** Stable per-install device identity, generated once and persisted. */
export function ensureDeviceId(db: Database.Database): string {
  let id = getConfig(db, 'device_id');
  if (!id) {
    id = uuid();
    setConfig(db, 'device_id', id);
  }
  return id;
}

/* ------------------------------------------------------------------ */
/* Sync conflicts (durable, inspectable)                                */
/* ------------------------------------------------------------------ */

export interface ConflictInfo {
  direction: 'pull' | 'push' | 'bootstrap';
  stream?: string | null;
  table?: string | null;
  recordId?: string | null;
  remoteSeq?: number | null;
  payload?: unknown;
  error?: string | null;
}

/**
 * Type-specific conflict resolution policy (decided):
 * - pull/bootstrap conflicts for tables with no local schema are structurally
 *   unappliable — the cursor already advanced past them, so they are recorded
 *   'resolved' (acknowledged skip; payload retained for audit).
 * - pull/bootstrap 'remote_older_than_local' skips are resolved by rule — the
 *   local copy deterministically wins and the remote row is preserved in the
 *   payload.
 * - Everything else stays 'open' for manual review: pull/bootstrap apply
 *   failures on real tables, and ALL push outcomes (a server-rejected op is
 *   rejected business work — never auto-dismissed).
 */
function initialConflictStatus(db: Database.Database, info: ConflictInfo): 'open' | 'resolved' {
  if (info.direction === 'pull' || info.direction === 'bootstrap') {
    const table = String(info.table ?? '');
    if (table && (PULL_DENY.has(table) || columns(db, table).length === 0)) return 'resolved';
    if (info.error === 'remote_older_than_local') return 'resolved';
  }
  return 'open';
}

export function recordConflict(db: Database.Database, info: ConflictInfo): void {
  try {
    db.prepare(`INSERT INTO sync_conflicts (direction, stream, table_name, record_id, remote_seq, payload, error, status, created_at)
      VALUES (?,?,?,?,?,?,?,?, ?)`)
      .run(
        info.direction,
        info.stream ?? null,
        info.table ?? null,
        info.recordId ?? null,
        info.remoteSeq ?? null,
        info.payload === undefined ? null : JSON.stringify(info.payload).slice(0, 60000),
        info.error ?? null,
        initialConflictStatus(db, info),
        nowSql(),
      );
  } catch {
    // Conflict recording must never break the sync path itself.
  }
}

export function openConflictCount(db: Database.Database): number {
  try {
    return (db.prepare(`SELECT COUNT(*) AS c FROM sync_conflicts WHERE status = 'open'`).get() as { c: number }).c;
  } catch {
    return 0;
  }
}

export function listConflicts(db: Database.Database, limit = 100): Row[] {
  try {
    return db.prepare(`SELECT * FROM sync_conflicts ORDER BY id DESC LIMIT ?`).all(limit) as Row[];
  } catch {
    return [];
  }
}

/**
 * Re-apply open inbound (pull/bootstrap) conflicts whose payloads carry the
 * full remote row/change. Used once after the stock_movements schema fix
 * (v6) so rows rejected for now-resolved schema reasons persist idempotently
 * — applyRemoteChange upserts by primary key, so replays cannot duplicate.
 * A row that still fails stays 'open' with its original evidence intact.
 * Push-direction conflicts are never auto-retried (server-rejected work
 * requires human review).
 */
export function retryOpenInboundConflicts(db: Database.Database): { retried: number; resolved: number } {
  let rows: Row[];
  try {
    rows = db.prepare(`SELECT * FROM sync_conflicts WHERE status = 'open' AND direction IN ('pull','bootstrap') ORDER BY id LIMIT 1000`).all() as Row[];
  } catch { return { retried: 0, resolved: 0 }; }
  let resolved = 0;
  const linkUser = getConfig(db, 'local_link_user_id');
  for (const c of rows) {
    let change: RemoteChange | null = null;
    try {
      const p = JSON.parse(String(c.payload ?? '')) as Row;
      if (c.direction === 'bootstrap') {
        // Bootstrap conflicts store the raw API row.
        if (p && typeof p === 'object' && p.id) {
          change = { table: String(c.table_name ?? ''), action: 'upsert', id: String(p.id), data: p };
        }
      } else if (p && typeof p === 'object' && p.data && p.table) {
        // Pull conflicts store the RemoteChange itself.
        change = {
          table: String(p.table), action: String(p.action ?? 'upsert'),
          id: String(p.id ?? c.record_id ?? ''), data: p.data as Row,
          seq: typeof p.seq === 'number' ? p.seq : undefined,
        };
      }
    } catch { /* unparseable payload — leave open */ }
    if (!change || !change.table || !change.data) continue;
    try {
      const tx = db.transaction(() => applyRemoteChange(db, change as RemoteChange, {
        direction: c.direction === 'bootstrap' ? 'bootstrap' : 'pull',
        stream: c.stream ? String(c.stream) : null,
        userId: linkUser,
      }));
      const outcome = tx();
      if (outcome === 'applied' || outcome === 'deleted' || outcome === 'skipped') {
        db.prepare(`UPDATE sync_conflicts SET status = 'resolved', resolved_at = ? WHERE id = ? AND status = 'open'`)
          .run(nowSql(), c.id);
        resolved++;
      }
    } catch { /* still failing — conflict stays open for review */ }
  }
  return { retried: rows.length, resolved };
}

export function resolveConflicts(db: Database.Database, ids: number[]): number {
  if (!ids.length) return 0;
  const marks = ids.map(() => '?').join(',');
  return db.prepare(`UPDATE sync_conflicts SET status = 'resolved', resolved_at = ? WHERE id IN (${marks}) AND status = 'open'`)
    .run(nowSql(), ...ids).changes;
}

export function getRemoteConfig(db: Database.Database): RemoteConfig {
  return {
    url: getConfig(db, 'remote_url'),
    email: getConfig(db, 'remote_email'),
    hasPassword: !!getConfig(db, 'remote_password_enc'),
  };
}

export function isLinked(db: Database.Database): boolean {
  return !!(getConfig(db, 'remote_url') && getConfig(db, 'remote_email') && getConfig(db, 'remote_password_enc'));
}

export function linkServer(db: Database.Database, url: string, email: string, password: string): void {
  const normalized = url.trim().replace(/\/+$/, '');
  setConfig(db, 'remote_url', normalized);
  setConfig(db, 'remote_email', email.trim().toLowerCase());
  setConfig(db, 'remote_password_enc', cryptoImpl.encrypt(password));
  setConfig(db, 'remote_cursor', getConfig(db, 'remote_cursor') ?? '0');
  setConfig(db, 'remote_linked_at', nowSql());
  // A fresh link starts un-bootstrapped so the next tick performs the full
  // authorized initial load before incremental pull takes over.
  if (getConfig(db, 'remote_cursor') === '0' && !getConfig(db, 'bootstrap_state')) {
    setConfig(db, 'bootstrap_state', 'pending');
  }
  ensureDeviceId(db);
  // Clear any stale token so the next call re-authenticates.
  setConfig(db, 'remote_token', '');
  setConfig(db, 'remote_token_expiry', '');
}

export function unlinkServer(db: Database.Database): void {
  for (const k of ['remote_url', 'remote_email', 'remote_password_enc', 'remote_token', 'remote_token_expiry']) {
    db.prepare(`DELETE FROM app_config WHERE key = ?`).run(k);
  }
}

function remotePassword(db: Database.Database): string | null {
  const enc = getConfig(db, 'remote_password_enc');
  if (!enc) return null;
  try { return cryptoImpl.decrypt(enc); } catch { return null; }
}

function remoteBase(db: Database.Database): string | null {
  const url = getConfig(db, 'remote_url');
  if (!url) return null;
  return `${url.replace(/\/+$/, '')}/api/v1`;
}

interface RemoteSession {
  token: string;
  expiresAt: number; // epoch ms
}

async function ensureSession(db: Database.Database): Promise<RemoteSession | null> {
  const base = remoteBase(db);
  const email = getConfig(db, 'remote_email');
  const password = remotePassword(db);
  if (!base || !email || !password) return null;

  const token = getConfig(db, 'remote_token');
  const expiry = getConfig(db, 'remote_token_expiry');
  if (token && expiry && Date.parse(expiry) > Date.now() + 60_000) {
    return { token, expiresAt: Date.parse(expiry) };
  }

  // Bound re-login attempts: while auth is known-expired, at most one login
  // attempt per minute so a dead credential cannot turn every bridge call
  // into a login request (the login route is rate-limited server-side).
  const authExpired = getConfig(db, 'remote_auth_expired') === '1';
  const lastAttempt = Date.parse(getConfig(db, 'remote_login_attempt_at') ?? '') || 0;
  if (authExpired && Date.now() - lastAttempt < 60_000) {
    return null;
  }
  setConfig(db, 'remote_login_attempt_at', new Date().toISOString());

  try {
    const res = await fetch(`${base}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ email, password }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) {
      setConfig(db, 'remote_auth_expired', res.status === 401 || res.status === 403 ? '1' : '0');
      return null;
    }
    const body = (await res.json()) as Row;
    const data = body.data as Row | undefined;
    if (!data?.access_token) return null;
    const remoteUser = (data.user as Row | undefined)?.id;
    const plain = String(data.access_token);
    const expiresAt = data.expires_at ? Date.parse(String(data.expires_at)) : Date.now() + 30 * 864e5;

    // Validate the fresh credential against the authenticated API before
    // trusting it — a token that cannot read /auth/me is not a session.
    try {
      const meRes = await fetch(`${base}/auth/me`, {
        headers: { Accept: 'application/json', Authorization: `Bearer ${plain}` },
        signal: AbortSignal.timeout(15_000),
      });
      touchContact(db);
      if (!meRes.ok) {
        setConfig(db, 'remote_auth_expired', meRes.status === 401 || meRes.status === 403 ? '1' : '0');
        return null;
      }
      const meBody = (await meRes.json().catch(() => null)) as Row | null;
      const meUser = ((meBody?.data as Row | undefined)?.user ?? meBody?.user) as Row | undefined;
      const canonicalId = meUser?.id ?? remoteUser;
      if (canonicalId) setConfig(db, 'remote_user_id', String(canonicalId));
    } catch {
      // /auth/me unreachable right after login: keep the token anyway — the
      // next real call will classify the failure through remoteFetch.
    }

    setConfig(db, 'remote_token', plain);
    setConfig(db, 'remote_token_expiry', new Date(expiresAt).toISOString());
    setConfig(db, 'remote_auth_expired', '0');
    touchContact(db);
    return { token: plain, expiresAt };
  } catch {
    return null;
  }
}

function touchContact(db: Database.Database) {
  // Millisecond precision matches last_remote_fail_at so same-second
  // contact/fail ordering is exact in remoteState.
  setConfig(db, 'last_remote_contact', new Date().toISOString().replace('T', ' ').replace('Z', ''));
}

async function remoteFetch(db: Database.Database, path: string, init: RequestInit = {}, retried = false): Promise<{ status: number; body: Row | null; network: boolean }> {
  const base = remoteBase(db);
  if (!base) return { status: 0, body: null, network: true };
  const session = await ensureSession(db);
  if (!session) {
    if (activeTick) activeTick.authFailed = true;
    return { status: 401, body: null, network: false };
  }
  try {
    const res = await fetch(`${base}${path}`, {
      ...init,
      headers: {
        Accept: 'application/json',
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        Authorization: `Bearer ${session.token}`,
        ...((init.headers as Record<string, string>) ?? {}),
      },
      signal: AbortSignal.timeout(30_000),
    });
    touchContact(db);
    if (activeTick) activeTick.contacted = true;
    let body: Row | null = null;
    const text = await res.text();
    if (text) { try { body = JSON.parse(text) as Row; } catch { body = null; } }
    if (res.status === 401) {
      if (!retried) {
        // The cached token was rejected (revoked/expired server-side). Drop
        // it and retry ONCE with a freshly authenticated session instead of
        // leaving the device stuck until the token's local expiry passes.
        setConfig(db, 'remote_token', '');
        setConfig(db, 'remote_token_expiry', '');
        setConfig(db, 'remote_auth_expired', '0');
        return remoteFetch(db, path, init, true);
      }
      setConfig(db, 'remote_auth_expired', '1');
      if (activeTick) activeTick.authFailed = true;
    }
    return { status: res.status, body, network: false };
  } catch {
    // Record the failure timestamp so remoteState can report unreachable
    // immediately — freshness of last_remote_contact alone takes minutes.
    // Millisecond precision keeps fail/contact ordering exact within the same
    // second (nowSql() is second-granularity).
    setConfig(db, 'last_remote_fail_at', new Date().toISOString().replace('T', ' ').replace('Z', ''));
    return { status: 0, body: null, network: true };
  }
}

/* ------------------------------------------------------------------ */
/* Identity mapping (local ids ↔ remote ids)                            */
/* ------------------------------------------------------------------ */

/**
 * The desktop keeps its own UUIDs; the remote server keeps its own. To sync
 * coherently we maintain `id_map`: when a remote row matches a local row by a
 * natural key (sku, phone, name…) the pair is recorded, and all future pushes
 * rewrite local ids to remote ids while pulls rewrite remote ids back to the
 * local id. Brand-new local entities keep their UUID — the remote adopts it,
 * so both sides converge on the same id with no mapping needed.
 */

const NATURAL_KEYS: Record<string, string> = {
  branches: 'name',
  product_categories: 'name',
  products: 'sku',
  suppliers: 'code',
  stores: 'code',
  vehicles: 'plate_no',
  // NOTE: customers.phone is deliberately absent — it is nullable and NOT
  // unique server-side, so phone matching merged distinct remote customers
  // into one local row (observed in e2e). customer.create ops carry the
  // client UUID, so identities converge without natural-key matching.
};

const USER_REF_KEYS = new Set([
  'cashier_id', 'user_id', 'received_by', 'performed_by', 'driver_id',
  'created_by', 'approved_by', 'sold_by', 'requested_by', 'distributor_id',
]);

/**
 * Columns with a hard FK to the device-local `users` table. Remote rows carry
 * server-side user UUIDs which can never exist locally (users/profiles are
 * deliberately not synced). These are rewritten on pull: the linking remote
 * user maps to the local linking user; any other remote user gets a
 * non-loginable shadow row so referential integrity holds.
 */
const USER_FK_COLUMNS: Record<string, string[]> = {
  sales: ['cashier_id'],
  shifts: ['cashier_id'],
  trips: ['driver_id'],
  invoices: ['cashier_id'],
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Insert a minimal, non-authenticatable user row for a remote staff id. */
function ensureShadowUser(db: Database.Database, remoteUserId: string): void {
  const exists = db.prepare(`SELECT id FROM users WHERE id = ?`).get(remoteUserId);
  if (exists) return;
  const now = nowSql();
  db.prepare(`INSERT INTO users (id, name, email, password, created_at, updated_at) VALUES (?,?,?,?,?,?)`)
    .run(remoteUserId, `Remote user ${remoteUserId.slice(0, 8)}`, `remote-${remoteUserId}@sync.invalid`, uuid() + uuid(), now, now);
}

/** Map a remote user id to the local user id used for FK columns. */
function remoteUserToLocal(db: Database.Database, remoteUserId: string): string {
  const remoteUser = getConfig(db, 'remote_user_id');
  const localUser = getConfig(db, 'local_link_user_id');
  if (remoteUser && remoteUserId === remoteUser && localUser) return localUser;
  ensureShadowUser(db, remoteUserId);
  return remoteUserId;
}

let localUserIds: Set<string> | null = null;
function getLocalUserIds(db: Database.Database): Set<string> {
  if (!localUserIds) {
    localUserIds = new Set(
      (db.prepare(`SELECT id FROM users`).all() as { id: string }[]).map((r) => r.id),
    );
  }
  return localUserIds;
}
export function invalidateUserIdCache() { localUserIds = null; }

function rememberMap(db: Database.Database, kind: string, localId: string, remoteId: string) {
  if (!localId || !remoteId || localId === remoteId) return;
  db.prepare(`INSERT INTO id_map (local_id, remote_id, kind) VALUES (?,?,?)
    ON CONFLICT(local_id) DO UPDATE SET remote_id = excluded.remote_id, kind = excluded.kind`)
    .run(localId, remoteId, kind);
}

function localToRemote(db: Database.Database, localId: string): string | null {
  const r = db.prepare(`SELECT remote_id FROM id_map WHERE local_id = ?`).get(localId) as { remote_id: string } | undefined;
  return r?.remote_id ?? null;
}

function remoteToLocal(db: Database.Database, remoteId: string): string | null {
  const r = db.prepare(`SELECT local_id FROM id_map WHERE remote_id = ?`).get(remoteId) as { local_id: string } | undefined;
  return r?.local_id ?? null;
}

function naturalKeyValue(table: string, api: Row): string | null {
  const col = NATURAL_KEYS[table];
  if (!col) return null;
  const v = api[col];
  if (v === null || v === undefined) return null;
  const s = String(v).trim().toLowerCase();
  return s === '' ? null : s;
}

function findLocalByNatural(db: Database.Database, table: string, key: string, excludeId: string): Row | null {
  const col = NATURAL_KEYS[table];
  if (!col) return null;
  const rows = db.prepare(`SELECT * FROM "${table}"`).all() as Row[];
  let match: Row | null = null;
  for (const r of rows) {
    if (String(r.id) === excludeId) continue;
    const v = r[col];
    if (v !== null && v !== undefined && String(v).trim().toLowerCase() === key) {
      if (match) return null; // ambiguous: multiple local rows share the key — never merge
      match = r;
    }
  }
  return match;
}

/** Recursively rewrite local ids → remote ids inside an outbound payload. */
function rewriteForRemote(db: Database.Database, value: unknown, keyHint = ''): unknown {
  if (typeof value === 'string' && /^[0-9a-f-]{36}$/i.test(value)) {
    const mapped = localToRemote(db, value);
    if (mapped) return mapped;
    if (USER_REF_KEYS.has(keyHint) && getLocalUserIds(db).has(value)) {
      const remoteUser = getConfig(db, 'remote_user_id');
      if (remoteUser) return remoteUser;
    }
    return value;
  }
  if (Array.isArray(value)) return value.map((v) => rewriteForRemote(db, v, keyHint));
  if (value && typeof value === 'object') {
    const out: Row = {};
    for (const [k, v] of Object.entries(value as Row)) out[k] = rewriteForRemote(db, v, k);
    return out;
  }
  return value;
}

/** Rewrite a remote URL path's id-ish query values (local → remote). */
function rewritePathForRemote(db: Database.Database, path: string): string {
  try {
    const u = new URL(path, 'http://x');
    for (const [k, v] of u.searchParams) {
      if (/^(id|[a-z_]+_id)$/.test(k) && /^[0-9a-f-]{36}$/i.test(v)) {
        const mapped = localToRemote(db, v);
        if (mapped) u.searchParams.set(k, mapped);
      }
    }
    return u.pathname + u.search;
  } catch {
    return path;
  }
}

/**
 * Rewrite remote ids inside an inbound row to the local ids used on this
 * device. Every uuid-valued `*_id` field goes through id_map; columns with a
 * hard FK to the local `users` table go through remoteUserToLocal. Values
 * with no mapping are kept as-is (remote-adopted rows use the remote id as
 * their local id, so un-mapped references are usually already correct).
 */
function rewriteForLocal(db: Database.Database, table: string, api: Row): Row {
  const out: Row = { ...api };
  const userCols = new Set(USER_FK_COLUMNS[table] ?? []);
  for (const [k, v] of Object.entries(out)) {
    if (typeof v !== 'string' || !UUID_RE.test(v)) continue;
    if (k === 'id') continue;
    if (userCols.has(k)) {
      out[k] = remoteUserToLocal(db, v);
      continue;
    }
    if (k.endsWith('_id') || k === 'device_id') {
      const mapped = remoteToLocal(db, v);
      if (mapped) out[k] = mapped;
    }
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Remote outbox                                                        */
/* ------------------------------------------------------------------ */

export type RemoteKind = 'op' | 'resource' | 'rpc';

export function enqueueRemote(db: Database.Database, kind: RemoteKind, payload: Row): number {
  const r = db.prepare(`INSERT INTO remote_outbox (kind, op_id, method, path, body, status, created_at) VALUES (?,?,?,?,?, 'pending', ?)`)
    .run(kind, strOrNull(payload.op_id), strOrNull(payload.method), strOrNull(payload.path), JSON.stringify(payload.body ?? payload), nowSql());
  return Number(r.lastInsertRowid);
}

function strOrNull(v: unknown): string | null {
  return v === undefined || v === null ? null : String(v);
}

/** Try to send one remote_outbox row. Returns true when resolved (sent or permanently failed). */
async function sendOne(db: Database.Database, row: Row): Promise<{ done: boolean; result?: Row | null; error?: string }> {
  const kind = String(row.kind);
  try {
    let res: { status: number; body: Row | null; network: boolean };
    if (kind === 'op') {
      const body = JSON.parse(String(row.body)) as Row;
      const op = rewriteForRemote(db, body.op ?? body) as Row;
      res = await remoteFetch(db, '/sync/push', {
        method: 'POST',
        body: JSON.stringify({ device_id: ensureDeviceId(db), operations: [op] }),
      });
    } else if (kind === 'resource') {
      const body = JSON.parse(String(row.body)) as Row;
      const rewrittenPath = rewritePathForRemote(db, String(body.path ?? ''));
      res = await remoteFetch(db, rewrittenPath, {
        method: String(body.method ?? 'GET'),
        body: body.payload !== undefined ? JSON.stringify(rewriteForRemote(db, body.payload)) : undefined,
      });
    } else {
      const body = JSON.parse(String(row.body)) as Row;
      res = await remoteFetch(db, `/rpc/${body.fn}`, {
        method: 'POST',
        body: JSON.stringify(rewriteForRemote(db, body.args ?? {})),
      });
    }

    if (res.network) { if (activeTick) activeTick.pushNetworkFail = true; return { done: false, error: 'network' }; }
    if (res.status === 401) return { done: false, error: 'auth' };
    if (res.status === 0) { if (activeTick) activeTick.pushNetworkFail = true; return { done: false, error: 'unreachable' }; }

    if (res.status >= 200 && res.status < 300) {
      // /sync/push returns 200 even when the op itself was rejected/conflicting —
      // the per-op status lives in data.results[]. Honor it so failures are
      // preserved for review instead of being silently marked sent.
      if (kind === 'op') {
        const outcome = (res.body?.data as Row | undefined)?.results as Row[] | undefined;
        const first = Array.isArray(outcome) ? outcome[0] : undefined;
        const st = String(first?.status ?? '');
        if (st === 'rejected' || st === 'conflict') {
          db.prepare(`UPDATE remote_outbox SET status = 'failed', last_error = ?, attempts = attempts + 1 WHERE seq = ?`)
            .run(`${st}: ${String(first?.error ?? first?.code ?? '')}`, row.seq);
          try {
            const op = ((JSON.parse(String(row.body)) as Row).op ?? {}) as Row;
            reconcileRejectedStockOp(db, op, `${st}: ${String(first?.error ?? first?.code ?? '')}`);
          } catch { /* reconciliation is best-effort; conflict/outbox record stands */ }
          return { done: true, error: `${st}: ${String(first?.error ?? '')}` };
        }
        if (st === 'retryable') {
          db.prepare(`UPDATE remote_outbox SET attempts = attempts + 1, last_error = ? WHERE seq = ?`)
            .run(`retryable: ${String(first?.error ?? '')}`, row.seq);
          return { done: false, error: 'retryable' };
        }
      }
      db.prepare(`UPDATE remote_outbox SET status = 'sent', sent_at = ?, last_error = NULL WHERE seq = ?`).run(nowSql(), row.seq);
      // Resource inserts: the remote assigns its own ids. The outbox row carries
      // the local ids (order-aligned with the request rows); map them onto the
      // remote ids returned via ?select=id so later writes rewrite correctly.
      if (kind === 'resource') {
        try {
          const rb = JSON.parse(String(row.body)) as Row;
          const localIds = Array.isArray(rb.local_ids) ? (rb.local_ids as unknown[]).map(String) : [];
          const remoteRows = (res.body?.data ?? []) as Row[];
          if (String(rb.method ?? '') === 'POST' && localIds.length && Array.isArray(remoteRows)) {
            localIds.forEach((localId, i) => {
              const remoteId = remoteRows[i]?.id;
              if (typeof remoteId === 'string' && remoteId) rememberMap(db, 'resource', localId, remoteId);
            });
          }
        } catch { /* mapping is best-effort; pull-time natural keys remain as fallback */ }
      }
      return { done: true, result: res.body };
    }
    // 4xx/5xx: retryable for 5xx and 429, permanent for other 4xx
    if (res.status >= 500 || res.status === 429) {
      db.prepare(`UPDATE remote_outbox SET attempts = attempts + 1, last_error = ? WHERE seq = ?`)
        .run(`HTTP ${res.status}`, row.seq);
      return { done: false, error: `HTTP ${res.status}` };
    }
    db.prepare(`UPDATE remote_outbox SET status = 'failed', last_error = ?, attempts = attempts + 1 WHERE seq = ?`)
      .run(`HTTP ${res.status}: ${JSON.stringify(res.body?.message ?? '')}`, row.seq);
    return { done: true, error: `HTTP ${res.status}` };
  } catch (e) {
    return { done: false, error: (e as Error).message };
  }
}

/**
 * Push up to `batchSize` pending 'op' rows in ONE /sync/push call. The server
 * accepts ≤100 ops; batching cuts reconnect drain time by ~25×. Results are
 * matched back by op_id so each outbox row gets its own durable outcome.
 */
async function drainOpBatch(db: Database.Database, batchSize = 20): Promise<{ done: boolean; sent: number }> {
  const rows = db.prepare(`SELECT * FROM remote_outbox WHERE status = 'pending' AND kind = 'op' ORDER BY seq LIMIT ?`).all(batchSize) as Row[];
  if (!rows.length) return { done: true, sent: 0 };

  const ops = rows.map((row) => {
    try {
      const body = JSON.parse(String(row.body)) as Row;
      return rewriteForRemote(db, (body.op ?? body) as Row) as Row;
    } catch {
      return null;
    }
  }).filter((op): op is Row => op !== null && typeof op.op_id === 'string');

  if (!ops.length) return { done: true, sent: 0 };

  const res = await remoteFetch(db, '/sync/push', {
    method: 'POST',
    body: JSON.stringify({ device_id: ensureDeviceId(db), operations: ops }),
  });

  if (res.network || res.status === 0) { if (activeTick) activeTick.pushNetworkFail = true; return { done: false, sent: 0 }; }
  if (res.status === 401) return { done: false, sent: 0 };

  if (res.status >= 200 && res.status < 300 && res.body?.data) {
    const results = ((res.body.data as Row).results ?? []) as Row[];
    const byOp = new Map(results.map((r) => [String(r.op_id), r]));
    let sent = 0;
    for (const row of rows) {
      const opId = String(row.op_id ?? '');
      const outcome = byOp.get(opId);
      const st = String(outcome?.status ?? '');
      if (st === 'accepted' || st === 'duplicate') {
        db.prepare(`UPDATE remote_outbox SET status = 'sent', sent_at = ?, last_error = NULL WHERE seq = ?`).run(nowSql(), row.seq);
        sent++;
      } else if (st === 'retryable') {
        db.prepare(`UPDATE remote_outbox SET attempts = attempts + 1, last_error = ? WHERE seq = ?`)
          .run(`retryable: ${String(outcome?.error ?? '')}`, row.seq);
      } else if (st === 'conflict' || st === 'rejected') {
        db.prepare(`UPDATE remote_outbox SET status = 'failed', last_error = ?, attempts = attempts + 1 WHERE seq = ?`)
          .run(`${st}: ${String(outcome?.error ?? outcome?.code ?? '')}`, row.seq);
        let opType: string | null = null;
        try { opType = String(((JSON.parse(String(row.body)) as Row).op as Row | undefined)?.type ?? ''); } catch { /* noop */ }
        recordConflict(db, {
          direction: 'push', stream: 'outbox', table: opType || null,
          recordId: opId,
          payload: { op_id: opId, type: outcome?.type, error: outcome?.error, code: outcome?.code, server: outcome?.server },
          error: `${st}: ${String(outcome?.error ?? outcome?.code ?? '')}`,
        });
        try {
          const op = ((JSON.parse(String(row.body)) as Row).op ?? {}) as Row;
          reconcileRejectedStockOp(db, op, `${st}: ${String(outcome?.error ?? outcome?.code ?? '')}`);
        } catch { /* reconciliation is best-effort; conflict/outbox record stands */ }
      } else {
        // No result for this op (shouldn't happen) — leave pending for retry.
        db.prepare(`UPDATE remote_outbox SET attempts = attempts + 1, last_error = 'missing_result' WHERE seq = ?`).run(row.seq);
      }
    }
    setConfig(db, 'last_push_at', nowSql());
    return { done: true, sent };
  }

  // Non-2xx: 5xx/429 retry later, other 4xx mark batch failed individually.
  if (res.status >= 500 || res.status === 429) {
    for (const row of rows) {
      db.prepare(`UPDATE remote_outbox SET attempts = attempts + 1, last_error = ? WHERE seq = ?`).run(`HTTP ${res.status}`, row.seq);
    }
    return { done: false, sent: 0 };
  }
  for (const row of rows) {
    db.prepare(`UPDATE remote_outbox SET status = 'failed', last_error = ?, attempts = attempts + 1 WHERE seq = ?`)
      .run(`HTTP ${res.status}: ${JSON.stringify(res.body?.message ?? '')}`, row.seq);
    recordConflict(db, { direction: 'push', stream: 'outbox', recordId: String(row.op_id ?? ''), error: `HTTP ${res.status}` });
  }
  return { done: true, sent: 0 };
}

export async function drainRemoteOutbox(db: Database.Database, limit = 25): Promise<{ sent: number; pending: number; failed: number }> {
  // 1) Batched typed ops first (they carry business semantics + idempotency).
  await drainOpBatch(db);

  // 2) resource/rpc rows still go one-by-one (raw REST has no batch contract).
  const rows = db.prepare(`SELECT * FROM remote_outbox WHERE status = 'pending' AND kind != 'op' ORDER BY seq LIMIT ?`).all(limit) as Row[];
  let sent = 0;
  for (const row of rows) {
    const out = await sendOne(db, row);
    if (out.done && !out.error) sent++;
    if (!out.done && out.error === 'auth') break; // re-auth needed; stop batch
  }
  const counts = db.prepare(`SELECT status, COUNT(*) AS c FROM remote_outbox GROUP BY status`).all() as { status: string; c: number }[];
  const map = Object.fromEntries(counts.map((c) => [c.status, c.c]));
  return { sent, pending: map.pending ?? 0, failed: (map.failed ?? 0) };
}

/* ------------------------------------------------------------------ */
/* Deferred (remote-only) op push                                       */
/* ------------------------------------------------------------------ */

export interface RemoteOpResult {
  outcome: 'accepted' | 'duplicate' | 'rejected' | 'conflict' | 'retryable';
  result?: unknown;
  error?: string;
  code?: string;
  server?: unknown;
}

/** Push a single typed op to the remote server (used for remote-only op types). */
export async function pushRemoteOp(db: Database.Database, op: { op_id: string; type: string; payload: Row }): Promise<RemoteOpResult> {
  if (!isLinked(db)) {
    return { outcome: 'retryable', error: 'No server linked — connect to sync this operation', code: 'OFFLINE_ONLY' };
  }
  enqueueRemote(db, 'op', { op: { op_id: op.op_id, type: op.type, payload: op.payload }, op_id: op.op_id });
  const row = db.prepare(`SELECT * FROM remote_outbox WHERE op_id = ? AND kind = 'op' ORDER BY seq DESC LIMIT 1`).get(op.op_id) as Row | undefined;
  if (row) {
    const out = await sendOne(db, row);
    if (out.done) {
      const body = out.result?.data as Row | undefined;
      const results = (body?.results ?? []) as Row[];
      const mine = results.find((r) => r.op_id === op.op_id);
      if (mine) {
        return {
          outcome: mine.status as RemoteOpResult['outcome'],
          result: mine.result,
          error: strOrNull(mine.error) ?? undefined,
          code: strOrNull(mine.code) ?? undefined,
          server: mine.server,
        };
      }
      return { outcome: 'accepted', result: out.result };
    }
    return { outcome: 'retryable', error: out.error ?? 'Remote unreachable' };
  }
  return { outcome: 'retryable', error: 'Remote enqueue failed' };
}

/* ------------------------------------------------------------------ */
/* Sync push pipeline (shared by POST /sync/push and the process_sale   */
/* RPC so both apply locally AND queue remotely in one transaction)    */
/* ------------------------------------------------------------------ */

/**
 * Apply one local op and enqueue it for the remote server in ONE
 * transaction: a committed local write can never lack its sync operation.
 * The remote dedupes on op_id, so re-sends on retry are safe.
 */
export function applyLocalOpWithRemote(
  db: Database.Database,
  user: { id: string; roles: string[] },
  op: { op_id: string; type: string; payload: Row },
) {
  return db.transaction(() => {
    const o = processOperation(db, user, op);
    if (o.status === 'accepted' || o.status === 'duplicate') {
      const queued = db.prepare(`SELECT seq FROM remote_outbox WHERE op_id = ? AND kind = 'op'`).get(op.op_id);
      if (!queued) {
        enqueueRemote(db, 'op', { op: { op_id: op.op_id, type: op.type, payload: op.payload }, op_id: op.op_id });
      }
      // Canonical checkout printing: every locally committed sale.create
      // enqueues its receipt/invoice jobs exactly once (idempotency-keyed).
      // Remote-pull sales never pass through here, so sync cannot reprint.
      if (op.type === 'sale.create' && o.result && typeof o.result === 'object') {
        const saleId = (o.result as Row).sale_id;
        if (saleId) {
          try { enqueueSalePrints(db, String(saleId)); } catch { /* print enqueue must never break a sale */ }
        }
      }
    }
    return o;
  })();
}

/**
 * Process a batch of push operations: local op types apply in-process and
 * queue remotely; remote-only types forward to the linked server.
 */
export async function pushOperations(
  db: Database.Database,
  user: { id: string; roles: string[] },
  ops: Row[],
): Promise<Row[]> {
  const results: Row[] = [];
  for (const op of ops.slice(0, 100)) {
    const opId = String(op.op_id ?? '');
    const type = String(op.type ?? '');
    const payload = (op.payload ?? {}) as Row;
    if (!opId || !type) {
      results.push({ op_id: opId, type, status: 'rejected', error: 'op_id and type are required', code: 'VALIDATION_ERROR' });
      continue;
    }
    try {
      if (LOCAL_OP_TYPES.has(type)) {
        const outcome = applyLocalOpWithRemote(db, user, { op_id: opId, type, payload });
        results.push({ op_id: opId, type, ...outcome });
      } else if (REMOTE_ONLY_OP_TYPES.has(type)) {
        const outcome = await pushRemoteOp(db, { op_id: opId, type, payload });
        results.push({ op_id: opId, type, ...outcome });
      } else {
        results.push({ op_id: opId, type, status: 'rejected', error: `Unknown operation type [${type}]`, code: 'UNKNOWN_OPERATION' });
      }
    } catch (e) {
      results.push({ op_id: opId, type, status: 'retryable', error: (e as Error).message, code: 'SERVER_ERROR' });
    }
  }
  return results;
}

/* ------------------------------------------------------------------ */
/* Stock reconciliation helpers                                        */
/* ------------------------------------------------------------------ */

const STOCK_INBOUND = new Set(['purchase', 'return', 'customer_return', 'transfer_in', 'opening', 'inventory_count']);

function gv(input: Row, ...keys: string[]): unknown {
  for (const k of keys) if (input[k] !== undefined) return input[k];
  return undefined;
}
function gn(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

/**
 * Net stock effect of ops still sitting in remote_outbox (status 'pending').
 * These effects exist locally but the server has not seen them, so a remote
 * absolute product_stock value must be merged with them — never overwrite.
 * `absolute` is set when a pending stock_count makes the counted quantity
 * authoritative regardless of the remote figure.
 */
function pendingStockEffects(db: Database.Database, productId: string, branchId: string): { delta: number; absolute: number | null } {
  const rows = db.prepare(`SELECT body FROM remote_outbox WHERE status = 'pending' AND kind = 'op'`).all() as Row[];
  let delta = 0;
  let absolute: number | null = null;

  for (const r of rows) {
    let op: Row;
    try {
      const body = JSON.parse(String(r.body)) as Row;
      op = (body.op ?? body) as Row;
    } catch { continue; }
    const type = String(op.type ?? '');
    const p = (op.payload ?? {}) as Row;

    if (type === 'sale.create') {
      const b = String(gv(p, '_branch_id', 'branch_id') ?? '');
      if (b !== branchId) continue;
      for (const item of (gv(p, '_items', 'items') ?? []) as Row[]) {
        if (String(item.product_id ?? '') === productId) delta -= gn(item.quantity);
      }
    } else if (type === 'stock_movement.create') {
      if (String(gv(p, '_product_id', 'product_id') ?? '') !== productId) continue;
      if (String(gv(p, '_branch_id', 'branch_id') ?? '') !== branchId) continue;
      const mt = String(gv(p, '_movement_type', 'movement_type') ?? 'adjustment');
      const q = gn(gv(p, '_quantity', 'quantity'));
      delta += (mt === 'adjustment' || STOCK_INBOUND.has(mt)) ? q : -q;
    } else if (type === 'stock_count.create') {
      if (String(gv(p, '_product_id', 'product_id') ?? '') !== productId) continue;
      if (String(gv(p, '_branch_id', 'branch_id') ?? '') !== branchId) continue;
      absolute = gn(gv(p, 'counted_quantity', '_counted_quantity'));
    } else if (type === 'purchase.create') {
      const b = String(gv(p, '_branch_id', 'branch_id') ?? '');
      if (b !== branchId) continue;
      for (const item of (gv(p, '_items', 'items') ?? []) as Row[]) {
        if (String(item.product_id ?? '') === productId) delta += gn(item.quantity);
      }
    }
  }
  return { delta, absolute };
}

/**
 * Compensating reversal for a stock-affecting op the server rejected. The
 * local business rows (sale, movement, purchase) are intentionally kept —
 * the rejection is already preserved via remote_outbox.last_error and
 * sync_conflicts — but the stock effect is undone so local balances do not
 * permanently diverge from the server. Idempotent per op via the
 * `reversal:{op_id}` movement reference.
 */
export function reconcileRejectedStockOp(db: Database.Database, op: Row, reason: string): void {
  const type = String(op.type ?? '');
  const p = (op.payload ?? {}) as Row;
  const opId = String(gv(p, '_op_id', 'op_id') ?? '');
  if (!opId || !['sale.create', 'stock_movement.create', 'purchase.create', 'stock_count.create'].includes(type)) return;

  const reversalRef = `reversal:${opId}`;
  const already = db.prepare(`SELECT id FROM stock_movements WHERE reference = ? LIMIT 1`).get(reversalRef);
  if (already) return;

  const systemUser = { id: 'system', roles: ['manager'] };
  const branchId = String(gv(p, '_branch_id', 'branch_id') ?? '');
  const note = `Rejected by server (${reason}) — stock effect reversed locally`;

  // Undo financial side-effects of a rejected sale.create: the local sale,
  // customer balance and shift totals are restored to pre-sale values. The
  // sale row itself is kept (visible, auditable) — only derived totals roll
  // back. Idempotent via the same reversal:{op_id} guard.
  const reverseSaleFinances = () => {
    const sop = db.prepare(`SELECT response FROM sync_operations WHERE op_id = ?`).get(opId) as Row | undefined;
    let saleId: string | null = null;
    try { saleId = sop?.response ? String((JSON.parse(String(sop.response)) as Row).sale_id ?? '') || null : null; } catch { /* noop */ }
    if (!saleId) return;
    const sale = db.prepare(`SELECT * FROM sales WHERE id = ?`).get(saleId) as Row | undefined;
    if (!sale) return;

    const pays = db.prepare(`SELECT method, amount FROM payments WHERE sale_id = ?`).all(saleId) as Row[];
    const sum = (m: string) => pays.filter((x) => String(x.method) === m).reduce((a, x) => a + gn(x.amount), 0);
    const cash = sum('cash'), mpesa = sum('mpesa'), card = sum('card');
    const total = gn(sale.total), balanceDue = gn(sale.balance_due);

    if (sale.customer_id) {
      const cust = db.prepare(`SELECT * FROM customers WHERE id = ?`).get(String(sale.customer_id)) as Row | undefined;
      if (cust) {
        const next = Math.max(0, gn(cust.current_balance) - balanceDue);
        db.prepare(`UPDATE customers SET current_balance = ? WHERE id = ?`).run(next, String(sale.customer_id));
        const saved = db.prepare(`SELECT * FROM customers WHERE id = ?`).get(String(sale.customer_id)) as Row;
        emitForRow(db, 'customers', saved, 'update', systemUser.id);
      }
    }
    if (sale.shift_id) {
      const shift = db.prepare(`SELECT * FROM shifts WHERE id = ?`).get(String(sale.shift_id)) as Row | undefined;
      if (shift) {
        db.prepare(`UPDATE shifts SET total_sales = ?, total_cash = ?, total_mpesa = ?, total_card = ?, total_credit = ?, expected_cash = ? WHERE id = ?`)
          .run(
            gn(shift.total_sales) - total,
            gn(shift.total_cash) - cash,
            gn(shift.total_mpesa) - mpesa,
            gn(shift.total_card) - card,
            gn(shift.total_credit) - balanceDue,
            gn(shift.expected_cash) - cash,
            String(sale.shift_id),
          );
        const saved = db.prepare(`SELECT * FROM shifts WHERE id = ?`).get(String(sale.shift_id)) as Row;
        emitForRow(db, 'shifts', saved, 'update', systemUser.id);
      }
    }
    audit(db, 'sales', saleId, 'REJECTED_SYNC', systemUser.id, null,
      { note, balance_due_reversed: balanceDue, total_reversed: total });
  };

  // stockApply('adjustment') applies delta = quantity verbatim (signed), so
  // the inverse of any stock effect is just the negated delta.
  const applyDelta = (productId: unknown, delta: number) => {
    if (!productId || !branchId || !delta) return;
    try {
      stockApply(db, systemUser, {
        _product_id: String(productId),
        _branch_id: branchId,
        _movement_type: 'adjustment',
        _quantity: delta,
        _reference: reversalRef,
        _notes: note,
      });
    } catch { /* product/branch gone locally — nothing to restore */ }
  };

  db.transaction(() => {
    if (type === 'sale.create') {
      // Sale deducted stock: restore +qty per item, then roll back the
      // customer balance and shift totals the sale inflated locally.
      for (const item of (gv(p, '_items', 'items') ?? []) as Row[]) {
        applyDelta(item.product_id, gn(item.quantity));
      }
      reverseSaleFinances();
    } else if (type === 'purchase.create') {
      // Purchase added stock: remove -qty per item.
      for (const item of (gv(p, '_items', 'items') ?? []) as Row[]) {
        applyDelta(item.product_id, -gn(item.quantity));
      }
    } else if (type === 'stock_count.create') {
      // A count set an absolute quantity the server refused. Restore the
      // pre-count quantity so the local balance returns to its prior value;
      // the count movement row stays for audit. Prefer the snapshot the
      // device queued; fall back to previous_quantity recorded in the op
      // response (always present after a successful local apply). If neither
      // exists, skip rather than guess — zeroing stock would be worse than
      // leaving the conflict for a manager.
      const snapshotRaw = gv(p, 'snapshot_quantity', '_snapshot_quantity');
      let snapshot = Number.isFinite(Number(snapshotRaw)) ? Number(snapshotRaw) : NaN;
      if (!Number.isFinite(snapshot)) {
        const sop = db.prepare(`SELECT response FROM sync_operations WHERE op_id = ?`).get(opId) as Row | undefined;
        try {
          const resp = sop?.response ? (JSON.parse(String(sop.response)) as Row) : null;
          const prev = Number(resp?.previous_quantity);
          if (Number.isFinite(prev)) snapshot = prev;
        } catch { /* noop */ }
      }
      const pid = gv(p, '_product_id', 'product_id');
      if (pid && branchId && Number.isFinite(snapshot)) {
        const cur = db.prepare(`SELECT quantity FROM product_stock WHERE product_id = ? AND branch_id = ?`).get(String(pid), branchId) as Row | undefined;
        applyDelta(pid, snapshot - gn(cur?.quantity));
      }
    } else {
      // stock_movement.create: invert the original signed delta.
      const mt = String(gv(p, '_movement_type', 'movement_type') ?? 'adjustment');
      const q = gn(gv(p, '_quantity', 'quantity'));
      const wasInbound = mt === 'adjustment' || STOCK_INBOUND.has(mt);
      applyDelta(gv(p, '_product_id', 'product_id'), wasInbound ? -q : q);
    }
  })();
}

/* ------------------------------------------------------------------ */
/* Remote → local pull                                                   */
/* ------------------------------------------------------------------ */

// audit_logs is pulled so the desktop audit view shows server-side audit
// entries; upsert-by-id keeps it idempotent and local-only entries are kept.
// profiles/user_roles reference remote user ids that can never satisfy local
// users FKs (local auth is device-local) — pulling them deadlocks the tx.
const PULL_DENY = new Set(['offline_queue', 'users', 'profiles', 'user_roles', 'api_tokens', 'app_config', 'remote_outbox', 'schema_meta', 'sync_operations', 'sync_changes']);

function apiToDb(table: string, api: Row): Row {
  const cols = new Set(columnsFromCache(table));
  const out: Row = {};
  for (const [k, v] of Object.entries(api)) {
    if (!cols.has(k) || k.startsWith('__')) continue;
    const t = COLUMN_TYPES[table]?.[k];
    if (v === null || v === undefined) { out[k] = null; continue; }
    if (t === 'datetime' && typeof v === 'string') {
      out[k] = v.replace('T', ' ').replace(/(\.\d+)?Z$/, '').slice(0, 19);
      continue;
    }
    if (t === 'date' && typeof v === 'string') { out[k] = v.slice(0, 10); continue; }
    if ((k === 'is_active' || k === 'recurring') && (v === true || v === false || v === 1 || v === 0)) {
      out[k] = v === true || v === 1 ? 1 : 0;
      continue;
    }
    if (typeof v === 'boolean') { out[k] = v ? 1 : 0; continue; }
    if (typeof v === 'object') { out[k] = JSON.stringify(v); continue; }
    out[k] = v;
  }
  return out;
}

const colCache = new Map<string, string[]>();
function columnsFromCache(table: string): string[] {
  // populated lazily by caller via ensureColumns
  return colCache.get(table) ?? [];
}
export function primeColumns(db: Database.Database, table: string) {
  if (!colCache.has(table)) colCache.set(table, columns(db, table));
}

function localNewer(db: Database.Database, table: string, id: string, remoteUpdated: unknown): boolean {
  const row = db.prepare(`SELECT updated_at FROM "${table}" WHERE id = ?`).get(id) as Row | undefined;
  if (!row || !row.updated_at) return false;
  const localTs = String(row.updated_at).replace('T', ' ').slice(0, 19);
  const remoteTs = remoteUpdated ? String(remoteUpdated).replace('T', ' ').replace(/Z$/, '').slice(0, 19) : '';
  return localTs > remoteTs;
}

export interface RemoteChange {
  seq?: number;
  table: string;
  action: string;
  id: string;
  data: Row | null;
}

export type ApplyOutcome = 'applied' | 'skipped' | 'deleted' | 'ignored';

/**
 * Apply one remote change (feed row or bootstrap row) to the local database.
 * Must be called inside a transaction — callers wrap each change in its own
 * savepoint so one bad row can never stall the stream. Inbound ids are
 * rewritten remote→local; user-FK columns get shadow/local users; a remote
 * row older than the local copy is preserved as a conflict, not applied.
 */
export function applyRemoteChange(
  db: Database.Database,
  change: RemoteChange,
  opts: { direction?: ConflictInfo['direction']; stream?: string | null; userId?: string | null } = {},
): ApplyOutcome {
  const table = String(change.table ?? '');
  const id = String(change.id ?? '');
  const action = String(change.action ?? '');
  if (!table || !id || PULL_DENY.has(table)) return 'ignored';
  primeColumns(db, table);
  const remoteData = change.data as Row | null;

  // Resolve which LOCAL row this remote change belongs to. Remote ids that
  // were adopted from local pushes map 1:1; remote-native rows may match a
  // local row by natural key (sku/phone/name) — record the mapping and
  // apply onto the local id so identities stay stable on this device.
  let localId = remoteToLocal(db, id) ?? null;
  const rewrittenData = remoteData ? rewriteForLocal(db, table, remoteData) : null;
  if (!localId && rewrittenData) {
    const key = naturalKeyValue(table, rewrittenData);
    if (key) {
      const match = findLocalByNatural(db, table, key, id);
      if (match) {
        localId = String(match.id);
        rememberMap(db, table, localId, id);
      }
    }
  }
  const targetId = localId ?? id;

  // A remote write older than the local copy must not silently overwrite a
  // pending local edit — preserve both sides as a conflict instead.
  if (rewrittenData?.updated_at && localNewer(db, table, targetId, rewrittenData.updated_at)) {
    recordConflict(db, {
      direction: opts.direction ?? 'pull',
      stream: opts.stream ?? null,
      table, recordId: targetId, remoteSeq: change.seq ?? null,
      payload: { remote: rewrittenData },
      error: 'remote_older_than_local',
    });
    return 'skipped';
  }

  if (action === 'delete') {
    const exists = db.prepare(`SELECT id FROM "${table}" WHERE id = ?`).get(targetId);
    if (exists) {
      db.prepare(`DELETE FROM "${table}" WHERE id = ?`).run(targetId);
      emitChange(db, table, targetId, 'delete', null, opts.userId ?? null);
      return 'deleted';
    }
    return 'ignored';
  }
  if (!rewrittenData) return 'ignored';

  const row = apiToDb(table, rewrittenData);
  row.id = targetId;

  // product_stock arrives as an absolute remote quantity. Merge in the net
  // effect of ops still pending in remote_outbox so unpushed local sales /
  // movements / purchases are never erased; a pending stock_count stays
  // authoritative because it was counted against live stock.
  if (table === 'product_stock') {
    const merge = pendingStockEffects(db, String(row.product_id ?? ''), String(row.branch_id ?? ''));
    if (merge.absolute !== null) {
      row.quantity = merge.absolute;
    } else if (merge.delta !== 0) {
      row.quantity = gn(row.quantity) + merge.delta;
    }
  }
  const keys = Object.keys(row);
  const existing = db.prepare(`SELECT id FROM "${table}" WHERE id = ?`).get(targetId);
  if (existing) {
    const setKeys = keys.filter((k) => k !== 'id');
    if (setKeys.length) {
      db.prepare(`UPDATE "${table}" SET ${setKeys.map((k) => `"${k}" = ?`).join(', ')} WHERE id = ?`)
        .run(...setKeys.map((k) => row[k]), targetId);
    }
    emitChange(db, table, targetId, 'update', rowToApi(table, db.prepare(`SELECT * FROM "${table}" WHERE id = ?`).get(targetId) as Row), opts.userId ?? null);
  } else {
    db.prepare(`INSERT INTO "${table}" (${keys.map((k) => `"${k}"`).join(',')}) VALUES (${keys.map(() => '?').join(',')})`)
      .run(...keys.map((k) => row[k]));
    emitChange(db, table, targetId, 'insert', rowToApi(table, db.prepare(`SELECT * FROM "${table}" WHERE id = ?`).get(targetId) as Row), opts.userId ?? null);
  }
  return 'applied';
}

function logBridgeError(scope: string, detail: string) {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const fs = require('fs'); const os = require('os'); const path = require('path');
    fs.appendFileSync(path.join(os.tmpdir(), 'sapien-bridge.log'), `${nowSql()} ${scope}: ${detail}\n`);
  } catch { /* diagnostics only */ }
}

export async function pullRemoteChanges(db: Database.Database, userId?: string): Promise<{ applied: number; cursor: number; hasMore: boolean }> {
  const cursor = parseInt(getConfig(db, 'remote_cursor') ?? '0', 10);
  const res = await remoteFetch(db, `/sync/pull?cursor=${cursor}&limit=500&device_id=${encodeURIComponent(ensureDeviceId(db))}`, { method: 'GET' });
  if (res.status === 409) {
    // Cursor expired/pruned server-side: recover via full re-bootstrap rather
    // than silently stranding the device. The pull did NOT complete — flag it
    // so the tick cannot report a false "synced".
    if (activeTick) { activeTick.pullFailed = true; noteTickError('pull: cursor expired — re-bootstrap scheduled'); }
    resetBootstrap(db);
    return { applied: 0, cursor: 0, hasMore: false };
  }
  if (res.network || res.status !== 200 || !res.body?.data) {
    if (res.network) { if (activeTick) activeTick.pullNetworkFail = true; noteTickError('pull: remote unreachable'); }
    else { if (activeTick) activeTick.pullFailed = true; noteTickError(`pull: HTTP ${res.status}`); }
    return { applied: 0, cursor, hasMore: false };
  }
  const data = res.body.data as Row;
  const changes = (data.changes ?? []) as RemoteChange[];
  const nextCursor = Number(data.cursor ?? cursor);
  let applied = 0;

  // Each change gets its own savepoint: a single bad row is preserved as a
  // conflict and skipped, never allowed to stall the whole feed.
  for (const change of changes) {
    try {
      const tx = db.transaction(() => applyRemoteChange(db, change, { direction: 'pull', userId }));
      const outcome = tx();
      if (outcome === 'applied' || outcome === 'deleted') applied++;
    } catch (e) {
      logBridgeError(`change ${change.seq} ${change.table}/${change.id}`, (e as Error).message);
      recordConflict(db, {
        direction: 'pull', stream: 'feed',
        table: String(change.table ?? null), recordId: String(change.id ?? null),
        remoteSeq: change.seq ?? null, payload: change,
        error: (e as Error).message,
      });
    }
  }

  // Cursor advances only after every fetched change was durably handled
  // (applied, skipped-as-conflict, or recorded as failed).
  setConfig(db, 'remote_cursor', String(nextCursor));
  setConfig(db, 'last_pull_at', nowSql());
  return { applied, cursor: nextCursor, hasMore: !!data.has_more };
}

/* ------------------------------------------------------------------ */
/* Bootstrap (initial authorized load) — a mode of the same engine       */
/* ------------------------------------------------------------------ */

interface BootstrapProgress {
  snapshot_cursor: number;
  tables: string[];
  index: number;
  after: Record<string, string>;
}

const BOOTSTRAP_PAGES_PER_TICK = 10;

function getBootstrapProgress(db: Database.Database): BootstrapProgress | null {
  const raw = getConfig(db, 'bootstrap_progress');
  if (!raw) return null;
  try { return JSON.parse(raw) as BootstrapProgress; } catch { return null; }
}

function setBootstrapProgress(db: Database.Database, p: BootstrapProgress | null): void {
  if (p) setConfig(db, 'bootstrap_progress', JSON.stringify(p));
  else setConfig(db, 'bootstrap_progress', '');
}

export function bootstrapState(db: Database.Database): { state: RemoteState['bootstrap']; table: string | null } {
  const state = getConfig(db, 'bootstrap_state') ?? 'done';
  const prog = getBootstrapProgress(db);
  const table = prog ? (prog.tables[prog.index] ?? null) : null;
  return { state: state as RemoteState['bootstrap'], table };
}

/** Request a full re-bootstrap on the next bridge tick (admin action). */
export function resetBootstrap(db: Database.Database): void {
  setConfig(db, 'bootstrap_state', 'pending');
  setBootstrapProgress(db, null);
  setConfig(db, 'remote_cursor', '0');
}

/**
 * Advance the bootstrap by up to BOOTSTRAP_PAGES_PER_TICK pages. Returns
 * true when the snapshot load is complete (caller should then let the pull
 * lane catch up from snapshot_cursor).
 */
export async function bootstrapStep(db: Database.Database, userId?: string): Promise<boolean> {
  let prog = getBootstrapProgress(db);
  if (!prog) {
    const res = await remoteFetch(db, `/sync/bootstrap?device_id=${encodeURIComponent(ensureDeviceId(db))}`, { method: 'GET' });
    if (res.network || res.status !== 200 || !res.body?.data) {
      if (res.network) { if (activeTick) activeTick.pullNetworkFail = true; noteTickError('bootstrap: remote unreachable'); }
      setConfig(db, 'bootstrap_state', 'failed');
      return false;
    }
    const data = res.body.data as Row;
    prog = {
      snapshot_cursor: Number(data.snapshot_cursor ?? 0),
      tables: (data.tables ?? []) as string[],
      index: 0,
      after: {},
    };
    setBootstrapProgress(db, prog);
    setConfig(db, 'bootstrap_state', 'running');
  }

  for (let i = 0; i < BOOTSTRAP_PAGES_PER_TICK; i++) {
    if (prog.index >= prog.tables.length) {
      // Snapshot fully applied: hand off to the incremental pull lane. Any
      // change committed after snapshot_cursor arrives via /sync/pull.
      setConfig(db, 'remote_cursor', String(prog.snapshot_cursor));
      setBootstrapProgress(db, null);
      setConfig(db, 'bootstrap_state', 'done');
      setConfig(db, 'last_pull_at', nowSql());
      return true;
    }

    const table = prog.tables[prog.index];
    const after = prog.after[table] ?? '';
    const res = await remoteFetch(
      db,
      `/sync/bootstrap/${encodeURIComponent(table)}?after=${encodeURIComponent(after)}&limit=500&device_id=${encodeURIComponent(ensureDeviceId(db))}`,
      { method: 'GET' },
    );
    if (res.network || res.status !== 200 || !res.body?.data) {
      if (res.network) { if (activeTick) activeTick.pullNetworkFail = true; noteTickError(`bootstrap ${table}: remote unreachable`); }
      setConfig(db, 'bootstrap_state', 'failed');
      return false;
    }
    const data = res.body.data as Row;
    const rows = (data.rows ?? []) as Row[];

    for (const row of rows) {
      const change: RemoteChange = {
        table,
        action: 'upsert',
        id: String(row.id ?? ''),
        data: row,
      };
      try {
        const tx = db.transaction(() => applyRemoteChange(db, change, { direction: 'bootstrap', stream: table, userId }));
        tx();
      } catch (e) {
        recordConflict(db, {
          direction: 'bootstrap', stream: table,
          table, recordId: String(row.id ?? null),
          payload: row, error: (e as Error).message,
        });
      }
    }

    const nextAfter = String(data.next_after ?? after);
    const done = !!data.done;
    if (done) {
      prog.index++;
      delete prog.after[table];
    } else {
      prog.after[table] = nextAfter;
    }
    setBootstrapProgress(db, prog);

    if (done) continue; // next table in same tick
    return false; // mid-table: resume here next tick
  }
  return false;
}

/* ------------------------------------------------------------------ */
/* Online-only RPC forwarding                                           */
/* ------------------------------------------------------------------ */

export async function pushRemoteRpc(db: Database.Database, fn: string, args: Row): Promise<{ ok: boolean; data?: unknown; error?: string }> {
  if (!isLinked(db)) return { ok: false, error: 'No server linked' };
  const res = await remoteFetch(db, `/rpc/${fn}`, {
    method: 'POST',
    body: JSON.stringify(rewriteForRemote(db, args ?? {})),
  });
  if (res.network || res.status === 0) return { ok: false, error: 'Remote unreachable' };
  if (res.status === 401) return { ok: false, error: 'Remote auth expired' };
  if (res.status >= 200 && res.status < 300 && res.body) {
    return { ok: true, data: res.body.data ?? res.body };
  }
  return { ok: false, error: String(res.body?.message ?? `HTTP ${res.status}`) };
}

/* ------------------------------------------------------------------ */
/* Status                                                               */
/* ------------------------------------------------------------------ */

export function remoteState(db: Database.Database): RemoteState {
  const cfg = getRemoteConfig(db);
  const linked = isLinked(db);
  const lastContact = getConfig(db, 'last_remote_contact') ?? getConfig(db, 'remote_linked_at');
  const pending = (db.prepare(`SELECT COUNT(*) AS c FROM remote_outbox WHERE status = 'pending'`).get() as { c: number }).c;
  const cursor = parseInt(getConfig(db, 'remote_cursor') ?? '0', 10);

  let hoursSince: number | null = null;
  let hoursRemaining: number | null = null;
  let warning: RemoteState['warning'] = 'ok';

  if (lastContact) {
    hoursSince = (Date.now() - new Date(lastContact.replace(' ', 'T') + 'Z').getTime()) / 3600_000;
    hoursRemaining = REMOTE_MAX_OFFLINE_HOURS - hoursSince;
    if (hoursRemaining <= 0) warning = 'expired';
    else if (hoursRemaining <= WARN_HOURS) warning = 'warning';
  } else if (linked) {
    warning = 'never';
  }

  const authExpired = getConfig(db, 'remote_auth_expired') === '1';
  // Reachability is evidence-based, not flag-based: any HTTP response (even an
  // error status) refreshes last_remote_contact via touchContact(), while
  // transport failures stamp last_remote_fail_at. A failure recorded AFTER the
  // last successful contact means the remote is down right now — report
  // unreachable immediately instead of waiting for contact to go stale.
  const contactAgeMinutes = hoursSince === null ? null : hoursSince * 60;
  const lastFailAt = getConfig(db, 'last_remote_fail_at');
  const failAfterContact = !!(lastFailAt && lastContact && lastFailAt > lastContact);
  const contactFresh =
    contactAgeMinutes !== null && contactAgeMinutes <= REMOTE_CONTACT_FRESH_MINUTES;
  const reachable = !authExpired && contactFresh && !failAfterContact;

  const bs = bootstrapState(db);
  const oldestPending = db.prepare(
    `SELECT MIN(created_at) AS oldest FROM remote_outbox WHERE status = 'pending'`,
  ).get() as { oldest: string | null };
  let oldestPendingAgeMinutes: number | null = null;
  if (oldestPending?.oldest) {
    const t = new Date(String(oldestPending.oldest).replace(' ', 'T') + 'Z').getTime();
    if (!Number.isNaN(t)) oldestPendingAgeMinutes = Math.round(((Date.now() - t) / 60_000) * 10) / 10;
  }
  const failedRemoteOps = (db.prepare(`SELECT COUNT(*) AS c FROM remote_outbox WHERE status = 'failed'`).get() as { c: number }).c;

  return {
    linked,
    configured: !!cfg.url,
    reachable,
    authExpired,
    lastContactAt: lastContact,
    hoursSinceContact: hoursSince === null ? null : Math.round(hoursSince * 10) / 10,
    hoursRemaining: hoursRemaining === null ? null : Math.round(hoursRemaining * 10) / 10,
    warning,
    pendingRemoteOps: pending,
    failedRemoteOps,
    oldestPendingAgeMinutes,
    remoteCursor: cursor,
    deviceId: ensureDeviceId(db),
    bootstrap: bs.state,
    bootstrapTable: bs.table,
    lastPushAt: getConfig(db, 'last_push_at'),
    lastPullAt: getConfig(db, 'last_pull_at'),
    phase: getConfig(db, 'bridge_phase') === 'syncing' ? 'syncing' : 'idle',
    lastSyncAt: getConfig(db, 'last_successful_sync_at'),
    lastError: getConfig(db, 'last_bridge_error') || null,
    openConflicts: openConflictCount(db),
  };
}

/** Register this device with the remote once per process (advisory). */
let deviceRegistered = false;
async function maybeRegisterDevice(db: Database.Database): Promise<void> {
  if (deviceRegistered) return;
  deviceRegistered = true;
  try {
    await remoteFetch(db, '/sync/device', {
      method: 'POST',
      body: JSON.stringify({ device_id: ensureDeviceId(db), name: 'Sapien POS Desktop' }),
    });
  } catch { /* advisory only */ }
}

export interface BridgeTickResult {
  /** The remote API answered at least one request during this tick. */
  contacted: boolean;
  /** Push AND pull both completed against a reachable, authenticated API. */
  synced: boolean;
}

/** Periodic bridge tick: bootstrap → drain outbox → pull remote changes. */
export async function bridgeTick(db: Database.Database, userId?: string): Promise<BridgeTickResult> {
  if (activeTick) return { contacted: false, synced: false }; // a tick is already in flight
  const state = remoteState(db);
  if (!state.linked) return { contacted: false, synced: false };
  if (state.warning === 'expired') {
    // Preserve the queue; do not hammer a dead link. Reported as a failed
    // contact so the scheduler backs off instead of polling every minute.
    return { contacted: false, synced: false };
  }
  ensureDeviceId(db);

  const tick: TickStats = { contacted: false, pushNetworkFail: false, pullNetworkFail: false, pullFailed: false, authFailed: false, lastError: null };
  activeTick = tick;
  setConfig(db, 'bridge_phase', 'syncing');
  try {
    await maybeRegisterDevice(db);
    // One-shot replay of inbound conflicts recorded before the latest schema
    // version — rows rejected for since-fixed storage reasons persist on
    // retry; genuinely unresolvable rows stay open. Runs offline-safe (the
    // payloads are stored locally) and is idempotent by primary key.
    const retryFlag = `inbound_conflict_retry_v${SCHEMA_VERSION}`;
    if (getConfig(db, retryFlag) !== '1') {
      try { retryOpenInboundConflicts(db); } catch { /* non-fatal */ }
      setConfig(db, retryFlag, '1');
    }
    // Bootstrap lane: until the initial snapshot completes, incremental pull
    // must not run (the feed cursor is only meaningful after bootstrap sets it).
    const bs = getConfig(db, 'bootstrap_state') ?? 'done';
    if (bs !== 'done') {
      if (bs === 'failed') {
        // Retry bootstrap on the next tick after a backoff-ish pause: leave it
        // pending again so a transient outage doesn't wedge the device.
        setConfig(db, 'bootstrap_state', 'pending');
        setConfig(db, 'last_bridge_error', tick.lastError ?? getConfig(db, 'last_bridge_error') ?? 'bootstrap failed — will retry');
        return { contacted: tick.contacted, synced: false };
      }
      const finished = await bootstrapStep(db, userId);
      if (!finished) {
        if (tick.lastError) setConfig(db, 'last_bridge_error', tick.lastError);
        return { contacted: tick.contacted, synced: false };
      }
    }

    await drainRemoteOutbox(db);
    // Pull in a loop until caught up (bounded).
    for (let i = 0; i < 10; i++) {
      try {
        const out = await pullRemoteChanges(db, userId);
        if (!out.hasMore) break;
      } catch (e) {
        logBridgeError('pull', (e as Error).stack ?? String(e));
        noteTickError(`pull: ${(e as Error).message}`);
        break;
      }
    }

    // "Synced" requires BOTH directions to have completed against an API that
    // answered this tick — a bare contact or a half-finished drain does not
    // advance the last-successful-sync timestamp.
    const synced =
      tick.contacted &&
      !tick.pushNetworkFail &&
      !tick.pullNetworkFail &&
      !tick.pullFailed &&
      !tick.authFailed &&
      getConfig(db, 'remote_auth_expired') !== '1';
    if (synced) {
      setConfig(db, 'last_successful_sync_at', nowSql());
      setConfig(db, 'last_bridge_error', '');
    } else {
      setConfig(db, 'last_bridge_error', tick.lastError ?? (tick.authFailed ? 'remote authentication failed' : 'sync incomplete'));
    }
    return { contacted: tick.contacted, synced };
  } finally {
    activeTick = null;
    setConfig(db, 'bridge_phase', 'idle');
  }
}
