const { app, BrowserWindow, Menu, Tray, dialog, ipcMain, powerMonitor, screen: electronScreen, session } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { CELL, GRIDS, PET_RIGHT } = require('./pet');
const { clampPosition, sceneBounds, dragHome } = require('./lib/position');
const { createBrain, isNear } = require('./lib/brain');
const { toss } = require('./lib/motion');
const { createStroke, flick } = require('./lib/play');
const { findLedges } = require('./lib/ledges');
const { createWatcher, loadGames } = require('./lib/watching');
const { createReactions } = require('./lib/reactions');
const { SCENES: FAMILY_SCENES, roomThings, createFamily } = require('./lib/family');
const { createMemory, itemOpen } = require('./lib/memory');
const { createWeather } = require('./lib/weather');
const { createCloud, newChannel } = require('./lib/cloud');
const { writePlugin } = require('./lib/cloud-plugin');
const { HEIGHT: CLOUD_HEIGHT } = require('./lib/cloud-art');
const { loadToken, writeServerFile, startServer } = require('./lib/server');
const { createTracker } = require('./lib/states');
const { createRoster } = require('./lib/roster');
const { addProject, removeProject, editProject } = require('./lib/projects');
const { water } = require('./lib/flower');
const { activityAt, loadSchedule, saveSchedule, isFestive } = require('./lib/schedule');
const { AT_WORK, WIDE_SCENES, roomScene, feastMirrored, cleanBirthday, wearsScarf } = require('./lib/holidays');
const { createHelpers } = require('./helpers-window');
const { BROWSER_MEDIA, CITY_MAX, COLORS, cleanName, loadSettings, saveSettings } = require('./lib/settings');
const { watchClient } = require('./lib/faceit');
const { APP_ID, writeAutostart } = require('./lib/autostart');
const { createLauncher } = require('./launcher');
const { shouldShow } = require('./lib/visibility');
const { PREVIEW_MS, isAnimation, keepPreview } = require('./previews');
const { backend, toDip, x11Relaunch } = require('./lib/platform');
const { startWatcher: startSystemWatcher } = require('./lib/platform/watcher');
const { collect, toolNotice } = require('./lib/platform/diagnostics');
const { createPlacement } = require('./lib/platform/placement');
const { onAllSpaces } = require('./lib/platform/mac');
const { trayIcon } = require('./tray-icon');

const sizeOf = (name) => ({ width: GRIDS[name].w * CELL, height: GRIDS[name].h * CELL });
const BASE = sizeOf('stand'); // the saved position is the top-left corner of this box
const APP_DIR = path.join(__dirname, '..');
const LABEL_ROW = 16; // px above the pet for its name
// The desk scenes: only over these the cloud of a cloud session is drawn.
const CLOUD_SCENES = new Set(['work', 'ask', 'letter', 'energy', 'feastwork', 'birthdaywork']);
// The widest a session's name may be over the pet: the next desk's label starts just beyond half of it.
const TAG_MAX = 72;
const STROKE_MARGIN = 12; // px around the pet's box that still count as stroking it
const DESKS_EVERY = 200; // ms between updates of the desks while the pet is off playing
const PRESENT = 5 * 60; // s since the last input within which somebody is at the computer
// Why feeding or the game cannot happen, see brain.cannot.
const WHY = {
  hidden: 'Жучок зараз схований.',
  asking: 'Claude чекає на вас: спершу відповідь.',
  calm: 'У спокійному режимі жучок не бігає, тому гри немає.',
  watching: 'Зараз відео чи гра: жучок дивиться разом з вами, тому гри немає.',
  full: 'На екрані жучка щось на весь екран, тому гри немає.',
  game: 'Триває гра «Спіймай».',
  feast: 'Жучок зараз працює під час свята, спробуйте пізніше.',
  busy: 'Жучок зараз зайнятий, спробуйте за мить.',
};
const tracker = createTracker();
const brain = createBrain();
const roster = createRoster();
const detector = createWatcher();
const stroke = createStroke();
// Through XWayland the pointer is unknown while it is over other windows, so the pet's window could
// never learn that the pointer came back to it: it stays clickable there.
const clickThrough = !['xwayland', 'wayland'].includes(backend());
const reactions = createReactions();
// Seconds since the last key or mouse movement, never which. Under Wayland it cannot be trusted.
const idleTime = ['xwayland', 'wayland'].includes(backend()) ? null : () => powerMonitor.getSystemIdleTime();
const screen = createPlacement(electronScreen); // Electron's own, except on Linux

