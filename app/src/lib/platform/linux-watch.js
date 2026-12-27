// The Linux counterpart of watch.ps1: it reports the same shape (see report.js), rectangles in X11
// pixels. Only tools that may already be installed are used: xprop and xwininfo for X11 windows,
// /proc for the foreground program, dbus-send or gdbus for MPRIS media players. On Hyprland the
// windows come from hyprctl instead (hyprland.js). A missing tool
// switches off its part and is listed by status().
//
// No window title is asked for, parsed or kept. (xwininfo -tree prints titles next to the sizes;
// only window numbers and sizes are taken from its lines.) Of a media player only its bus name,
// process and playback status are asked for, never what it plays.
//
// Cost: one long-running "xprop -spy" reports focus and window list changes. Every couple of
// seconds one xwininfo lists all sizes, one xprop looks at the active window and the bus is asked
// who is playing. Other windows are asked again only after a change or every 10 s.
const { execFile, spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { findTool } = require('../programs');
const { parseClients, parseMonitors, watchedWindows } = require('./hyprland');

const INTERVAL = 2000;
const STALE = 10000; // a window's properties are asked again after this long
const RETRY = [5000, 30000, 120000];
const STABLE = 10 * 60 * 1000; // after running this long the spy gets all its tries back
const SLOW = 3 * 60 * 1000; // once those are used up, it is still tried now and then
const MAX_WINDOWS = 40;

const ROOT_PROPS = ['_NET_ACTIVE_WINDOW', '_NET_CLIENT_LIST_STACKING', '_NET_CURRENT_DESKTOP', 'I3_SOCKET_PATH'];
const WINDOW_PROPS = ['WM_STATE', '_NET_WM_STATE', '_NET_WM_WINDOW_TYPE', '_NET_WM_PID', '_NET_WM_DESKTOP', '_NET_FRAME_EXTENTS', '_GTK_FRAME_EXTENTS'];
// Window types that are not programs the user works in: the desktop, panels, menus and popups.
const OVERLAYS = /_NET_WM_WINDOW_TYPE_(DESKTOP|DOCK|TOOLBAR|MENU|SPLASH|DROPDOWN_MENU|POPUP_MENU|TOOLTIP|NOTIFICATION|COMBO|DND)\b/;
// Window managers that lay windows out in tiles: a window there fills a monitor just by being alone.
const TILING = /\b(i3|bspwm|awesome|dwm|xmonad|qtile|herbstluftwm|leftwm|spectrwm)\b/i;
const VIDEO_PLAYERS = ['vlc', 'mpv', 'totem', 'celluloid', 'smplayer', 'haruna', 'dragon'];

// One line of "xprop -root": updates state. Returns true if the line was one of ours.
function readRootLine(line, state) {
  const ids = () => (line.match(/0x[0-9a-f]+/gi) ?? []).map(Number).filter((id) => id > 0);
  if (line.startsWith('_NET_ACTIVE_WINDOW')) state.active = ids()[0] ?? 0;
  else if (line.startsWith('_NET_CLIENT_LIST_STACKING')) state.order = ids(); // bottom to top
  else if (line.startsWith('_NET_CURRENT_DESKTOP')) state.desktop = Number(/= (\d+)/.exec(line)?.[1] ?? 0);
  else if (line.startsWith('I3_SOCKET_PATH')) state.i3 = line.includes('='); // only i3 sets it
  else return false;
  return true;
}

function parseWindowProps(text) {
  const line = (name) => new RegExp(`^${name}\\(\\w+\\) = (.*)$`, 'm').exec(text)?.[1] ?? '';
  const numbers = (name) => (line(name).match(/\d+/g) ?? []).map(Number);
  const state = line('_NET_WM_STATE');
  const extents = (name) => (numbers(name).length === 4 ? numbers(name) : [0, 0, 0, 0]); // left, right, top, bottom
  return {
    fullscreen: state.includes('_NET_WM_STATE_FULLSCREEN'),
    maximized: state.includes('_NET_WM_STATE_MAXIMIZED_VERT') && state.includes('_NET_WM_STATE_MAXIMIZED_HORZ'),
    hidden: state.includes('_NET_WM_STATE_HIDDEN'),
    above: state.includes('_NET_WM_STATE_ABOVE'),
    overlay: OVERLAYS.test(line('_NET_WM_WINDOW_TYPE')),
    pid: numbers('_NET_WM_PID')[0] ?? 0,
    desktop: numbers('_NET_WM_DESKTOP')[0] ?? null,
    frame: extents('_NET_FRAME_EXTENTS'), // the title bar and border around the window
    shadow: extents('_GTK_FRAME_EXTENTS'), // the invisible margin inside it
    // ICCCM: "Normal" is a window that is shown, not one that is iconified or withdrawn.
    ...(/window state: Normal/.test(text) ? { mapped: true } : {}),
  };
}

// "xwininfo -root -tree": "  0x1c00007 "...": (...)  800x600+10+30  +110+130". Size and the
// position on the screen of the windows asked for.
function parseTree(text, wanted) {
  const found = new Map();
  for (const line of text.split('\n')) {
    const match = /^\s*(0x[0-9a-f]+) .*\s(\d+)x(\d+)\+-?\d+\+-?\d+\s+\+(-?\d+)\+(-?\d+)\s*$/i.exec(line);
    const id = match && Number(match[1]);
    if (id && wanted.has(id) && !found.has(id)) {
      found.set(id, { x: Number(match[4]), y: Number(match[5]), width: Number(match[2]), height: Number(match[3]) });
    }
  }
  return found;
}

// The part of the window the user sees: with its title bar, without an invisible shadow.
function visibleRect(rect, { frame: [fl, fr, ft, fb], shadow: [sl, sr, st, sb] }) {
  return {
    x: rect.x - fl + sl,
    y: rect.y - ft + st,
    width: rect.width + fl + fr - sl - sr,
    height: rect.height + ft + fb - st - sb,
  };
}

const area = (a, b) => Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x))
  * Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));

