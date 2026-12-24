const { app, BrowserWindow, Menu, Tray, ipcMain, screen, session } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { CELL, GRIDS } = require('./pet');
const { clampPosition, sceneBounds, homeOf } = require('./lib/position');
const { loadToken, writeServerFile, startServer } = require('./lib/server');
const { createTracker } = require('./lib/states');
const { activityAt, loadSchedule } = require('./lib/schedule');
const { createHelpers } = require('./helpers-window');
const { loadSettings, saveSettings } = require('./lib/settings');
const { shouldShow } = require('./lib/visibility');
const { watchFullscreen } = require('./fullscreen');
const { trayIcon } = require('./tray-icon');

const sizeOf = (name) => ({ width: GRIDS[name].w * CELL, height: GRIDS[name].h * CELL });
const BASE = sizeOf('stand'); // the saved position is the top-left corner of this box
const tracker = createTracker();

let win;
let tray;
let settings;
let settingsFile;
let scheduleFile;
let watcher = null;
let dragTimer = null;
let home; // where the pet is
let scene = 'stand';
let helpers;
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
  win.setBounds({ ...pos, ...sizeOf(scene) });
}

function workAreas() {
  const primary = screen.getPrimaryDisplay();
  const others = screen.getAllDisplays().filter((d) => d.id !== primary.id);
  return [primary, ...others].map((d) => d.workArea);
}

function showScene() {
  place(sceneBounds(home, BASE, sizeOf(scene), workAreas()));
}

function keepOnScreen(pos) {
  home = clampPosition(pos, BASE, workAreas());
  showScene();
}

// Picks the scene from what Claude is doing and seats the helpers. Waits while the pet is being dragged.
function refresh() {
  if (!win || win.isDestroyed() || dragTimer) return;
  const now = Date.now();
  const state = tracker.state(now);
  const next = state === 'idle' ? activityAt(new Date(now), loadSchedule(scheduleFile)) : state;
  if (next !== scene) {
    scene = next;
    showScene();
    win.webContents.send('scene', scene);
  }
  helpers.update(tracker.helpers(now));
}

async function listen() {
  const file = path.join(app.getPath('userData'), 'server.json');
  const token = loadToken(file);
  try {
    const server = await startServer({
      token,
      onEvent: (event) => {
        tracker.apply(event, Date.now());
        refresh();
      },
    });
    server.on('error', (err) => logError(`event server: ${err.message}`));
    writeServerFile(file, { port: server.address().port, token });
    app.on('will-quit', () => {
      try {
        writeServerFile(file, { token }); // the port is not ours any more
      } catch (err) {
        logError(`cannot update server.json: ${err.message}`);
      }
    });
  } catch (err) {
    logError(`cannot listen for Claude events: ${err.message}`);
  }
}

function updateVisibility() {
  const show = shouldShow({ ...state, hideOnFullscreen: settings.hideOnFullscreen });
  if (show === win.isVisible()) return;
  if (show) win.showInactive(); // never take the focus
  else {
    setDragging(false); // a hidden window gets no pointerup
    win.hide();
  }
  helpers?.update(); // they hide and come back with the pet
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
    dragTimer = null;
    keepOnScreen(homeOf(win.getBounds(), BASE));
    Object.assign(settings, home);
    save();
    refresh();
  }
}

// Click-through is decided by the renderer from this. Polling avoids { forward: true },
// which makes Electron install a system-wide mouse hook.
function sendCursor() {
  if (!win.isVisible()) return;
  const cursor = screen.getCursorScreenPoint();
  const { x, y } = win.getContentBounds();
  win.webContents.send('cursor', { x: cursor.x - x, y: cursor.y - y });
}

function createWindow() {
  win = new BrowserWindow({
    ...BASE,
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
  win.setIgnoreMouseEvents(true);
  const cursorTimer = setInterval(sendCursor, 50);
  win.on('closed', () => clearInterval(cursorTimer));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('render-process-gone', (_e, details) => {
    logError(`renderer gone: ${details.reason}`);
    app.quit();
  });
  keepOnScreen(settings);
  win.once('ready-to-show', updateVisibility);
  win.webContents.on('did-finish-load', () => win.webContents.send('scene', scene));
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
    scheduleFile = path.join(app.getPath('userData'), 'schedule.json');

    ipcMain.on('click-through', (_e, on) => win.setIgnoreMouseEvents(Boolean(on)));
    ipcMain.on('dragging', (_e, on) => setDragging(Boolean(on)));

    createWindow();
    helpers = createHelpers({
      pet: () => win,
      areaOf: (bounds) => screen.getDisplayMatching(bounds).workArea,
      gap: sizeOf('work').width / 2,
      onError: logError,
    });
    createTray();
    updateWatcher();
    refresh();
    listen();
    setInterval(refresh, 5000); // for what changes without an event: the clock and expiry

    // A monitor was unplugged or its scaling changed.
    const recheck = () => {
      keepOnScreen(settings.x === null ? null : settings);
      refresh();
    };
    screen.on('display-removed', recheck);
    screen.on('display-metrics-changed', recheck);
  });
  app.on('will-quit', () => watcher?.stop());
}
