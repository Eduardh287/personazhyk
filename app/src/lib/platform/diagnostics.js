// The "Про систему" block: what a screenshot should tell about somebody else's computer. No user
// name and no home path may get into it. The report of «Повідомити про помилку» is made of the same
// rows, but it is sent to other people, so nothing free-form gets into it at all: every value is
// taken from a fixed list or is a number (see safeError and the `safe` branches below).
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { findTool, findNode, findClaude } = require('../programs');
const { backend } = require('.');
const { passing } = require('./mac');

const ERROR_LINES = 4;
const LINE_MAX = 150;
const REPORT_ERRORS = 8;

// How the pet's own lines in error.log begin, see the logError calls; and the tools of the watchers.
const KINDS = ['cannot save settings', 'event server', 'cannot update server.json', 'cannot listen for Claude events',
  'watcher exited', 'watcher', 'xprop -spy stopped', 'xprop', 'xwininfo', 'hyprctl', 'dbus-send', 'gdbus',
  'cannot check for FACEIT', 'helpers renderer gone', 'renderer gone', 'settings renderer gone', 'settings window', 'tray',
  'cannot write the cloud plugin', 'cannot start', 'cannot use the settings file', 'cannot save the copy of the settings',
  'a step of the pet failed', 'cannot show the news'];
const CODES = ['EACCES', 'EADDRINUSE', 'EADDRNOTAVAIL', 'EAI_AGAIN', 'EBUSY', 'ECONNREFUSED', 'ECONNRESET', 'EEXIST',
  'EINVAL', 'EISDIR', 'EMFILE', 'ENFILE', 'ENOENT', 'ENOMEM', 'ENOSPC', 'ENOTDIR', 'ENOTFOUND', 'EPERM', 'EPIPE', 'EROFS', 'ETIMEDOUT'];
const GONE = ['abnormal-exit', 'clean-exit', 'crashed', 'integrity-failure', 'killed', 'launch-failed', 'oom'];
const DISTROS = ['Arch', 'CachyOS', 'Debian', 'EndeavourOS', 'Fedora', 'Gentoo', 'Kubuntu', 'Linux Mint', 'Manjaro', 'NixOS',
  'openSUSE', 'Pop!_OS', 'Ubuntu', 'Void', 'Zorin', 'elementary'];
const DESKTOPS = ['Budgie', 'Cinnamon', 'COSMIC', 'GNOME', 'Hyprland', 'i3', 'KDE', 'LXDE', 'LXQt', 'MATE', 'niri', 'Pantheon',
  'sway', 'Unity', 'XFCE', 'ubuntu'];

// What may be told of a message of the log: which of our messages it is, and known codes in it.
function safeError(message) {
  const text = String(message);
  const kind = KINDS.find((k) => text.startsWith(k)) ?? 'інша помилка';
  const parts = [kind];
  if (kind === 'watcher exited') parts.push(/^watcher exited \((-?\d{1,10}|null)\)/.exec(text)?.[0].slice(kind.length + 1));
  if (kind.endsWith('renderer gone')) parts.push(GONE.find((reason) => text === `${kind}: ${reason}`));
  parts.push(...CODES.filter((code) => new RegExp(`(?<![A-Z_])${code}(?![A-Z_])`).test(text)));
  parts.push(/\bHTTP \d{3}\b/.exec(text)?.[0]);
  return parts.filter(Boolean).join(' ');
}

// A line of error.log as 'YYYY-MM-DD HH:MM kind codes', or null for the continuation of a long one.
function safeLine(line) {
  const match = /^(\d{4}-\d\d-\d\d)T(\d\d:\d\d):\d\d(?:\.\d+)?Z (.*)$/.exec(line.replace(/\r$/, ''));
  return match ? `${match[1]} ${match[2]} UTC ${safeError(match[3])}` : null;
}

// The processor's name is whatever the system says: only a known maker and model are told.
const MAKERS = ['Intel', 'AMD', 'Apple', 'Qualcomm'];
const MODELS = [/\bCore i[3579]-\d{3,5}[A-Z]{0,2}\b/, /\bCore Ultra [3579] \d{3}[A-Z]{0,2}\b/,
  /\bRyzen (?:AI )?[3579] (?:PRO )?\d{3,4}(?:X3D|[A-Z]{0,2})\b/, /\bM[1-9](?: (?:Pro|Max|Ultra))?\b/];
