const { app, BrowserWindow, Menu, Tray, ipcMain, screen, session } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { CELL, GRIDS } = require('./pet');
const { clampPosition, sceneBounds, homeOf } = require('./lib/position');
const { createBrain, isNear } = require('./lib/brain');
const { findLedges } = require('./lib/ledges');
const { createWatcher, loadGames } = require('./lib/watching');
const { loadToken, writeServerFile, startServer } = require('./lib/server');
const { createTracker } = require('./lib/states');
const { activityAt, loadSchedule, isFestive } = require('./lib/schedule');
const { createHelpers } = require('./helpers-window');
const { loadSettings, saveSettings } = require('./lib/settings');
const { shouldShow } = require('./lib/visibility');
const { startWatch } = require('./watch');
const { trayIcon } = require('./tray-icon');

const sizeOf = (name) => ({ width: GRIDS[name].w * CELL, height: GRIDS[name].h * CELL });
const BASE = sizeOf('stand'); // the saved position is the top-left corner of this box
const tracker = createTracker();
const brain = createBrain();
const detector = createWatcher();

let win;
let tray;
let settings;
let settingsFile;
let scheduleFile;
let gamesFile;
let watcher = null;
let dragTimer = null;
let nextTimer = null;
let scene = 'stand';
let flip = false;
let festive = isFestive(new Date());
let spotNow = null; // where the brain last put the pet's home box
let cursorNear = false;
let helpers;
let report = null; // the watcher's latest line, in physical pixels
let files = { at: 0, schedule: null, games: [] }; // the user-editable files, read every few seconds
const state = { manualHidden: false, blocked: false };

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

const below = () => (GRIDS[scene].below ?? 0) * CELL; // what hangs under the ground line

function displays() {
  const primary = screen.getPrimaryDisplay();
  return [primary, ...screen.getAllDisplays().filter((d) => d.id !== primary.id)];
}

const workAreas = () => displays().map((d) => d.workArea);

const homeSpot = () => clampPosition(settings, BASE, workAreas());

// Puts the window of the current scene where the pet is. While it moves it may cross the border
// between two screens, so only the top is held then.
function show(pos, moving) {
  const size = sizeOf(scene);
  const areas = workAreas();
  if (moving) {
    const x = Math.round(pos.x + (BASE.width - size.width) / 2);
    const top = Math.min(...areas.map((a) => a.y));
    place({ x, y: Math.max(top, pos.y + BASE.height - size.height + below()) });
  } else {
    const bounds = sceneBounds(pos, BASE, size, areas);
    place({ x: bounds.x, y: bounds.y + below() });
  }
}

function send() {
  win.webContents.send('scene', { scene, flip, festive });
}

const screenOf = (rect) => {
  const { id } = screen.getDisplayMatching(rect);
  return Math.max(0, displays().findIndex((d) => d.id === id));
};

// The watcher speaks physical pixels and its own monitor order.
function convert(raw) {
  const dip = (r) => screen.screenToDipRect(null, { x: r.x, y: r.y, width: r.width, height: r.height });
  const screens = workAreas().map(() => ({ full: false, cover: 0 }));
  for (const s of raw.screens) if (s.full) screens[screenOf(dip(s))] = { full: true, cover: s.cover };
  return {
    screens,
    fg: raw.fg ? { exe: raw.fg.exe, screen: screenOf(dip(raw.fg.monitor)) } : { exe: '', screen: 0 },
    windows: raw.windows.map((w) => ({ ...dip(w), id: w.id, max: w.max })),
    media: raw.media,
    display: raw.display,
  };
}

function readFiles(now) {
  if (now - files.at < 5000) return;
  files = { at: now, schedule: loadSchedule(scheduleFile), games: loadGames(gamesFile) };
}

