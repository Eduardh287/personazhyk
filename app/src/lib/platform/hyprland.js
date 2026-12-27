// Hyprland answers, through its own hyprctl tool, where windows and monitors really are. Window
// titles are in the client list too: they are never copied out of it, except to tell the pet's own
// windows apart, which are picked by our process number first.
const { execFile, execFileSync } = require('node:child_process');
const { findTool } = require('../programs');

const TIMEOUT = { timeout: 1500, maxBuffer: 4 * 1024 * 1024 };

// The way to hyprctl, or null when this is not a Hyprland session or the tool is missing.
function findHyprctl({ env = process.env, platform = process.platform, which = (name) => findTool(name, { env, platform }) } = {}) {
  if (platform !== 'linux' || !env.HYPRLAND_INSTANCE_SIGNATURE) return null;
  const file = which('hyprctl');
  if (!file) return null;
  const options = { ...TIMEOUT, env: { ...env }, encoding: 'utf8' };
  return {
    run: (args) => new Promise((resolve, reject) => {
      execFile(file, args, options, (err, stdout) => (err ? reject(err) : resolve(stdout)));
    }),
    runSync: (args) => execFileSync(file, args, { ...options, stdio: ['ignore', 'pipe', 'ignore'] }),
  };
}

// The parser's own message would quote the answer, window titles and all.
function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('hyprctl answered with unreadable JSON');
  }
}

// Which workspace this is. Newer versions give an address (a named workspace may have no id), older
// ones an id and a name. An id of 0 and an empty name stand for "none".
const workspaceKeys = (w) => ({
  address: w?.address && !/^(0x)?0*$/.test(String(w.address)) ? String(w.address) : null,
  id: w?.id || null,
  name: w?.name || null,
});
const sameWorkspace = (a, b) => {
  const key = ['address', 'id', 'name'].find((k) => a[k] !== null && b[k] !== null);
  return Boolean(key) && a[key] === b[key];
};

// Hyprland scales in steps of 1/120 and prints two decimals only: 1.33 is 4/3. It keeps to scales
// that give whole logical sizes, so the step near the printed number that does is the real one.
function realScale(printed, width, height) {
  const whole = (side, steps) => (side * 120) % steps === 0;
  const near = [];
  for (let steps = Math.ceil((printed - 0.005) * 120); steps <= (printed + 0.005) * 120; steps += 1) {
    if (whole(width, steps) && whole(height, steps)) near.push(steps / 120);
  }
  return near.sort((a, b) => Math.abs(a - printed) - Math.abs(b - printed))[0] ?? printed;
}

// "hyprctl -j monitors" as Electron-like displays, in the compositor's own coordinates. The monitor
// at the origin comes first and stands for the primary one.
function parseMonitors(text) {
  const list = parseJson(text)
    .filter((m) => !m.disabled && (m.mirrorOf ?? 'none') === 'none')
    .map((m) => {
      const scale = realScale(m.scale || 1, m.width, m.height);
      const turned = (m.transform ?? 0) % 2 === 1;
      const width = Math.round((turned ? m.height : m.width) / scale);
      const height = Math.round((turned ? m.width : m.height) / scale);
      const [left, top, right, bottom] = m.reserved ?? [0, 0, 0, 0]; // bars and docks
      return {
        id: m.id + 1,
        scaleFactor: 1,
        bounds: { x: m.x, y: m.y, width, height },
        workArea: { x: m.x + left, y: m.y + top, width: width - left - right, height: height - top - bottom },
        workspaces: [m.activeWorkspace, m.specialWorkspace].map(workspaceKeys),
      };
    });
  if (list.length === 0) throw new Error('hyprctl lists no monitor');
  const origin = (d) => (d.bounds.x === 0 && d.bounds.y === 0 ? 0 : 1);
  return list.sort((a, b) => origin(a) - origin(b) || a.id - b.id);
}

// "hyprctl -j clients" without the titles.
function parseClients(text, ownPid) {
  return parseJson(text).map((c) => {
    // Older versions: a flag and fullscreenMode (1: maximised). Newer: bits, 1 maximised, 2 fullscreen.
    const bits = typeof c.fullscreen === 'number' ? c.fullscreen : c.fullscreen ? (c.fullscreenMode === 1 ? 1 : 2) : 0;
    return {
      address: String(c.address),
      pid: c.pid,
      rect: { x: c.at[0], y: c.at[1], width: c.size[0], height: c.size[1] },
      workspace: workspaceKeys(c.workspace),
      mapped: c.mapped !== false,
      hidden: Boolean(c.hidden),
      floating: Boolean(c.floating),
      pinned: Boolean(c.pinned),
      fullscreen: (bits & 2) !== 0,
      maximized: (bits & 1) !== 0,
      focus: c.focusHistoryID ?? Infinity, // 0: the focused window
      ...(c.pid === ownPid ? { title: c.title } : {}),
    };
  });
}

// The windows on the workspaces in sight, for the watcher (see linux-watch.js buildReport). The
// list has no stacking order: fullscreen windows first, then floating ones, then by recent focus.
function watchedWindows(clients, monitors) {
  const inSight = monitors.flatMap((m) => m.workspaces);
  const shown = clients.filter((c) => c.mapped && !c.hidden && (c.pinned || inSight.some((w) => sameWorkspace(w, c.workspace))))
    .sort((a, b) => b.fullscreen - a.fullscreen || b.floating - a.floating || a.focus - b.focus);
  return {
    active: Number(shown.find((c) => c.focus === 0)?.address ?? 0),
    windows: shown.map((c) => ({
      id: Number(c.address),
      rect: c.rect,
      props: {
        pid: c.pid, ...(c.floating ? {} : { tiled: true }), fullscreen: c.fullscreen, maximized: c.maximized, hidden: false, above: c.pinned, overlay: false,
        desktop: null, frame: [0, 0, 0, 0], shadow: [0, 0, 0, 0],
      },
    })),
  };
}

module.exports = { findHyprctl, parseMonitors, parseClients, watchedWindows };
