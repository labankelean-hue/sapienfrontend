import http, { type IncomingMessage, type ServerResponse } from 'http';
import type Database from 'better-sqlite3';
import { ApiError, TABLES, getConfig, nowSql, uuid, type Row } from './util';
import { login, logout, me, refresh, resolveUser, setupAdmin, userCount, type AuthUser } from './auth';
import { canPullRow, deleteResources, insertResources, listResources, updateResources, type Ctx } from './resources';
import { creditRecord, offlineEnqueue, staffCreate, stockAdjustForStore, stockApply, stockTransferStores } from './services';
import { applyLocalOpWithRemote, bridgeTick, enqueueRemote, isLinked, listConflicts, pushOperations, pushRemoteRpc, remoteState, resetBootstrap, resolveConflicts } from './bridge';
import {
  enqueueSalePrints, enqueueTestPrint, listJobs, listPrinterConfigs,
  requeueJob, savePrinterConfig,
} from './print';

const MAX_BODY = 25 * 1024 * 1024;

export interface OsPrinter {
  name: string;
  displayName?: string;
  status?: number;
  isDefault?: boolean;
  options?: Record<string, unknown>;
}

interface ServerDeps {
  db: Database.Database;
  staticDir?: string;
  onQueueChanged?: () => void;
  /** Electron-side OS printer discovery; absent in plain-node tests. */
  listPrinters?: () => Promise<OsPrinter[]>;
  /** Nudge the Electron print dispatcher after jobs change. */
  onPrintJobsChanged?: () => void;
}

function send(res: ServerResponse, status: number, body: unknown) {
  const text = JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(text) });
  res.end(text);
}

function sendError(res: ServerResponse, err: unknown) {
  if (err instanceof ApiError) {
    send(res, err.status, { message: err.message, code: err.code, ...err.extra });
    return;
  }
  const e = err as Error;
  send(res, 500, { message: e?.message ?? 'Internal error', code: 'SERVER_ERROR' });
}

async function readBody(req: IncomingMessage): Promise<Row | Row[] | null> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY) throw new ApiError('Payload too large', 413, 'PAYLOAD_TOO_LARGE');
    chunks.push(chunk as Buffer);
  }
  if (!chunks.length) return null;
  const text = Buffer.concat(chunks).toString('utf8');
  if (!text) return null;
  try {
    return JSON.parse(text) as Row | Row[];
  } catch {
    throw new ApiError('Invalid JSON body', 400, 'INVALID_JSON');
  }
}

function parseUrl(req: IncomingMessage): URL {
  return new URL(req.url ?? '/', 'http://127.0.0.1');
}

