const { app, BrowserWindow, ipcMain, screen, Menu, powerSaveBlocker } = require('electron');
const path = require('path');
const fs = require('fs');
const { v4: uuidv4 } = require('uuid');

const store = require('./store');
const MasterServer = require('./masterServer');
const SlaveClient = require('./slaveClient');
const { startBroadcasting } = require('./discovery');

// Role-locked builds ("DigiSign Control Center" / "DigiSign Display") set this
// in package.json at build time. The generic build leaves it unset and shows
// the Master/Slave chooser on first launch.
const LOCKED_ROLE = require('../../package.json').digisignRole || null;

const uploadsDir = path.join(app.getPath('userData'), 'uploads');

// Only one copy per profile: a second launch focuses the running window.
if (!app.requestSingleInstanceLock()) {
  app.quit();
}
app.on('second-instance', () => {
  const win = masterWindow || slaveWindow || setupWindow;
  if (win && !win.isDestroyed()) {
    if (win.isMinimized()) win.restore();
    win.focus();
  }
});

let displaySleepBlocker = null;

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

  // Signage screens run unattended: recover from renderer crashes or hangs.
  slaveWindow.webContents.on('render-process-gone', () => {
    setTimeout(() => {
      if (slaveWindow && !slaveWindow.isDestroyed()) slaveWindow.reload();
    }, 2000);
  });
  slaveWindow.on('unresponsive', () => {
    if (slaveWindow && !slaveWindow.isDestroyed()) slaveWindow.reload();
  });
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

  // Keep the screen on. (The Display installer also registers auto-start at login.)
  if (displaySleepBlocker === null) displaySleepBlocker = powerSaveBlocker.start('prevent-display-sleep');
}

app.whenReady().then(() => {
  fs.mkdirSync(uploadsDir, { recursive: true });

  if (LOCKED_ROLE && store.get('mode') !== LOCKED_ROLE) store.set('mode', LOCKED_ROLE);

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
  if (LOCKED_ROLE) {
    // Role-locked build: restart in the same role instead of showing the chooser.
    store.set('mode', LOCKED_ROLE);
    if (LOCKED_ROLE === 'master') startMaster().catch((err) => console.error('[master] failed to start', err));
    else startSlave();
    return;
  }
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

ipcMain.on('app:locked-role', (event) => { event.returnValue = LOCKED_ROLE; });

// ---------- IPC: slave display ----------

ipcMain.handle('slave:get-cached', () => ({
  deviceName: store.get('deviceName'),
  playlist: store.get('cachedPlaylist') || [],
  overlay: store.get('cachedOverlay')
}));
