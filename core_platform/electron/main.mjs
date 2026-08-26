import {
  app,
  BrowserWindow,
  shell,
  ipcMain,
} from 'electron';
import * as path from 'node:path';
import * as fs from 'node:fs';
import * as os from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const __root = path.join(__dirname, '..');

const DEV = process.env.AGE_DEV === '1';

let mainWindow = null;
let orchestrator = null;

async function startEngine() {
  const dataDir = path.join(app.getPath('appData'), 'AgenticGameEngine');
  fs.mkdirSync(dataDir, { recursive: true });
  const entry = pathToFileURL(path.join(__root, 'dist', 'src', 'index.js')).href;
  const mod = await import(entry);
  orchestrator = new mod.AgenticPlatformOrchestrator({ dataDir, port: 0 });
  enginePort = await orchestrator.start();
  console.log(`[age] engine ready on http://127.0.0.1:${enginePort} (in-process)`);
  return orchestrator;
}

// AGENTIC_ENGINE_MOD — in-process engine bridge (no separate backend process).
// The engine's HTTP server runs inside this process on an ephemeral port; IPC
// forwards renderer calls to it. No manual backend, no port to configure.
let enginePort = 0;

function registerIpcBridge() {
  ipcMain.handle('engine:platform', () => process.platform);
  ipcMain.handle('engine:port', async () => enginePort);
  ipcMain.handle('engine:api', async (_event, payload) => {
    const { method = 'GET', path: routePath = '/', body } = payload ?? {};
    if (!enginePort) throw new Error('engine not started');
    const url = `http://127.0.0.1:${enginePort}${routePath || '/'}`;
    const methodUpper = String(method).toUpperCase();
    const init = {
      method: methodUpper,
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    };
    const resp = await fetch(url, init);
    let json = null;
    try {
      json = await resp.json();
    } catch {
      json = null;
    }
    if (!resp.ok && json === null) {
      const err = new Error(`engine call failed (${resp.status}): ${url}`);
      err.code = String(resp.status);
      throw err;
    }
    return { status: resp.status, json };
  });
}

function createWindow(port) {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1024,
    minHeight: 700,
    backgroundColor: '#0f111a',
    title: 'Agentic Engine',
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      preload: path.join(__dirname, 'preload.cjs'),
    },
  });

  if (DEV) {
    mainWindow.loadURL('http://127.0.0.1:5173');
  } else {
    mainWindow.loadFile(path.join(__dirname, '../dist-ui/index.html'));
  }

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url);
    return { action: 'deny' };
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app.whenReady().then(async () => {
  try {
    registerIpcBridge();
    if (!DEV) {
      await startEngine();
    }
    createWindow(7420);
  } catch (err) {
    console.error('[age] fatal during startup:', err);
    app.quit();
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0 && orchestrator) {
      createWindow(7420);
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('before-quit', async (e) => {
  if (orchestrator) {
    e.preventDefault();
    try {
      await orchestrator.stop();
    } finally {
      orchestrator = null;
      app.quit();
    }
  }
});