export function createApiServer(deps: ServerDeps) {
  const { db } = deps;

  const ctxFor = (user: AuthUser): Ctx => ({ db, user: { id: user.id, roles: user.roles } });

  const server = http.createServer(async (req, res) => {
    try {
      const url = parseUrl(req);
      const path = url.pathname;
      const method = req.method ?? 'GET';

      // Health probe used by the renderer's sync engine.
      if (path === '/up' || path === '/api/v1/up') {
        send(res, 200, { data: { ok: true, time: nowSql() } });
        return;
      }

      // First-run setup status (unauthenticated).
      if (path === '/api/v1/setup/status' && method === 'GET') {
        send(res, 200, { data: { needs_setup: userCount(db) === 0 } });
        return;
      }

      // First-run admin creation (only while zero users exist).
      if (path === '/api/v1/setup/admin' && method === 'POST') {
        const body = (await readBody(req)) as Row;
        setupAdmin(db, res, body ?? {});
        return;
      }

      // Auth endpoints
      if (path === '/api/v1/auth/login' && method === 'POST') {
        const body = (await readBody(req)) as Row;
        login(db, res, body ?? {});
        return;
      }

      // Everything below requires auth.
      const user = resolveUser(db, req);
      if (!user) {
        send(res, 401, { message: 'Unauthenticated.', code: 'UNAUTHENTICATED' });
        return;
      }
      const ctx = ctxFor(user);

      if (path === '/api/v1/auth/me' && method === 'GET') { me(db, res, db.prepare(`SELECT * FROM users WHERE id = ?`).get(user.id) as Row); return; }
      if (path === '/api/v1/auth/refresh' && method === 'POST') { refresh(db, res, req, db.prepare(`SELECT * FROM users WHERE id = ?`).get(user.id) as Row); return; }
      if (path === '/api/v1/auth/logout' && method === 'POST') { logout(db, res, req); return; }

      // Remote link status + control (desktop only)
      if (path === '/api/v1/desktop/remote-state' && method === 'GET') {
        send(res, 200, { data: remoteState(db) });
        return;
      }
      if (path === '/api/v1/desktop/link' && method === 'POST') {
        const body = (await readBody(req)) as Row;
        const { linkServer } = await import('./bridge');
        linkServer(db, String(body.url ?? ''), String(body.email ?? ''), String(body.password ?? ''));
        // Remember which local user owns this link for inbound id rewriting.
        const { setConfig } = await import('./util');
        setConfig(db, 'local_link_user_id', user.id);
        send(res, 200, { data: remoteState(db) });
        return;
      }
      if (path === '/api/v1/desktop/unlink' && method === 'POST') {
        const { unlinkServer } = await import('./bridge');
        unlinkServer(db);
        send(res, 200, { data: remoteState(db) });
        return;
      }
      if (path === '/api/v1/desktop/sync-now' && method === 'POST') {
        void bridgeTick(db, user.id).catch(() => undefined);
        send(res, 202, { data: { queued: true } });
        return;
      }
      if (path === '/api/v1/desktop/bootstrap' && method === 'POST') {
        const { resetBootstrap } = await import('./bridge');
        resetBootstrap(db);
        void bridgeTick(db, user.id).catch(() => undefined);
        send(res, 202, { data: { queued: true } });
        return;
      }
      if (path === '/api/v1/sync/conflicts' && method === 'GET') {
        send(res, 200, { data: listConflicts(db) });
        return;
      }
      if (path === '/api/v1/sync/conflicts/resolve' && method === 'POST') {
        const body = (await readBody(req)) as Row;
        const ids = Array.isArray(body?.ids) ? (body.ids as unknown[]).map(Number).filter((n) => Number.isInteger(n)) : [];
        send(res, 200, { data: { resolved: resolveConflicts(db, ids) } });
        return;
      }

      /* -------- printing engine (terminal-local, never synced) -------- */
      if (path === '/api/v1/desktop/printers' && method === 'GET') {
        const printers = deps.listPrinters ? await deps.listPrinters() : [];
        send(res, 200, { data: printers });
        return;
      }
      if (path === '/api/v1/desktop/print-config' && method === 'GET') {
        send(res, 200, { data: listPrinterConfigs(db) });
        return;
      }
      if (path === '/api/v1/desktop/print-config' && method === 'PUT') {
        if (!user.roles.some((r) => ['admin', 'super_admin', 'manager'].includes(r))) {
          send(res, 403, { message: 'Forbidden: manager only', code: 'FORBIDDEN' });
          return;
        }
        const body = (await readBody(req)) as Row;
        const cfg = savePrinterConfig(db, String(body.role ?? ''), {
          printer_name: body.printer_name == null ? null : String(body.printer_name),
          paper_size: body.paper_size == null ? null : String(body.paper_size),
          copies: body.copies == null ? undefined : Number(body.copies),
          silent: body.silent == null ? undefined : Boolean(body.silent),
        });
        deps.onPrintJobsChanged?.();
        send(res, 200, { data: cfg });
        return;
      }
      const printJobMatch = path.match(/^\/api\/v1\/desktop\/print-jobs(?:\/([0-9a-f-]+)\/(reprint|retry))?$/);
      if (printJobMatch) {
        const jobId = printJobMatch[1];
        const action = printJobMatch[2];
        if (!jobId && method === 'GET') {
          send(res, 200, { data: listJobs(db) });
          return;
        }
        if (!jobId && method === 'POST') {
          const body = (await readBody(req)) as Row;
          const saleId = String(body?.sale_id ?? '');
          let jobs;
          if (body?.reprint === true) {
            // Manual reprint: requeue the canonical jobs (same documents and
            // numbers — never new financial records). Missing docs enqueue.
            const { enqueueSalePrints: enq, requeueJob: rq } = await import('./print');
            jobs = enq(db, saleId).map((j) => (j.status === 'printed' || j.status === 'failed' ? rq(db, j.id) : j));
          } else {
            jobs = enqueueSalePrints(db, saleId);
          }
          deps.onPrintJobsChanged?.();
          send(res, 201, { data: jobs });
          return;
        }
        if (jobId && (action === 'reprint' || action === 'retry') && method === 'POST') {
          const job = requeueJob(db, jobId);
          deps.onPrintJobsChanged?.();
          send(res, 200, { data: job });
          return;
        }
      }
      if (path === '/api/v1/desktop/print/test' && method === 'POST') {
        if (!user.roles.some((r) => ['admin', 'super_admin', 'manager'].includes(r))) {
          send(res, 403, { message: 'Forbidden: manager only', code: 'FORBIDDEN' });
          return;
        }
        const body = (await readBody(req)) as Row;
        const dt = body?.doc_type === 'test_invoice' ? 'test_invoice' : 'test_receipt';
        const job = enqueueTestPrint(db, dt as 'test_receipt' | 'test_invoice');
        deps.onPrintJobsChanged?.();
        send(res, 201, { data: job });
        return;
      }

      // Staff creation
      if (path === '/api/v1/staff' && method === 'POST') {
        const body = (await readBody(req)) as Row;
        const result = staffCreate(db, { id: user.id, roles: user.roles }, body ?? {});
        send(res, 201, { data: result });
        return;
      }

      // Sync endpoints
      if (path === '/api/v1/sync/state' && method === 'GET') {
        const maxSeq = (db.prepare(`SELECT MAX(seq) AS m FROM sync_changes`).get() as { m: number | null }).m ?? 0;
        send(res, 200, { data: { user_id: user.id, cursor: maxSeq, server_time: new Date().toISOString() } });
        return;
      }
      if (path === '/api/v1/sync/pull' && method === 'GET') {
        const cursor = parseInt(url.searchParams.get('cursor') ?? '0', 10);
        const limit = Math.min(Math.max(parseInt(url.searchParams.get('limit') ?? '500', 10) || 500, 1), 1000);
        const maxSeq = (db.prepare(`SELECT MAX(seq) AS m FROM sync_changes`).get() as { m: number | null }).m ?? 0;
        if (cursor < 0 || cursor > maxSeq) {
          send(res, 409, { message: 'Invalid synchronization cursor', code: 'INVALID_CURSOR', max_seq: maxSeq });
          return;
        }
        const rows = db.prepare(`SELECT * FROM sync_changes WHERE seq > ? ORDER BY seq LIMIT ?`).all(cursor, limit) as Row[];
        const changes = rows
          .map((r) => ({
            seq: Number(r.seq),
            table: r.table_name,
            action: r.action,
            id: r.record_id,
            data: r.data ? JSON.parse(String(r.data)) : null,
            changed_at: r.changed_at,
          }))
          .filter((c) => canPullRow(ctx, String(c.table), c.id, c.data as Row | null));
        const next = rows.length ? Number(rows[rows.length - 1].seq) : cursor;
        send(res, 200, { data: { cursor: next, has_more: rows.length === limit, changes } });
        return;
      }
      if (path === '/api/v1/sync/push' && method === 'POST') {
        const body = (await readBody(req)) as Row;
        const ops = (body?.operations ?? []) as Row[];
        const results = await pushOperations(db, { id: user.id, roles: user.roles }, ops);
        deps.onPrintJobsChanged?.();
        send(res, 200, { data: { results } });
        deps.onQueueChanged?.();
        return;
      }

      // RPC endpoints
      const rpcMatch = path.match(/^\/api\/v1\/rpc\/([A-Za-z0-9_]+)$/);
      if (rpcMatch && method === 'POST') {
        const fn = rpcMatch[1];
        const input = ((await readBody(req)) ?? {}) as Row;
        const result = await handleRpc(db, ctx, fn, input, req);
        if (fn === 'process_sale') deps.onPrintJobsChanged?.();
        send(res, 200, { data: result });
        return;
      }

      // Resource endpoints: /api/v1/{table}
      const resMatch = path.match(/^\/api\/v1\/([A-Za-z0-9_]+)$/);
      if (resMatch) {
        const table = resMatch[1];
        if (!TABLES.has(table)) {
          send(res, 404, { message: `Unknown resource [${table}]`, code: 'NOT_FOUND' });
          return;
        }
        if (method === 'GET') {
          send(res, 200, { data: listResources(ctx, table, url.searchParams) });
          return;
        }
        if (method === 'POST') {
          const body = await readBody(req);
          const { rows: created, ids: createdIds } = insertResources(ctx, table, body, url.searchParams.has('select'));
          send(res, 201, { data: created });
          maybeForwardResource(db, table, 'POST', url.search, body, createdIds);
          return;
        }
        if (method === 'PATCH') {
          const body = await readBody(req);
          const updated = updateResources(ctx, table, url.searchParams, body, url.searchParams.has('select'));
          send(res, 200, { data: updated });
          maybeForwardResource(db, table, 'PATCH', url.search, body);
          return;
        }
        if (method === 'DELETE') {
          deleteResources(ctx, table, url.searchParams);
          send(res, 200, { data: null });
          maybeForwardResource(db, table, 'DELETE', url.search, null);
          return;
        }
      }

      send(res, 404, { message: `Not found: ${method} ${path}`, code: 'NOT_FOUND' });
    } catch (e) {
      sendError(res, e);
    }
  });

  return server;
}

