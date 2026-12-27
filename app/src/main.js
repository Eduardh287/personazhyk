const { app, BrowserWindow, Menu, Tray, dialog, ipcMain, powerMonitor, screen: electronScreen, session, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { CELL, GRIDS, PET_RIGHT, gridOf } = require('./pet');
const { clampPosition, sceneBounds, dragHome } = require('./lib/position');
const { createBrain, isNear } = require('./lib/brain');
const { toss } = require('./lib/motion');
const { createStroke, flick } = require('./lib/play');
const { findLedges } = require('./lib/ledges');
const { createWatcher, loadGames } = require('./lib/watching');
const { createReactions } = require('./lib/reactions');
const { SCENES: FAMILY_SCENES, roomThings, createFamily } = require('./lib/family');
const { createMemory, fits } = require('./lib/memory');
const { createWeather } = require('./lib/weather');
const { createCloud, newChannel } = require('./lib/cloud');
const { writePlugin } = require('./lib/cloud-plugin');
const { HEIGHT: CLOUD_HEIGHT } = require('./lib/cloud-art');
const { loadToken, writeServerFile, startServer } = require('./lib/server');
const { createTracker } = require('./lib/states');
const { createRoster } = require('./lib/roster');
const { addProject, removeProject, editProject, findProject } = require('./lib/projects');
const { water } = require('./lib/flower');
const { activityAt, loadSchedule, saveSchedule, isFestive } = require('./lib/schedule');
const { AT_WORK, HOLIDAY_SCENES, WIDE_SCENES, roomScene, feastMirrored, cleanBirthday, wearsScarf } = require('./lib/holidays');
const { createHelpers } = require('./helpers-window');
const { BROWSER_MEDIA, CHARACTER_NAMES, CITY_MAX, COLORS, cleanName, loadSettings, saveSettings } = require('./lib/settings');
const { watchClient } = require('./lib/faceit');
const { APP_ID, writeAutostart } = require('./lib/autostart');
const { createLauncher } = require('./launcher');
const { shouldShow } = require('./lib/visibility');
const { standing } = require('./lib/director');
const { DOWNLOAD, installedBuild, createVersionCheck } = require('./lib/newversion');
const { focusWindow, openSession, askTarget, createOpener } = require('./lib/opensession');
const { dndValue, dndKind } = require('./lib/dnd');
const { createGenres } = require('./lib/genres');
const { sceneFor, isGameScene, costumeAt } = require('./lib/themes');
const { createTour } = require('./lib/tour');
const { DESKTOP, WORK, setWork, CLICKS_WITHIN, programOf, createFront, spotFor, createClicks, createTransitions, createDone } = require('./lib/compact');
const { PREVIEW_MS, isAnimation, keepPreview } = require('./previews');
const { backend, toDip, x11Relaunch } = require('./lib/platform');
const { startWatcher: startSystemWatcher } = require('./lib/platform/watcher');
const { collect, report: errorReport, toolNotice } = require('./lib/platform/diagnostics');
const { createPlacement } = require('./lib/platform/placement');
const { onAllSpaces } = require('./lib/platform/mac');
const { trayIcon } = require('./tray-icon');

const sizeOf = (name) => ({ width: GRIDS[name].w * CELL, height: GRIDS[name].h * CELL });
const BASE = sizeOf('stand'); // the saved position is the top-left corner of this box
const SMALL_CELL = 2; // as in renderer.js
const APP_DIR = path.join(__dirname, '..');
const LABEL_ROW = 16; // px above the pet for its name
const LINE_HEIGHT = 14; // px of each further line, as in style.css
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
  quiet: 'Увімкнено «Не турбувати».',
  tour: 'Жучок зараз показує знайомство.',
};
const CELEBRATIONS = new Set(['celebrate', 'levelup', 'testpass', 'friends', ...HOLIDAY_SCENES, ...Object.values(AT_WORK)]);
const tracker = createTracker();
const brain = createBrain();
const roster = createRoster();
const detector = createWatcher();
const genres = createGenres();
const stroke = createStroke();
const front = createFront();
const clicks = createClicks();
const transitions = createTransitions();
const done = createDone();
// Through XWayland the pointer is unknown while it is over other windows, so the pet's window could
// never learn that the pointer came back to it: it stays clickable there.
const clickThrough = !['xwayland', 'wayland'].includes(backend());
// Other Wayland shows only XWayland windows: which program is in front cannot be known there.
const knowsFront = () => clickThrough || Boolean(screen.hyprctl);
const reactions = createReactions();
// Seconds since the last key or mouse movement, never which. Under Wayland it cannot be trusted.
const idleTime = ['xwayland', 'wayland'].includes(backend()) ? null : () => powerMonitor.getSystemIdleTime();
const screen = createPlacement(electronScreen); // Electron's own, except on Linux

