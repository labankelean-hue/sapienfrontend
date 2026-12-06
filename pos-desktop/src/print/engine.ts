import { BrowserWindow, webContents } from 'electron';
import type Database from 'better-sqlite3';
import {
  claimJob, getPrinterConfig, markJobFailed, markPrinted, nextQueuedJob,
  releaseStuckJobs, type PrintJob,
} from '../localapi/print';
import { docHtml, type PrintPayload } from './docs';
import type { OsPrinter } from '../localapi/server';

/**
 * Electron-owned printing. The renderer never prints: it enqueues canonical
 * jobs via the local API and this module dispatches them silently to the
 * configured OS printer queue. USB/Wi-Fi/Bluetooth all work through the OS
 * printer driver — Electron exposes no transport-level distinction, so
 * "supported" means "installed in the OS print queue and selectable here".
 */

let cachedPrinters: OsPrinter[] = [];
let printerCacheAt = 0;
const PRINTER_CACHE_MS = 15_000;

export async function discoverPrinters(force = false): Promise<OsPrinter[]> {
  if (!force && Date.now() - printerCacheAt < PRINTER_CACHE_MS) return cachedPrinters;
  const wc = webContents.getAllWebContents().find((w) => typeof w.getPrintersAsync === 'function')
    ?? webContents.getAllWebContents()[0];
  if (!wc || typeof wc.getPrintersAsync !== 'function') {
    cachedPrinters = [];
    printerCacheAt = Date.now();
    return cachedPrinters;
  }
  try {
    const list = await wc.getPrintersAsync();
    cachedPrinters = list.map((p) => ({
      name: p.name,
      displayName: (p as { displayName?: string }).displayName,
      status: (p as { status?: number }).status,
      isDefault: (p as { isDefault?: boolean }).isDefault,
      options: (((p as unknown as { options?: Record<string, unknown> }).options ?? {}) as Record<string, unknown>),
    }));
  } catch {
    cachedPrinters = [];
  }
  printerCacheAt = Date.now();
  return cachedPrinters;
}

function roleForDoc(docType: string): 'receipt' | 'invoice' {
  return docType === 'invoice' || docType === 'test_invoice' ? 'invoice' : 'receipt';
}

function paperFor(role: 'receipt' | 'invoice', cfg: { paper_size?: string | null } | undefined): string | null {
  return cfg?.paper_size ?? null;
}

/**
 * Print one HTML document silently to a named OS printer. Resolves when the
 * OS accepts the job for spooling — Electron cannot confirm paper physically
 * emerged, and 'printed' therefore means "spooled without error".
 */
function printHtml(html: string, deviceName: string, copies: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const win = new BrowserWindow({
      show: false,
      width: 800,
      height: 600,
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
    });
    let settled = false;
    const done = (err?: Error) => {
      if (settled) return;
      settled = true;
      try { win.destroy(); } catch { /* already gone */ }
      if (err) reject(err); else resolve();
    };
    win.webContents.on('did-fail-load', (_e, code, desc) => done(new Error(`load failed: ${desc} (${code})`)));
    win.webContents.once('did-finish-load', () => {
      win.webContents.print(
        { silent: true, printBackground: true, deviceName, copies },
        (success, failureReason) => {
          done(success ? undefined : new Error(failureReason || 'print failed'));
        },
      );
    });
    void win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
    // Safety: never wedge the queue on a stuck renderer.
    setTimeout(() => done(new Error('print timed out')), 60_000).unref?.();
  });
}

let processing = false;

/**
 * Drain due print jobs, one at a time. Called on startup, on a timer, and
 * whenever the API enqueues/requeues a job. Missing printer configuration
 * leaves the job queued with an explanatory last_error — never reroutes.
 */
export async function processPrintQueue(db: Database.Database): Promise<void> {
  if (processing) return;
  processing = true;
  try {
    releaseStuckJobs(db); // crash recovery: 'printing' → 'queued'
    for (;;) {
      const job = nextQueuedJob(db);
      if (!job) break;

      const role = roleForDoc(job.doc_type);
      const cfg = getPrinterConfig(db, role);
      const printerName = cfg?.printer_name ?? null;
      if (!printerName) {
        db.prepare(`UPDATE print_jobs SET last_error='No ${role} printer configured — open Settings → Printers' WHERE id = ?`).run(job.id);
        break; // nothing else can proceed without configuration either
      }

      // Verify the configured printer still exists in the OS queue — do not
      // fall back to "whatever printer is first".
      const printers = await discoverPrinters(true);
      const target = printers.find((p) => p.name === printerName || p.displayName === printerName);
      if (!target) {
        db.prepare(`UPDATE print_jobs SET last_error=? WHERE id = ?`)
          .run(`Printer "${printerName}" not found in OS print queue`, job.id);
        break;
      }

      if (!claimJob(db, job.id)) continue; // raced with a requeue

      const payload = JSON.parse(String(job.payload)) as PrintPayload;
      const html = docHtml(job.doc_type, payload, paperFor(role, cfg));
      const copies = Math.min(Math.max(Number(cfg?.copies ?? 1) || 1, 1), 5);
      try {
        await printHtml(html, target.name, copies);
        markPrinted(db, job.id);
      } catch (e) {
        markJobFailed(db, job.id, (e as Error).message, true);
      }
    }
  } finally {
    processing = false;
  }
}
