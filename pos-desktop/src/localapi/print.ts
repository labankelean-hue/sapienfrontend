import type Database from 'better-sqlite3';
import { ApiError, nowSql, uuid, type Row } from './util';

/**
 * Canonical print engine — terminal-local. Jobs are created ONLY by explicit
 * checkout/reprint calls; sync pull/bootstrap never enqueues (print_jobs is
 * not a synced table). Payloads are rebuilt from canonical local rows so the
 * printed document always reflects sale/items/payments/invoice truth.
 */

export const DOC_TYPES = ['receipt', 'invoice', 'test_receipt', 'test_invoice'] as const;
export type DocType = (typeof DOC_TYPES)[number];

export const MAX_ATTEMPTS = 5;

export interface PrintJob {
  id: string;
  doc_type: string;
  sale_id: string | null;
  invoice_id: string | null;
  idempotency_key: string;
  payload: string;
  printer_name: string | null;
  status: string;
  attempts: number;
  last_error: string | null;
  next_retry_at: string | null;
  created_at: string | null;
  printed_at: string | null;
}

function getRow(db: Database.Database, table: string, id: string): Row | undefined {
  return db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id) as Row | undefined;
}

/** Canonical PrintableSale-shaped payload built from local truth. */
export function buildSalePayload(db: Database.Database, saleId: string, docType: DocType): Row {
  const sale = getRow(db, 'sales', saleId);
  if (!sale) throw new ApiError('Sale not found', 404, 'NOT_FOUND');

  const items = db.prepare(`SELECT product_name, quantity, unit_price, price_tier, subtotal FROM sale_items WHERE sale_id = ? ORDER BY rowid`).all(saleId) as Row[];
  const payments = db.prepare(`SELECT method, amount, reference, transaction_id, status FROM payments WHERE sale_id = ? ORDER BY rowid`).all(saleId) as Row[];
  const customer = sale.customer_id ? getRow(db, 'customers', String(sale.customer_id)) : undefined;
  const branch = sale.branch_id ? getRow(db, 'branches', String(sale.branch_id)) : undefined;
  const cashier = sale.cashier_id ? getRow(db, 'users', String(sale.cashier_id)) : undefined;
  const invoice = db.prepare(`SELECT * FROM invoices WHERE sale_id = ?`).get(saleId) as Row | undefined;

  const payload: Row = {
    receipt_no: sale.receipt_no,
    created_at: sale.created_at,
    total: Number(sale.total ?? 0),
    amount_paid: Number(sale.amount_paid ?? 0),
    balance_due: Number(sale.balance_due ?? 0),
    sale_type: sale.sale_type,
    channel: sale.channel ?? 'retail',
    payment_status: sale.payment_status,
    customers: customer ? { name: customer.name, phone: customer.phone ?? null } : null,
    branches: branch ? { name: branch.name, phone: branch.phone ?? null, address: branch.address ?? null } : null,
    cashier_name: cashier?.name ?? cashier?.full_name ?? null,
    sale_items: items.map((i) => ({
      product_name: i.product_name,
      quantity: Number(i.quantity),
      unit_price: Number(i.unit_price),
      price_tier: i.price_tier ?? null,
      subtotal: Number(i.subtotal ?? Number(i.quantity) * Number(i.unit_price)),
    })),
    payments: payments
      .filter((p) => p.status !== 'reversed' && p.status !== 'failed' && p.status !== 'cancelled')
      .map((p) => ({
        method: p.method,
        amount: Number(p.amount),
        reference: p.transaction_id ?? p.reference ?? null,
      })),
    invoice_id: invoice?.id ?? null,
    invoice_no: invoice?.invoice_no ?? null,
    subtotal: sale.subtotal != null ? Number(sale.subtotal) : null,
    discount: sale.discount != null ? Number(sale.discount) : null,
    tax: sale.tax != null ? Number(sale.tax) : null,
    pending_sync: false,
  };

  return payload;
}

/**
 * Enqueue print jobs for a committed sale. Idempotent per
 * (sale_id, doc_type): INSERT OR IGNORE on the unique key means checkout
 * retries, op replays and UI refreshes can never create a second job.
 *
 * Document rules (canonical):
 *  - receipt  → whenever the sale has confirmed paid amount > 0
 *  - invoice  → whenever the canonical invoice exists (credit sales)
 *  - a fully-unpaid credit sale prints ONLY the invoice (no receipt).
 *
 * Returns the created/existing jobs.
 */
