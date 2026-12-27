// Is the user watching a video or playing, and on which screen?
// report: { screens: [{ full, cover }] (cover: the covering window), fg: { exe, screen }, media: [{ app, type }] (playing only), display }
// browser: the user's choice of what browser playback is, 'video' or 'music'.
const fs = require('node:fs');

const DEFAULT_LIST = Object.freeze({ games: [] });
const START = { video: 1200, game: 1200 }; // ms of evidence before the pet reacts
const GRACE = 60 * 1000; // a pause or a short look elsewhere does not end it

const BROWSERS = ['chrome', 'msedge', 'firefox', 'opera', 'brave', 'vivaldi', '308046b0af4a39cb'];
// Media app ids that do not contain the name of their exe.
const APP_EXES = [
  ['308046b0af4a39cb', 'firefox'],
  ['microsoft.zunemusic', 'microsoft.media.player'],
  ['microsoft.zunevideo', 'video.ui'],
];
const PLAYERS = ['vlc.exe', 'mpc-hc.exe', 'mpc-hc64.exe', 'mpc-be64.exe', 'mpv.exe', 'potplayermini64.exe',
  'vlc', 'mpv', 'totem', 'celluloid', 'smplayer', 'haruna', 'dragon']; // Linux names have no ".exe"

const norm = (p) => String(p ?? '').toLowerCase().replace(/\//g, '\\');
const baseName = (p) => norm(p).split('\\').pop();

// Tools sold on Steam, and the League client (the match itself is another program).
const TOOL_FOLDERS = ['blender', 'aseprite', 'obs studio', 'wallpaper_engine', 'steamvr'];
const NOT_GAMES = /^leagueclient(ux(render)?)?\.exe$/;

function listed(path, list) {
  return list.some((entry) => {
    const item = norm(entry).replace(/\\+$/, '');
    if (!item) return false;
    if (!item.includes('\\')) return baseName(path) === item;
    return path === item || path.startsWith(`${item}\\`);
  });
}

// Executables under a Steam library or a Riot Games folder, or listed by the user
// (an exe name, a full path or a folder). list.notGames: what the user says is not one.
function isGame(exe, list = []) {
  const path = norm(exe);
  if (!path || listed(path, list.notGames ?? [])) return false;
  if (listed(path, list)) return true;
  if (NOT_GAMES.test(baseName(path))) return false;
  const steam = path.split('\\steamapps\\common\\')[1];
  if (steam !== undefined) return !TOOL_FOLDERS.includes(steam.split('\\')[0]);
  return path.includes('\\riot games\\') && !path.includes('\\riot client\\');
}

const isBrowser = (app) => BROWSERS.some((name) => String(app).toLowerCase().includes(name));

// Does this media app belong to the program called `name` (an exe without ".exe")?
function isAppOf(app, name) {
  const id = String(app).toLowerCase();
  return name !== '' && (id.includes(name) || APP_EXES.some(([part, exe]) => exe === name && id.includes(part)));
}

const exeName = (exe) => baseName(exe).replace(/\.exe$/, '');

// Browsers report every page as "Music", so what their playback is the user decides. With 'music'
// only a browser that is in front and fills its screen is a video. Other programs say what they play.
function videoApps({ media = [], fg = {}, screens = [] }, browser = 'video') {
  const fills = (app) => Boolean(screens[fg.screen]?.full) && isAppOf(app, exeName(fg.exe));
  return media.filter((m) => {
    if (m.type === 'Image') return false;
    if (!isBrowser(m.app)) return m.type === 'Video';
    return browser !== 'music' || fills(m.app);
  }).map((m) => m.app);
}

const musicPlaying = (report, browser) => (report.media ?? []).length > 0 && videoApps(report, browser).length === 0;

function createWatcher() {
  let session = null; // { kind, screen, window, since, seen }
  let pending = null; // { kind, since }
  const appScreens = new Map(); // app id -> { screen, window }: where it was last in front
  let music = false;
  let choice; // the browser setting of the last update

  function detect(report, list, browser) {
    const { screens = [], fg = {}, display = false } = report;
    if (isGame(fg.exe, list) && screens[fg.screen]) {
      return { kind: 'game', screen: fg.screen, window: screens[fg.screen].cover, exe: fg.exe };
    }
    // Alt-tabbed away from a game whose window still fills its screen.
    if (session?.kind === 'game' && screens[session.screen]?.full && screens[session.screen].cover === session.window) {
      return { kind: 'game', screen: session.screen, window: session.window, exe: session.exe };
    }

    const apps = videoApps(report, browser);
    const cover = (i) => (screens[i]?.full ? screens[i].cover ?? 0 : 0); // the window filling a screen
    const kept = (i) => session?.kind === 'video' && session.screen === i && Boolean(screens[i]?.full) && session.window === cover(i);
    // A fullscreen video stays one after a click on the other screen, whatever the choice.
    if (apps.length === 0 && session?.kind === 'video' && kept(session.screen)) {
      apps.push(...(report.media ?? []).filter((m) => m.type !== 'Image' && isBrowser(m.app)).map((m) => m.app));
    }
    const front = exeName(fg.exe);
    for (const { app } of report.media ?? []) {
      if (isAppOf(app, front)) appScreens.set(app, { screen: fg.screen, window: cover(fg.screen) });
    }
    const player = display && PLAYERS.includes(baseName(fg.exe)) && screens[fg.screen]?.full;
    if (apps.length === 0 && !player) return null;
    // Is the window filling this screen the one that plays? A browser may just as well be playing
    // behind a presentation or a game nobody listed: then that screen is not the video's.
    const inFront = (i) => i === fg.screen && (player || apps.some((app) => isAppOf(app, front)));
    const wasThere = (i) => apps.some((app) => appScreens.get(app)?.screen === i && appScreens.get(app).window === cover(i));
    const plays = (i) => Boolean(screens[i]?.full) && (apps.some((app) => !isBrowser(app)) || inFront(i) || kept(i) || wasThere(i));
    const full = plays(fg.screen) ? fg.screen : screens.findIndex((_, i) => plays(i));
    const known = apps.map((app) => appScreens.get(app)?.screen).find((i) => screens[i]);
    let screen;
    if (full >= 0) screen = full;
    else if (known !== undefined) screen = known;
    // Nobody knows where it is: stay with the first guess, do not follow the focus.
    else screen = session?.kind === 'video' ? session.screen : fg.screen;
    if (!screens[screen]) screen = 0;
    if (screens[screen]?.full && !plays(screen)) return null; // covered by something else
    return { kind: 'video', screen, window: cover(screen) };
  }

  // Returns { kind, screen, since } or null.
  function update(report, now, list = [], browser = 'video') {
    music = musicPlaying(report, browser);
    const changed = choice !== undefined && choice !== browser;
    choice = browser;
    const found = detect(report, list, browser);
    if (found && session && found.kind === session.kind) {
      Object.assign(session, found, { seen: now });
      pending = null;
    } else if (found) {
      if (pending?.kind !== found.kind) pending = { kind: found.kind, since: now };
      if (now - pending.since >= START[found.kind]) {
        session = { ...found, since: now, seen: now };
        pending = null;
      }
    } else {
      pending = null;
      // No grace over another program that has filled the video's screen, nor for a video that
      // the user's new browser setting no longer counts as one.
      const screen = report.screens?.[session?.screen];
      const covered = screen?.full && (screen.cover ?? 0) !== session.window;
      if (session?.kind === 'video' && (covered || changed)) session = null;
    }
    // Its monitor has been unplugged while nothing showed where it went: nothing is left to watch.
    if (session && report.screens?.length && !report.screens[session.screen]) session = null;
    if (session && now - session.seen >= GRACE) session = null;
    return session && { kind: session.kind, screen: session.screen, since: session.since };
  }

  // ms until evidence seen now is enough, or null. The pet looks again then.
  const due = (now) => (pending ? Math.max(0, pending.since + START[pending.kind] - now) : null);

  // The exe of the game that is on, or null: it tells the genre.
  const game = () => (session?.kind === 'game' ? session.exe : null);

  // The computer slept: that time was neither watched nor played.
  function slept(ms) {
    if (session) session.since += ms;
  }

  // The clock was set back: the remembered times go back with it.
  function shift(by) {
    if (session) Object.assign(session, { since: session.since + by, seen: session.seen + by });
    if (pending) pending.since += by;
  }

  // music: is something playing that is only sound?
  return { update, due, game, slept, shift, music: () => music };
}

// The user's own list of games. Created on first start, never overwritten.
function loadGames(file) {
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
    const strings = (value) => (Array.isArray(value) ? value.filter((g) => typeof g === 'string') : []);
    const games = strings(data?.games);
    const not = strings(data?.notGames);
    return not.length ? Object.assign(games, { notGames: not }) : games;
  } catch (err) {
    if (err.code === 'ENOENT') {
      try {
        fs.writeFileSync(file, JSON.stringify(DEFAULT_LIST, null, 2), { flag: 'wx' });
      } catch {
        // the built-in folders work without the file
      }
    }
    return [];
  }
}

module.exports = { START, GRACE, exeName, isGame, isBrowser, videoApps, musicPlaying, createWatcher, loadGames };