let win;
let family;
let memory;
let weather;
let cloud;
let petCloud = false; // the pet's own session runs in the cloud
let tray;
let settings;
let settingsFile;
let scheduleFile;
let gamesFile;
let watcher = null;
let dragTimer = null;
let dragFrom = null; // the cursor and the pet's spot when the drag began
let dragTrail = []; // where the cursor was lately, to tell a throw from a drag
let note = null; // words over the pet in place of its name: the score, «Я наївся!»
let menuShows = ''; // what the tray menu was built from
let desksBy = null; // the desks stay by this spot while the pet is off playing and on its way back
let desksAt = 0;
let fullScreens = []; // per screen: is something fullscreen there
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
    return true;
  } catch (err) {
    logError(`cannot save settings: ${err.message}`);
    return false;
  }
}

// How far right of the middle of its window the pet itself is drawn.
const offCentre = () => (PET_RIGHT[scene] ?? 0) * CELL * (flip ? -1 : 1); // negative: left of it

// The window is the pet's box, plus room for its name when it has one.
const tag = () => note ?? sessionTag ?? settings.name;
const narrow = () => Boolean(sessionTag) && !note; // beside the desks a session's name is cut short

const clouded = () => petCloud && CLOUD_SCENES.has(scene);

function padding() {
  // The name goes above the cloud.
  const over = clouded() ? Math.max(0, CLOUD_HEIGHT + 2 - sizeOf(scene).height) : 0;
  if (!tag()) return { top: over, side: 0 };
  const wide = Math.min([...tag()].length * 8 + 12, narrow() ? TAG_MAX : Infinity);
  return { top: over + LABEL_ROW, side: Math.max(0, Math.ceil(Math.abs(offCentre()) + (wide - sizeOf(scene).width) / 2)) };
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
  win.webContents.send('scene', { scene, flip, peek, festive, scarf, wear: settings.wear, seated, color: petColor ?? settings.color, growth: settings.flower.stage, things: roomThings(settings.family.days), name: tag(), narrow: narrow(), side: placed.left, roof: placed.roof, cloud: clouded() });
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

// Is somebody at the computer? Always taken as yes where that cannot be told.
const present = () => !idleTime || idleTime() < PRESENT;

function keepMemory() {
  if (memory.state() === settings.memory) return;
  settings.memory = memory.state();
  save();
  launcher?.changed();
}

// Cloud sessions are listened to only while switched on, and not while the pet is stopped.
const askCloud = () => cloud.update({ enabled: settings.cloud, channel: settings.cloudChannel, paused: asleep });

// The weather is asked only while switched on, and not while the pet is stopped.
const askWeather = (now) => weather.update({ enabled: settings.weather, city: settings.city, paused: asleep, now });

// The mouse's things cheer it up.
function care(what) {
  memory.care(what, Date.now());
  keepMemory();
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
  fullScreens = full;
  const blockedScreens = new Set(full.flatMap((value, i) => (value ? [i] : [])));
  const crew = roster.update(tracker.active(now), tracker.helpers(now), settings.color, settings.projects, tracker.alive(now));
  if (crew.projects !== settings.projects) {
    settings.projects = crew.projects;
    save();
    launcher?.changed();
  }
  const wasPetCloud = petCloud;
  petCloud = crew.cloud;
  const wasAsking = petClaude === 'ask';
  petClaude = crew.state;
  const wasPreview = preview;
  preview = keepPreview(preview, now, crew.state);
  const idle = activityAt(new Date(now), files.schedule, settings.birthday);
  const allFree = tracker.state(now) === 'idle'; // no other session works or asks either
  let reaction = null;
  if (settings.reactions) {
    reactions.see({ now, exe: seen.fg.exe, idle: idleTime, watching: Boolean(watching) });
    if (allFree) reaction = reactions.due(now);
  }
  family.see({ now, claude: crew.state, present });
  askWeather(now);
  // Its own work has scenes too; the others wait for every session to be free.
  if (allFree || crew.state === 'work') {
    // Something that has just happened goes before the rest of the occasional scenes.
    const remembered = memory.due(now, { present, sky: weather.sky(now), working: crew.state === 'work' });
    reaction = remembered?.news ? remembered : reaction ?? family.due(now) ?? remembered;
  }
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
    reaction,
  });
  if (frame.started) {
    reactions.shown(frame.started, now);
    family.shown(frame.started, now);
    memory.shown(frame.started, now);
  }
  if (frame.done) {
    reactions.done(frame.done);
    family.done(frame.done, now);
    memory.done(frame.done, now);
  }
  if (family.state() !== settings.family) {
    settings.family = family.state();
    save();
  }
  keepMemory();
  // Also while a family scene plays, the desks make room for it.
  room = roomScene(idle, watching, preview?.scene, (name) => sizeOf(name).width,
    Object.hasOwn(FAMILY_SCENES, frame.scene) ? frame.scene : null);

  if (frame.hidden) preview = null;
  state.blocked = frame.hidden;
  if (preview !== wasPreview || wasAsking !== (petClaude === 'ask')) launcher?.statusChanged();
  spotNow = frame.hidden ? null : { x: frame.x, y: frame.y };
  desksBy = frame.hidden ? null : frame.base ?? (frame.moving ? desksBy : null);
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
  if (frame.scene !== scene || frame.flip !== flip || frame.peek !== peek || holidays !== festive || dressed !== scarf || frame.seated !== seated || crew.label !== sessionTag || crew.color !== petColor || petCloud !== wasPetCloud || (frame.note ?? null) !== note) {
    scene = frame.scene;
    flip = frame.flip;
    peek = frame.peek;
    festive = holidays;
    scarf = dressed;
    seated = frame.seated;
    sessionTag = crew.label;
    petColor = crew.color;
    note = frame.note ?? null;
    send();
  }
  if (frame.hidden) updateVisibility(); // hide first: never move a visible pet onto a game
  show(frame, frame.moving);
  updateVisibility();
  // A game may be "always on top" too and cover the pet: climb back above it.
  if ((watching || full.some(Boolean)) && win.isVisible()) win.moveTop();
  // A moving pet leaves its helpers where they are until it arrives.
  // In the game the desks stay where its place is, and go on being updated.
  if (desksBy ? now - desksAt >= DESKS_EVERY : !frame.moving) {
    desksAt = now;
    helpers.update({ ...crew, calm: settings.calm });
  }
  noticeMenu();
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
        memory.event(event, Date.now());
        keepMemory();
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
    setDragging(false, false); // a hidden window gets no pointerup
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
    brain.forget();
    desksBy = null;
    noticeMenu();
    clearTimeout(nextTimer);
    clearInterval(cursorTimer);
    watcher?.stop();
    watcher = null;
    report = null;
    askWeather(Date.now()); // a lookup on its way goes no further
    askCloud();
    updateVisibility();
  } else {
    askCloud();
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

const SWITCHES = ['calm', 'hideOnFullscreen', 'sound', 'faceit', 'reactions', 'weather', 'cloud', 'autostart'];

// One change from the tray or the settings window. Values are checked here. May return words for
// the owner.
function change(key, value) {
  let note;
  if (SWITCHES.includes(key) && typeof value === 'boolean') {
    if (key === 'autostart') writeAutostart(app, process.execPath, APP_DIR, value);
    else settings[key] = value;
    if (key === 'cloud' && value) settings.cloudChannel ||= newChannel();
  } else if (key === 'color' && COLORS.includes(value)) settings.color = value;
  else if (key === 'cloudChannel') settings.cloudChannel = newChannel(); // the old name is given up
  else if (key === 'project') settings.projects = editProject(settings.projects, value);
  else if (key === 'addProject') {
    const busy = tracker.active(Date.now()).map((s) => s.folder).filter(Boolean);
    ({ list: settings.projects, note } = addProject(settings.projects, value, busy));
  } else if (key === 'removeProject') settings.projects = removeProject(settings.projects, value);
  else if (key === 'browserMedia' && BROWSER_MEDIA.includes(value)) settings.browserMedia = value;
  else if (key === 'name' && typeof value === 'string') settings.name = cleanName(value);
  else if (key === 'city' && typeof value === 'string') settings.city = cleanName(value, CITY_MAX);
  else if (key === 'wear' && (value === '' || itemOpen(value, memory.state().xp))) settings.wear = value;
  else if (key === 'birthday' && typeof value === 'string') {
    const birthday = cleanBirthday(value);
    if (birthday === null) throw new Error('День народження вкажіть як ДД.ММ, наприклад 01.01.');
    settings.birthday = birthday;
  }
  else throw new Error(`unknown setting ${String(key).slice(0, 40)}`);
  if (key !== 'autostart') save();
  if (key === 'faceit') checkFaceit();
  if (key === 'cloud' || key === 'cloudChannel') {
    if (!settings.cloud || key === 'cloudChannel') tracker.dropCloud();
    askCloud();
  }
  if (key === 'weather' || key === 'city') askWeather(Date.now()); // also while the pet is stopped
  if (key === 'color') {
    petColor = null; // worked out again by the refresh below
    tray.setImage(trayIcon(settings.color));
  }
  if (key === 'color' || key === 'name' || key === 'wear') send();
  buildMenu();
  refresh();
  return note;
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
  playing: brain.playing(),
});