// monitors and geometry in X11 pixels. windows: [{ id, props, rect }], topmost first. i3: each monitor
// has a desktop of its own in sight, and only the focused one is the current desktop.
function buildReport({ monitors, windows, active, desktop = 0, ownPid, exeOf, ledges = true, media = [], display = false, i3 = false, tiling = false }) {
  const screens = monitors.map((m) => ({ ...m, full: false, cover: 0 }));
  const settled = monitors.map(() => false);
  const shown = [];
  let fg = null;
  for (const { id, props, rect } of windows) {
    // One of the pet's own windows in front is not the empty desktop.
    if (id === active && props.pid === ownPid) fg = { exe: '', monitor: monitors[0], where: 'own' };
    if (props.pid === ownPid || props.overlay) continue;
    const box = rect && visibleRect(rect, props);
    if (id === active) {
      let monitor = monitors[0];
      if (box) for (const m of monitors) if (area(box, m) > area(box, monitor)) monitor = m;
      if (monitor) fg = { exe: props.pid ? exeOf(props.pid) : '', monitor };
    }
    const elsewhere = i3 ? !props.mapped : props.desktop !== null && props.desktop !== 0xffffffff && props.desktop !== desktop;
    if (!box || props.hidden || elsewhere || box.width < 120 || box.height < 80) continue;
    monitors.forEach((m, i) => {
      if (settled[i]) return;
      const covers = box.x <= m.x && box.y <= m.y && box.x + box.width >= m.x + m.width && box.y + box.height >= m.y + m.height;
      // Without the fullscreen flag, a tiled window covers a monitor merely by its place in the tiles.
      if (covers && (props.fullscreen || !(props.maximized || props.tiled || tiling))) {
        Object.assign(screens[i], { full: true, cover: id });
        settled[i] = true;
      } else if (!props.above && area(box, m) * 100 >= 15 * m.width * m.height) settled[i] = true;
    });
    if (ledges && shown.length < MAX_WINDOWS) shown.push({ id, ...box, max: props.maximized || props.fullscreen });
  }
  return { screens, fg, windows: shown, media, display };
}

// The two ways to ask the session bus. Their answers are read by the same loose patterns.
const BUS = {
  'dbus-send': {
    names: () => ['--session', '--print-reply', '--dest=org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus.ListNames'],
    pid: (name) => ['--session', '--print-reply', '--dest=org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus.GetConnectionUnixProcessID', `string:${name}`],
    status: (name) => ['--session', '--print-reply', `--dest=${name}`, '/org/mpris/MediaPlayer2', 'org.freedesktop.DBus.Properties.Get', 'string:org.mpris.MediaPlayer2.Player', 'string:PlaybackStatus'],
  },
  gdbus: {
    names: () => ['call', '--session', '--dest', 'org.freedesktop.DBus', '--object-path', '/org/freedesktop/DBus', '--method', 'org.freedesktop.DBus.ListNames'],
    pid: (name) => ['call', '--session', '--dest', 'org.freedesktop.DBus', '--object-path', '/org/freedesktop/DBus', '--method', 'org.freedesktop.DBus.GetConnectionUnixProcessID', name],
    status: (name) => ['call', '--session', '--dest', name, '--object-path', '/org/mpris/MediaPlayer2', '--method', 'org.freedesktop.DBus.Properties.Get', 'org.mpris.MediaPlayer2.Player', 'PlaybackStatus'],
  },
};