let win;
let family;
let memory;
let tour;
let tourStep = null; // the step of the tour that is on the screen
let weather;
let cloud;
let versions; // is there a newer commit on GitHub?
let boxShown = false; // the box of an update is drawn beside the pet
let newsOpen = false; // the dialog of what is new
let petCloud = false; // the pet's own session runs in the cloud
let tray;
let settings;
let settingsFile;
let settingsNotice = ''; // what happened to the file at start, for the settings window
let unsaved = false; // the last save failed
let restarting = false; // settings that could not be read at start are in: nothing is saved over them
let afterSave; // what is left to tell once a save has worked, see loadSettings
let quitting = false;
const RESTARTED = '--settings-restarted'; // this start was made for the settings: no second one
const restarted = process.argv.includes(RESTARTED);
let saveTimer = null;
let saveWait = 0;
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
let costume = ''; // of a film that is in cinemas
let cheer = false; // it cheers in the scene of a game
let kit = ''; // what it wears at its laptop during a game, by the game's scene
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
let wanted = false; // compact mode is on for the program in front
let watched = false; // a video or game is being watched
let askingId = null; // the session whose «?» a click opens, while one waits
let hint = null; // { text, until }: words about what a click could not do
let clicked = false; // the user has just switched it
let small = false; // the pet is drawn small right now
let mark = null; // the «?» or «done» over the small pet
let skyShown = false; // the cloud is drawn
let cloudBusy = false; // some cloud session works or waits
let placed = { top: 0, side: 0, left: 0, roof: 0 }; // room around the pet in its window, taken by the name

function logError(message) {
  console.error(message);
  try {
    fs.appendFileSync(path.join(app.getPath('userData'), 'error.log'), `${new Date().toISOString()} ${message}\n`);
  } catch {
    // logging must never crash the pet
  }
}

const SAVE_AGAIN = 5000; // doubled after each failure
const SAVE_AGAIN_MOST = 5 * 60 * 1000;

function save() {
  clearTimeout(saveTimer);
  saveTimer = null;
  if (restarting) return false;
  try {
    // Much simpler and safer than handing late data to every part that was made from the old.
    const late = saveSettings(settingsFile, settings, logError);
    saveWait = 0;
    const told = settingsNotice;
    settingsNotice = afterSave ?? settingsNotice;
    if (late) {
      restarting = true;
      if (restarted) {
        settingsNotice = 'Налаштування нарешті прочитано. Щоб вони запрацювали, вийдіть із жучка й запустіть його знову: доти зміни не зберігаються.';
      } else if (!quitting) { // somebody who quits must not see it come back
        app.relaunch({ args: [...process.argv.slice(1), RESTARTED] });
        app.quit();
      }
    }
    if (unsaved || told !== settingsNotice) {
      unsaved = false;
      launcher?.changed();
    }
    return true;
  } catch (err) {
    logError(`cannot save settings: ${err.message}`);
    unsaved = true;
    saveWait = Math.min(saveWait * 2 || SAVE_AGAIN, SAVE_AGAIN_MOST);
    saveTimer = setTimeout(save, saveWait);
    launcher?.changed();
    return false;
  }
}

const settingsWarning = () => [settingsNotice,
  unsaved && 'Не вдалося зберегти налаштування. Жучок спробує ще раз трохи згодом.'].filter(Boolean).join(' ');

// How far right of the middle of its window the pet itself is drawn.
const offCentre = () => (PET_RIGHT[scene] ?? 0) * CELL * (flip ? -1 : 1); // negative: left of it

// How wide the desks must keep clear of the pet: its scene, and the box of an update beside it.
const widthBeside = (name) => gridOf({ scene: name, box: boxShown }).w * CELL;

// The size of the current picture.
function frameSize() {
  const grid = gridOf({ scene, mark, box: boxShown });
  const cell = small ? SMALL_CELL : CELL;
  return { width: grid.w * cell, height: grid.h * cell };
}

// The window is the pet's box, plus room for its name when it has one. Small, only short notes.
const tag = () => (small ? note ?? '' : note ?? sessionTag ?? settings.name);
const narrow = () => !small && Boolean(sessionTag) && !note; // beside the desks a session's name is cut short

// Small, the pet stands for every session, so also for those in the cloud.
// «Не турбувати» is on.
const quiet = () => dndKind(settings.dnd, Date.now()) !== 'off';

const clouded = () => (tourStep ? Boolean(tourStep.cloud)
  : scene !== 'alert' && (small ? cloudBusy : petCloud && CLOUD_SCENES.has(scene)));
const cloudHeight = () => (small ? Math.ceil(CLOUD_HEIGHT * SMALL_CELL / CELL) : CLOUD_HEIGHT);

// The room a line over the pet takes, in px: 8 a character, more for a line of mostly wide letters or
// emoji, which would be cut off. The page cannot be asked: the window is sized before it draws.
const WIDTHS = [
  [/\p{Extended_Pictographic}|\p{Regional_Indicator}/u, 16],
  [/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\uFF01-\uFF60]|[MWmwШЩЖЮФЫшщжюфы@%&—…]/u, 12],
  [/\p{Lu}/u, 9],
];
const characters = new Intl.Segmenter(); // an emoji of several code points is one picture
function textWidth(line) {
  const each = [...characters.segment(line)].map(({ segment }) => WIDTHS.find(([kind]) => kind.test(segment))?.[1] ?? 7);
  return Math.max([...line].length * 8, each.reduce((sum, width) => sum + width, 0));
}

function padding() {
  // The name goes above the cloud.
  const over = clouded() ? Math.max(0, cloudHeight() + 2 - frameSize().height) : 0;
  if (!tag()) return { top: over, side: 0 };
  const lines = tag().split('\n'); // the tour's bubbles have two
  const wide = Math.min(Math.max(...lines.map(textWidth)) + 12, narrow() ? TAG_MAX : Infinity);
  return { top: over + LABEL_ROW + (lines.length - 1) * LINE_HEIGHT, side: Math.max(0, Math.ceil(Math.abs(offCentre()) + (wide - frameSize().width) / 2)) };
}