export function enqueueSalePrints(db: Database.Database, saleId: string): PrintJob[] {
  const sale = getRow(db, 'sales', saleId);
  if (!sale) throw new ApiError('Sale not found', 404, 'NOT_FOUND');

  const jobs: PrintJob[] = [];
  const amountPaid = Number(sale.amount_paid ?? 0);
  const invoice = db.prepare(`SELECT id FROM invoices WHERE sale_id = ?`).get(saleId) as Row | undefined;

  const wanted: DocType[] = [];
  if (amountPaid > 0.004) wanted.push('receipt');
  if (invoice) wanted.push('invoice');
  if (!wanted.length) wanted.push('receipt'); // defensive: never silent

  for (const docType of wanted) {
    const payload = buildSalePayload(db, saleId, docType);
    const key = `sale:${saleId}:${docType}`;
    db.prepare(
      `INSERT OR IGNORE INTO print_jobs
        (id, doc_type, sale_id, invoice_id, idempotency_key, payload, status, attempts, created_at)
       VALUES (?,?,?,?,?,?, 'queued', 0, ?)`,
    ).run(uuid(), docType, saleId, invoice?.id ? String(invoice.id) : null, key, JSON.stringify(payload), nowSql());
    jobs.push(db.prepare(`SELECT * FROM print_jobs WHERE idempotency_key = ?`).get(key) as PrintJob);
  }
  return jobs;
}

export function enqueueTestPrint(db: Database.Database, docType: 'test_receipt' | 'test_invoice'): PrintJob {
  const payload = docType === 'test_receipt'
    ? {
        receipt_no: 'TEST-0001', created_at: nowSql(), total: 0, amount_paid: 0,
        balance_due: 0, sale_type: 'cash', channel: 'retail', payment_status: 'paid',
        customers: null,
        branches: { name: 'Test Branch', phone: null, address: null },
        cashier_name: 'Printer Test',
        sale_items: [
          { product_name: 'Test item A', quantity: 1, unit_price: 100, subtotal: 100 },
          { product_name: 'Test item B (long name to check wrapping behaviour)', quantity: 2, unit_price: 50.5, subtotal: 101 },
        ],
        payments: [], invoice_id: null, invoice_no: null,
        subtotal: 201, discount: 0, tax: 0, pending_sync: false, test: true,
      }
    : {
        receipt_no: 'TEST-0001', created_at: nowSql(), total: 201, amount_paid: 0,
        balance_due: 201, sale_type: 'credit', channel: 'retail', payment_status: 'credit',
        customers: { name: 'Test Customer', phone: '0700000000' },
        branches: { name: 'Test Branch', phone: null, address: null },
        cashier_name: 'Printer Test',
        sale_items: [
          { product_name: 'Test item A', quantity: 1, unit_price: 100, subtotal: 100 },
          { product_name: 'Test item B (long name to check wrapping behaviour)', quantity: 2, unit_price: 50.5, subtotal: 101 },
        ],
        payments: [], invoice_id: 'test-inv', invoice_no: 'TEST-INV-0001',
        subtotal: 201, discount: 0, tax: 0, pending_sync: false, test: true,
      };
  const key = `test:${docType}:${Date.now()}`;
  db.prepare(
    `INSERT INTO print_jobs (id, doc_type, sale_id, invoice_id, idempotency_key, payload, status, attempts, created_at)
     VALUES (?,?,?,?,?,?, 'queued', 0, ?)`,
  ).run(uuid(), docType, null, null, key, JSON.stringify(payload), nowSql());
  return db.prepare(`SELECT * FROM print_jobs WHERE idempotency_key = ?`).get(key) as PrintJob;
}

/** Reprint: requeue the SAME job — never creates a new document or number. */
export function requeueJob(db: Database.Database, jobId: string): PrintJob {
  const job = db.prepare(`SELECT * FROM print_jobs WHERE id = ?`).get(jobId) as PrintJob | undefined;
  if (!job) throw new ApiError('Print job not found', 404, 'NOT_FOUND');
  db.prepare(`UPDATE print_jobs SET status='queued', next_retry_at=NULL, last_error=NULL WHERE id = ?`).run(jobId);
  return db.prepare(`SELECT * FROM print_jobs WHERE id = ?`).get(jobId) as PrintJob;
}

