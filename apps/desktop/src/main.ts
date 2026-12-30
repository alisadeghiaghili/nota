import fs from 'node:fs';
import path from 'node:path';
import { app, BrowserWindow, desktopCapturer, dialog, ipcMain, session } from 'electron';

const isDev = process.argv.includes('--dev');
const ROOT = path.resolve(__dirname, '..', '..', '..');

let mainWin: BrowserWindow | null = null;
let overlayWin: BrowserWindow | null = null;

function resolveModelsDir(): string {
  if (app.isPackaged) return path.join(process.resourcesPath, 'models');
  return path.join(ROOT, 'models');
}

function resolveWasmDir(): string {
  if (app.isPackaged) return path.join(process.resourcesPath, 'wasm');
  return path.join(ROOT, 'packages', 'core-asr', 'wasm');
}

function createMainWindow(): void {
  mainWin = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 960,
    minHeight: 640,
    title: 'نُتا | Nota — دستیار هوشمند جلسات',
    backgroundColor: '#020617',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  if (isDev) {
    void mainWin.loadURL('http://localhost:5173');
  } else {
    const webIndex = app.isPackaged
      ? path.join(process.resourcesPath, 'web', 'index.html')
      : path.join(ROOT, 'apps', 'web-pwa', 'dist', 'index.html');
    void mainWin.loadFile(webIndex);
  }

  mainWin.on('closed', () => {
    mainWin = null;
    if (overlayWin && !overlayWin.isDestroyed()) overlayWin.close();
  });
}

function createOverlayWindow(): void {
  if (overlayWin && !overlayWin.isDestroyed()) {
    overlayWin.show();
    return;
  }
  overlayWin = new BrowserWindow({
    width: 380,
    height: 150,
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    resizable: false,
    skipTaskbar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  void overlayWin.loadFile(path.join(__dirname, '..', 'overlay.html'));
  overlayWin.on('closed', () => {
    overlayWin = null;
  });
}

app.whenReady().then(() => {
  // Enable COOP/COEP headers for SharedArrayBuffer & WASM threads inside Electron
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    const headers = { ...(details.responseHeaders ?? {}) };
    if (details.url.startsWith('http://localhost') || details.url.startsWith('file://')) {
      headers['Cross-Origin-Opener-Policy'] = ['same-origin'];
      headers['Cross-Origin-Embedder-Policy'] = ['require-corp'];
    }
    callback({ responseHeaders: headers });
  });

  // Native Windows WASAPI System Audio Loopback without repetitive picker dialogs
  session.defaultSession.setDisplayMediaRequestHandler(async (_request, callback) => {
    try {
      const sources = await desktopCapturer.getSources({ types: ['screen'] });
      if (sources.length > 0) {
        callback({ video: sources[0], audio: 'loopback' });
        return;
      }
      callback({});
    } catch {
      callback({});
    }
  });

  ipcMain.handle('desktop:readModelFile', (_ev, filename: string) => {
    const safe = path.basename(filename);
    const full = path.join(resolveModelsDir(), safe);
    return new Uint8Array(fs.readFileSync(full));
  });

  ipcMain.handle('desktop:readWasmFile', (_ev, filename: string) => {
    const safe = path.basename(filename);
    const full = path.join(resolveWasmDir(), safe);
    return new Uint8Array(fs.readFileSync(full));
  });

  ipcMain.handle('desktop:toggleOverlay', (_ev, open?: boolean) => {
    const shouldOpen = open ?? !(overlayWin && !overlayWin.isDestroyed() && overlayWin.isVisible());
    if (shouldOpen) {
      createOverlayWindow();
      return true;
    }
    if (overlayWin && !overlayWin.isDestroyed()) {
      overlayWin.hide();
    }
    return false;
  });

  ipcMain.on('desktop:overlayState', (_ev, payload) => {
    if (overlayWin && !overlayWin.isDestroyed()) {
      overlayWin.webContents.send('overlay:state', payload);
    }
  });

  ipcMain.on('desktop:overlayAction', (_ev, action: string) => {
    if (action === 'focus-main' && mainWin) {
      mainWin.show();
      mainWin.focus();
      return;
    }
    mainWin?.webContents.send('desktop:overlayAction', action);
  });

  ipcMain.handle('desktop:saveMarkdown', async (_ev, content: string, defaultFileName: string) => {
    const res = await dialog.showSaveDialog({
      defaultPath: defaultFileName,
      filters: [{ name: 'Markdown', extensions: ['md'] }],
    });
    if (res.canceled || !res.filePath) return { saved: false };
    fs.writeFileSync(res.filePath, content, 'utf-8');
    return { saved: true, filePath: res.filePath };
  });

  ipcMain.handle('desktop:exportPdf', async (_ev, html: string, defaultFileName: string) => {
    const res = await dialog.showSaveDialog({
      defaultPath: defaultFileName,
      filters: [{ name: 'PDF Document', extensions: ['pdf'] }],
    });
    if (res.canceled || !res.filePath) return { saved: false };

    const printWin = new BrowserWindow({ show: false, width: 900, height: 1200 });
    await printWin.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
    const pdfBuffer = await printWin.webContents.printToPDF({
      pageSize: 'A4',
      printBackground: true,
      margins: { top: 0.4, bottom: 0.4, left: 0.4, right: 0.4 },
    });
    fs.writeFileSync(res.filePath, pdfBuffer);
    printWin.close();
    return { saved: true, filePath: res.filePath };
  });

  createMainWindow();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
