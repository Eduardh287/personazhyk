// The macOS counterpart of watch.ps1: it reports the same shape (see report.js), rectangles in
// points, which is also what Electron uses on macOS. No system permission is needed or asked for:
//   - windows: owner, layer and rectangle (mac-windows.js, run by /usr/bin/osascript). No titles.
//   - video: who keeps the display awake ("pmset -g assertions"): browsers and video players do so
//     while they play. Only process id, process name and the kind of the assertion are looked at.
// Music cannot be told this way, and macOS 15.4 closed "Now Playing" to other programs, so none is
// reported.
const { execFile, spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { buildReport } = require('./linux-watch');

const RETRY = [5000, 30000, 120000];
const STABLE = 10 * 60 * 1000;
const SLOW = 3 * 60 * 1000; // once the tries are used up, it is still tried now and then
const SILENT = 30000; // no line for this long: the script hangs
const NOTCH = 40; // a fullscreen window may start below the camera housing
const MENU_BAR = 24; // its window layer

// Program names on macOS -> the names watching.js and reactions.js know. Others stay as they are.
const ALIASES = [
  [/^google chrome/, 'chrome'], [/^microsoft edge/, 'msedge'], [/^brave browser/, 'brave'],
  [/visual studio code/, 'code'], [/^intellij idea/, 'idea'], [/^android studio/, 'studio'], [/^sublime text/, 'sublime_text'],
  [/^zoom\.us$/, 'zoom'], [/^(msteams|microsoft teams)/, 'teams'], [/^microsoft word$/, 'winword'],
  [/^microsoft powerpoint$/, 'powerpnt'], [/^adobe photoshop/, 'photoshop'],
  [/^libreoffice/, 'soffice.bin'], [/^pycharm/, 'pycharm'],
];
const BROWSERS = /chrome|chromium|safari|webkit|firefox|edge|brave|opera|vivaldi|^arc\b|yandex/;
const PLAYERS = /^(vlc|iina|quicktime player|mpv|tv|infuse|plex|movist)\b/;

// The program's path, with the last part replaced by the name the pet knows it by. A program is
// named after its bundle: VS Code's program file, for one, is called "Electron".
function programName(exe) {
  if (!exe) return '';
  const bundle = /^(.*?\/([^/]+)\.app)\/Contents\/MacOS\/[^/]+$/.exec(exe);
  const name = (bundle ? bundle[2] : path.posix.basename(exe)).toLowerCase();
  const alias = ALIASES.find(([pattern]) => pattern.test(name))?.[1] ?? name;
  return `${path.posix.dirname(exe)}/${alias}`;
}

// The names of the programs that keep the display awake.
function displayHolders(text) {
  const found = text.matchAll(/^\s*pid \d+\((.+?)\):.*?\b(?:PreventUserIdleDisplaySleep|NoDisplaySleepAssertion)\b/gm);
  return [...new Set([...found].map((m) => m[1]))];
}

// Browsers and video players among them, as media entries. Browsers are tagged "chrome", as on
// Linux, so that watching.js takes them for browsers. Safari's video may be held by a WebKit helper.
function playing(holders) {
  return holders.map((holder) => holder.toLowerCase()).flatMap((name) => {
    if (PLAYERS.test(name)) return [{ app: name, type: 'Video' }];
    if (!BROWSERS.test(name)) return [];
    const short = /webkit/.test(name) ? 'safari' : ALIASES.find(([pattern]) => pattern.test(name))?.[1] ?? name;
    return [{ app: `chrome ${short}`, type: 'Video' }];
  });
}

// monitors: Electron's displays' bounds. seen: { menuBar } remembers that menu bars can be seen.
function macReport({ monitors, windows, paths, media, ownPid, seen = {} }) {
  const bars = windows.filter((w) => w.layer === MENU_BAR);
  const barOn = (m) => bars.some((w) => Math.abs(w.x - m.x) <= 1 && Math.abs(w.y - m.y) <= 1 && w.height <= 60);
  if (monitors.some(barOn)) seen.menuBar = true;
  // A native fullscreen window fills the monitor, or all but the strip of the camera housing while
  // the menu bar is gone. A merely zoomed window has the menu bar above it.
  const fills = (w, m) => w.x <= m.x + 1 && w.x + w.width >= m.x + m.width - 1 && w.y + w.height >= m.y + m.height - 1
    && (w.y <= m.y + 1 || (Boolean(seen.menuBar) && !barOn(m) && w.y <= m.y + NOTCH));
  const listed = windows.filter((w) => w.layer === 0 && w.alpha !== 0).map((w) => {
    const full = monitors.find((m) => fills(w, m));
    const zoomed = !full && monitors.some((m) => w.width >= m.width - 2 && w.height >= m.height - 100
      && w.x < m.x + m.width && w.x + w.width > m.x);
    return {
      id: w.id,
      rect: full ? { x: full.x, y: full.y, width: full.width, height: full.height } : { x: w.x, y: w.y, width: w.width, height: w.height },
      props: { pid: w.pid, fullscreen: Boolean(full), maximized: zoomed, hidden: false, above: false, overlay: false, desktop: null, frame: [0, 0, 0, 0], shadow: [0, 0, 0, 0] },
    };
  });
  const front = listed.find((w) => w.props.pid !== ownPid && w.rect.width >= 120 && w.rect.height >= 80);
  const report = buildReport({
    monitors, windows: listed, active: front?.id ?? 0, ownPid, exeOf: (pid) => programName(paths[pid]), media,
  });
  report.display = media.length > 0;
  return report;
}

const assertions = () => new Promise((resolve, reject) => {
  execFile('/usr/bin/pmset', ['-g', 'assertions'], { timeout: 1500, maxBuffer: 1024 * 1024 },
    (err, stdout) => (err ? reject(err) : resolve(stdout)));
});

// Returns { stop, status }, as the other watchers do.
function startMacWatch({
  onReport, onError = () => {}, monitors, ownPid = process.pid, spawnChild = spawn, pmset = assertions,
  delays = RETRY, slow = SLOW, silent = SILENT,
}) {
  const script = fs.readFileSync(path.join(__dirname, 'mac-windows.js'), 'utf8');
  const counts = { windows: 0, players: 0, reports: 0 };
  const seen = {};
  let lastError = null;
  let stopped = false;
  let tries = 0;
  let told = null; // what was said last
  let reported = false; // a report is out that nothing has taken back
  let timer = null;
  let watchdog = null;
  let child = null;
  let last = '';
  let lines = Promise.resolve(); // one line after the other

  const note = (what, err) => {
    lastError = `${what}: ${String(err?.message ?? err).split('\n')[0]}`.slice(0, 200);
  };

  // failed(): has the script that printed the line died since?
  async function take(line, failed) {
    let data;
    try {
      data = JSON.parse(line);
    } catch {
      return; // half a line
    }
    let media = [];
    try {
      media = playing(displayHolders(await pmset()));
    } catch (err) {
      note('pmset', err);
    }
    if (stopped || failed()) return; // nothing would take such a report back before the next try
    try {
      const report = macReport({
        monitors: monitors().map((d) => d.bounds), windows: data.windows, paths: data.paths, media, ownPid, seen,
      });
      counts.windows = report.windows.length;
      counts.players = media.length;
      const text = JSON.stringify(report);
      if (text !== last) {
        last = text;
        reported = true;
        counts.reports += 1;
        onReport(report);
      }
    } catch (err) {
      note('watcher', err);
      last = '';
      onError(`watcher: ${err.message}`);
    }
  }

  function run() {
    const startedAt = Date.now();
    let dead = false;
    let failed = false; // dead, and not because it had done its rounds
    let errors = '';
    let pending = '';
    const end = (code, message) => {
      if (stopped || dead) return;
      dead = true;
      clearTimeout(watchdog);
      child?.kill();
      if (code === 0) { // it had done its rounds
        timer = setTimeout(run, 100);
        return;
      }
      failed = true;
      if (Date.now() - startedAt >= STABLE) tries = 0;
      const repeat = tries > delays.length && message === told; // a slow try, failing as before
      timer = setTimeout(run, delays[tries] ?? slow);
      tries += 1;
      note('osascript', message);
      told = message;
      const out = reported;
      reported = false;
      if (repeat && !out) return;
      last = ''; // the pet forgets its report: send the next one even if unchanged
      if (repeat) onReport(null); // not news, but what it told no longer holds
      else onError(`watcher: ${message}`);
    };
    const alive = () => {
      clearTimeout(watchdog);
      watchdog = setTimeout(() => end(null, 'no answer'), silent);
    };

    child = null;
    try {
      child = spawnChild('/usr/bin/osascript', ['-l', 'JavaScript', '-e', script], { stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (err) {
      end(null, err.message);
      return;
    }
    alive();
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      if (stopped || dead) return;
      alive();
      const parts = (pending + chunk).split('\n');
      pending = parts.pop();
      for (const line of parts) lines = lines.then(() => take(line, () => failed));
    });
    child.stderr.on('data', (chunk) => { errors = (errors + chunk).slice(-500); });
    child.on('error', (err) => end(null, err.message));
    child.on('close', (code) => end(code, `exited (${code}) ${errors.trim()}`));
  }
  run();

  return {
    stop() {
      stopped = true;
      clearTimeout(timer);
      clearTimeout(watchdog);
      child?.kill();
    },
    status: () => ({ ...counts, lastError }),
  };
}

module.exports = { startMacWatch, macReport, programName, displayHolders, playing };