export function listJobs(db: Database.Database, limit = 100): PrintJob[] {
  return db.prepare(`SELECT * FROM print_jobs ORDER BY created_at DESC LIMIT ?`).all(limit) as PrintJob[];
}

/* ---------------- printer config ---------------- */

export interface PrinterConfig {
  id: string;
  role: string;
  printer_name: string | null;
  paper_size: string | null;
  copies: number;
  silent: number;
  updated_at: string | null;
}

export function getPrinterConfig(db: Database.Database, role: string): PrinterConfig | undefined {
  return db.prepare(`SELECT * FROM printer_configs WHERE role = ?`).get(role) as PrinterConfig | undefined;
}

export function listPrinterConfigs(db: Database.Database): PrinterConfig[] {
  return db.prepare(`SELECT * FROM printer_configs ORDER BY role`).all() as PrinterConfig[];
}

export function savePrinterConfig(
  db: Database.Database,
  role: string,
  cfg: { printer_name?: string | null; paper_size?: string | null; copies?: number; silent?: boolean },
): PrinterConfig {
  if (!['receipt', 'invoice'].includes(role)) {
    throw new ApiError('role must be receipt or invoice', 422, 'VALIDATION_ERROR');
  }
  const copies = Math.min(Math.max(Number(cfg.copies ?? 1) || 1, 1), 5);
  const existing = getPrinterConfig(db, role);
  if (existing) {
    db.prepare(
      `UPDATE printer_configs SET printer_name=?, paper_size=?, copies=?, silent=?, updated_at=? WHERE role=?`,
    ).run(cfg.printer_name ?? null, cfg.paper_size ?? null, copies, cfg.silent === false ? 0 : 1, nowSql(), role);
  } else {
    db.prepare(
      `INSERT INTO printer_configs (id, role, printer_name, paper_size, copies, silent, updated_at) VALUES (?,?,?,?,?,?,?)`,
    ).run(uuid(), role, cfg.printer_name ?? null, cfg.paper_size ?? null, copies, cfg.silent === false ? 0 : 1, nowSql());
  }
  return getPrinterConfig(db, role)!;
}

/* ---------------- queue state transitions (used by the Electron dispatcher) ---------------- */

export function nextQueuedJob(db: Database.Database): PrintJob | undefined {
  return db.prepare(
    `SELECT * FROM print_jobs
     WHERE (status = 'queued' AND (next_retry_at IS NULL OR next_retry_at <= ?))
        OR (status = 'retrying' AND next_retry_at IS NOT NULL AND next_retry_at <= ?)
     ORDER BY created_at LIMIT 1`,
  ).get(nowSql(), nowSql()) as PrintJob | undefined;
}

export function claimJob(db: Database.Database, jobId: string): boolean {
  return db.prepare(`UPDATE print_jobs SET status='printing' WHERE id = ? AND status IN ('queued','retrying')`).run(jobId).changes === 1;
}

export function markPrinted(db: Database.Database, jobId: string): void {
  db.prepare(`UPDATE print_jobs SET status='printed', printed_at=?, last_error=NULL, next_retry_at=NULL WHERE id = ?`)
    .run(nowSql(), jobId);
}

export function markJobFailed(db: Database.Database, jobId: string, error: string, retryable: boolean): void {
  const cur = db.prepare(`SELECT status, attempts FROM print_jobs WHERE id = ?`).get(jobId) as { status: string; attempts: number } | undefined;
  if (!cur || cur.status === 'failed' || cur.status === 'printed') return;
  const attempts = cur.attempts + 1;
  if (retryable && attempts < MAX_ATTEMPTS) {
    // Bounded exponential backoff: 5s, 10s, 20s, 40s.
    const delaySec = 5 * 2 ** (attempts - 1);
    const next = new Date(Date.now() + delaySec * 1000).toISOString().slice(0, 19).replace('T', ' ');
    db.prepare(`UPDATE print_jobs SET status='retrying', attempts=?, last_error=?, next_retry_at=? WHERE id = ?`)
      .run(attempts, error, next, jobId);
    return;
  }
  db.prepare(`UPDATE print_jobs SET status='failed', attempts=?, last_error=?, next_retry_at=NULL WHERE id = ?`)
    .run(attempts, error, jobId);
}

export function releaseStuckJobs(db: Database.Database): void {
  // App restart recovery: 'printing' jobs never completed → back to queued.
  db.prepare(`UPDATE print_jobs SET status='queued' WHERE status='printing'`).run();
}
