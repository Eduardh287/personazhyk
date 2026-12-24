const { app, BrowserWindow, Menu, Tray, ipcMain, screen, session } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { GRID } = require('./pet');
const { clampPosition } = require('./lib/position');
const { loadSettings, saveSettings } = require('./lib/settings');
const { shouldShow } = require('./lib/visibility');
const { watchFullscreen } = require('./fullscreen');
const { trayIcon } = require('./tray-icon');

const SIZE = { width: GRID.w * 6, height: GRID.h * 6 };
const capturePath = process.env.PET_CAPTURE; // test only: save a PNG of the window and quit

let win;
let tray;
let settings;
let settingsFile;
let watcher = null;
let dragTimer = null;
const state = { manualHidden: false, fullscreen: false };

function logError(message) {
  console.error(message);
  try {
    fs.appendFileSync(path.join(app.getPath('userData'), 'error.log'), `${new Date().toISOString()} ${message}\n`);
  } catch {
    // logging must never crash the pet
  }
}

function save() {
  try {
    saveSettings(settingsFile, settings);
  } catch (err) {
    logError(`cannot save settings: ${err.message}`);
  }
}

// Always pass the size too: moving between screens with different scaling can otherwise resize the window.
function place(pos) {
  win.setBounds({ ...pos, ...SIZE });
}

function keepOnScreen(pos) {
  const primary = screen.getPrimaryDisplay();
  const others = screen.getAllDisplays().filter((d) => d.id !== primary.id);
  const next = clampPosition(pos, SIZE, [primary, ...others].map((d) => d.workArea));
  place(next);
  return next;
}

function updateVisibility() {
  const show = shouldShow({ ...state, hideOnFullscreen: settings.hideOnFullscreen });
  if (show === win.isVisible()) return;
  if (show) win.showInactive(); // never take the focus
  else {
    setDragging(false); // a hidden window gets no pointerup
    win.hide();
  }
}

function updateWatcher() {
  watcher?.stop();
  watcher = null;
  state.fullscreen = false;
  if (!settings.hideOnFullscreen) return;
  const failed = (message) => {
    logError(message);
    state.fullscreen = false; // the pet stays visible
    updateVisibility();
  };
  try {
    watcher = watchFullscreen({
      tempDir: path.join(app.getPath('userData'), 'temp'),
      onChange: (value) => {
        state.fullscreen = value;
        updateVisibility();
      },
      onError: failed,
    });
  } catch (err) {
    failed(err.message);
  }
}

function setDragging(on) {
  clearInterval(dragTimer);
  if (on) {
    const cursor = screen.getCursorScreenPoint();
    const [x, y] = win.getPosition();
    const offset = { x: cursor.x - x, y: cursor.y - y };
    dragTimer = setInterval(() => {
      const p = screen.getCursorScreenPoint();
      place({ x: p.x - offset.x, y: p.y - offset.y });
    }, 16);
  } else if (dragTimer) {
    const [x, y] = win.getPosition();
    Object.assign(settings, keepOnScreen({ x, y }));
    save();
  }
  if (!on) dragTimer = null;
}

function createWindow() {
  win = new BrowserWindow({
    ...SIZE,
    show: false,
    frame: false,
    transparent: true,
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    hasShadow: false,
    focusable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false, // the spellchecker would download dictionaries
      devTools: false,
    },
  });
  win.setIgnoreMouseEvents(true, { forward: true });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('render-process-gone', (_e, details) => {
    logError(`renderer gone: ${details.reason}`);
    app.quit();
  });
  keepOnScreen(settings);
  win.once('ready-to-show', updateVisibility);
  win.loadFile(path.join(__dirname, 'index.html'));
}

function createTray() {
  tray = new Tray(trayIcon());
  tray.setToolTip('Персонажик');
  tray.setContextMenu(Menu.buildFromTemplate([
    {
      label: 'Показати / сховати',
      click: () => {
        state.manualHidden = !state.manualHidden;
        updateVisibility();
      },
    },
    {
      label: 'Ховати на повному екрані',
      type: 'checkbox',
      checked: settings.hideOnFullscreen,
      click: (item) => {
        settings.hideOnFullscreen = item.checked;
        save();
        updateWatcher();
        updateVisibility();
      },
    },
    { type: 'separator' },
    { label: 'Вийти', click: () => app.quit() },
  ]));
}

async function capture() {
  await new Promise((resolve) => setTimeout(resolve, 3000));
  const image = await win.webContents.capturePage();
  fs.writeFileSync(capturePath, image.toPNG());
  app.quit();
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.whenReady().then(() => {
    // The app is local only: refuse every network request and permission.
    session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
      callback({ cancel: !/^(file|devtools):/.test(details.url) });
    });
    session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));

    settingsFile = path.join(app.getPath('userData'), 'settings.json');
    settings = loadSettings(settingsFile);

    ipcMain.on('click-through', (_e, on) => win.setIgnoreMouseEvents(Boolean(on), { forward: true }));
    ipcMain.on('dragging', (_e, on) => setDragging(Boolean(on)));

    createWindow();
    createTray();
    updateWatcher();

    // A monitor was unplugged or its scaling changed.
    const recheck = () => keepOnScreen(settings.x === null ? null : settings);
    screen.on('display-removed', recheck);
    screen.on('display-metrics-changed', recheck);

    if (capturePath) win.webContents.once('did-finish-load', () => capture().catch((err) => {
      logError(err.message);
      app.quit();
    }));
  });
  app.on('will-quit', () => watcher?.stop());
}
