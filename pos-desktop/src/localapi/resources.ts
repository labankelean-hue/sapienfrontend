import type Database from 'better-sqlite3';
import { ApiError, TABLES, columns, nowSql, uuid, type Row } from './util';
import { COLUMN_TYPES } from './schema';
import { RELATIONS, type Rel } from './relations';

/* ------------------------------------------------------------------ */
/* Select spec (PostgREST style)                                        */
/* ------------------------------------------------------------------ */

export interface EmbedSpec {
  name: string;
  alias: string;
  all: boolean;
  columns: string[];
  embeds: EmbedSpec[];
}

export interface SelectSpec {
  all: boolean;
  columns: string[];
  embeds: EmbedSpec[];
}

function splitTop(s: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = '';
  for (const ch of s) {
    if (ch === '(') depth++;
    else if (ch === ')') depth--;
    if (ch === ',' && depth === 0) {
      out.push(cur);
      cur = '';
    } else cur += ch;
  }
  if (cur.trim()) out.push(cur);
  return out;
}

const EMBED_RE = /^(?:([A-Za-z_][A-Za-z0-9_]*):)?([A-Za-z_][A-Za-z0-9_]*)(?:![A-Za-z_]+)?(?:\((.*)\))?$/;

function parseFragment(s: string): { all: boolean; columns: string[]; embeds: EmbedSpec[] } {
  const res = { all: false, columns: [] as string[], embeds: [] as EmbedSpec[] };
  for (const token of splitTop(s)) {
    const t = token.trim();
    if (!t) continue;
    if (t === '*') { res.all = true; continue; }
    const m = t.match(EMBED_RE);
    if (!m) continue;
    const alias = m[1] || m[2];
    const name = m[2];
    if (m[3] !== undefined && m[3].trim() !== '') {
      const inner = parseFragment(m[3]);
      res.embeds.push({ name, alias, all: inner.all, columns: inner.columns, embeds: inner.embeds });
    } else {
      res.columns.push(name);
    }
  }
  return res;
}

export function parseSelect(select: string | null | undefined): SelectSpec {
  return parseFragment(select ?? '*');
}

/* ------------------------------------------------------------------ */
/* Value normalization / casting                                        */
/* ------------------------------------------------------------------ */

const BOOL_COLS = new Set(['is_active', 'recurring']);
const JSON_COLS = new Set(['device_info', 'old_value', 'new_value', 'attachments', 'recurrence', 'payload', 'bank_details']);
const TS_BOTH = new Set(['users', 'profiles', 'product_categories', 'suppliers', 'products', 'purchase_orders', 'customers', 'shifts', 'stores', 'transfers', 'vehicles', 'deliveries', 'trips', 'offline_queue', 'payment_configs', 'stk_requests']);
const TS_CREATED = new Set(['user_roles', 'branches', 'stock_movements', 'purchase_order_items', 'purchases', 'purchase_payments', 'sales', 'sale_items', 'payments', 'credit_payments', 'invoices', 'expenses', 'audit_logs']);
const TS_UPDATED_ONLY = new Set(['product_stock']);

export function isTsBoth(t: string) { return TS_BOTH.has(t); }
export function isTsCreated(t: string) { return TS_CREATED.has(t); }
export function isTsUpdatedOnly(t: string) { return TS_UPDATED_ONLY.has(t); }

function normDateTime(raw: string, type: string): string | null {
  const m = raw.match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}(:\d{2}(\.\d+)?)?)?/);
  if (!m) return null;
  if (type === 'date') return m[1];
  const time = (m[2] ?? '00:00:00').padEnd(8, ':00').slice(0, 8);
  return `${m[1]} ${time}`;
}

function toDbValue(table: string, col: string, value: unknown): unknown {
  if (value === undefined) return undefined;
  if (value === null) return null;
  const t = COLUMN_TYPES[table]?.[col];
  if ((t === 'datetime' || t === 'date') && typeof value === 'string') {
    const n = normDateTime(value, t);
    if (n) return n;
  }
  if (BOOL_COLS.has(col) && (value === true || value === false || value === 1 || value === 0 || value === 'true' || value === 'false')) {
    return value === true || value === 1 || value === 'true' ? 1 : 0;
  }
  if (JSON_COLS.has(col)) {
    if (typeof value === 'string') return value;
    return JSON.stringify(value ?? null);
  }
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (typeof value === 'object') return JSON.stringify(value);
  return value;
}

