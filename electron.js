// Early error capture
const path = require('path');
const fs = require('fs');
const os = require('os');
const LOGFILE = path.join(os.homedir(), 'Desktop', '套图工具错误.log');
try { fs.writeFileSync(LOGFILE, 'Starting...\n'); } catch (e) {}

try {
const { app, BrowserWindow, dialog } = require('electron');

let mainWindow;
let serverInstance;

async function startServer() {
  const { startServer } = require('./server.js');
  const { server, port } = await startServer(0);
  serverInstance = server;
  return port;
}

function createWindow(port) {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1100,
    minHeight: 700,
    title: '电商主图套图工具',
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
    },
    show: false,
  });

  mainWindow.loadURL(`http://localhost:${port}`);

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app.whenReady().then(async () => {
  try {
    process.chdir(__dirname);
    // Ensure required directories
    for (const dir of ['sourceImages', 'output', 'temp_uploads']) {
      const p = path.join(__dirname, dir);
      if (!fs.existsSync(p)) fs.mkdirSync(p, { recursive: true });
    }
    const port = await startServer();
    createWindow(port);
  } catch (err) {
    const msg = (err && err.stack) || (err && err.message) || String(err);
    // Write to multiple locations for easy access
    const desktop = path.join(require('os').homedir(), 'Desktop', '套图工具错误.log');
    const appDir = path.join(__dirname, 'error.log');
    try { fs.writeFileSync(desktop, msg); } catch (e) {}
    try { fs.writeFileSync(appDir, msg); } catch (e) {}
    dialog.showErrorBox('启动失败 - 错误日志已保存到桌面', msg.slice(0, 200));
    app.quit();
  }
});

app.on('window-all-closed', () => {
  if (serverInstance) serverInstance.close();
  app.quit();
});

app.on('before-quit', () => {
  if (serverInstance) serverInstance.close();
});

} catch (err) {
  const msg = (err && err.stack) || (err && err.message) || String(err);
  try { fs.writeFileSync(LOGFILE, msg); } catch (e) {}
  try { const { dialog, app } = require('electron'); dialog.showErrorBox('启动失败', msg); app.quit(); } catch (e2) {}
}
