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
const { createRoster } = require('./lib/roster');
const { water } = require('./lib/flower');
const { activityAt, loadSchedule, saveSchedule, isFestive } = require('./lib/schedule');
const { createHelpers } = require('./helpers-window');
const { BROWSER_MEDIA, COLORS, cleanName, loadSettings, saveSettings } = require('./lib/settings');
const { watchClient } = require('./lib/faceit');
const { APP_ID, writeAutostart } = require('./lib/autostart');
const { createLauncher } = require('./launcher');
const { shouldShow } = require('./lib/visibility');
const { startWatch } = require('./watch');
const { trayIcon } = require('./tray-icon');

const sizeOf = (name) => ({ width: GRIDS[name].w * CELL, height: GRIDS[name].h * CELL });
const BASE = sizeOf('stand'); // the saved position is the top-left corner of this box
const APP_DIR = path.join(__dirname, '..');
const LABEL_ROW = 16; // px above the pet for its name
// The widest a session's name may be over the pet: the next desk's label starts just beyond half of it.
const TAG_MAX = 70;
const tracker = createTracker();
const brain = createBrain();
const roster = createRoster();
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
let peek = 0; // which way the video is while it works
let sessionTag = null; // the session's name over the pet while several sessions are busy
let festive = isFestive(new Date());
let spotNow = null; // where the brain last put the pet's home box
let cursorNear = false;
let helpers;
let report = null; // the watcher's latest line, in physical pixels
let files = { at: 0, schedule: null, games: [] }; // the user-editable files, read every few seconds
const state = { manualHidden: false, blocked: false, faceit: false };
let asleep = true; // hidden on purpose: nothing is watched and the cursor is not read
let cursorTimer = null;
let faceitWatch = null;
let launcher;
let claudeWas = 'idle';
let placed = { top: 0, side: 0, left: 0 }; // room around the pet in its window, taken by the name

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

// The window is the pet's box, plus room for its name when it has one.
const tag = () => sessionTag ?? settings.name;

function padding() {
  if (!tag()) return { top: 0, side: 0 };
  const wide = Math.min([...tag()].length * 8 + 12, sessionTag ? TAG_MAX : Infinity);
  return { top: LABEL_ROW, side: Math.max(0, Math.ceil((wide - sizeOf(scene).width) / 2)) };
}

// Always pass the size too: moving between screens with different scaling can otherwise resize the window.
function place(pos) {
  const { top, side } = padding();
  const { width, height } = sizeOf(scene);
  // At the edge of a screen the name moves inwards instead of being cut off: the pet stays put.
  let left = side;
  if (side > 0) {
    const area = screen.getDisplayMatching({ x: Math.round(pos.x), y: Math.round(pos.y), width, height }).workArea;
    const x = Math.max(area.x, Math.min(pos.x - side, area.x + area.width - width - 2 * side));
    left = Math.round(Math.max(0, Math.min(2 * side, pos.x - x)));
  }
  const shifted = left !== placed.left;
  placed = { top, side, left };
  const next = { x: pos.x - left, y: pos.y - top, width: width + 2 * side, height: height + top };
  // Moving a transparent window costs processor time: only when it really goes somewhere.
  const now = win.getBounds();
  if (Object.keys(next).some((key) => next[key] !== now[key])) win.setBounds(next);
  if (shifted) send(); // where the pet is drawn inside its window
}