const cannot = (what) => (asleep || state.blocked ? 'hidden' : brain.cannot(what, Date.now()));
// A menu item is not greyed out for what passes in a moment.
const offered = (what) => [null, 'busy'].includes(cannot(what));
const menuState = () => [brain.playing(), offered('feed'), offered('play')].join();

// The tray and the settings window follow what can be done with the mouse's things.
function noticeMenu() {
  if (menuState() === menuShows) return;
  buildMenu();
  launcher?.statusChanged();
}

function stopGame() {
  brain.stopPlay(Date.now(), workAreas(), BASE);
  refresh();
}

// Feeding and the game, from the tray and the settings window. Throws why it cannot.
function mouse(what) {
  if (what === 'stop') return stopGame();
  const why = cannot(what);
  if (why) throw new Error(WHY[why]);
  preview = null;
  brain[what](Date.now());
  care(what);
  refresh();
  launcher?.statusChanged(); // the animation shown until now is over
}

// Shows one animation for a while; null stops it.
function playPreview(scene) {
  if (scene === null) preview = null;
  else {
    if (!isAnimation(scene)) throw new Error('unknown animation');
    if (asleep || state.blocked) throw new Error('Жучок зараз схований, тому показати анімацію не може.');
    if (petClaude === 'ask') throw new Error('Claude чекає на вас: анімацію можна буде показати після відповіді.');
    preview = { scene, until: Date.now() + PREVIEW_MS };
    brain.forget();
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

// released: the user let go of the button. Not so when the pet is hidden mid-drag.
function setDragging(on, released = true) {
  clearInterval(dragTimer);
  if (on) {
    if (brain.quiet(Date.now())) return; // a late click of the game must not move it or its score
    // In the game a press is a catch: a running pet is not dragged.
    if (brain.playing()) {
      if (brain.caught(Date.now())) refresh();
      return;
    }
    clearTimeout(nextTimer); // the user wins over whatever the pet was doing
    const cursor = screen.getCursorScreenPoint();
    dragFrom = { cursor, spot: spotNow ?? homeSpot() };
    const { x, y } = petBounds();
    const offset = { x: cursor.x - x, y: cursor.y - y };
    dragTrail = [];
    dragTimer = setInterval(() => {
      const p = screen.getCursorScreenPoint();
      dragTrail = [...dragTrail.slice(-20), { t: performance.now(), x: p.x, y: p.y }];
      place({ x: p.x - offset.x, y: p.y - offset.y });
    }, 14); // one clock tick, as when it walks
  } else if (dragTimer) {
    dragTimer = null;
    const cursor = screen.getCursorScreenPoint();
    const home = dragHome(dragFrom.spot, dragFrom.cursor, cursor, BASE, workAreas());
    if (home) {
      const thrown = released && !settings.calm && petClaude !== 'ask'
        && flick([...dragTrail, { t: performance.now(), x: cursor.x, y: cursor.y }]);
      const flight = thrown && toss(home, thrown, { areas: workAreas(), size: BASE, full: fullScreens });
      if (flight) {
        Object.assign(settings, flight.end); // where it comes to rest is its home now
        brain.thrown(flight, Date.now());
      } else {
        Object.assign(settings, home);
        brain.drop(home, Date.now());
      }
      save();
    } else if (released && brain.click(Date.now())) care('stroke');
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
  const over = !dragTimer && spotNow !== null
    && Math.abs(cursor.x - spotNow.x - offCentre() - BASE.width / 2) <= BASE.width / 2 + STROKE_MARGIN
    && Math.abs(cursor.y - spotNow.y - BASE.height / 2) <= BASE.height / 2 + STROKE_MARGIN;
  if (stroke(Date.now(), cursor, over) && brain.stroke(Date.now())) {
    care('stroke');
    refresh();
  }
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
    acceptFirstMouse: true, // macOS only: the first click reaches the pet, though it never has the focus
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
  onAllSpaces(win);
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
  menuShows = menuState();
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Налаштування', click: () => launcher.open() },
    { label: 'Погодувати', enabled: offered('feed'), click: () => fromTray('feed') },
    brain.playing() ? { label: 'Зупинити гру', click: () => fromTray('stop') }
      : { label: 'Гра «Спіймай»', enabled: offered('play'), click: () => fromTray('play') },
    { label: 'Показати / сховати', click: () => setStopped(!state.manualHidden) },
    toggle('Ховати на повному екрані', 'hideOnFullscreen'),
    toggle('Спокійний режим', 'calm'),
    ...(screen.status?.().several ? [{ label: 'Жучка не видно? На інший монітор', click: recoverPet }] : []),
    { type: 'separator' },
    { label: 'Вийти', click: () => app.quit() },
  ]));
}

