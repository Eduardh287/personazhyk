// The "Про систему" block: what a screenshot should tell about somebody else's computer. No user
// name and no home path may get into it.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { findTool } = require('../programs');
const { backend } = require('.');
const { passing } = require('./mac');

const ERROR_LINES = 4;
const LINE_MAX = 150;

function redact(text, { home, user } = {}) {
  let out = String(text);
  if (home && home.length > 1) out = out.split(home).join('~');
  out = out.replace(/(\/home\/|\/Users\/|[A-Za-z]:\\Users\\)[^/\\\s'":]+/g, '~');
  if (user && user.length >= 3) out = out.split(user).join('<user>');
  else if (user) {
    // A short name is replaced only as a whole word, or half of every line would go with it.
    const word = user.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    out = out.replace(new RegExp(`(?<![\\p{L}\\p{N}_])${word}(?![\\p{L}\\p{N}_])`, 'gu'), '<user>');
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
}) {
  const linux = platform === 'linux';
  const mac = platform === 'darwin';
  const claude = findTool('claude', { env, exists, platform, home })
    ?? [path.join(home, '.claude', 'local', 'claude')].find((f) => exists(f));
  const folder = env.CLAUDE_CONFIG_DIR || path.join(home, '.claude');
  const rows = [
    ['Система', linux ? distroName(read) : mac ? `macOS ${systemVersion ?? '?'}` : `${platform} ${kernel}`],
    ['Ядро, архітектура', `${kernel}, ${arch}`],
    ['Сесія', linux ? env.XDG_SESSION_TYPE || (env.WAYLAND_DISPLAY ? 'wayland' : env.DISPLAY ? 'x11' : 'невідомо') : '-'],
    ['Вікна жучка', BACKENDS[backend({ argv, env, platform })]],
    ['Середовище', env.XDG_CURRENT_DESKTOP || env.DESKTOP_SESSION || '-'],
    ['Версія', `${version}${commit ? ` (${commit})` : ''}, Electron ${electron ?? '?'}`],
    ['Claude Code', `команда claude: ${claude ? 'знайдена' : 'не знайдена'}; тека .claude: ${yes(exists(folder))}`],
    ['Hooks', HOOKS[hooks] ?? hooks],
  ];
  if (linux) {
    rows.push(['Інструменти', Object.entries(WATCHED).map(([name, what]) =>
      `${name} (${what}): ${yes(findTool(name, { env, exists, platform, home }))}`).join('; ')]);
    if (env.HYPRLAND_INSTANCE_SIGNATURE) rows.push(['Hyprland', `hyprctl: ${yes(findTool('hyprctl', { env, exists, platform, home }))}`]);
    if (placement) rows.push(['Положення вікон', redact(placementText(placement), { home, user }).slice(0, LINE_MAX * 2)]);
    const missing = toolNotice(watcher);
    if (missing) rows.push(['Увага', missing]);
    rows.push(['Стеження', watcher
      ? `працює: вікон ${watcher.windows}, плеєрів ${watcher.players}, звітів ${watcher.reports}${watcher.x11 ? '' : '; немає DISPLAY'}`
      : `не працює (жучок: ${petState})`]);
    if (watcher?.lastError) rows.push(['Помилка стеження', redact(watcher.lastError, { home, user }).slice(0, LINE_MAX)]);
    if (backend({ argv, env, platform }) !== 'x11') {
      const unseen = watcher?.hyprland ? '' : 'жучок бачить лише вікна XWayland, на вікна не застрибує, ';
      rows.push(['Обмеження Wayland', `${unseen}прозорі краї вікна жучка ловлять кліки`]);
    }
  } else if (mac) {
    rows.push(['Процесор', `${cpu ?? '?'}; збірка ${arch}`]);
    rows.push(['Стеження', watcher
      ? `працює: вікон ${watcher.windows}, відео ${watcher.players}, звітів ${watcher.reports}`
      : `не працює (жучок: ${petState})`]);
    if (watcher?.lastError) rows.push(['Помилка стеження', redact(watcher.lastError, { home, user }).slice(0, LINE_MAX)]);
    rows.push(['Обмеження macOS', 'дозволи не потрібні; музика не розпізнається']);
    if (passing(execPath)) rows.push(['Увага', 'Програма запущена з тимчасового місця: встановіть її через install.command.']);
  } else rows.push(['Стеження', 'на цій системі ще не реалізоване']);
  let errors = [];
  try {
    errors = read(errorLog).split('\n').filter(Boolean).slice(-ERROR_LINES)
      .map((line) => redact(line, { home, user }).slice(0, LINE_MAX));
  } catch {
    // no errors yet
  }
  return { rows: rows.map(([label, value]) => [label, redact(value, { home, user })]), errors };
}

function userName() {
  try {
    return os.userInfo().username;
  } catch {
    return '';
  }
}

module.exports = { redact, distroName, commitOf, collect, toolNotice };