// One step of the pet's life: ask the brain, apply the answer, come back when it says.
// Waits while the pet is being dragged.
function refresh() {
  clearTimeout(nextTimer);
  if (!win || win.isDestroyed() || dragTimer) return;
  const now = Date.now();
  readFiles(now);
  const areas = workAreas();
  const seen = report
    ? convert(report)
    : { screens: areas.map(() => ({ full: false })), fg: { exe: '', screen: 0 }, windows: [], media: [] };
  const watching = detector.update(seen, now, files.games);
  const full = areas.map((_, i) => Boolean(seen.screens[i]?.full));
  const blockedScreens = new Set(full.flatMap((value, i) => (value ? [i] : [])));
  const frame = brain.tick({
    now,
    claude: tracker.state(now),
    idle: activityAt(new Date(now), files.schedule),
    watching,
    full,
    ledges: findLedges(seen.windows, areas, BASE, blockedScreens),
    music: detector.music(),
    areas,
    home: homeSpot(),
    size: BASE,
    calm: settings.calm,
    cursor: win.isVisible() ? screen.getCursorScreenPoint() : null,
    hideOnFullscreen: settings.hideOnFullscreen,
  });

  state.blocked = frame.hidden;
  spotNow = frame.hidden ? null : { x: frame.x, y: frame.y };
  const holidays = isFestive(new Date(now));
  if (frame.scene !== scene || frame.flip !== flip || holidays !== festive) {
    scene = frame.scene;
    flip = frame.flip;
    festive = holidays;
    send();
  }
  if (frame.hidden) updateVisibility(); // hide first: never move a visible pet onto a game
  show(frame, frame.moving);
  updateVisibility();
  // A game may be "always on top" too and cover the pet: climb back above it.
  if ((watching || full.some(Boolean)) && win.isVisible()) win.moveTop();
  // A moving pet leaves its helpers where they are until it arrives.
  if (!frame.moving) helpers.update(tracker.helpers(now));
  nextTimer = setTimeout(refresh, win.isVisible() ? frame.wait : 1000);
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
  const show = shouldShow(state);
  if (show === win.isVisible()) return;
  if (show) win.showInactive(); // never take the focus
  else {
    setDragging(false); // a hidden window gets no pointerup
    win.hide();
  }
  helpers?.update(); // they hide and come back with the pet
}

function startWatcher() {
  const failed = (message) => {
    logError(message);
    report = null; // the pet stays visible and simply knows nothing about the screens
    refresh();
  };
  try {
    watcher = startWatch({
      tempDir: path.join(app.getPath('userData'), 'temp'),
      onReport: (raw) => {
        report = raw;
        refresh();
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
    clearTimeout(nextTimer); // the user wins over whatever the pet was doing
    const cursor = screen.getCursorScreenPoint();
    const [x, y] = win.getPosition();
    const offset = { x: cursor.x - x, y: cursor.y - y };
    dragTimer = setInterval(() => {
      const p = screen.getCursorScreenPoint();
      place({ x: p.x - offset.x, y: p.y - offset.y });
    }, 16);
  } else if (dragTimer) {
    dragTimer = null;
    const bounds = win.getBounds();
    const home = clampPosition(homeOf({ ...bounds, y: bounds.y - below() }, BASE), BASE, workAreas());
    Object.assign(settings, home);
    save();
    brain.drop(home, Date.now());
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
  // Wake the brain as soon as the cursor comes near, instead of at its next slow step.
  const near = spotNow !== null && isNear(cursor, spotNow, BASE);
  const arrived = near && !cursorNear;
  cursorNear = near;
  if (arrived) refresh();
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
  win.setAlwaysOnTop(true, 'screen-saver'); // the highest level, above fullscreen windows
  win.setIgnoreMouseEvents(true);
  const cursorTimer = setInterval(sendCursor, 50);
  win.on('closed', () => clearInterval(cursorTimer));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('render-process-gone', (_e, details) => {
    logError(`renderer gone: ${details.reason}`);
    app.quit();
  });
  show(homeSpot(), false);
  win.once('ready-to-show', () => {
    updateVisibility();
    refresh();
  });
  win.webContents.on('did-finish-load', send);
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
        refresh();
      },
    },
    {
      label: 'Ховати на повному екрані',
      type: 'checkbox',
      checked: settings.hideOnFullscreen,
      click: (item) => {
        settings.hideOnFullscreen = item.checked;
        save();
        refresh();
      },
    },
    {
      label: 'Спокійний режим',
      type: 'checkbox',
      checked: settings.calm,
      click: (item) => {
        settings.calm = item.checked;
        save();
        refresh();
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
    gamesFile = path.join(app.getPath('userData'), 'games.json');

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
    startWatcher();
    listen();

    // A monitor was plugged or unplugged, or its scaling changed (games do that too).
    screen.on('display-removed', refresh);
    screen.on('display-added', refresh);
    screen.on('display-metrics-changed', refresh);
  });
  app.on('will-quit', () => watcher?.stop());
}