// A menu has nowhere to say why not: it is only noted.
function fromTray(what) {
  try {
    mouse(what);
  } catch (err) {
    logError(`tray: ${err.message}`);
  }
}

function createTray() {
  tray = new Tray(trayIcon(settings.color));
  tray.setToolTip('Персонажик');
  buildMenu();
}

// `--cloud-plugin=<folder>`, given by an agent that installs the pet with its owner's consent: switches
// cloud sessions on and writes the plugin there, so that the channel's name is never printed.
function cloudPluginAsked(argv) {
  const folder = argv.find((arg) => arg.startsWith('--cloud-plugin='))?.slice('--cloud-plugin='.length);
  if (!folder) return;
  try {
    change('cloud', true);
    if (!save()) return; // an unsaved channel would be lost at the next start
    writePlugin(folder, settings.cloudChannel);
    launcher?.changed();
  } catch (err) {
    logError(`cannot write the cloud plugin: ${err.message}`);
  }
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
    // macOS: a copy opened by hand beside one started with the system gets no arguments either.
    const asked = argv.includes('--launcher') || (process.platform === 'darwin' && !argv.includes('--autostart'));
    if (asked) app.whenReady().then(() => launcher?.open());
    app.whenReady().then(() => cloudPluginAsked(argv));
  });
  app.whenReady().then(() => {
    // macOS: no Dock icon (the packed app also says so in Info.plist), only the menu bar.
    if (process.platform === 'darwin') app.dock?.hide();
    // The pages are local only: refuse their every network request and permission. The main process
    // itself goes out only for the updates the user asks for and, when switched on, the weather and the
    // signals of cloud sessions.
    session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
      callback({ cancel: !/^(file|devtools):/.test(details.url) });
    });
    session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));

    settingsFile = path.join(app.getPath('userData'), 'settings.json');
    settings = loadSettings(settingsFile);
    family = createFamily({ state: settings.family });
    memory = createMemory({ state: settings.memory });
    weather = createWeather({
      onChange: () => {
        launcher?.changed();
        refresh();
      },
    });
    cloud = createCloud({
      onChange: () => launcher?.changed(),
      onEvents: (events) => {
        for (const { event, at } of events) tracker.apply(event, at);
        hearClaude();
        refresh();
      },
    });
    scheduleFile = path.join(app.getPath('userData'), 'schedule.json');
    gamesFile = path.join(app.getPath('userData'), 'games.json');

    const fromPet = (e) => e.sender === win.webContents;
    ipcMain.on('click-through', (e, on) => fromPet(e) && clickThrough && win.setIgnoreMouseEvents(Boolean(on)));
    ipcMain.on('dragging', (e, on) => fromPet(e) && setDragging(Boolean(on)));
    ipcMain.on('battery', (e, level, charging) => fromPet(e) && reactions.battery({ level, charging }, Date.now()));
    ipcMain.on('open-animations', (e) => {
      if (!fromPet(e)) return;
      if (brain.playing()) stopGame(); // the right button also ends the game
      launcher?.open('anim');
    });

    screen.prefer?.(settings);
    createWindow();
    screen.onLost?.(() => launcher?.open('home'));
    helpers = createHelpers({
      manage: (window, bounds) => {
        onAllSpaces(window);
        screen.manage?.(window, 'Персонажик: ряд', bounds);
      },
      pet: () => ({
        isDestroyed: () => win.isDestroyed(),
        isVisible: () => win.isVisible(),
        moveTop: () => win.moveTop(),
        // During a feast or a wide preview the desks are laid out around that scene, whatever is shown
        // meanwhile. Any other preview, wider or lower than usual, must not move them.
        getBounds: () => {
          const spot = desksBy ?? spotNow;
          if (spot && WIDE_SCENES.has(room)) return sceneBounds(spot, BASE, sizeOf(room), workAreas());
          if (desksBy) return { ...desksBy, ...BASE };
          return preview && spotNow ? { ...spotNow, ...BASE } : petBounds();
        },
      }),
      areaOf: (bounds) => screen.getDisplayMatching(bounds).workArea,
      // Beside a wide holiday scene the other desks stand further out. A wide preview moves them out too.
      gap: () => sizeOf(room).width / 2,
      // Which side the manager takes follows the feast, not the scene: a question must not move the desks.
      offCentre: () => {
        const spot = { ...(desksBy ?? spotNow ?? homeSpot()), ...BASE };
        const side = feastMirrored(spot, screen.getDisplayMatching(spot).workArea) ? -1 : 1;
        return (PET_RIGHT[AT_WORK[room] ?? room] ?? 0) * CELL * side;
      },
      onError: logError,
    });
    createTray();
    launcher = createLauncher({
      appDir: APP_DIR,
      settings: () => settings,
      schedule: () => loadSchedule(scheduleFile),
      status,
      change,
      memory: () => memory.summary(Date.now()),
      weather: () => weather.status(),
      cloud: () => cloud.status(),
      setSchedule,
      setStopped,
      playPreview,
      mouse,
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
    askCloud();
    // macOS: an app opened by hand (Finder, the shortcut) gets no arguments, and opening it again
    // only "activates" the running one.
    const byHand = process.platform === 'darwin' && !process.argv.includes('--autostart');
    if (process.argv.includes('--launcher') || byHand) launcher.open();
    if (process.platform === 'darwin') app.on('activate', () => launcher.open());
    cloudPluginAsked(process.argv);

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