// The window without the room for the name: everything else thinks in these.
function petBounds() {
  const { x, y, width, height } = win.getBounds();
  return { x: x + placed.left, y: y + placed.top, width: width - 2 * placed.side, height: height - placed.top };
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
  win.webContents.send('scene', { scene, flip, peek, festive, color: settings.color, growth: settings.flower.stage, name: tag(), narrow: Boolean(sessionTag), side: placed.left });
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
  if (!win || win.isDestroyed() || dragTimer || asleep) return;
  const started = performance.now();
  hearClaude();
  const now = Date.now();
  readFiles(now);
  const areas = workAreas();
  const seen = report
    ? convert(report)
    : { screens: areas.map(() => ({ full: false })), fg: { exe: '', screen: 0 }, windows: [], media: [] };
  const watching = detector.update(seen, now, files.games, settings.browserMedia);
  const full = areas.map((_, i) => Boolean(seen.screens[i]?.full));
  const blockedScreens = new Set(full.flatMap((value, i) => (value ? [i] : [])));
  const crew = roster.update(tracker.active(now), tracker.helpers(now), settings.color);
  const frame = brain.tick({
    now,
    claude: crew.state, // the pet's own session; the others have bugs of their own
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
  if (frame.scene === 'flower' && !frame.hidden) {
    const grown = water(settings.flower, new Date(now));
    if (grown !== settings.flower) {
      settings.flower = grown;
      save();
      if (scene === 'flower') send(); // otherwise the change of scene below sends it
    }
  }
  const holidays = isFestive(new Date(now));
  if (frame.scene !== scene || frame.flip !== flip || frame.peek !== peek || holidays !== festive || crew.label !== sessionTag) {
    scene = frame.scene;
    flip = frame.flip;
    peek = frame.peek;
    festive = holidays;
    sessionTag = crew.label;
    send();
  }
  if (frame.hidden) updateVisibility(); // hide first: never move a visible pet onto a game
  show(frame, frame.moving);
  updateVisibility();
  // A game may be "always on top" too and cover the pet: climb back above it.
  if ((watching || full.some(Boolean)) && win.isVisible()) win.moveTop();
  // A moving pet leaves its helpers where they are until it arrives.
  if (!frame.moving) helpers.update(crew);
  // Come back at once when a video or game has been seen for long enough.
  const due = detector.due(now) ?? Infinity;
  const wait = Math.min(due, win.isVisible() ? frame.wait : 1000);
  // While it moves, the time this step took comes off the wait, or it would miss the next clock tick.
  nextTimer = setTimeout(refresh, frame.moving ? Math.max(1, wait - (performance.now() - started)) : Math.max(16, wait));
}

async function listen() {
  const file = path.join(app.getPath('userData'), 'server.json');
  const token = loadToken(file);
  try {
    const server = await startServer({
      token,
      onEvent: (event) => {
        tracker.apply(event, Date.now());
        hearClaude();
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
  launcher?.statusChanged();
}

// One soft tone when Claude starts waiting, none while it keeps waiting.
function hearClaude() {
  const claude = tracker.state(Date.now());
  if (claude === claudeWas) return;
  claudeWas = claude;
  if (claude === 'ask' && settings.sound && !asleep) win.webContents.send('chime');
  launcher?.statusChanged();
}

// Stopped by the user or during FACEIT: hide, and stop watching windows, media and the cursor.
function applyPause() {
  const pause = state.manualHidden || state.faceit;
  if (pause === asleep) {
    updateVisibility();
    launcher?.statusChanged();
    return;
  }
  asleep = pause;
  if (pause) {
    clearTimeout(nextTimer);
    clearInterval(cursorTimer);
    watcher?.stop();
    watcher = null;
    report = null;
    updateVisibility();
  } else {
    startWatcher();
    cursorTimer = setInterval(sendCursor, 50);
    updateVisibility();
    refresh();
  }
  launcher?.statusChanged();
}

function setStopped(stopped) {
  state.manualHidden = stopped;
  applyPause();
}

function checkFaceit() {
  faceitWatch?.stop();
  faceitWatch = null;
  if (!settings.faceit) {
    state.faceit = false;
    applyPause();
    return;
  }
  faceitWatch = watchClient({
    names: settings.faceitProcesses,
    onError: logError,
    onResult: (running) => {
      state.faceit = running;
      applyPause();
    },
  });
}

const SWITCHES = ['calm', 'hideOnFullscreen', 'sound', 'faceit', 'autostart'];

// One change from the tray or the settings window. Values are checked here.
function change(key, value) {
  if (SWITCHES.includes(key) && typeof value === 'boolean') {
    if (key === 'autostart') writeAutostart(app, process.execPath, APP_DIR, value);
    else settings[key] = value;
  } else if (key === 'color' && COLORS.includes(value)) settings.color = value;
  else if (key === 'browserMedia' && BROWSER_MEDIA.includes(value)) settings.browserMedia = value;
  else if (key === 'name' && typeof value === 'string') settings.name = cleanName(value);
  else throw new Error(`unknown setting ${String(key).slice(0, 40)}`);
  if (key !== 'autostart') save();
  if (key === 'faceit') checkFaceit();
  if (key === 'color') {
    tray.setImage(trayIcon(settings.color));
  }
  if (key === 'color' || key === 'name') send();
  buildMenu();
  refresh();
}

function setSchedule(data) {
  saveSchedule(scheduleFile, data);
  files.at = 0; // read it again at once
  refresh();
}

const status = () => ({
  pet: state.manualHidden ? 'stopped' : state.faceit ? 'faceit' : state.blocked ? 'fullscreen' : 'shown',
  claude: tracker.state(Date.now()),
});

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
    const { x, y } = petBounds();
    const offset = { x: cursor.x - x, y: cursor.y - y };
    dragTimer = setInterval(() => {
      const p = screen.getCursorScreenPoint();
      place({ x: p.x - offset.x, y: p.y - offset.y });
    }, 14); // one clock tick, as when it walks
  } else if (dragTimer) {
    dragTimer = null;
    const bounds = petBounds();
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
      autoplayPolicy: 'no-user-gesture-required', // the pet is never clicked before its tone
    },
  });
  win.setAlwaysOnTop(true, 'screen-saver'); // the highest level, above fullscreen windows
  win.setIgnoreMouseEvents(true);
  win.on('closed', () => clearInterval(cursorTimer));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('render-process-gone', (_e, details) => {
    logError(`renderer gone: ${details.reason}`);
    app.quit();
  });
  show(homeSpot(), false);
  // Nothing is shown or watched until it is known that FACEIT is not running.
  win.once('ready-to-show', () => {
    state.faceit = settings.faceit;
    checkFaceit();
  });
  win.webContents.on('did-finish-load', send);
  win.loadFile(path.join(__dirname, 'index.html'));
}

function buildMenu() {
  const toggle = (label, key) => ({ label, type: 'checkbox', checked: settings[key], click: (item) => change(key, item.checked) });
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Налаштування', click: () => launcher.open() },
    { label: 'Показати / сховати', click: () => setStopped(!state.manualHidden) },
    toggle('Ховати на повному екрані', 'hideOnFullscreen'),
    toggle('Спокійний режим', 'calm'),
    { type: 'separator' },
    { label: 'Вийти', click: () => app.quit() },
  ]));
}