function safeCpu(name) {
  const text = String(name ?? '').replace(/\((?:R|TM)\)/gi, '');
  const maker = MAKERS.find((m) => new RegExp(`\\b${m}\\b`, 'i').test(text));
  if (!maker) return 'інший';
  const model = MODELS.map((pattern) => pattern.exec(text)?.[0]).find(Boolean);
  return model ? `${maker} ${model}` : maker;
}

const numbers = (value) => /^\d+(\.\d+){0,3}/.exec(String(value ?? ''))?.[0] ?? '?';
const oneOf = (list, value, other = 'інше') => list.find((item) => item.toLowerCase() === String(value).toLowerCase()) ?? other;

function safeDistro(name) {
  const known = DISTROS.find((distro) => name.startsWith(distro));
  if (!known) return 'інший Linux';
  const version = /\d+(\.\d+)*/.exec(name.slice(known.length))?.[0];
  return version ? `${known} ${version}` : known;
}

// «2: 1920×1080 (125%), 1920×1080 (100%)»
const monitorsText = (displays) => `${displays.length}: ${displays
  .map(({ width, height, scale }) => `${Math.round(width)}×${Math.round(height)} (${Math.round(scale * 100)}%)`).join(', ')}`;

function windowsName(kernel) {
  const build = /^10\.0\.(\d+)/.exec(kernel)?.[1];
  return build ? `Windows ${Number(build) >= 22000 ? 11 : 10} (${kernel})` : `Windows ${kernel}`;
}

const literal = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// Either slash, also doubled as in JSON.
const SLASH = String.raw`(?:\\{1,2}|/)`;
const PROFILES = new RegExp(String.raw`(?:/home/|/Users/|[A-Za-z]:${SLASH}Users${SLASH})[^/\\\s'":]+`, 'gi');

function redact(text, { home, user } = {}) {
  let out = String(text);
  if (home && home.length > 1) {
    // Windows paths come in any case, and Node writes them with either slash.
    const path = home.split(/[\\/]/).map(literal).join(SLASH);
    out = out.replace(new RegExp(`${path}(?![\\p{L}\\p{N}_])`, 'giu'), '~');
  }
  out = out.replace(PROFILES, '~');
  if (user && user.length >= 3) out = out.replace(new RegExp(literal(user), 'giu'), '<user>');
  else if (user) {
    // A short name is replaced only as a whole word, or half of every line would go with it.
    out = out.replace(new RegExp(`(?<![\\p{L}\\p{N}_])${literal(user)}(?![\\p{L}\\p{N}_])`, 'giu'), '<user>');
  }
  return out;
}

