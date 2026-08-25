import { app, BrowserWindow, shell } from 'electron';
import * as path from 'node:path';
import * as fs from 'node:fs';
import * as os from 'node:os';

const DEV = process.env.AGE_DEV === '1';

let mainWindow = null;
let orchestrator = null;

async function startBackend() {
  const dataDir = path.join(app.getPath('appData'), 'AgenticGameEngine');
  fs.mkdirSync(dataDir, { recursive: true });
  const mod = await import('../dist/src/index.js');
  orchestrator = new mod.AgenticPlatformOrchestrator({ dataDir });
  const port = await orchestrator.start();
  console.log(`[age] backend listening on http://127.0.0.1:${port}`);
  return port;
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
    let port = 7420;
    if (!DEV) {
      port = await startBackend();
    }
    createWindow(port);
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
