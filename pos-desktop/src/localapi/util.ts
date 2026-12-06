import Database from 'better-sqlite3';
import { randomUUID, createHash } from 'crypto';
import bcrypt from 'bcryptjs';
import { MIGRATIONS, SCHEMA_VERSION } from './schema';

export function uuid(): string {
  return randomUUID();
}

/** 'YYYY-MM-DD HH:MM:SS' UTC — same format Laravel writes to SQLite. */
export function nowSql(): string {
  return new Date().toISOString().slice(0, 19).replace('T', ' ');
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function sha256(s: string): string {
  return createHash('sha256').update(s).digest('hex');
}

export function hashPassword(pw: string): string {
  return bcrypt.hashSync(pw, 10);
}

export function checkPassword(pw: string, hash: string): boolean {
  try {
    return bcrypt.compareSync(pw, hash);
  } catch {
    return false;
  }
}

export function randomToken(): string {
  return randomUUID().replace(/-/g, '') + randomUUID().replace(/-/g, '');
}

export class ApiError extends Error {
  constructor(
    message: string,
    public status = 400,
    public code = 'ERROR',
    public extra: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

export function json(data: unknown) {
  return JSON.stringify(data);
}

export type Row = Record<string, unknown>;

/** Tables that are API-exposed (mirror of Laravel TableRegistry). */
export const TABLES = new Set([
  'branches', 'profiles', 'user_roles', 'product_categories', 'suppliers',
  'products', 'product_stock', 'stock_movements', 'purchase_orders',
  'purchase_order_items', 'purchases', 'purchase_items', 'purchase_payments',
  'customers', 'shifts', 'sales', 'sale_items', 'payments', 'credit_payments',
  'invoices', 'payment_configs', 'stk_requests',
  'vehicles', 'deliveries', 'trips', 'stores', 'transfers', 'transfer_items',
  'expenses', 'expense_categories', 'audit_logs', 'offline_queue',
]);

/** Tables excluded from sync pull (same as Laravel canPull). */
// profiles/user_roles are denied: remote rows reference remote user ids which
// can never satisfy the local users FK (users are device-local, auth is
// independent). Pulling them deadlocks the whole pull transaction.
export const PULL_DENY = new Set(['audit_logs', 'offline_queue', 'users', 'profiles', 'user_roles', 'api_tokens', 'app_config', 'remote_outbox', 'schema_meta', 'sync_operations']);

export interface Db {
  raw: Database.Database;
}

export function openDb(path: string): Database.Database {
  const db = new Database(path);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  db.pragma('synchronous = NORMAL');
  migrate(db);
  return db;
}

export function migrate(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS schema_meta (key TEXT PRIMARY KEY, value TEXT)`);
  const row = db.prepare(`SELECT value FROM schema_meta WHERE key = 'schema_version'`).get() as { value: string } | undefined;
  const current = row ? parseInt(row.value, 10) : 0;
  for (const m of MIGRATIONS) {
    if (m.version <= current) continue;
    const tx = db.transaction(() => {
      for (const stmt of m.sql) db.exec(stmt);
      db.prepare(`INSERT INTO schema_meta (key, value) VALUES ('schema_version', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`)
        .run(String(m.version));
    });
    tx();
  }
}

export function getConfig(db: Database.Database, key: string): string | null {
  const r = db.prepare(`SELECT value FROM app_config WHERE key = ?`).get(key) as { value: string } | undefined;
  return r?.value ?? null;
}

export function setConfig(db: Database.Database, key: string, value: string): void {
  db.prepare(`INSERT INTO app_config (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`).run(key, value);
}

export function deleteConfig(db: Database.Database, key: string): void {
  db.prepare(`DELETE FROM app_config WHERE key = ?`).run(key);
}

/** Column list for a table (cached). */
const colCache = new Map<string, string[]>();
export function columns(db: Database.Database, table: string): string[] {
  let cols = colCache.get(table);
  if (!cols) {
    cols = (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name);
    colCache.set(table, cols);
  }
  return cols;
}