const MPRIS = /org\.mpris\.MediaPlayer2\.[\w.-]+/g;
// These repeat another player (playerctld) or play on another device (KDE Connect).
const playerNames = (text) => [...new Set(text.match(MPRIS) ?? [])].filter((n) => !/\.(playerctld|kdeconnect)\b/.test(n));

// The app id watching.js compares with the foreground program: the program's file name and the bus
// name. Chrome and Brave both register as "chromium.*", so such players are tagged "chrome".
function appId(bus, exe) {
  const name = bus.replace('org.mpris.MediaPlayer2.', '');
  const program = path.posix.basename(exe);
  const chromium = /chrom|brave|plasma-browser/i.test(`${name} ${program}`);
  return [chromium ? 'chrome' : '', program, name].filter(Boolean).join(' ');
}

const isVideoPlayer = (app) => app.toLowerCase().split(/[ .]/).some((word) => VIDEO_PLAYERS.includes(word));

const exeOfPid = (pid) => {
  try {
    return fs.readlinkSync(`/proc/${pid}/exe`).replace(/ \(deleted\)$/, '');
  } catch {
    return ''; // gone, or somebody else's
  }
};

function runTool(file, args) {
  return new Promise((resolve, reject) => {
    execFile(file, args, { timeout: 1500, maxBuffer: 1024 * 1024, env: { ...process.env, LC_ALL: 'C' } },
      (err, stdout) => (err ? reject(err) : resolve(stdout)));
  });
}

