// Is the user watching a video or playing, and on which screen?
// report: { screens: [{ full, cover }] (cover: the covering window), fg: { exe, screen }, media: [{ app, type }] (playing only), display }
const fs = require('node:fs');

const DEFAULT_LIST = Object.freeze({ games: [] });
const START = { video: 4000, game: 2000 }; // ms of evidence before the pet reacts
const GRACE = 60 * 1000; // a pause or a short look elsewhere does not end it
const NEAR_START = 5000; // the display request and the playback are reported this close together

const BROWSERS = ['chrome', 'msedge', 'firefox', 'opera', 'brave', 'vivaldi', '308046b0af4a39cb'];
// Media app ids that do not contain the name of their exe.
const APP_EXES = [
  ['308046b0af4a39cb', 'firefox'],
  ['microsoft.zunemusic', 'microsoft.media.player'],
  ['microsoft.zunevideo', 'video.ui'],
];
const PLAYERS = ['vlc.exe', 'mpc-hc.exe', 'mpc-hc64.exe', 'mpc-be64.exe', 'mpv.exe', 'potplayermini64.exe'];

const norm = (p) => String(p ?? '').toLowerCase().replace(/\//g, '\\');
const baseName = (p) => norm(p).split('\\').pop();

// Executables under a Steam library or a Riot Games folder, or listed by the user
// (an exe name, a full path or a folder).
function isGame(exe, list = []) {
  const path = norm(exe);
  if (!path) return false;
  if (path.includes('\\steamapps\\common\\')) return true;
  if (path.includes('\\riot games\\') && !path.includes('\\riot client\\')) return true;
  return list.some((entry) => {
    const item = norm(entry).replace(/\\+$/, '');
    if (!item) return false;
    if (!item.includes('\\')) return baseName(path) === item;
    return path === item || path.startsWith(`${item}\\`);
  });
}

const isBrowser = (app) => BROWSERS.some((name) => String(app).toLowerCase().includes(name));

// Does this media app belong to the program called `name` (an exe without ".exe")?
function isAppOf(app, name) {
  const id = String(app).toLowerCase();
  return name !== '' && (id.includes(name) || APP_EXES.some(([part, exe]) => exe === name && id.includes(part)));
}

// Browsers report every page as "Music", so for them a video is told apart by the request to keep
// the display on, which a visible video makes and sound alone does not.
function videoApps({ media = [], display = false }) {
  return media.filter((m) => m.type === 'Video' || (display && m.type !== 'Image' && isBrowser(m.app))).map((m) => m.app);
}

const musicPlaying = (report) => (report.media ?? []).length > 0 && videoApps(report).length === 0;

function createWatcher() {
  let session = null; // { kind, screen, window, since, seen }
  let pending = null; // { kind, since }
  const appScreens = new Map(); // app id -> the screen where it was last in front
  let lit; // the display request as last seen; undefined until the watcher has spoken
  let litSince = null; // when it was seen turning on (-Infinity: it was on already)
  let playSince = null; // since when a browser has been playing
  let playedLast = 0;
  let ownRequest = false; // the browser has shown that it asks for the display itself
  let music = false;

  // May the request to keep the display on be taken as the browser's? Any program can make it,
  // so it counts only if it came on as the playback started, or the browser fills a screen.
  function browserShows(report, now) {
    const { display, media = [], screens = [], fg = {} } = report;
    if (!display) litSince = null;
    else if (litSince === null) litSince = lit === false ? now : -Infinity;
    lit = display;
    if (!media.some((m) => m.type !== 'Image' && isBrowser(m.app))) {
      playSince = null;
      if (now - playedLast >= GRACE) ownRequest = false;
      return false;
    }
    playSince ??= now;
    playedLast = now;
    if (!display) return false;
    if (Math.abs(litSince - playSince) <= NEAR_START) ownRequest = true;
    if (ownRequest && litSince > -Infinity) return true;
    if (isBrowser(baseName(fg.exe)) && screens[fg.screen]?.full) return true;
    return session?.kind === 'video' && Boolean(screens[session.screen]?.full);
  }

  // shows: the display request is the browser's own.
  function detect(report, shows, list) {
    const { screens = [], fg = {}, display = false } = report;
    if (isGame(fg.exe, list) && screens[fg.screen]) {
      return { kind: 'game', screen: fg.screen, window: screens[fg.screen].cover };
    }
    // Alt-tabbed away from a game whose window still fills its screen.
    if (session?.kind === 'game' && screens[session.screen]?.full && screens[session.screen].cover === session.window) {
      return { kind: 'game', screen: session.screen, window: session.window };
    }

    const apps = videoApps({ ...report, display: shows });
    const front = baseName(fg.exe).replace(/\.exe$/, '');
    for (const { app } of report.media ?? []) if (isAppOf(app, front)) appScreens.set(app, fg.screen);
    const player = display && PLAYERS.includes(baseName(fg.exe)) && screens[fg.screen]?.full;
    if (apps.length === 0 && !player) return null;
    const full = screens.findIndex((s) => s.full);
    const known = apps.map((app) => appScreens.get(app)).find((i) => screens[i]);
    let screen;
    if (screens[fg.screen]?.full) screen = fg.screen;
    else if (full >= 0) screen = full;
    else if (known !== undefined) screen = known;
    // Nobody knows where it is: stay with the first guess, do not follow the focus.
    else screen = session?.kind === 'video' ? session.screen : fg.screen;
    return { kind: 'video', screen: screens[screen] ? screen : 0 };
  }

  // Returns { kind, screen, since } or null.
  function update(report, now, list = []) {
    let shows = false;
    if (report.display === undefined) {
      lit = undefined;
      litSince = null;
    } else shows = browserShows(report, now);
    music = musicPlaying({ ...report, display: shows });
    const found = detect(report, shows, list);
    if (found && session && found.kind === session.kind) {
      Object.assign(session, found, { seen: now });
      pending = null;
    } else if (found) {
      if (pending?.kind !== found.kind) pending = { kind: found.kind, since: now };
      if (now - pending.since >= START[found.kind]) {
        session = { ...found, since: now, seen: now };
        pending = null;
      }
    } else pending = null;
    if (session && now - session.seen >= GRACE) session = null;
    return session && { kind: session.kind, screen: session.screen, since: session.since };
  }

  // Is something playing that is only sound?
  return { update, music: () => music };
}

// The user's own list of games. Created on first start, never overwritten.
function loadGames(file) {
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
    return Array.isArray(data?.games) ? data.games.filter((g) => typeof g === 'string') : [];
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

module.exports = { START, GRACE, isGame, isBrowser, videoApps, musicPlaying, createWatcher, loadGames };
