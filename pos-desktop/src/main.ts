import { app, BrowserWindow, ipcMain, safeStorage, shell, dialog } from 'electron';
import path from 'path';
import fs from 'fs';
import http from 'http';
import { openDb, nowSql, type Row } from './localapi/util';
import { createApiServer } from './localapi/server';
import { bridgeTick, nextBridgeDelayMs, remoteState, setCrypto } from './localapi/bridge';
import { discoverPrinters, processPrintQueue } from './print/engine';
import type Database from 'better-sqlite3';

const isDev = !!process.env.VITE_DEV_SERVER_URL || !app.isPackaged;

// Test hook: SAPIEN_USER_DATA_DIR redirects the whole userData dir (SQLite
// DB, config, backups) so isolated verification never touches the real
// profile. Unset in normal use → default %APPDATA%/<app name>.
const userDataOverride = process.env.SAPIEN_USER_DATA_DIR;
if (userDataOverride) {
  app.setPath('userData', userDataOverride);
}

const PORT_RANGE_START = 47831;
const PORT_RANGE_END = 47840;

let mainWindow: BrowserWindow | null = null;
let db: Database.Database | null = null;
let apiPort = PORT_RANGE_START;
let staticServer: http.Server | null = null;
let bridgeTimer: NodeJS.Timeout | null = null;
let printTimer: NodeJS.Timeout | null = null;
let printNudge: NodeJS.Timeout | null = null;

function rendererDir(): string {
  // Packaged: renderer staged at <app>/renderer inside the asar (fs reads
  // inside asar are supported by Electron). Dev: pos-desktop/renderer.
  if (app.isPackaged) {
    return path.join(app.getAppPath(), 'renderer');
  }
  return path.join(__dirname, '..', 'renderer');
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.map': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.txt': 'text/plain; charset=utf-8',
};

function serveStatic(req: http.IncomingMessage, res: http.ServerResponse) {
  const url = new URL(req.url ?? '/', 'http://127.0.0.1');
  let p = decodeURIComponent(url.pathname);
  if (p === '/') p = '/index.html';
  // Prevent traversal.
  const root = rendererDir();
  const filePath = path.normalize(path.join(root, p));
  if (!filePath.startsWith(path.normalize(root))) {
    res.writeHead(403); res.end('Forbidden'); return;
  }
  fs.readFile(filePath, (err, data) => {
    if (err) {
      // SPA fallback for client-side routes.
      if (!path.extname(p)) {
        fs.readFile(path.join(root, 'index.html'), (e2, html) => {
          if (e2) { res.writeHead(404); res.end('Not found'); return; }
          res.writeHead(200, { 'Content-Type': MIME['.html'] });
          res.end(html);
        });
        return;
      }
      res.writeHead(404); res.end('Not found'); return;
    }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(filePath).toLowerCase()] ?? 'application/octet-stream' });
    res.end(data);
  });
}

function dataDir(): string {
  const dir = path.join(app.getPath('userData'), 'data');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function dbPath(): string {
  return path.join(dataDir(), 'sapien-pos.db');
}

async function findPort(): Promise<number> {
  for (let p = PORT_RANGE_START; p <= PORT_RANGE_END; p++) {
    const ok = await new Promise<boolean>((resolve) => {
      const s = http.createServer();
      s.once('error', () => resolve(false));
      s.once('listening', () => { s.close(() => resolve(true)); });
      s.listen(p, '127.0.0.1');
    });
    if (ok) return p;
  }
  throw new Error('No free port in range for local API');
}

async function startApi(): Promise<void> {
  apiPort = await findPort();
  db = openDb(dbPath());

  const api = createApiServer({
    db,
    onQueueChanged: () => { /* renderer polls sync state; nothing extra needed */ },
    listPrinters: () => discoverPrinters(),
    onPrintJobsChanged: () => {
      // Debounced nudge: the dispatcher drains the durable queue itself, so a
      // burst of enqueues costs one pass.
      if (printNudge) clearTimeout(printNudge);
      printNudge = setTimeout(() => { void processPrintQueue(db!).catch(() => undefined); }, 150);
    },
  });

  staticServer = http.createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (url.pathname.startsWith('/api/') || url.pathname === '/up') {
      api.emit('request', req, res);
      return;
    }
    serveStatic(req, res);
  });

  await new Promise<void>((resolve, reject) => {
    staticServer!.once('error', reject);
    staticServer!.listen(apiPort, '127.0.0.1', resolve);
  });
}