/* ------------------------------------------------------------------ */

function maybeForwardResource(db: Database.Database, table: string, method: string, search: string, body: unknown, localIds?: string[]) {
  // Queue for the remote server even when currently unlinked: the bridge only
  // drains remote_outbox while linked, so offline writes sync after linking.
  // localIds lets the bridge map remote-assigned ids back onto local rows.
  let path = `/${table}${search}`;
  if (method === 'POST') {
    // Ask the remote for the created ids so sendOne can record id_map entries;
    // the response is only consumed bridge-side, never returned to the client.
    const u = new URL(path, 'http://x');
    u.searchParams.set('select', 'id');
    path = u.pathname + u.search;
  }
  enqueueRemote(db, 'resource', {
    method,
    path,
    payload: body ?? undefined,
    local_ids: localIds ?? undefined,
    op_id: `${method}:${table}:${Date.now()}:${uuid().slice(0, 8)}`,
  });
}

async function handleRpc(db: Database.Database, ctx: Ctx, fn: string, input: Row, req: IncomingMessage): Promise<unknown> {
  const user = { id: ctx.user.id, roles: ctx.user.roles };

  switch (fn) {
    case 'process_sale': {
      // Route every sale through the op pipeline so it is idempotent locally
      // AND queued in remote_outbox for the linked server — same contract as
      // POST /sync/push. Without this, desktop sales never reached the remote.
      const opId = input._op_id ? String(input._op_id) : uuid();
      const outcome = applyLocalOpWithRemote(db, user, {
        op_id: opId,
        type: 'sale.create',
        payload: { ...input, _op_id: opId },
      });
      if (outcome.status === 'accepted' || outcome.status === 'duplicate') {
        return outcome.result;
      }
      throw new ApiError(outcome.error ?? 'Sale failed', outcome.status === 'retryable' ? 503 : 422, outcome.code ?? 'SALE_FAILED');
    }
    case 'apply_stock_movement': {
      return stockApply(db, user, input);
    }
    case 'adjust_stock': {
      return stockAdjustForStore(db, user, input);
    }
    case 'transfer_stock': {
      return stockTransferStores(db, user, input);
    }
    case 'record_credit_payment': {
      const id = creditRecord(db, user, input);
      return id;
    }
    case 'has_role': {
      const uid = String(input._user_id ?? input.user_id ?? '');
      const role = String(input._role ?? input.role ?? '');
      if (!uid || !role) return false;
      return !!db.prepare(`SELECT 1 FROM user_roles WHERE user_id = ? AND role = ?`).get(uid, role);
    }
    case 'enqueue_offline_action': {
      return offlineEnqueue(db, user, input);
    }
    default: {
      // Online-only RPCs: forward to the linked remote server when possible.
      if (isLinked(db)) {
        const { pushRemoteRpc } = await import('./bridge');
        const out = await pushRemoteRpc(db, fn, input);
        if (out.ok) return out.data;
      }
      throw new ApiError(`Function [${fn}] requires a server connection`, 503, 'ONLINE_REQUIRED');
    }
  }
}


