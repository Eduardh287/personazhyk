// Is the user watching a video or playing, and on which screen?
// report: { screens: [{ full }], fg: { exe, screen }, media: [{ app, type }] (playing only), display }
const fs = require('node:fs');

const DEFAULT_LIST = Object.freeze({ games: [] });
const START = { video: 4000, game: 2000 }; // ms of evidence before the pet reacts
const GRACE = 60 * 1000; // a pause or a short look elsewhere does not end it

const BROWSERS = ['chrome', 'msedge', 'firefox', 'opera', 'brave', 'vivaldi', '308046b0af4a39cb', 'electron'];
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

// Browsers report every page as "Music", so for them a video is told apart by the request to keep
// the display on, which a visible video makes and sound alone does not.
function videoApps({ media = [], display = false }) {
  return media.filter((m) => m.type === 'Video' || (display && m.type !== 'Image' && isBrowser(m.app))).map((m) => m.app);
}

const musicPlaying = (report) => (report.media ?? []).length > 0 && videoApps(report).length === 0;

function createWatcher() {
  let session = null; // { kind, screen, since, seen }
  let pending = null; // { kind, since }
  let appScreen = null; // the screen where a playing app was last in front

  function detect(report, list) {
    const { screens = [], fg = {}, display = false } = report;
    if (isGame(fg.exe, list) && screens[fg.screen]) return { kind: 'game', screen: fg.screen };
    // Alt-tabbed away from a game that still fills its screen.
    if (session?.kind === 'game' && screens[session.screen]?.full) return { kind: 'game', screen: session.screen };

    const apps = videoApps(report);
    const front = baseName(fg.exe).replace(/\.exe$/, '');
    if (front && apps.some((app) => app.toLowerCase().includes(front))) appScreen = fg.screen;
    const player = display && PLAYERS.includes(baseName(fg.exe)) && screens[fg.screen]?.full;
    if (apps.length === 0 && !player) return null;
    const full = screens.findIndex((s) => s.full);
    let screen = fg.screen;
    if (screens[fg.screen]?.full) screen = fg.screen;
    else if (full >= 0) screen = full;
    else if (screens[appScreen]) screen = appScreen;
    return { kind: 'video', screen: screens[screen] ? screen : 0 };
  }

  // Returns { kind, screen, since } or null.
  function update(report, now, list = []) {
    const found = detect(report, list);
    if (found && session && found.kind === session.kind) {
      Object.assign(session, { screen: found.screen, seen: now });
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

  return { update };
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
