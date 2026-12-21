const { app, BrowserWindow, ipcMain, screen, Menu } = require('electron');
const path = require('path');
const fs = require('fs');
const { v4: uuidv4 } = require('uuid');

const store = require('./store');
const MasterServer = require('./masterServer');
const SlaveClient = require('./slaveClient');
const { startBroadcasting } = require('./discovery');

const uploadsDir = path.join(app.getPath('userData'), 'uploads');

let setupWindow = null;
let masterWindow = null;
let slaveWindow = null;

let masterServer = null;
let stopBroadcast = null;
let slaveClient = null;

Menu.setApplicationMenu(null);

function createSetupWindow() {
  setupWindow = new BrowserWindow({
    width: 640,
    height: 520,
    resizable: false,
    title: 'DigiSign Setup',
    backgroundColor: '#0b0b0d',
    webPreferences: {
      preload: path.join(__dirname, '../preload/preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  setupWindow.loadFile(path.join(__dirname, '../renderer/setup/setup.html'));
}

function createMasterWindow(port) {
  masterWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 980,
    minHeight: 640,
    title: 'DigiSign — Control Center',
    backgroundColor: '#0b0b0d',
    webPreferences: {
      preload: path.join(__dirname, '../preload/preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  masterWindow.loadURL(`http://localhost:${port}/`);
}

function createSlaveWindow() {
  const primary = screen.getPrimaryDisplay();
  slaveWindow = new BrowserWindow({
    x: primary.bounds.x,
    y: primary.bounds.y,
    width: primary.bounds.width,
    height: primary.bounds.height,
    fullscreen: true,
    kiosk: true,
    frame: false,
    autoHideMenuBar: true,
    backgroundColor: '#000000',
    webPreferences: {
      preload: path.join(__dirname, '../preload/preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      webviewTag: true
    }
  });
  slaveWindow.loadFile(path.join(__dirname, '../renderer/slave/display.html'));
}

async function startMaster() {
  if (!store.get('deviceName')) store.set('deviceName', require('os').hostname());

  const port = store.get('masterPort');
  masterServer = new MasterServer(uploadsDir);
  await masterServer.start(port);

  const masterId = store.get('deviceId') || uuidv4();
  if (!store.get('deviceId')) store.set('deviceId', masterId);

  stopBroadcast = startBroadcasting({
    discoveryPort: store.get('discoveryPort'),
    masterPort: port,
    masterId,
    name: store.get('deviceName')
  });

  createMasterWindow(port);
}

function startSlave() {
  if (!store.get('deviceId')) store.set('deviceId', uuidv4());
  if (!store.get('deviceName')) store.set('deviceName', require('os').hostname());

  slaveClient = new SlaveClient();
  const forward = (channel) => (payload) => {
    if (slaveWindow && !slaveWindow.isDestroyed()) {
      slaveWindow.webContents.send(channel, payload);
    }
  };
  slaveClient.on('playlist', forward('slave:playlist'));
  slaveClient.on('overlay', forward('slave:overlay'));
  slaveClient.on('state', forward('slave:conn-state'));
  slaveClient.on('identify', forward('slave:identify'));
  slaveClient.on('reload', forward('slave:reload'));

  createSlaveWindow();
  slaveClient.start();
}

app.whenReady().then(() => {
  fs.mkdirSync(uploadsDir, { recursive: true });

  const mode = store.get('mode');
  if (mode === 'master') startMaster().catch((err) => console.error('[master] failed to start', err));
  else if (mode === 'slave') startSlave();
  else createSetupWindow();
});

app.on('window-all-closed', () => {
  if (masterServer) masterServer.stop();
  if (stopBroadcast) stopBroadcast();
  if (slaveClient) slaveClient.stop();
  app.quit();
});

// ---------- IPC: setup ----------

ipcMain.handle('setup:choose-mode', (event, mode) => {
  store.set('mode', mode);
  store.set('deviceName', require('os').hostname());
  store.set('deviceId', store.get('deviceId') || uuidv4());

  if (setupWindow) { setupWindow.close(); setupWindow = null; }

  if (mode === 'master') startMaster().catch((err) => console.error('[master] failed to start', err));
  else startSlave();
});

function resetToSetup(win) {
  store.set('mode', null);
  if (masterServer) { masterServer.stop(); masterServer = null; }
  if (stopBroadcast) { stopBroadcast(); stopBroadcast = null; }
  if (slaveClient) { slaveClient.stop(); slaveClient = null; }
  if (win && !win.isDestroyed()) win.close();
  masterWindow = null;
  slaveWindow = null;
  createSetupWindow();
}

ipcMain.handle('master:reset-mode', () => resetToSetup(masterWindow));
ipcMain.handle('slave:reset-mode', () => {
  store.set('masterId', null);
  store.set('masterAddress', null);
  store.set('cachedPlaylist', []);
  store.set('cachedOverlay', null);
  resetToSetup(slaveWindow);
});

// ---------- IPC: slave display ----------

ipcMain.handle('slave:get-cached', () => ({
  deviceName: store.get('deviceName'),
  playlist: store.get('cachedPlaylist') || [],
  overlay: store.get('cachedOverlay')
}));