// Always pass the size too: moving between screens with different scaling can otherwise resize the window.
function place(pos) {
  const { top, side } = padding();
  const { width, height } = frameSize();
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

// Where the pet belongs: by the program in front.
const homeSpot = () => spotFor(settings, front.current(), workAreas(), BASE);

// The user put the pet somewhere: for the program in front, on the desktop as the usual home.
function saveSpot({ x, y }) {
  const key = front.grab();
  if (key === DESKTOP) Object.assign(settings, { x, y });
  else settings.spots = { ...settings.spots, [key]: { x, y } };
  save();
}

function resetSpots() {
  settings.spots = {};
  settings.clicks = {};
  save();
  refresh();
}

// Puts the window of the current scene where the pet is. While it moves it may cross the border
// between two screens, so only the top is held then.
function show(pos, moving) {
  const size = frameSize();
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
  win.webContents.send('scene', { scene, flip, peek, festive, scarf, costume, cheer, kit, outfit: settings.outfit, seated, color: petColor ?? settings.color, growth: settings.flower.stage, things: roomThings(settings.family.days), name: tag(), narrow: narrow(), side: placed.left, roof: placed.roof, cloud: clouded(), small, mark, sign: scene === 'sign' || scene === 'herald', box: boxShown });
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
  const bare = raw.windows.length === 0; // everything is minimised or closed
  return {
    screens,
    fg: raw.fg ? { exe: raw.fg.exe, where: raw.fg.where, screen: screenOf(dip(raw.fg.monitor)), bare } : { exe: '', screen: 0, none: true, bare },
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

// The film's costume of this moment. Not in a game or a holiday scene: they are above it.
const costumeFor = (now, shown) => (!settings.themes || detector.game() || HOLIDAY_SCENES.has(shown) || Object.values(AT_WORK).includes(shown)
  ? '' : costumeAt(new Date(now)));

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

// The newer version is asked only while switched on, and not while the pet is stopped.
const askVersion = (now) => versions.update({ enabled: settings.versionCheck, paused: asleep, now });

function keepVersion() {
  if (versions.state() === settings.versionFound) return;
  settings.versionFound = versions.state();
  save();
}

// The box was clicked: what is new, as plain text in a system dialog. Nothing is downloaded or
// installed; «Завантажити» only opens the project's page.
async function showNews() {
  if (newsOpen || asleep || !versions.newer()) return;
  newsOpen = true;
  try {
    const news = versions.news().map((line) => `• ${line}`).join('\n');
    const told = news ? `Що нового:\n${news}` : 'Вийшла нова версія. Опису змін для неї немає.';
    const { response } = await dialog.showMessageBox({
      type: 'info', title: 'Персонажик', message: 'Є оновлення!',
      detail: `${told}\n\nСамо нічого не встановлюється.`,
      buttons: ['Завантажити', 'Пізніше'], defaultId: 1, cancelId: 1, noLink: true,
    });
    if (response === 0) await shell.openExternal(DOWNLOAD);
    // The news is seen, also where no courier has come (compact mode): none comes later, and no
    // reminder today.
    versions.shown('sign', Date.now());
    if (versions.done('parcel', Date.now())) {
      keepVersion();
      refresh();
    }
  } catch (err) {
    logError(`cannot show the news: ${err.message}`);
  } finally {
    newsOpen = false;
  }
}

// The «?» was clicked: to where that session asks.
async function openAsking(id) {
  if (!id || asleep) return;
  const said = await openSession(tracker.origin(id), {
    open: (link) => shell.openExternal(link),
    focus: (pid) => focusWindow(pid, { tempDir: path.join(app.getPath('userData'), 'temp') }),
  });
  if (!said) return;
  hint = { text: said, until: Date.now() + 4000 };
  refresh();
}

const opener = createOpener({ open: openAsking, delay: CLICKS_WITHIN });
const OPENING = 'Відкриваю…';

// The mouse's things cheer it up.
function care(what) {
  memory.care(what, Date.now());
  keepMemory();
}

// «Не турбувати»: nothing but a small silent «?» at the pet's place while a question waits.
function hideAway(now, { waiting, color, full, watching, areas }) {
  brain.forget();
  preview = null;
  hint = hint && now < hint.until ? hint : null;
  // Where the pet itself would be: off a fullscreen screen, never over a game while another is free.
  const { spot, hidden } = standing({ home: homeSpot(), size: BASE, areas, watching, full, hideOnFullscreen: settings.hideOnFullscreen });
  state.quiet = waiting === 0;
  state.blocked = hidden;
  scene = 'alert';
  cheer = false;
  kit = '';
  flip = false;
  peek = 0;
  small = true;
  mark = waiting ? { ask: { color, count: waiting } } : null;
  note = hint?.text ?? null;
  skyShown = false;
  spotNow = null; // nothing to stroke
  desksBy = null;
  helpers.clear();
  // The version is still asked. An update only waits there as the small box, which hides while a
  // question waits.
  askVersion(now);
  boxShown = !waiting && versions.newer();
  if (boxShown) state.quiet = false;
  if (!state.quiet && !state.blocked) {
    send();
    show(spot, false);
  }
  updateVisibility();
  if (win.isVisible() && full.some(Boolean)) win.moveTop();
  noticeMenu();
  const ends = settings.dnd > 0 ? Math.max(16, settings.dnd - now) : Infinity;
  nextTimer = setTimeout(refresh, Math.min(1000, ends));
}

function keepTour() {
  if (tour.seen() === settings.tourSeen) return;
  settings.tourSeen = tour.seen();
  save();
}

// The tour is over, skipped or interrupted: the pet goes back to its own life.
function leaveTour() {
  tourStep = null;
  keepTour();
  brain.drop(homeSpot(), Date.now());
}

// While the pet is stopped its work counts go on, or an old end would be celebrated on its return
// and new work taken for the old.
function keepCount() {
  const now = Date.now();
  done.see(now, tracker.active(now));
  brain.watch(now, tracker.state(now), done.ended());
}

// One step of the tour: the pet stands at its place and shows it. Nobody is beside it meanwhile.
function showTour(step, now) {
  tourStep = step;
  brain.forget();
  preview = null;
  hint = null;
  state.quiet = false;
  state.blocked = false;
  launcher?.statusChanged(); // an animation being shown has just ended
  scene = step.scene;
  boxShown = false;
  flip = false;
  peek = 0;
  seated = false;
  small = Boolean(step.small);
  mark = null;
  note = step.note;
  festive = isFestive(new Date(now));
  scarf = wearsScarf(new Date(now), settings.birthday);
  costume = costumeFor(now, step.scene);
  cheer = false;
  kit = '';
  skyShown = clouded();
  spotNow = null; // nothing to stroke
  desksBy = null;
  askingId = null;
  helpers.clear();
  send();
  show(homeSpot(), false);
  updateVisibility();
  noticeMenu();
  nextTimer = setTimeout(refresh, Math.max(16, Math.min(1000, step.left)));
}

function skipTour() {
  if (!tour.skip()) return;
  leaveTour();
  noticeMenu();
  refresh();
}

// From the settings window. Returns words for the user.
function replayTour() {
  if (tour.running()) return 'Знайомство вже триває.';
  if (brain.playing()) throw new Error(WHY.game); // the tour would take the score with it
  tour.replay();
  refresh();
  return tour.running() ? 'Дивіться на жучка: знайомство триває пів хвилини.'
    : 'Зараз не можу (жучок схований, Claude чекає, відео, гра чи свято): покажу, щойно звільнюсь.';
}

// Is there a celebration to be shown: a holiday scene, one for finished work, or an occasional one?
function celebrationDue(now, idle, claude) {
  if (HOLIDAY_SCENES.has(idle)) return true;
  const finished = brain.watch(now, claude, done.ended());
  if (wanted) return false; // compact mode shows none of the rest
  if (finished) return true;
  if (claude !== 'work' && tracker.state(now) !== 'idle') return false; // the others wait for every session
  family.see({ now, claude, present });
  const occasional = [memory.due(now, { present, working: claude === 'work' }),
    claude === 'idle' ? family.due(now) : null];
  return occasional.some((due) => due && CELEBRATIONS.has(due.name));
}

const BEAT = 30 * 1000; // ms between two looks at the clock while nothing else looks
const SLEPT = 3 * 60 * 1000; // a longer silence than this between two looks: the computer slept
const SET_BACK = 5 * 1000; // less is the usual correction of a clock
let looked = Date.now(); // the latest look at the clock
let wokeAt = 0; // the latest waking from sleep

// Timers stand still while the computer sleeps and the clock jumps. Every way in comes through here
// first: what was waiting or working must not run out at waking, and a clock set back must not
// freeze the pet or keep its things going for the size of the shift.
function clock() {
  const now = Date.now();
  const by = now - looked;
  looked = now;
  if (by >= SLEPT) {
    wokeAt = now;
    tracker.shift(by);
    brain.slept(by);
    detector.slept(by);
    memory?.slept(by);
  } else if (by <= -SET_BACK) {
    wokeAt = Math.min(wokeAt + by, now); // or cloud events would be dated ahead of the clock
    for (const part of [tracker, brain, detector, front, clicks, transitions, done, helpers, memory]) part?.shift(by);
    // What is left of an hour of «Не турбувати» stays the same.
    if (settings?.dnd > 0) {
      settings.dnd += by;
      save();
    }
    if (preview) preview = { ...preview, until: preview.until + by };
    if (hint) hint = { ...hint, until: hint.until + by };
    desksAt += by;
    files.at = 0;
  }
}

const failures = new Set(); // messages of failed steps already in error.log

// One step of the pet's life. A failed one must not stop the pet for good: it is noted once and the
// next step is tried a little later.
function refresh() {
  try {
    step();
  } catch (err) {
    if (!failures.has(err.message) && failures.size < 20) logError(`a step of the pet failed: ${err.stack ?? err.message}`);
    failures.add(err.message);
    clearTimeout(nextTimer);
    nextTimer = setTimeout(refresh, 1000);
  }
}

// Ask the brain, apply the answer, come back when it says. Waits while the pet is being dragged.
function step() {
  clearTimeout(nextTimer);
  clock();
  if (asleep) return keepCount();
  if (!win || win.isDestroyed() || dragTimer) return;
  const started = performance.now();
  hearClaude();
  const now = Date.now();
  readFiles(now);
  const areas = workAreas();
  const seen = report
    ? convert(report)
    : { screens: areas.map(() => ({ full: false })), fg: { exe: '', screen: 0 }, windows: [], media: [] };
  const session = detector.update(seen, now, files.games, settings.browserMedia);
  const watching = areas[session?.screen] ? session : null; // never on a monitor that is gone
  watched = Boolean(watching);
  const full = areas.map((_, i) => Boolean(seen.screens[i]?.full));
  fullScreens = full;
  const blockedScreens = new Set(full.flatMap((value, i) => (value ? [i] : [])));
  const sessions = tracker.active(now);
  const crew = roster.update(sessions, tracker.helpers(now), settings.color, settings.projects, tracker.alive(now));
  if (crew.projects !== settings.projects) {
    settings.projects = crew.projects;
    save();
    launcher?.changed();
  }
  const wasPetCloud = petCloud;
  petCloud = crew.cloud;
  const wasAsking = petClaude === 'ask';
  petClaude = crew.state;
  // Before anything that may hold the pet, so that no end of work goes unnoticed.
  const finished = done.see(now, sessions);
  const wasPreview = preview;
  preview = keepPreview(preview, now, crew.state);
  // What a tour must neither begin over nor go on over.
  const inTheWay = crew.state === 'ask' || sessions.some((s) => s.state === 'ask') || quiet() || watched || full.some(Boolean);
  const idle = activityAt(new Date(now), files.schedule, settings.birthday);
  if (tour.running()) {
    // A drag saves the place of the program in front now, not of the one before the tour.
    front.see(now, report ? programOf(seen.fg, { knows: knowsFront() }) : null);
    const step = tour.tick(now, { stop: inTheWay, celebrating: celebrationDue(now, idle, crew.state) });
    if (step && !step.finished) {
      showTour(step, now);
      return;
    }
    leaveTour();
  }
  if (dndKind(settings.dnd, now) !== 'off') {
    const asks = sessions.filter((s) => s.state === 'ask');
    const { id, color } = askTarget(asks, crew, petClaude === 'ask');
    askingId = id;
    if (wasAsking !== (petClaude === 'ask')) launcher?.statusChanged();
    brain.watch(now, crew.state, done.ended());
    hideAway(now, { waiting: asks.length, color, full, watching, areas });
    return;
  }
  state.quiet = false;
  const allFree = tracker.state(now) === 'idle'; // no other session works or asks either
  front.see(now, report ? programOf(seen.fg, { knows: knowsFront() }) : null);
  const compact = front.mode(now, { choices: settings.clicks, auto: settings.compact, programs: settings.workPrograms });
  const waiting = sessions.filter((s) => s.state === 'ask').length;
  if (hint && now >= hint.until) hint = null;
  cloudBusy = sessions.some((s) => s.cloud);
  if (compact !== wanted) {
    wanted = compact;
    const calmly = !settings.calm && !waiting && !watching && !preview && !full.some(Boolean) && win.isVisible();
    // Is there anything to fold, or to unfold?
    const fold = compact ? WIDE_SCENES.has(scene) || helpers.busy()
      : WIDE_SCENES.has(idle) || crew.desks.length + crew.helpers.length + crew.managers.length > 0;
    if (calmly && transitions.may(now, clicked) && brain.hush(now, { compact, to: homeSpot(), fold, auto: !clicked })) transitions.played(now, clicked);
  }
  clicked = false;
  const hushed = compact && !watching; // small and quiet
  let reaction = null;
  if (settings.reactions) {
    reactions.see({ now, exe: seen.fg.exe, idle: idleTime, watching: Boolean(watching) });
    if (allFree) reaction = reactions.due(now);
  }
  family.see({ now, claude: crew.state, present });
  // Small, only the battery and the reminder to rest.
  if (hushed && !['lowbattery', 'breather', 'sign'].includes(reaction?.name)) reaction = null;
  askWeather(now);
  askVersion(now);
  // Small, the box is enough: no sign.
  if (allFree && !hushed) reaction ??= versions.due(now);
  // Its own work has scenes too; the others wait for every session to be free.
  if (!hushed && (allFree || crew.state === 'work')) {
    // Something that has just happened goes before the rest of the occasional scenes.
    // The summary names projects as the user does.
      const nameOf = (id) => findProject(settings.projects, id)?.name || id;
      const remembered = memory.due(now, { present, sky: weather.sky(now), working: crew.state === 'work', nameOf });
    reaction = remembered?.news ? remembered : reaction ?? family.due(now) ?? remembered;
  }
  const theme = settings.themes && watching?.kind === 'game' ? sceneFor(genres.genreOf(detector.game())) : null;
  const frame = brain.tick({
    theme,
    now,
    claude: crew.state, // the pet's own session; the others have bugs of their own
    ended: done.ended(),
    idle,
    watching,
    full,
    ledges: findLedges(seen.windows, areas, BASE, blockedScreens),
    music: detector.music(),
    areas,
    home: homeSpot(),
    size: BASE,
    calm: settings.calm,
    character: settings.character,
    cursor: win.isVisible() ? screen.getCursorScreenPoint() : null,
    hideOnFullscreen: settings.hideOnFullscreen,
    preview: preview?.scene,
    reaction,
    compact,
    waiting: waiting > 0,
  });
  if (frame.started) {
    reactions.shown(frame.started, now);
    family.shown(frame.started, now);
    memory.shown(frame.started, now);
    versions.shown(frame.started, now);
  }
  // Once the pet walks off with the sign the courier's own scene is over: whatever cuts the walk
  // short, he does not come again.
  const ended = frame.scene === 'herald' ? 'parcel' : frame.done;
  if (ended && versions.done(ended, now)) keepVersion();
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
    Object.hasOwn(FAMILY_SCENES, frame.scene) || isGameScene(frame.scene) ? frame.scene : null);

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
  // The «?» stands for the pet's own session if that one asks, else for another that waits.
  const asks = sessions.filter((s) => s.state === 'ask');
  const target = askTarget(asks, crew, petClaude === 'ask');
  askingId = target.id;
  // Also over a big picture in compact mode (feeding, the game): nobody else is beside it then.
  const nextMark = !(compact && !watching) || (frame.hush && !frame.small) ? null
    : waiting ? { ask: { color: target.color, count: waiting } } : finished ? { done: true } : null;
  const resized = frame.small !== small || JSON.stringify(nextMark) !== JSON.stringify(mark);
  small = frame.small;
  mark = nextMark;
  const skyChanged = clouded() !== skyShown;
  const wears = costumeFor(now, frame.scene);
  const cheers = Boolean(frame.cheer);
  const geared = theme && (frame.scene === 'work' || frame.scene === 'energy') ? theme : '';
  // Beside a standing pet, unless Claude asks or the scene shows the box itself.
  const boxed = versions.newer() && !waiting && !frame.moving && !frame.game
    && !['parcel', 'herald', 'unbox'].includes(frame.scene)
    && (versions.state().delivered || compact || Boolean(watching));
  const reboxed = boxed !== boxShown;
  boxShown = boxed;
  if (reboxed || resized || skyChanged || wears !== costume || cheers !== cheer || geared !== kit || frame.scene !== scene || frame.flip !== flip || frame.peek !== peek || holidays !== festive || dressed !== scarf || frame.seated !== seated || crew.label !== sessionTag || crew.color !== petColor || petCloud !== wasPetCloud || (hint?.text ?? frame.note ?? null) !== note) {
    scene = frame.scene;
    flip = frame.flip;
    peek = frame.peek;
    festive = holidays;
    scarf = dressed;
    seated = frame.seated;
    costume = wears;
    cheer = cheers;
    kit = geared;
    sessionTag = crew.label;
    petColor = crew.color;
    note = hint?.text ?? frame.note ?? null;
    skyShown = clouded();
    send();
  }
  if (frame.hidden) updateVisibility(); // hide first: never move a visible pet onto a game
  show(frame, frame.moving);
  updateVisibility();
  // A game may be "always on top" too and cover the pet: climb back above it.
  if ((watching || full.some(Boolean)) && win.isVisible()) win.moveTop();
  // A moving pet leaves its helpers where they are until it arrives.
  // In the game the desks stay where its place is, and go on being updated.
  // In compact mode there is nobody beside it. Folding up, they are in the pet's own picture.
  if (compact && !watching) helpers.clear();
  else if (frame.hush) {
    // they come once the table is unfolded
  } else if (desksBy ? now - desksAt >= DESKS_EVERY : !frame.moving) {
    desksAt = now;
    helpers.update({ ...crew, calm: settings.calm });
  }
  noticeMenu();
  // The tour waits for a quiet moment; it is drawn from the next step on.
  const celebrating = CELEBRATIONS.has(frame.scene) || celebrationDue(now, idle, crew.state);
  const occupied = sessions.length > 0 || compact || frame.moving || Boolean(preview) || !win.isVisible();
  if (tour.tick(now, { stop: inTheWay || frame.hidden || brain.playing(), celebrating, busy: occupied, present: present() })) {
    noticeMenu();
    nextTimer = setTimeout(refresh, 16);
    return;
  }
  // Come back at once when a video or game has been seen for long enough.
  const due = Math.min(detector.due(now) ?? Infinity, front.due(now), done.due(now), hint ? hint.until - now : Infinity);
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
        clock();
        if (asleep) keepCount(); // what has run out by now is seen to end before the new begins
        tracker.apply(event, Date.now());
        done.event(event);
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
  clock();
  const claude = tracker.state(Date.now());
  if (claude === claudeWas) return;
  claudeWas = claude;
  if (claude === 'ask' && settings.sound && !asleep && !quiet()) win.webContents.send('chime');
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
    tour.interrupt(Date.now());
    tourStep = null;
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

const SWITCHES = ['calm', 'hideOnFullscreen', 'sound', 'faceit', 'reactions', 'weather', 'cloud', 'autostart', 'compact', 'versionCheck', 'themes'];

// One change from the tray or the settings window. Values are checked here. May return words for
// the owner.
function change(key, value) {
  clock();
  let note;
  if (SWITCHES.includes(key) && typeof value === 'boolean') {
    if (key === 'autostart') writeAutostart(app, process.execPath, APP_DIR, value);
    else settings[key] = value;
    if (key === 'cloud' && value) settings.cloudChannel ||= newChannel();
  } else if (key === 'workProgram' && WORK.some((w) => w.id === value?.id) && typeof value.on === 'boolean') {
    Object.assign(settings, setWork(settings, value.id, value.on));
  } else if (key === 'color' && COLORS.includes(value)) settings.color = value;
  else if (key === 'cloudChannel') settings.cloudChannel = newChannel(); // the old name is given up
  else if (key === 'dnd' && ['hour', 'on', 'off'].includes(value)) settings.dnd = dndValue(value, Date.now());
  else if (key === 'project') settings.projects = editProject(settings.projects, value);
  else if (key === 'addProject') {
    const busy = tracker.active(Date.now()).map((s) => s.folder).filter(Boolean);
    ({ list: settings.projects, note } = addProject(settings.projects, value, busy));
  } else if (key === 'removeProject') settings.projects = removeProject(settings.projects, value);
  else if (key === 'browserMedia' && BROWSER_MEDIA.includes(value)) settings.browserMedia = value;
  else if (key === 'character' && CHARACTER_NAMES.includes(value)) settings.character = value;
  else if (key === 'name' && typeof value === 'string') settings.name = cleanName(value);
  else if (key === 'city' && typeof value === 'string') settings.city = cleanName(value, CITY_MAX);
  else if (key === 'wear' && fits(value?.slot, value?.id, memory.state().xp)) settings.outfit = { ...settings.outfit, [value.slot]: value.id };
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
  if (key === 'versionCheck') askVersion(Date.now());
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

function status() {
  clock();
  return {
    pet: state.manualHidden ? 'stopped' : state.faceit ? 'faceit' : quiet() ? 'dnd' : state.blocked ? 'fullscreen' : 'shown',
    dnd: dndKind(settings.dnd, Date.now()),
    claude: tracker.state(Date.now()),
    preview: preview?.scene ?? null,
    asking: petClaude === 'ask',
    playing: brain.playing(),
  };
}

const cannot = (what) => (quiet() ? 'quiet' : asleep || state.blocked ? 'hidden' : tour.running() ? 'tour' : brain.cannot(what, Date.now()));
// A menu item is not greyed out for what passes in a moment.
const offered = (what) => [null, 'busy'].includes(cannot(what));
const menuState = () => [brain.playing(), offered('feed'), offered('play'), versions.newer(), dndKind(settings.dnd, Date.now()), tour.running()].join();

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
    if (quiet()) throw new Error(WHY.quiet);
    if (asleep || state.blocked) throw new Error('Жучок зараз схований, тому показати анімацію не може.');
    if (tour.running()) throw new Error(WHY.tour);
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
    // Under «Не турбувати» there is only the «?»: a press on it goes to the session.
    if (quiet()) return void opener.now(askingId);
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
      const thrown = released && !settings.calm && petClaude !== 'ask' && !tour.running()
        && flick([...dragTrail, { t: performance.now(), x: cursor.x, y: cursor.y }]);
      const flight = thrown && toss(home, thrown, { areas: workAreas(), size: BASE, full: fullScreens });
      opener.cancel();
      if (hint?.text === OPENING) hint = null;
      clicks.reset();
      if (flight) {
        saveSpot(flight.end); // where it comes to rest is its home now
        brain.thrown(flight, Date.now());
      } else {
        saveSpot(home);
        brain.drop(home, Date.now());
      }
    } else if (released && tour.running()) {
      // A click skips only while the first bubble says so; later ones do nothing.
      clicks.reset();
      if (tour.greeting(Date.now())) return skipTour();
    } else if (released && clicks.resting(Date.now())) {
      // a fifth quick click after the four
    } else if (released && clicks.add(Date.now(), watched)) {
      opener.cancel();
      if (hint?.text === OPENING) hint = null;
      // Four quick clicks: compact mode on or off, remembered for this program.
      const key = front.grab();
      settings.clicks = { ...settings.clicks, [key]: !wanted };
      clicked = true;
      save();
      launcher?.changed(); // the program's checkbox shows the choice
    } else if (released) {
      // A click while a «?» shows goes to the session, but only once four can no longer come.
      if (askingId) {
        opener.later(askingId); // the one clicked, even if another asks by then
        hint = { text: OPENING, until: Date.now() + CLICKS_WITHIN };
      }
      if (brain.click(Date.now())) care('stroke');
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
  const reach = small ? SMALL_CELL / CELL : 1; // the small pet stands on the same ground
  const over = !dragTimer && spotNow !== null
    && Math.abs(cursor.x - spotNow.x - offCentre() - BASE.width / 2) <= BASE.width * reach / 2 + STROKE_MARGIN
    && Math.abs(cursor.y - spotNow.y - BASE.height * (1 - reach / 2)) <= BASE.height * reach / 2 + STROKE_MARGIN;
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
  const home = screen.recover(homeSpot(), BASE);
  saveSpot(home);
  brain.drop(home, Date.now());
  refresh();
}

// What «Про систему» and the error report are made from.
const facts = (hooks) => ({
  appDir: APP_DIR,
  version: app.getVersion(),
  hooks,
  watcher: watcher?.status?.() ?? null,
  petState: status().pet,
  placement: screen.status?.() ?? null,
  errorLog: path.join(app.getPath('userData'), 'error.log'),
  displays: screen.getAllDisplays().map((d) => ({ width: d.bounds.width * d.scaleFactor, height: d.bounds.height * d.scaleFactor, scale: d.scaleFactor })),
});

const linuxNotice = () => ({
  text: [screen.status?.().text, toolNotice(watcher?.status?.())].filter(Boolean).join(' '),
  recover: Boolean(screen.status?.().several),
});

function buildMenu() {
  const toggle = (label, key) => ({
    label, type: 'checkbox', checked: settings[key],
    click: (item) => {
      change(key, item.checked);
      launcher?.changed(); // the settings window may be open
    },
  });
  menuShows = menuState();
  tray.setContextMenu(Menu.buildFromTemplate([
    ...(versions.newer() ? [{ label: 'Є нова версія', click: () => launcher.open('home') }] : []),
    ...(tour.running() ? [{ label: 'Пропустити знайомство', click: skipTour }] : []),
    { label: 'Налаштування', click: () => launcher.open() },
    { label: 'Погодувати', enabled: offered('feed'), click: () => fromTray('feed') },
    brain.playing() ? { label: 'Зупинити гру', click: () => fromTray('stop') }
      : { label: 'Гра «Спіймай»', enabled: offered('play'), click: () => fromTray('play') },
    { label: 'Показати / сховати', click: () => setStopped(!state.manualHidden) },
    {
      label: 'Не турбувати',
      submenu: [['hour', 'На годину'], ['on', 'Доки не вимкну'], ['off', 'Вимкнено']].map(([choice, label]) => ({
        label, type: 'radio', checked: dndKind(settings.dnd, Date.now()) === choice, click: () => change('dnd', choice),
      })),
    },
    toggle('Режим роботи', 'compact'),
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
    settings = loadSettings(settingsFile, {
      log: logError,
      patient: restarted,
      tell: (text, after) => { [settingsNotice, afterSave] = [text, after]; },
    });
    if (settingsNotice) save(); // a good file again, so the next start has nothing to tell
    family = createFamily({ state: settings.family });
    memory = createMemory({ state: settings.memory });
    tour = createTour({ seen: settings.tourSeen });
    weather = createWeather({
      onChange: () => {
        launcher?.changed();
        refresh();
      },
    });
    cloud = createCloud({
      onChange: () => launcher?.changed(),
      onEvents: (events) => {
        clock();
        for (const { event, at } of events) {
          // What was sent while the computer slept is heard only now.
          tracker.apply(event, Math.max(at, wokeAt));
          done.event(event);
        }
        hearClaude();
        refresh();
      },
    });
    versions = createVersionCheck({
      state: settings.versionFound,
      build: () => installedBuild({ appDir: APP_DIR }),
      onChange: () => {
        keepVersion();
        noticeMenu();
        launcher?.changed();
        refresh();
      },
    });
    scheduleFile = path.join(app.getPath('userData'), 'schedule.json');
    gamesFile = path.join(app.getPath('userData'), 'games.json');

    const fromPet = (e) => e.sender === win.webContents;
    ipcMain.on('click-through', (e, on) => fromPet(e) && clickThrough && win.setIgnoreMouseEvents(Boolean(on)));
    ipcMain.on('dragging', (e, on) => fromPet(e) && setDragging(Boolean(on)));
    ipcMain.on('battery', (e, level, charging) => fromPet(e) && reactions.battery({ level, charging }, Date.now()));
    ipcMain.on('open-box', (e) => fromPet(e) && showNews());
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
          if (spot && WIDE_SCENES.has(room)) return sceneBounds(spot, BASE, { ...sizeOf(room), width: widthBeside(room) }, workAreas());
          if (desksBy) return { ...desksBy, ...BASE };
          return preview && spotNow ? { ...spotNow, ...BASE } : petBounds();
        },
      }),
      areaOf: (bounds) => screen.getDisplayMatching(bounds).workArea,
      // Beside a wide holiday scene the other desks stand further out. A wide preview moves them out too.
      gap: () => widthBeside(room) / 2,
      // Which side the manager takes follows the feast, not the scene: a question must not move the desks.
      offCentre: () => {
        const spot = { ...(desksBy ?? spotNow ?? homeSpot()), ...BASE };
        const side = feastMirrored(spot, screen.getDisplayMatching(spot).workArea) ? -1 : 1;
        return (PET_RIGHT[AT_WORK[room] ?? room] ?? 0) * CELL * side;
      },
      onError: logError,
    });
    createTray();
    setInterval(clock, BEAT);
    launcher = createLauncher({
      appDir: APP_DIR,
      settings: () => settings,
      schedule: () => loadSchedule(scheduleFile),
      status,
      change,
      memory: () => memory.summary(Date.now()),
      weather: () => weather.status(),
      cloud: () => cloud.status(),
      newVersion: () => (versions.newer() ? (versions.archive() ? 'archive' : 'clone') : null),
      setSchedule,
      setStopped,
      playPreview,
      mouse,
      logError,
      linuxNotice,
      settingsWarning,
      recoverPet,
      resetSpots,
      replayTour,
      about: (hooks) => collect(facts(hooks)),
      report: (hooks) => errorReport(facts(hooks)),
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
  app.on('before-quit', () => {
    quitting = true;
  });
  app.on('will-quit', () => {
    if (saveTimer) save(); // one more try
    faceitWatch?.stop();
    watcher?.stop();
  });
}