function createTray() {
  tray = new Tray(trayIcon(settings.color));
  tray.setToolTip('Персонажик');
  buildMenu();
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.setAppUserModelId(APP_ID); // also the name of the autostart entry
  app.on('second-instance', (_e, argv) => {
    if (argv.includes('--launcher')) app.whenReady().then(() => launcher?.open());
  });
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

    const fromPet = (e) => e.sender === win.webContents;
    ipcMain.on('click-through', (e, on) => fromPet(e) && win.setIgnoreMouseEvents(Boolean(on)));
    ipcMain.on('dragging', (e, on) => fromPet(e) && setDragging(Boolean(on)));

    createWindow();
    helpers = createHelpers({
      pet: () => ({
        isDestroyed: () => win.isDestroyed(),
        isVisible: () => win.isVisible(),
        moveTop: () => win.moveTop(),
        getBounds: petBounds,
      }),
      areaOf: (bounds) => screen.getDisplayMatching(bounds).workArea,
      gap: sizeOf('work').width / 2,
      onError: logError,
    });
    createTray();
    launcher = createLauncher({
      appDir: APP_DIR,
      settings: () => settings,
      schedule: () => loadSchedule(scheduleFile),
      status,
      change,
      setSchedule,
      setStopped,
      logError,
    });
    listen();
    if (process.argv.includes('--launcher')) launcher.open();

    // A monitor was plugged or unplugged, or its scaling changed (games do that too).
    screen.on('display-removed', refresh);
    screen.on('display-added', refresh);
    screen.on('display-metrics-changed', refresh);
  });
  app.on('will-quit', () => {
    faceitWatch?.stop();
    watcher?.stop();
  });
}
