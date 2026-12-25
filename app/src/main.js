const { app, BrowserWindow, Menu, Tray, dialog, ipcMain, screen: electronScreen, session } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { CELL, GRIDS, PET_RIGHT } = require('./pet');
const { clampPosition, sceneBounds, dragHome } = require('./lib/position');
const { createBrain, isNear } = require('./lib/brain');
const { findLedges } = require('./lib/ledges');
const { createWatcher, loadGames } = require('./lib/watching');
const { loadToken, writeServerFile, startServer } = require('./lib/server');
const { createTracker } = require('./lib/states');
const { createRoster } = require('./lib/roster');
const { editProject } = require('./lib/projects');
const { water } = require('./lib/flower');
const { activityAt, loadSchedule, saveSchedule, isFestive } = require('./lib/schedule');
const { AT_WORK, WIDE_SCENES, roomScene, cleanBirthday, wearsScarf } = require('./lib/holidays');
const { createHelpers } = require('./helpers-window');
const { BROWSER_MEDIA, COLORS, cleanName, loadSettings, saveSettings } = require('./lib/settings');
const { watchClient } = require('./lib/faceit');
const { APP_ID, writeAutostart } = require('./lib/autostart');
const { createLauncher } = require('./launcher');
const { shouldShow } = require('./lib/visibility');
const { PREVIEW_MS, isAnimation, keepPreview } = require('./previews');
const { backend, toDip, x11Relaunch } = require('./lib/platform');
const { startWatcher: startSystemWatcher } = require('./lib/platform/watcher');
const { collect, toolNotice } = require('./lib/platform/diagnostics');
const { createPlacement } = require('./lib/platform/placement');
const { trayIcon } = require('./tray-icon');

const sizeOf = (name) => ({ width: GRIDS[name].w * CELL, height: GRIDS[name].h * CELL });
const BASE = sizeOf('stand'); // the saved position is the top-left corner of this box
const APP_DIR = path.join(__dirname, '..');
const LABEL_ROW = 16; // px above the pet for its name
// The widest a session's name may be over the pet: the next desk's label starts just beyond half of it.
const TAG_MAX = 72;
const tracker = createTracker();
const brain = createBrain();
const roster = createRoster();
const detector = createWatcher();
// Through XWayland the pointer is unknown while it is over other windows, so the pet's window could
// never learn that the pointer came back to it: it stays clickable there.
const clickThrough = !['xwayland', 'wayland'].includes(backend());
const screen = createPlacement(electronScreen); // Electron's own, except on Linux

let win;
let tray;
let settings;
let settingsFile;
let scheduleFile;
let gamesFile;
let watcher = null;
let dragTimer = null;
let dragFrom = null; // the cursor and the pet's spot when the drag began
let nextTimer = null;
let scene = 'stand';
let flip = false;
let peek = 0; // which way the video is while it works
let sessionTag = null; // what tells the pet's session apart (title or «гілка N»); null: the pet's own name
let petColor = null; // the colour of the project of the pet's session, while there is one
let festive = isFestive(new Date());
let scarf = false; // worn after the present is opened
let seated = false; // in a feast, already at its laptop
let room = 'work'; // the scene whose width the other desks leave free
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
let preview = null; // { scene, until }: the animation the user asked to see
let petClaude = 'idle'; // the state of the pet's own session
let placed = { top: 0, side: 0, left: 0, roof: 0 }; // room around the pet in its window, taken by the name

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

// How far right of the middle of its window the pet itself is drawn.
const offCentre = () => (PET_RIGHT[scene] ?? 0) * CELL;

// The window is the pet's box, plus room for its name when it has one.
const tag = () => sessionTag ?? settings.name;

function padding() {
  if (!tag()) return { top: 0, side: 0 };
  const wide = Math.min([...tag()].length * 8 + 12, sessionTag ? TAG_MAX : Infinity);
  return { top: LABEL_ROW, side: Math.max(0, Math.ceil(offCentre() + (wide - sizeOf(scene).width) / 2)) };
}

// Always pass the size too: moving between screens with different scaling can otherwise resize the window.
function place(pos) {
  const { top, side } = padding();
  const { width, height } = sizeOf(scene);
  // At the edge of a screen the name moves inwards instead of being cut off: the pet stays put.
  let left = side;
  let roof = 0; // how much of the window is above the screen: the name stays below that
  const area = top > 0 && screen.getDisplayMatching({ x: Math.round(pos.x), y: Math.round(pos.y), width, height }).workArea;
  if (area) roof = Math.round(Math.max(0, area.y - (pos.y - top)));
  if (side > 0) {
    const x = Math.max(area.x, Math.min(pos.x - side, area.x + area.width - width - 2 * side));
    left = Math.round(Math.max(0, Math.min(2 * side, pos.x - x)));
  }
  const shifted = left !== placed.left || roof !== placed.roof;
  placed = { top, side, left, roof };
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
  win.webContents.send('scene', { scene, flip, peek, festive, scarf, seated, color: petColor ?? settings.color, growth: settings.flower.stage, name: tag(), narrow: Boolean(sessionTag), side: placed.left, roof: placed.roof });
}