function distroName(read) {
  for (const file of ['/etc/os-release', '/usr/lib/os-release']) {
    try {
      const match = /^PRETTY_NAME=(["']?)(.*)\1\s*$/m.exec(read(file));
      if (match) return match[2];
    } catch {
      // try the next one
    }
  }
  return 'невідомо';
}

// The commit: written into an archive by tools/pack-linux.js, else read from the .git beside the app.
function commitOf(appDir, read = (f) => fs.readFileSync(f, 'utf8')) {
  try {
    const { commit } = JSON.parse(read(path.join(appDir, 'build-info.json')));
    if (commit) return commit;
  } catch {
    // not an archive
  }
  try {
    let git = path.join(appDir, '..', '.git');
    try {
      git = path.resolve(appDir, '..', /^gitdir: (.+?)\s*$/m.exec(read(git))[1]); // a linked worktree
    } catch {
      // .git is a folder
    }
    let head = read(path.join(git, 'HEAD')).trim();
    const ref = /^ref: (.+)$/.exec(head)?.[1];
    if (ref) {
      let common = git;
      try {
        common = path.resolve(git, read(path.join(git, 'commondir')).trim());
      } catch {
        // not a worktree
      }
      try {
        head = read(path.join(common, ref)).trim();
      } catch {
        head = read(path.join(common, 'packed-refs')).split('\n').find((l) => l.endsWith(` ${ref}`))?.split(' ')[0] ?? '';
      }
    }
    return /^[0-9a-f]{40}/.test(head) ? head.slice(0, 7) : '';
  } catch {
    return '';
  }
}

const BACKENDS = { x11: 'X11', xwayland: 'XWayland (X11 усередині Wayland)', wayland: 'рідний Wayland (не підтримується)', native: 'власний' };
const HOOKS = { yes: 'підключені', partial: 'підключені неповністю або зі старим шляхом', no: 'не підключені', error: 'не вдалося прочитати settings.json' };
const WATCHED = { xprop: 'вікна', xwininfo: 'розміри вікон', 'dbus-send': 'медіа', gdbus: 'медіа (запасний)' };
const yes = (value) => (value ? 'є' : 'НЕМАЄ');

// Which package has to be installed for the pet to see windows, or ''.
function toolNotice(watcher) {
  if (!watcher || watcher.hyprland || !watcher.tools) return '';
  const missing = ['xprop', 'xwininfo'].filter((name) => !watcher.tools[name]);
  if (missing.length === 0) return '';
  return `Жучок не бачить вікон: бракує ${missing.join(' і ')}. Встановіть пакет (Debian/Ubuntu: x11-utils; `
    + 'Arch: xorg-xprop, xorg-xwininfo; Fedora: xprop, xwininfo) і перезапустіть жучка.';
}

// The "where are the windows" row.
function placementText({ hyprland, unverified, several, shift, scale, unpinned, confined, lost, lastError }) {
  const parts = [];
  if (hyprland) parts.push(`Hyprland: положення вікон звіряються${shift ? `, зсув ${shift.x}, ${shift.y}` : ''}`);
  else if (unverified && several) parts.push('не звіряються, жучок тримається одного монітора');
  else parts.push('не звіряються');
  if (scale && scale !== 1) parts.push(`масштаб XWayland ${scale}`);
  if (unpinned) parts.push('не закріплюється на всіх робочих столах');
  if (confined) parts.push('виправлення не сходиться');
  if (lost) parts.push('жучок поза екраном');
  if (lastError) parts.push(lastError);
  return parts.join('; ');
}

// Returns { rows: [[label, value]], errors: [line] }.
function collect({
  appDir, version, electron = process.versions.electron, hooks, watcher, petState, errorLog,
  platform = process.platform, env = process.env, argv = process.argv, arch = process.arch,
  kernel = os.release(), home = os.homedir(), user = userName(), read = (f) => fs.readFileSync(f, 'utf8'),
  exists = fs.existsSync, commit = commitOf(appDir, read), placement = null,
  systemVersion = process.getSystemVersion?.(), cpu = os.cpus()[0]?.model, execPath = process.execPath,
  displays = null, safe = false,
}) {
  const linux = platform === 'linux';
  const mac = platform === 'darwin';
  const windows = platform === 'win32';
  const claude = windows ? findClaude({ env, exists, home })
    : findTool('claude', { env, exists, platform, home })
      ?? [path.join(home, '.claude', 'local', 'claude')].find((f) => exists(f));
  const folder = env.CLAUDE_CONFIG_DIR || path.join(home, '.claude');
  // Free text of the system: as it is on the screen, from a fixed list in the report.
  const release = safe ? numbers(kernel) : kernel;
  const failure = (message) => (safe ? safeError(message) : redact(message, { home, user }).slice(0, LINE_MAX));
  // In the report every value is already from a fixed list: replacing the user's name there would
  // only give it away (a user called «claude» or «Windows»).
  const clean = (text) => (safe ? text : redact(text, { home, user }));
  const processor = safe ? safeCpu(cpu) : cpu ?? '?';
  const session = env.XDG_SESSION_TYPE || (env.WAYLAND_DISPLAY ? 'wayland' : env.DISPLAY ? 'x11' : 'невідомо');
  const desktop = env.XDG_CURRENT_DESKTOP || env.DESKTOP_SESSION || '-';
  const known = !safe || /^[0-9a-f]{7,40}$/.test(commit) ? commit : '';
  const system = () => {
    if (linux) return safe ? safeDistro(distroName(read)) : distroName(read);
    if (mac) return `macOS ${safe ? numbers(systemVersion) : systemVersion ?? '?'}`;
    return windows ? windowsName(release) : `${platform} ${release}`;
  };
  const rows = [
    ['Система', system()],
    ['Ядро, архітектура', `${release}, ${arch}`],
    // Windows has no kinds of sessions or desktops to tell apart.
    ...(windows ? [] : [
      ['Сесія', linux ? (safe ? oneOf(['x11', 'wayland', 'tty', 'невідомо'], session) : session) : '-'],
    ]),
    ['Вікна жучка', BACKENDS[backend({ argv, env, platform })]],
    ...(windows ? [] : [
      ['Середовище', safe && desktop !== '-' ? desktop.split(':').map((part) => oneOf(DESKTOPS, part)).join(':') : desktop],
    ]),
    ['Версія', `${safe ? numbers(version) : version}${known ? ` (${known})` : ''}, Electron ${safe ? numbers(electron) : electron ?? '?'}`],
    ['Claude Code', `команда claude: ${claude ? 'знайдена' : 'не знайдена'}; тека .claude: ${yes(exists(folder))}`],
    ['Hooks', HOOKS[hooks] ?? (safe ? 'невідомо' : hooks)],
  ];
  if (displays?.length) rows.push(['Монітори', monitorsText(displays)]);
  const state = safe ? oneOf(['shown', 'stopped', 'faceit', 'dnd', 'fullscreen'], petState) : petState;
  if (linux) {
    rows.push(['Інструменти', Object.entries(WATCHED).map(([name, what]) =>
      `${name} (${what}): ${yes(findTool(name, { env, exists, platform, home }))}`).join('; ')]);
    if (env.HYPRLAND_INSTANCE_SIGNATURE) rows.push(['Hyprland', `hyprctl: ${yes(findTool('hyprctl', { env, exists, platform, home }))}`]);
    if (placement) {
      const told = safe && placement.lastError ? { ...placement, lastError: safeError(placement.lastError) } : placement;
      rows.push(['Положення вікон', clean(placementText(told)).slice(0, LINE_MAX * 2)]);
    }
    const missing = toolNotice(watcher);
    if (missing) rows.push(['Увага', missing]);
    rows.push(['Стеження', watcher
      ? `працює: вікон ${watcher.windows}, плеєрів ${watcher.players}, звітів ${watcher.reports}${watcher.x11 ? '' : '; немає DISPLAY'}`
      : `не працює (жучок: ${state})`]);
    if (watcher?.lastError) rows.push(['Помилка стеження', failure(watcher.lastError)]);
    if (backend({ argv, env, platform }) !== 'x11') {
      const unseen = watcher?.hyprland ? '' : 'жучок бачить лише вікна XWayland, на вікна не застрибує, ';
      rows.push(['Обмеження Wayland', `${unseen}прозорі краї вікна жучка ловлять кліки`]);
    }
  } else if (mac) {
    rows.push(['Процесор', `${processor}; збірка ${arch}`]);
    rows.push(['Стеження', watcher
      ? `працює: вікон ${watcher.windows}, відео ${watcher.players}, звітів ${watcher.reports}`
      : `не працює (жучок: ${state})`]);
    if (watcher?.lastError) rows.push(['Помилка стеження', failure(watcher.lastError)]);
    rows.push(['Обмеження macOS', 'дозволи не потрібні; музика не розпізнається']);
    if (passing(execPath)) rows.push(['Увага', 'Програма запущена з тимчасового місця: встановіть її через install.command.']);
  } else if (windows) {
    const powershell = env.SystemRoot && path.win32.join(env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    rows.push(['Процесор', processor]);
    rows.push(['PowerShell (для стеження)', yes(powershell && exists(powershell))]);
    rows.push(['Node.js (для hooks)', yes(findNode({ env, exists, platform }))]);
    rows.push(['Стеження', !watcher ? `не працює (жучок: ${state})`
      : `${watcher.running ? 'працює' : 'помічник зупинився'}: вікон ${watcher.windows}, плеєрів ${watcher.players}, звітів ${watcher.reports}`]);
    if (watcher?.lastError) rows.push(['Помилка стеження', failure(watcher.lastError)]);
  } else rows.push(['Стеження', 'на цій системі ще не реалізоване']);
  let errors = [];
  try {
    const lines = read(errorLog).split('\n').filter(Boolean);
    errors = safe ? lines.map(safeLine).filter(Boolean).slice(-REPORT_ERRORS)
      : lines.slice(-ERROR_LINES).map((line) => redact(line, { home, user }).slice(0, LINE_MAX));
  } catch {
    // no errors yet
  }
  return { rows: rows.map(([label, value]) => [label, clean(value)]), errors };
}

// The text of «Повідомити про помилку»: the person reads it, copies it and sends it themselves.
function report(options) {
  const { rows, errors } = collect({ ...options, safe: true });
  return [
    'Персонажик: звіт про помилку',
    '',
    'Що сталося (допишіть своїми словами):',
    '',
    '',
    ...rows.map(([label, value]) => `${label}: ${value}`),
    '',
    'Останні помилки (лише вид і код, без подробиць):',
    ...(errors.length ? errors : ['немає']),
  ].join('\n');
}

function userName() {
  try {
    return os.userInfo().username;
  } catch {
    return '';
  }
}

module.exports = { redact, distroName, commitOf, collect, report, safeLine, toolNotice };