// monitors(): the monitors in X11 pixels. ledges: false leaves out the window rectangles (Wayland:
// windows of other kinds may lie over them unseen). Returns { stop, status }.
function startLinuxWatch({
  onReport, onError = () => {}, monitors, ledges = true, env = process.env, ownPid = process.pid,
  which = (name) => findTool(name, { env, platform: 'linux' }), run = runTool, spawnChild = spawn,
  exeOf = exeOfPid, interval = INTERVAL, delays = RETRY, slow = SLOW, now = Date.now, hyprctl = null,
}) {
  const x11 = Boolean(env.DISPLAY);
  const tools = { xprop: which('xprop'), xwininfo: which('xwininfo'), 'dbus-send': which('dbus-send'), gdbus: which('gdbus') };
  const bus = tools['dbus-send'] ? 'dbus-send' : tools.gdbus ? 'gdbus' : null;
  const root = { active: 0, order: [], desktop: 0 };
  const cache = new Map(); // window id -> { props, at }
  const players = new Map(); // bus name -> app id
  const counts = { windows: 0, players: 0, reports: 0 };
  let lastError = null;
  let stopped = false;
  let looking = false;
  let again = false;
  let dirty = false; // something changed: ask every window again
  let timer = null;
  let soon = false; // a look is already due because of a change
  let retry = null;
  let spy = null;
  let tries = 0;
  let spyDown = false;
  let told = null; // what was said of the spy last
  let last = '';

  const note = (what, err) => {
    lastError = `${what}: ${String(err?.message ?? err).split('\n')[0]}`.slice(0, 200);
  };

  async function lookAtHyprland() {
    try {
      const screens = parseMonitors(await hyprctl.run(['-j', 'monitors']));
      const seen = watchedWindows(parseClients(await hyprctl.run(['-j', 'clients']), ownPid), screens);
      root.active = seen.active;
      return seen.windows;
    } catch (err) {
      note('hyprctl', err);
      return [];
    }
  }

  async function lookAtWindows() {
    if (hyprctl) return lookAtHyprland();
    if (!x11 || !tools.xprop) return [];
    if (spyDown) await askRoot();
    const ids = root.order.slice().reverse();
    if (root.active && !ids.includes(root.active)) ids.unshift(root.active);
    for (const id of cache.keys()) if (!ids.includes(id)) cache.delete(id);
    const all = dirty;
    dirty = false;
    for (const id of ids) {
      const known = cache.get(id);
      if (known && !all && id !== root.active && now() - known.at < STALE) continue;
      try {
        cache.set(id, { props: parseWindowProps(await run(tools.xprop, ['-id', `0x${id.toString(16)}`, ...WINDOW_PROPS])), at: now() });
      } catch {
        cache.delete(id); // closed meanwhile
      }
    }
    let geometry = new Map();
    if (tools.xwininfo && ids.length > 0) {
      try {
        geometry = parseTree(await run(tools.xwininfo, ['-root', '-tree']), new Set(ids));
      } catch (err) {
        note('xwininfo', err);
      }
    }
    return ids.filter((id) => cache.has(id)).map((id) => ({ id, props: cache.get(id).props, rect: geometry.get(id) }));
  }

  // Nobody reports the changes while the spy is dead: what it would report is asked at each look,
  // rather than keeping the window that was in front when it died.
  async function askRoot() {
    Object.assign(root, { active: 0, order: [] });
    try {
      for (const line of (await run(tools.xprop, ['-root', ...ROOT_PROPS])).split('\n')) readRootLine(line, root);
    } catch (err) {
      note('xprop', err);
    }
  }

  async function lookAtPlayers() {
    if (!bus) return [];
    const ask = BUS[bus];
    let names;
    try {
      names = playerNames(await run(tools[bus], ask.names()));
    } catch (err) {
      note(bus, err);
      return [];
    }
    counts.players = names.length;
    for (const name of players.keys()) if (!names.includes(name)) players.delete(name);
    const playing = [];
    for (const name of names) {
      try {
        if (!/\bPlaying\b/.test(await run(tools[bus], ask.status(name)))) continue;
        if (!players.has(name)) {
          let exe = '';
          try {
            exe = exeOf(Number(/uint32 (\d+)/.exec(await run(tools[bus], ask.pid(name)))?.[1] ?? 0));
          } catch {
            // the bus name alone has to do
          }
          players.set(name, appId(name, exe));
        }
        playing.push(players.get(name));
      } catch {
        // the player closed
      }
    }
    return playing;
  }

  async function look() {
    if (stopped) return;
    if (looking) {
      again = true;
      return;
    }
    clearTimeout(timer);
    soon = false;
    looking = true;
    try {
      const windows = await lookAtWindows();
      const apps = await lookAtPlayers();
      if (stopped) return;
      const media = apps.map((app) => ({ app, type: 'Music' })); // MPRIS does not say which it is
      const i3 = Boolean(root.i3);
      const tiling = i3 || [env.XDG_CURRENT_DESKTOP, env.XDG_SESSION_DESKTOP, env.DESKTOP_SESSION].some((name) => TILING.test(name ?? ''));
      const report = buildReport({ monitors: monitors(), windows, active: root.active, desktop: root.desktop, ownPid, exeOf, ledges, media, i3, tiling });
      // Video players: watching.js takes a fullscreen one in front when something keeps the screen
      // on. mpv has no MPRIS support of its own, so a fullscreen mpv counts as playing.
      report.display = apps.some(isVideoPlayer) || path.posix.basename(report.fg?.exe ?? '') === 'mpv';
      counts.windows = windows.length;
      const line = JSON.stringify(report);
      if (line !== last) {
        last = line;
        counts.reports += 1;
        onReport(report);
      }
    } catch (err) {
      note('watcher', err);
      last = ''; // the pet forgets its report on an error: send the next one even if unchanged
      onError(`watcher: ${err.message}`);
    } finally {
      looking = false;
      if (!stopped) {
        timer = setTimeout(look, again ? 300 : interval);
        again = false;
      }
    }
  }

  function startSpy() {
    if (stopped || hyprctl || !x11 || !tools.xprop) return;
    let pending = '';
    let dead = false;
    const startedAt = now();
    const fail = (message) => {
      if (stopped || dead) return;
      dead = true;
      spyDown = true;
      note('xprop -spy', message);
      if (now() - startedAt >= STABLE) tries = 0;
      const repeat = tries > delays.length && message === told; // a slow try, failing as before
      retry = setTimeout(startSpy, delays[tries] ?? slow);
      tries += 1;
      told = message;
      if (repeat) return;
      last = '';
      onError(`xprop -spy stopped: ${message}`);
    };
    try {
      spy = spawnChild(tools.xprop, ['-spy', '-root', ...ROOT_PROPS], { env: { ...env, LC_ALL: 'C' }, stdio: ['ignore', 'pipe', 'ignore'] });
    } catch (err) {
      fail(err.message);
      return;
    }
    spy.stdout.setEncoding('utf8');
    spy.stdout.on('data', (chunk) => {
      const lines = (pending + chunk).split('\n');
      pending = lines.pop();
      let changed = false;
      for (const line of lines) changed = readRootLine(line, root) || changed;
      if (changed) {
        dirty = true;
        spyDown = false; // it is telling again
      }
      // Several properties often change together. A look already due is not put off again.
      if (changed && !stopped && !soon) {
        soon = true;
        clearTimeout(timer);
        timer = setTimeout(look, 150);
      }
    });
    spy.on('error', (err) => fail(err.message));
    spy.on('close', (code) => fail(`exited (${code})`));
  }

  startSpy();
  timer = setTimeout(look, 200);

  return {
    stop() {
      stopped = true;
      clearTimeout(timer);
      clearTimeout(retry);
      spy?.kill();
    },
    status: () => ({ tools, bus, x11, hyprland: Boolean(hyprctl), ...counts, lastError }),
  };
}

module.exports = { startLinuxWatch, buildReport, parseTree, parseWindowProps, readRootLine, playerNames, appId };