const screenOf = (rect) => {
  const { id } = screen.getDisplayMatching(rect);
  return Math.max(0, displays().findIndex((d) => d.id === id));
};

// The watcher speaks physical pixels and its own monitor order.
function convert(raw) {
  const dip = (r) => toDip(screen, { x: r.x, y: r.y, width: r.width, height: r.height });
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
  const crew = roster.update(tracker.active(now), tracker.helpers(now), settings.color, settings.projects, tracker.alive(now));
  if (crew.projects !== settings.projects) {
    settings.projects = crew.projects;
    save();
    launcher?.changed();
  }
  const wasAsking = petClaude === 'ask';
  petClaude = crew.state;
  const wasPreview = preview;
  preview = keepPreview(preview, now, crew.state);
  const idle = activityAt(new Date(now), files.schedule, settings.birthday);
  room = roomScene(idle, watching, preview?.scene, (name) => sizeOf(name).width);
  const frame = brain.tick({
    now,
    claude: crew.state, // the pet's own session; the others have bugs of their own
    idle,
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
    preview: preview?.scene,
  });

  if (frame.hidden) preview = null;
  state.blocked = frame.hidden;
  if (preview !== wasPreview || wasAsking !== (petClaude === 'ask')) launcher?.statusChanged();
  spotNow = frame.hidden ? null : { x: frame.x, y: frame.y };
  if (frame.scene === 'flower' && !frame.hidden && !preview) { // only looking does not water it
    const grown = water(settings.flower, new Date(now));
    if (grown !== settings.flower) {
      settings.flower = grown;
      save();
      if (scene === 'flower') send(); // otherwise the change of scene below sends it
    }
  }
  const holidays = isFestive(new Date(now));
  const dressed = wearsScarf(new Date(now), settings.birthday);
  if (frame.scene !== scene || frame.flip !== flip || frame.peek !== peek || holidays !== festive || dressed !== scarf || frame.seated !== seated || crew.label !== sessionTag || crew.color !== petColor) {
    scene = frame.scene;
    flip = frame.flip;
    peek = frame.peek;
    festive = holidays;
    scarf = dressed;
    seated = frame.seated;
    sessionTag = crew.label;
    petColor = crew.color;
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
  const wait = Math.min(due, win.isVisible() ? frame.wait : 1000, preview ? preview.until - now : Infinity);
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
    preview = null;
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
  else if (key === 'project') settings.projects = editProject(settings.projects, value);
  else if (key === 'browserMedia' && BROWSER_MEDIA.includes(value)) settings.browserMedia = value;
  else if (key === 'name' && typeof value === 'string') settings.name = cleanName(value);
  else if (key === 'birthday' && typeof value === 'string') {
    const birthday = cleanBirthday(value);
    if (birthday === null) throw new Error('День народження вкажіть як ДД.ММ, наприклад 01.01.');
    settings.birthday = birthday;
  }
  else throw new Error(`unknown setting ${String(key).slice(0, 40)}`);
  if (key !== 'autostart') save();
  if (key === 'faceit') checkFaceit();
  if (key === 'color') {
    petColor = null; // worked out again by the refresh below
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
  preview: preview?.scene ?? null,
  asking: petClaude === 'ask',
});

// Shows one animation for a while; null stops it.
function playPreview(scene) {
  if (scene === null) preview = null;
  else {
    if (!isAnimation(scene)) throw new Error('unknown animation');
    if (asleep || state.blocked) throw new Error('Жучок зараз схований, тому показати анімацію не може.');
    if (petClaude === 'ask') throw new Error('Claude чекає на вас: анімацію можна буде показати після відповіді.');
    preview = { scene, until: Date.now() + PREVIEW_MS };
  }
  refresh();
}

function startWatcher() {
  const failed = (message) => {
    logError(message);
    report = null; // the pet stays visible and simply knows nothing about the screens
    refresh();
  };
  try {
    watcher = startSystemWatcher({
      tempDir: path.join(app.getPath('userData'), 'temp'),
      screen,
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
    dragFrom = { cursor, spot: spotNow ?? homeSpot() };
    const { x, y } = petBounds();
    const offset = { x: cursor.x - x, y: cursor.y - y };
    dragTimer = setInterval(() => {
      const p = screen.getCursorScreenPoint();
      place({ x: p.x - offset.x, y: p.y - offset.y });
    }, 14); // one clock tick, as when it walks
  } else if (dragTimer) {
    dragTimer = null;
    const home = dragHome(dragFrom.spot, dragFrom.cursor, screen.getCursorScreenPoint(), BASE, workAreas());
    if (home) {
      Object.assign(settings, home);
      save();
      brain.drop(home, Date.now());
    }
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
  if (clickThrough) win.setIgnoreMouseEvents(true);
  screen.manage?.(win, 'Персонажик: жучок');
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

// For a pet that cannot be seen (Linux): the next monitor.
function recoverPet() {
  const home = screen.recover(settings, BASE);
  Object.assign(settings, home);
  save();
  brain.drop(home, Date.now());
  refresh();
}

const linuxNotice = () => ({
  text: [screen.status?.().text, toolNotice(watcher?.status?.())].filter(Boolean).join(' '),
  recover: Boolean(screen.status?.().several),
});

function buildMenu() {
  const toggle = (label, key) => ({ label, type: 'checkbox', checked: settings[key], click: (item) => change(key, item.checked) });
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Налаштування', click: () => launcher.open() },
    { label: 'Показати / сховати', click: () => setStopped(!state.manualHidden) },
    toggle('Ховати на повному екрані', 'hideOnFullscreen'),
    toggle('Спокійний режим', 'calm'),
    ...(screen.status?.().several ? [{ label: 'Жучка не видно? На інший монітор', click: recoverPet }] : []),
    { type: 'separator' },
    { label: 'Вийти', click: () => app.quit() },
  ]));
}

function createTray() {
  tray = new Tray(trayIcon(settings.color));
  tray.setToolTip('Персонажик');
  buildMenu();
}

const x11Args = x11Relaunch();

if (x11Args) {
  process.env.PERSONAZHYK_X11_RELAUNCH = '1';
  app.relaunch({ args: x11Args });
  app.exit(0);
} else if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  delete process.env.PERSONAZHYK_X11_RELAUNCH;
  if (process.platform === 'win32') app.setAppUserModelId(APP_ID); // also the name of the autostart entry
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
    ipcMain.on('click-through', (e, on) => fromPet(e) && clickThrough && win.setIgnoreMouseEvents(Boolean(on)));
    ipcMain.on('dragging', (e, on) => fromPet(e) && setDragging(Boolean(on)));
    ipcMain.on('open-animations', (e) => fromPet(e) && launcher?.open('anim'));

    screen.prefer?.(settings);
    createWindow();
    screen.onLost?.(() => launcher?.open('home'));
    helpers = createHelpers({
      manage: (window, bounds) => screen.manage?.(window, 'Персонажик: ряд', bounds),
      pet: () => ({
        isDestroyed: () => win.isDestroyed(),
        isVisible: () => win.isVisible(),
        moveTop: () => win.moveTop(),
        // During a feast or a wide preview the desks are laid out around that scene, whatever is shown
        // meanwhile. Any other preview, wider or lower than usual, must not move them.
        getBounds: () => {
          if (spotNow && WIDE_SCENES.has(room)) return sceneBounds(spotNow, BASE, sizeOf(room), workAreas());
          return preview && spotNow ? { ...spotNow, ...BASE } : petBounds();
        },
      }),
      areaOf: (bounds) => screen.getDisplayMatching(bounds).workArea,
      // Beside a wide holiday scene the other desks stand further out. A wide preview moves them out too.
      gap: () => sizeOf(room).width / 2,
      // Which side the manager takes follows the feast, not the scene: a question must not move the desks.
      offCentre: () => (PET_RIGHT[AT_WORK[room] ?? room] ?? 0) * CELL,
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
      playPreview,
      logError,
      linuxNotice,
      recoverPet,
      about: (hooks) => collect({
        appDir: APP_DIR,
        version: app.getVersion(),
        hooks,
        watcher: watcher?.status?.() ?? null,
        petState: status().pet,
        placement: screen.status?.() ?? null,
        errorLog: path.join(app.getPath('userData'), 'error.log'),
      }),
    });
    listen();
    if (process.argv.includes('--launcher')) launcher.open();

    // A monitor was plugged or unplugged, or its scaling changed (games do that too).
    screen.on('display-removed', refresh);
    screen.on('display-added', refresh);
    screen.on('display-metrics-changed', refresh);
  }).catch((err) => {
    // A start that fails half way must not be silent.
    logError(`cannot start: ${err.stack ?? err.message}`);
    dialog.showErrorBox('Персонажик не запустився', err.message);
    app.exit(1);
  });
  app.on('will-quit', () => {
    faceitWatch?.stop();
    watcher?.stop();
  });
}