function fromDbValue(table: string, col: string, value: unknown): unknown {
  if (value === null || value === undefined) return value;
  if (BOOL_COLS.has(col)) return value === 1 || value === true || value === '1' || value === 'true';
  if (JSON_COLS.has(col)) {
    if (typeof value !== 'string') return value;
    try { return JSON.parse(value); } catch { return value; }
  }
  const t = COLUMN_TYPES[table]?.[col];
  if (t === 'datetime' && typeof value === 'string' && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(value)) {
    return value.replace(' ', 'T') + 'Z';
  }
  return value;
}

export function rowToApi(table: string, row: Row): Row {
  const out: Row = {};
  for (const [k, v] of Object.entries(row)) {
    if (k.startsWith('__')) continue;
    out[k] = fromDbValue(table, k, v);
  }
  return out;
}

function stampWrite(table: string, data: Row, isInsert: boolean): Row {
  const now = nowSql();
  const out = { ...data };
  if (TS_BOTH.has(table) || TS_CREATED.has(table)) {
    if (isInsert && !out.created_at) out.created_at = now;
    if (TS_BOTH.has(table)) out.updated_at = now;
  } else if (TS_UPDATED_ONLY.has(table)) {
    out.updated_at = now;
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Sync change emission + audit                                         */
/* ------------------------------------------------------------------ */

export function emitChange(db: Database.Database, table: string, id: string, action: 'insert' | 'update' | 'delete', data: Row | null, userId?: string | null) {
  db.prepare(`INSERT INTO sync_changes (table_name, record_id, action, data, user_id, changed_at) VALUES (?,?,?,?,?,?)`)
    .run(table, String(id), action, data ? JSON.stringify(data) : null, userId ?? null, nowSql());
}

export function emitForRow(db: Database.Database, table: string, row: Row | null, action: 'insert' | 'update' | 'delete', userId?: string | null) {
  if (!row || row.id === undefined || row.id === null) return;
  emitChange(db, table, String(row.id), action, action === 'delete' ? null : rowToApi(table, row), userId);
}

export function audit(db: Database.Database, table: string, id: string, action: string, userId: string | null, before: Row | null, after: Row | null, reference?: string | null) {
  db.prepare(`INSERT INTO audit_logs (id, source_table, source_id, action, performed_by, old_value, new_value, reference_no, created_at) VALUES (?,?,?,?,?,?,?,?,?)`)
    .run(uuid(), table, id ?? null, action, userId, before ? JSON.stringify(before) : null, after ? JSON.stringify(after) : null, reference ?? null, nowSql());
}

/* ------------------------------------------------------------------ */
/* Query building                                                       */
/* ------------------------------------------------------------------ */

const OPS: Record<string, string> = { eq: '=', neq: '!=', gt: '>', gte: '>=', lt: '<', lte: '<=' };

interface Where { sql: string; params: unknown[] }

function normFilter(table: string, col: string, raw: string): unknown {
  if (raw === 'null') return null;
  if (raw === 'true') return 1;
  if (raw === 'false') return 0;
  const t = COLUMN_TYPES[table]?.[col];
  if ((t === 'datetime' || t === 'date') && /^\d{4}-\d{2}-\d{2}T/.test(raw)) {
    return normDateTime(raw, t) ?? raw;
  }
  return raw;
}

export function buildWhere(db: Database.Database, table: string, params: URLSearchParams): Where {
  const cols = new Set(columns(db, table));
  const where: string[] = [];
  const args: unknown[] = [];

  for (const [key, value] of params.entries()) {
    const m = key.match(/^(eq|neq|gt|gte|lt|lte|in|is|ilike|like)\[([A-Za-z0-9_]+)\]$/);
    if (!m) continue;
    const [, op, col] = m;
    if (!cols.has(col)) throw new ApiError(`Unknown column [${col}] for ${table}`, 422, 'VALIDATION_ERROR');

    if (op === 'in') {
      const list = value.split(',').map((v) => normFilter(table, col, v));
      where.push(`${col} IN (${list.map(() => '?').join(',')})`);
      args.push(...list);
    } else if (op === 'is') {
      if (value === 'null') where.push(`${col} IS NULL`);
      else { where.push(`${col} = ?`); args.push(normFilter(table, col, value)); }
    } else if (op === 'ilike') {
      where.push(`LOWER(CAST(${col} AS TEXT)) LIKE ?`);
      args.push(value.replace(/\*/g, '%').toLowerCase());
    } else if (op === 'like') {
      where.push(`${col} LIKE ?`);
      args.push(value.replace(/\*/g, '%'));
    } else {
      where.push(`${col} ${OPS[op]} ?`);
      args.push(normFilter(table, col, value));
    }
  }
  return { sql: where.length ? `WHERE ${where.join(' AND ')}` : '', params: args };
}

function buildOrder(db: Database.Database, table: string, orderParam: string | null): string {
  if (!orderParam) return '';
  const cols = new Set(columns(db, table));
  const parts: string[] = [];
  for (const clause of orderParam.split(',')) {
    const [col, dir] = clause.trim().split('.');
    if (!col || !cols.has(col)) continue;
    parts.push(`${col} ${dir === 'desc' ? 'DESC' : 'ASC'}`);
  }
  return parts.length ? `ORDER BY ${parts.join(', ')}` : '';
}

/* ------------------------------------------------------------------ */
/* Authorization (port of Authorizer)                                   */
/* ------------------------------------------------------------------ */

const ADMINS = ['admin', 'super_admin'];
const MANAGERS = ['manager', 'admin', 'super_admin'];
const STAFF = ['cashier', 'manager', 'admin', 'super_admin'];

export interface Ctx {
  db: Database.Database;
  user: { id: string; roles: string[] };
}

function has(ctx: Ctx, list: string[]) { return (ctx.user.roles ?? []).some((r) => list.includes(r)); }

export function authorize(ctx: Ctx, table: string, action: 'insert' | 'update' | 'delete', row: Row | null, payload: Row) {
  const deny = (msg = 'Forbidden') => { throw new ApiError(msg, 403, 'FORBIDDEN'); };
  const uid = ctx.user.id;
  const r = ctx.user.roles ?? [];

  switch (table) {
    case 'branches':
      if (!has(ctx, ADMINS)) deny('Forbidden: admin only');
      break;
    case 'profiles': {
      if (action === 'delete') { if (!has(ctx, ADMINS)) deny('Forbidden: admin only'); break; }
      const targetId = row?.id ?? payload.id;
      if (!has(ctx, ADMINS) && targetId !== uid) deny();
      break;
    }
    case 'user_roles':
      if (!has(ctx, ADMINS)) deny('Forbidden: admin only');
      break;
    case 'customers':
      if (action === 'insert' && !has(ctx, STAFF)) deny();
      if (action === 'update' && !has(ctx, MANAGERS)) deny();
      if (action === 'delete' && !has(ctx, ADMINS)) deny();
      break;
    // Canonical inventory: balances and the movement ledger may only be
    // mutated by the stock services (sales, purchases, transfers, adjustments,
    // counts, sync ops). Generic resource writes are denied for every role.
    case 'product_stock': case 'stock_movements':
      deny('Stock is managed by stock workflows only');
      break;
    // Invoices are issued exclusively by the credit-sale engine inside the
    // sale transaction — generic CRUD can never create, edit or delete them.
    case 'invoices':
      deny('Invoices are managed by the credit-sale workflow only');
      break;
    case 'product_categories': case 'products': case 'suppliers':
    case 'purchase_orders': case 'purchase_order_items':
    case 'purchases': case 'purchase_items': case 'purchase_payments':
    case 'vehicles': case 'stores': case 'transfers': case 'transfer_items':
    case 'expenses': case 'expense_categories':
      if (!has(ctx, MANAGERS)) deny();
      break;
    // Payment method configuration is admin/manager controlled; STK request
    // rows are written exclusively by the payment engine, never generic CRUD.
    case 'payment_configs':
      if (!has(ctx, MANAGERS)) deny();
      break;
    case 'stk_requests':
      deny('STK requests are managed by the payment engine only');
      break;
    // Sale documents, tenders and credit allocations are created exclusively
    // by the sale/credit services inside their transactions (mirrors the
    // server Authorizer) — generic CRUD can never bypass the invoice engine.
    case 'sales': case 'sale_items': case 'payments': case 'credit_payments':
      deny('Sales are managed by the sale and credit workflows only');
      break;
    case 'shifts':
      if (action === 'insert') {
        const cashier = payload.cashier_id ?? null;
        if (!has(ctx, MANAGERS) && cashier !== uid) deny();
      } else {
        if (!has(ctx, MANAGERS) && row?.cashier_id !== uid) deny();
      }
      break;
    case 'deliveries': {
      if (row?.driver_id === uid) break;
      if (!(has(ctx, MANAGERS) || r.includes('distributor'))) deny();
      break;
    }
    case 'trips':
      if (action === 'insert') {
        if (!has(ctx, MANAGERS) && payload.driver_id !== uid) deny();
      } else if (!has(ctx, MANAGERS) && row?.driver_id !== uid) deny();
      break;
    case 'offline_queue': {
      if (!has(ctx, ADMINS)) {
        const owner = row?.user_id ?? payload.user_id;
        if (owner !== uid) deny();
      }
      break;
    }
    case 'audit_logs':
      deny('Audit logs are system managed');
      break;
    default:
      if (!has(ctx, MANAGERS)) deny();
  }
}

export function canReadTable(ctx: Ctx, table: string): boolean {
  const r = ctx.user.roles ?? [];
  if (r.some((x) => MANAGERS.includes(x))) return true;
  const isCashier = r.includes('cashier');
  const isDistributor = r.includes('distributor');
  const isDriver = r.includes('driver');
  switch (table) {
    case 'products': case 'product_categories': case 'product_stock':
    case 'customers': case 'branches':
      return isCashier || isDistributor;
    case 'sales': case 'shifts': case 'invoices':
      return isCashier;
    case 'deliveries': case 'trips': case 'vehicles':
      return isDistributor || isDriver;
    case 'payment_configs':
      return isCashier || isDistributor;
    case 'stk_requests':
      return isCashier;
    case 'profiles': case 'user_roles': case 'offline_queue':
      return true;
    default:
      return false;
  }
}

/**
 * Row-level rule for the local /sync/pull feed — mirrors Laravel
 * SyncService::canPull(). Returns false when the change must not be sent.
 */
export function canPullRow(ctx: Ctx, table: string, recordId: unknown, data: Row | null): boolean {
  if (!TABLES.has(table)) return false;
  if (table === 'audit_logs' || table === 'offline_queue') return false;
  if (!canReadTable(ctx, table)) return false;

  const r = ctx.user.roles ?? [];
  const privileged = r.some((x) => MANAGERS.includes(x));
  const isDistributor = r.includes('distributor');
  const uid = ctx.user.id;

  switch (table) {
    case 'profiles':
      return privileged || isDistributor || String(recordId) === uid;
    case 'user_roles':
      return privileged || isDistributor || String(data?.user_id ?? '') === uid;
    case 'shifts':
    case 'sales':
    case 'invoices':
      return privileged || String(data?.cashier_id ?? '') === uid;
    case 'deliveries':
    case 'trips':
      return privileged || isDistributor || String(data?.driver_id ?? '') === uid;
    default:
      return true;
  }
}

export function scopedWhere(ctx: Ctx, table: string, where: Where): Where {
  const r = ctx.user.roles ?? [];
  const privileged = r.some((x) => MANAGERS.includes(x));
  const extra: string[] = [];
  const args: unknown[] = [];
  if (table === 'profiles' && !privileged && !r.includes('distributor')) {
    extra.push('id = ?'); args.push(ctx.user.id);
  }
  if (table === 'user_roles') {
    if (!(privileged || r.includes('distributor'))) { extra.push('user_id = ?'); args.push(ctx.user.id); }
  }
  if (table === 'offline_queue' && !r.some((x) => ADMINS.includes(x))) {
    extra.push('user_id = ?'); args.push(ctx.user.id);
  }
  if (!privileged && r.includes('cashier') && (table === 'sales' || table === 'shifts' || table === 'invoices')) {
    extra.push('cashier_id = ?'); args.push(ctx.user.id);
  }
  if (!privileged && r.includes('driver') && !r.includes('distributor')
      && (table === 'deliveries' || table === 'trips')) {
    extra.push('driver_id = ?'); args.push(ctx.user.id);
  }
  if (!extra.length) return where;
  const inner = where.sql ? where.sql.replace(/^WHERE /, '') : '';
  const combined = [inner, ...extra].filter(Boolean).join(' AND ');
  return { sql: `WHERE ${combined}`, params: [...where.params, ...args] };
}

/* ------------------------------------------------------------------ */
/* Embeds — attach raw related rows, then project recursively           */
/* ------------------------------------------------------------------ */

const EMBED_DEPTH_MAX = 4;

function findRel(table: string, embed: EmbedSpec): Rel | null {
  const rels = RELATIONS[table] ?? {};
  return rels[embed.name] ?? rels[embed.alias] ?? Object.values(rels).find((r) => r.table === embed.name) ?? null;
}

/** Attach related RAW rows under embed.alias on each parent raw row (recursive). */
function attachEmbeds(db: Database.Database, table: string, rows: Row[], embeds: EmbedSpec[], depth: number) {
  if (!embeds.length || depth > EMBED_DEPTH_MAX || !rows.length) return;
  for (const embed of embeds) {
    const rel = findRel(table, embed);
    if (!rel) throw new ApiError(`Unknown relation [${embed.name}] for ${table}`, 422, 'VALIDATION_ERROR');

    if (rel.kind === 'one') {
      const keys = [...new Set(rows.map((r) => r[rel.localKey]).filter((v) => v !== null && v !== undefined).map(String))];
      const related = keys.length
        ? (db.prepare(`SELECT * FROM "${rel.table}" WHERE "${rel.foreignKey}" IN (${keys.map(() => '?').join(',')})`).all(...keys) as Row[])
        : [];
      const byKey = new Map(related.map((r) => [String(r[rel.foreignKey]), r]));
      for (const row of rows) {
        const relRow = byKey.get(String(row[rel.localKey] ?? '')) ?? null;
        if (relRow) attachEmbeds(db, rel.table, [relRow], embed.embeds, depth + 1);
        row[embed.alias] = relRow;
      }
    } else {
      const ids = [...new Set(rows.map((r) => r[rel.localKey]).filter((v) => v !== null && v !== undefined).map(String))];
      const children = ids.length
        ? (db.prepare(`SELECT * FROM "${rel.table}" WHERE "${rel.foreignKey}" IN (${ids.map(() => '?').join(',')})`).all(...ids) as Row[])
        : [];
      const byFk = new Map<string, Row[]>();
      for (const c of children) {
        const k = String(c[rel.foreignKey]);
        const arr = byFk.get(k) ?? [];
        arr.push(c);
        byFk.set(k, arr);
      }
      for (const row of rows) {
        const list = byFk.get(String(row[rel.localKey] ?? '')) ?? [];
        if (list.length) attachEmbeds(db, rel.table, list, embed.embeds, depth + 1);
        row[embed.alias] = list;
      }
    }
  }
}

/** Project a raw row (with attached raw embeds) into API shape per spec. */
function projectEmbed(table: string, raw: Row, embed: EmbedSpec): Row {
  const api = rowToApi(table, raw);
  const out: Row = {};
  if (embed.all) {
    for (const [k, v] of Object.entries(api)) {
      if (k in (RELATIONS[table] ?? {}) || embed.embeds.some((e) => e.alias === k)) continue;
      out[k] = v;
    }
    // 'all' still includes plain columns; embed aliases appended below
    for (const [k, v] of Object.entries(api)) {
      if (!(k in (RELATIONS[table] ?? {})) && !embed.embeds.some((e) => e.alias === k)) continue;
      if (embed.embeds.some((e) => e.alias === k)) continue;
      out[k] = v;
    }
  } else {
    for (const c of embed.columns) if (c in api) out[c] = api[c];
  }
  for (const ne of embed.embeds) {
    const rel = findRel(table, ne);
    const relTable = rel?.table ?? ne.name;
    const v = raw[ne.alias];
    if (v === undefined) continue;
    if (Array.isArray(v)) out[ne.alias] = v.map((item) => projectEmbed(relTable, item as Row, ne));
    else if (v === null) out[ne.alias] = null;
    else out[ne.alias] = projectEmbed(relTable, v as Row, ne);
  }
  return out;
}

function projectTop(table: string, raw: Row, spec: SelectSpec): Row {
  const api = rowToApi(table, raw);
  const out: Row = {};
  if (spec.all) {
    for (const [k, v] of Object.entries(api)) {
      if (spec.embeds.some((e) => e.alias === k)) continue;
      out[k] = v;
    }
  } else {
    for (const c of spec.columns) if (c in api) out[c] = api[c];
  }
  for (const embed of spec.embeds) {
    const rel = findRel(table, embed);
    const relTable = rel?.table ?? embed.name;
    const v = raw[embed.alias];
    if (v === undefined) continue;
    if (Array.isArray(v)) out[embed.alias] = v.map((item) => projectEmbed(relTable, item as Row, embed));
    else if (v === null) out[embed.alias] = null;
    else out[embed.alias] = projectEmbed(relTable, v as Row, embed);
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Public handlers                                                      */
/* ------------------------------------------------------------------ */

export function listResources(ctx: Ctx, table: string, params: URLSearchParams): Row[] {
  if (!TABLES.has(table)) throw new ApiError(`Unknown resource [${table}]`, 404, 'NOT_FOUND');
  if (!canReadTable(ctx, table)) throw new ApiError('Forbidden', 403, 'FORBIDDEN');
  const { db } = ctx;

  const where = scopedWhere(ctx, table, buildWhere(db, table, params));
  const order = buildOrder(db, table, params.get('order'));
  const limit = Math.min(parseInt(params.get('limit') ?? '1000', 10) || 1000, 5000);
  const offset = Math.max(parseInt(params.get('offset') ?? '0', 10) || 0, 0);

  const rows = db.prepare(`SELECT * FROM "${table}" ${where.sql} ${order} LIMIT ? OFFSET ?`).all(...where.params, limit, offset) as Row[];

  const spec = parseSelect(params.get('select'));
  if (spec.embeds.length) attachEmbeds(db, table, rows, spec.embeds, 0);
  return rows.map((r) => projectTop(table, r, spec));
}

function cleanPayload(db: Database.Database, table: string, payload: Row): Row {
  const cols = new Set(columns(db, table));
  const blocked = new Set(['id', 'created_at', 'updated_at']);
  const allowed = [...cols].filter((c) => !blocked.has(c));
  const allowedSet = new Set(allowed);
  const unknown = Object.keys(payload).filter((k) => !allowedSet.has(k));
  if (unknown.length) {
    throw new ApiError(`Unknown column(s) for ${table}: ${unknown.join(', ')}`, 422, 'VALIDATION_ERROR');
  }
  const out: Row = {};
  for (const k of allowed) if (k in payload) out[k] = payload[k];
  return out;
}

export function insertResources(ctx: Ctx, table: string, body: unknown, hasSelect: boolean): { rows: Row[] | null; ids: string[] } {
  if (!TABLES.has(table)) throw new ApiError(`Unknown resource [${table}]`, 404, 'NOT_FOUND');
  const { db, user } = ctx;
  const payload = Array.isArray(body) ? body : [body];
  if (!payload.length || typeof payload[0] !== 'object' || payload[0] === null || Array.isArray(payload[0])) {
    throw new ApiError('Request body must be an object or array of objects', 422, 'VALIDATION_ERROR');
  }
  const created: Row[] = [];

  const tx = db.transaction(() => {
    for (const raw of payload as Row[]) {
      authorize(ctx, table, 'insert', null, raw);
      const data = stampWrite(table, cleanPayload(db, table, raw), true);
      // Preserve a client-supplied UUID so offline-created rows keep stable ids;
      // fall back to a fresh id otherwise.
      const clientId = typeof raw.id === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(raw.id)
        ? raw.id
        : null;
      const id = clientId ?? uuid();
      if (clientId && db.prepare(`SELECT 1 FROM "${table}" WHERE id = ?`).get(id)) {
        throw new ApiError('Duplicate id', 409, 'DUPLICATE');
      }
      data.id = id;
      const colList = Object.keys(data);
      db.prepare(`INSERT INTO "${table}" (${colList.map((c) => `"${c}"`).join(',')}) VALUES (${colList.map(() => '?').join(',')})`)
        .run(...colList.map((c) => toDbValue(table, c, data[c])));
      const saved = db.prepare(`SELECT * FROM "${table}" WHERE id = ?`).get(id) as Row;
      emitForRow(db, table, saved, 'insert', user.id);
      audit(db, table, id, 'INSERT', user.id, null, rowToApi(table, saved));
      created.push(saved);
    }
  });
  tx();
  return { rows: hasSelect ? created.map((r) => rowToApi(table, r)) : null, ids: created.map((r) => String(r.id)) };
}

export function updateResources(ctx: Ctx, table: string, params: URLSearchParams, body: unknown, hasSelect: boolean): Row[] | null {
  if (!TABLES.has(table)) throw new ApiError(`Unknown resource [${table}]`, 404, 'NOT_FOUND');
  const { db, user } = ctx;
  const where = scopedWhere(ctx, table, buildWhere(db, table, params));
  const order = buildOrder(db, table, params.get('order'));
  const targets = db.prepare(`SELECT * FROM "${table}" ${where.sql} ${order}`).all(...where.params) as Row[];
  if (!targets.length) return hasSelect ? [] : null;

  const payload = cleanPayload(db, table, body as Row);
  const updated = new Map<string, Row>();

  const tx = db.transaction(() => {
    for (const row of targets) {
      authorize(ctx, table, 'update', rowToApi(table, row), payload);
    }
    for (const row of targets) {
      const before = rowToApi(table, row);
      const data = stampWrite(table, payload, false);
      const keys = Object.keys(data);
      if (keys.length) {
        db.prepare(`UPDATE "${table}" SET ${keys.map((c) => `"${c}" = ?`).join(', ')} WHERE id = ?`)
          .run(...keys.map((c) => toDbValue(table, c, data[c])), row.id);
      }
      const saved = db.prepare(`SELECT * FROM "${table}" WHERE id = ?`).get(row.id) as Row;
      updated.set(String(row.id), saved);
      emitForRow(db, table, saved, 'update', user.id);
      audit(db, table, String(row.id), 'UPDATE', user.id, before, rowToApi(table, saved));
    }
  });
  tx();

  if (!hasSelect) return null;
  return targets.map((r) => rowToApi(table, updated.get(String(r.id)) ?? r));
}

export function deleteResources(ctx: Ctx, table: string, params: URLSearchParams): null {
  if (!TABLES.has(table)) throw new ApiError(`Unknown resource [${table}]`, 404, 'NOT_FOUND');
  const { db, user } = ctx;
  const where = scopedWhere(ctx, table, buildWhere(db, table, params));
  const order = buildOrder(db, table, params.get('order'));
  const targets = db.prepare(`SELECT * FROM "${table}" ${where.sql} ${order}`).all(...where.params) as Row[];

  const tx = db.transaction(() => {
    for (const row of targets) {
      authorize(ctx, table, 'delete', rowToApi(table, row), {});
      const before = rowToApi(table, row);
      db.prepare(`DELETE FROM "${table}" WHERE id = ?`).run(row.id);
      emitChange(db, table, String(row.id), 'delete', null, user.id);
      audit(db, table, String(row.id), 'DELETE', user.id, before, null);
    }
  });
  tx();
  return null;
}