function registerIpc() {
  ipcMain.handle('desktop:get-api-base', () => `http://127.0.0.1:${apiPort}/api/v1`);
  ipcMain.handle('desktop:get-remote-state', () => (db ? remoteState(db) : null));
  ipcMain.handle('desktop:backup', async () => {
    if (!db) return { ok: false, error: 'Database not open' };
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const destDir = path.join(dataDir(), 'backups');
    fs.mkdirSync(destDir, { recursive: true });
    const dest = path.join(destDir, `sapien-pos-${stamp}.db`);
    try {
      await db.backup(dest);
      return { ok: true, path: dest };
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  });
  ipcMain.handle('desktop:pick-restore', async () => {
    if (!mainWindow) return { ok: false, cancelled: true };
    const r = await dialog.showOpenDialog(mainWindow, {
      title: 'Restore Sapien POS database',
      filters: [{ name: 'SQLite database', extensions: ['db', 'sqlite', 'sqlite3'] }],
      properties: ['openFile'],
    });
    if (r.canceled || !r.filePaths[0]) return { ok: false, cancelled: true };
    return { ok: true, path: r.filePaths[0] };
  });
  ipcMain.handle('desktop:restore', async (_e, srcPath: string) => {
    if (!srcPath || !fs.existsSync(srcPath)) return { ok: false, error: 'File not found' };
    // Verify the file is a SQLite DB before touching ours.
    try {
      const probe = openDb(srcPath);
      const tables = probe.prepare(`SELECT name FROM sqlite_master WHERE type='table'`).all() as { name: string }[];
      const names = new Set(tables.map((t) => t.name));
      if (!names.has('users') || !names.has('products')) throw new Error('Not a Sapien POS database');
      probe.close();
    } catch (e) {
      return { ok: false, error: `Invalid backup file: ${(e as Error).message}` };
    }
    try {
      fs.copyFileSync(srcPath, dbPath());
      // WAL sidecars must not linger from the old DB.
      for (const suffix of ['-wal', '-shm']) {
        const p = dbPath() + suffix;
        if (fs.existsSync(p)) fs.unlinkSync(p);
      }
      app.relaunch();
      app.exit(0);
      return { ok: true };
    } catch (e) {
      return { ok: false, error: (e as Error).message };
    }
  });
  ipcMain.handle('desktop:open-external', (_e, url: string) => {
    if (typeof url === 'string' && /^https?:\/\//.test(url)) void shell.openExternal(url);
  });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 700,
    show: false,
    autoHideMenuBar: true,
    backgroundColor: '#0f172a',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
    },
  });

  mainWindow.once('ready-to-show', () => mainWindow?.show());
  mainWindow.on('closed', () => { mainWindow = null; });

  const origin = `http://127.0.0.1:${apiPort}`;
  void mainWindow.loadURL(`${origin}/`);
}

function startBridgeLoop() {
  // Adaptive scheduler: a tick that reached the remote API resets the cadence
  // to 60 s; consecutive contact-less ticks back off exponentially (with
  // jitter, capped at 15 min) so an outage never becomes a retry storm. The
  // renderer can also trigger an immediate tick via /desktop/sync-now when
  // the OS reports connectivity returning.
  let failures = 0;
  let stopped = false;
  const schedule = () => {
    if (stopped) return;
    bridgeTimer = setTimeout(() => void run(), nextBridgeDelayMs(failures));
  };
  const run = async () => {
    if (!db) { schedule(); return; }
    try {
      const out = await bridgeTick(db);
      failures = out.contacted ? 0 : failures + 1;
    } catch {
      failures++;
    }
    schedule();
  };
  void run(); // first tick immediately; each run schedules the next
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    // Wire safeStorage-backed crypto for remote credentials.
    setCrypto({
      available: safeStorage.isEncryptionAvailable(),
      encrypt: (s) => safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(s).toString('base64') : Buffer.from(s, 'utf8').toString('base64'),
      decrypt: (s) => {
        const buf = Buffer.from(s, 'base64');
        return safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(buf) : buf.toString('utf8');
      },
    });

    try {
      await startApi();
    } catch (e) {
      dialog.showErrorBox('Sapien POS failed to start', `Could not start the local database/API server:\n\n${(e as Error).message}\n\nYour data was not deleted. Try restarting the app; if it persists, restore a backup from Settings.`);
      app.quit();
      return;
    }

    registerIpc();
    createWindow();
    startBridgeLoop();
    // Print queue: process now (covers jobs left by a previous run), then on
    // a slow poll so retrying jobs and late printer connections recover.
    void processPrintQueue(db!).catch(() => undefined);
    printTimer = setInterval(() => { void processPrintQueue(db!).catch(() => undefined); }, 10_000);

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });

  app.on('before-quit', () => {
    if (bridgeTimer) clearInterval(bridgeTimer);
    if (printTimer) clearInterval(printTimer);
    if (printNudge) clearTimeout(printNudge);
    try { db?.close(); } catch { /* already closed */ }
    try { staticServer?.close(); } catch { /* noop */ }
  });
}
