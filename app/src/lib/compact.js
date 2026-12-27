// A place per program and the compact mode: which program counts as "in front", when the pet follows
// it and when it is small. Only exe names, never titles. Pure: time comes in from outside.
const { exeName } = require('./watching');
const { PROGRAMS } = require('./reactions');
const { clampPosition } = require('./position');

const DESKTOP = '*desktop'; // no program in front; no file can have this name
const STAY = 2000; // ms a program stays in front before the pet follows: Alt+Tab must not jerk it
const REST = 30 * 1000; // on the desktop this long before the full scenes come back
const SIDE_KINDS = ['coding', 'telegram']; // of reactions.PROGRAMS; their bottom and left matter: the pet goes to the right
// The programs of «Режим роботи», each with its checkbox. names: exe names as in reactions.PROGRAMS.
// on: whether the pet is small there until the owner says otherwise.
const WORK = [
  ['claude', 'Застосунок Claude', ['claude', 'claude-desktop']],
  ['vscode', 'VS Code', ['code', 'code - insiders']],
  ['vscodium', 'VSCodium', ['codium', 'vscodium']],
  ['cursor', 'Cursor', ['cursor']],
  ['windsurf', 'Windsurf', ['windsurf']],
  ['visualstudio', 'Visual Studio', ['devenv']],
  ['idea', 'IntelliJ IDEA', ['idea', 'idea64']],
  ['pycharm', 'PyCharm', ['pycharm', 'pycharm64']],
  ['webstorm', 'WebStorm', ['webstorm', 'webstorm64']],
  ['phpstorm', 'PhpStorm', ['phpstorm', 'phpstorm64']],
  ['clion', 'CLion', ['clion', 'clion64']],
  ['rider', 'Rider', ['rider', 'rider64']],
  ['goland', 'GoLand', ['goland', 'goland64']],
  ['rustrover', 'RustRover', ['rustrover', 'rustrover64']],
  ['androidstudio', 'Android Studio', ['studio', 'studio64']],
  ['sublime', 'Sublime Text', ['sublime_text']],
  ['notepadpp', 'Notepad++', ['notepad++']],
  ['zed', 'Zed', ['zed', 'zed-editor']],
  ['eclipse', 'Eclipse', ['eclipse']],
  ['word', 'Word', ['winword']],
  ['powerpoint', 'PowerPoint', ['powerpnt']],
  ['wps', 'WPS Office', ['wps', 'wpp']],
  ['libreoffice', 'LibreOffice', ['soffice.bin']],
  ['figma', 'Figma', ['figma', 'figma-linux']],
  ['photoshop', 'Photoshop', ['photoshop']],
  ['telegram', 'Telegram', ['telegram', 'telegram-desktop'], false],
].map(([id, label, names, on = true]) => Object.freeze({ id, label, names, on }));
const WORK_DEFAULTS = Object.freeze(Object.fromEntries(WORK.map(({ id, on }) => [id, on])));
// Parts of the system that take the focus for a moment: they are not programs the user works in.
const SHELL = ['startmenuexperiencehost', 'searchhost', 'searchapp', 'shellexperiencehost', 'shellhost', 'lockapp',
  'textinputhost', 'screenclippinghost'];

const CLICKS = 4; // this many quick clicks switch the compact mode
const CLICKS_WITHIN = 2500; // ms
const REST_AFTER = 1000; // ms after a switch in which a further quick click does nothing
const APART = 3 * 60 * 1000; // between two transitions nobody asked for
const WORTH_DONE = 10 * 1000; // shorter work gets no "done" mark
const DONE_FOR = 4000;

// The Claude desktop app, not the Claude Code command line, which is also called claude.
function isClaudeApp(exe) {
  const path = String(exe ?? '').toLowerCase().replace(/\\/g, '/');
  if (path.includes('/claude-code/') || path.includes('/.local/')) return false;
  return /\/windowsapps\/claude_[^/]*\/app\/claude\.exe$/.test(path) // from the Store or MSIX
    || /\/anthropicclaude\/(app-[^/]+\/)?claude\.exe$/.test(path) // the older installer
    || /\/claude\.app\/contents\/macos\/claude$/.test(path)
    || /\/claude-desktop$/.test(path); // unofficial Linux builds
}

// fg: { exe, screen, where, none } as main.js converts the watcher's report. where: 'desktop',
// 'shell' or 'own', as far as the system tells; none: it reports no window in front.
// bare: there is no normal window on any screen. knows: false where the front program cannot be
// known. Returns { key, work, side, screen } (work: its id in WORK, or null), or null for what must
// be ignored.
function programOf(fg, { knows = true, platform = process.platform } = {}) {
  if (!knows || !fg) return null;
  const desktop = { key: DESKTOP, work: null, side: false, screen: fg.screen };
  const name = exeName(fg.exe);
  // All minimised or closed: the taskbar or nothing in front is the desktop then.
  if (fg.bare && (fg.none || fg.where === 'shell' || SHELL.includes(name))) return desktop;
  // Windows says "desktop" itself; no window in front is only a moment between two there.
  if (fg.none) return platform === 'win32' ? null : desktop;
  if (fg.where) return fg.where === 'desktop' ? desktop : null;
  if (!name || SHELL.includes(name)) return null;
  const kind = Object.keys(PROGRAMS).find((k) => PROGRAMS[k].includes(name));
  // The Claude app goes by its folder: the command line is also called claude.
  const work = isClaudeApp(fg.exe) ? 'claude' : WORK.find((w) => w.id !== 'claude' && w.names.includes(name))?.id ?? null;
  return { key: name, work, side: SIDE_KINDS.includes(kind), screen: fg.screen };
}

const own = (object, key) => (Object.hasOwn(object, key) ? object[key] : undefined);

// The checkboxes as they are to be shown: a choice made by clicks in that program goes first.
function workList({ workPrograms, clicks }) {
  return WORK.map(({ id, label, names }) => ({
    id, label, on: names.map((name) => own(clicks, name)).find((v) => v !== undefined) ?? workPrograms[id],
  }));
}

// A checkbox was switched: that is the newer choice, the clicks made in this program are dropped.
function setWork({ workPrograms, clicks }, id, on) {
  const { names } = WORK.find((w) => w.id === id);
  return {
    workPrograms: { ...workPrograms, [id]: on },
    clicks: Object.fromEntries(Object.entries(clicks).filter(([key]) => !names.includes(key))),
  };
}

// Follows the program in front and says whether the pet is to be small there.
function createFront() {
  let current = { key: DESKTOP, work: null, side: false, screen: 0, since: -Infinity };
  let pending = null; // the next one, not yet in front long enough
  let was = false; // small at the last look
  let waits = false; // small on the desktop only until REST is over

  function commit() {
    if (pending) current = pending;
    pending = null;
  }

  // program: of programOf; null (ignored) also ends the wait for the next one.
  function see(now, program) {
    if (!program) pending = null;
    else {
      const same = program.key === current.key;
      if (same) current = { ...current, work: program.work, side: program.side };
      if (same && program.screen === current.screen) pending = null;
      else {
        // The same program on another screen waits as long, or two of its windows would make the pet hop.
        const going = pending?.key === program.key && (!same || pending.screen === program.screen);
        pending = { ...program, since: going ? pending.since : now };
        // The time on the desktop goes on when only its screen changes.
        if (now - pending.since >= STAY) {
          if (same) pending.since = current.since;
          commit();
        }
      }
    }
    return current;
  }

  // The user acts on the pet: the program they see is the one in front now. Returns its key.
  function grab() {
    commit();
    return current.key;
  }

  // choices: { key: small or not } made by clicks, which nothing overrides. auto: the main switch of
  // «Режим роботи». programs: its checkboxes.
  function mode(now, { choices, auto, programs = WORK_DEFAULTS }) {
    const choice = own(choices, current.key);
    const desktop = current.key === DESKTOP;
    waits = choice === undefined && auto && desktop && was && now - current.since < REST;
    was = choice ?? (desktop ? waits : auto && current.work !== null && programs[current.work]);
    return was;
  }

  // ms until something changes by itself, or Infinity.
  function due(now) {
    if (pending) return Math.max(0, pending.since + STAY - now);
    return waits ? Math.max(0, current.since + REST - now) : Infinity;
  }

  // The clock was set back.
  function shift(by) {
    current = { ...current, since: current.since + by };
    if (pending) pending = { ...pending, since: pending.since + by };
  }

  return { see, grab, mode, due, shift, current: () => current };
}

// Where the pet's home box goes for this program: where the user left it for it, else the right edge
// a third from the top for editors and Telegram, else the usual home. areas[0] is the primary screen.
function spotFor(settings, program, areas, size) {
  const area = areas[program.screen] ?? areas[0];
  const spot = own(settings.spots, program.key)
    ?? (program.side ? { x: area.x + area.width - size.width, y: area.y + Math.round(area.height / 3) } : settings);
  return clampPosition(spot, size, areas);
}

// add(now) is true at the fourth quick click. watching: a video or game is on, such clicks do not count.
function createClicks() {
  let times = [];
  let switched = -Infinity;
  return {
    add(now, watching = false) {
      if (watching) {
        times = [];
        return false;
      }
      times = [...times.filter((at) => now - at < CLICKS_WITHIN), now];
      if (times.length < CLICKS) return false;
      times = [];
      switched = now;
      return true;
    },
    // Has it only just switched? A fifth click of the same series must not open anything.
    resting: (now) => now >= switched && now - switched < REST_AFTER,
    // How many clicks the series that is going on has.
    count: () => times.length,
    reset() { times = []; },
    shift(by) {
      times = times.map((at) => at + by);
      switched += by;
    },
  };
}

// The transition plays at most once in a while by itself, always after clicks.
function createTransitions() {
  let last = -Infinity;
  return {
    may: (now, clicked) => clicked || now - last >= APART || now < last,
    played(now, clicked) { if (!clicked) last = now; },
    shift(by) { last += by; },
  };
}

// The "done" mark: a session that had worked for a while has finished its turn (Stop) and is not
// busy any more. A failed or interrupted turn and a forgotten session get none.
function createDone() {
  const busy = new Map(); // session id -> busy since
  const stopped = new Set(); // ids whose latest turn ended with Stop
  let until = 0;
  let well = false; // the latest work to end did so with Stop
  return {
    // A hook event. A subagent's own events do not change how the turn ended.
    event({ hook_event_name: name, session_id: id, agent_id: agent }) {
      if (!name || !id || agent || name === 'Notification') return;
      if (name === 'Stop') stopped.add(id);
      else if (name !== 'SessionEnd') stopped.delete(id);
    },
    // sessions: tracker.active(now). Returns whether the mark is on.
    see(now, sessions) {
      const ended = [];
      for (const [id, since] of busy) {
        if (sessions.some((s) => s.id === id)) continue;
        ended.push(stopped.delete(id));
        if (ended.at(-1) && now - since >= WORTH_DONE) until = now + DONE_FOR;
        busy.delete(id);
      }
      if (ended.length > 0) well = ended.includes(true);
      for (const s of sessions) if (s.state === 'work' && !busy.has(s.id)) busy.set(s.id, now);
      return now < until;
    },
    due: (now) => (now < until ? until - now : Infinity),
    // Is there something to celebrate in the work that has just ended, as of the latest see()?
    ended: () => well,
    shift(by) {
      for (const [id, since] of busy) busy.set(id, since + by);
      if (until > 0) until += by;
    },
  };
}

module.exports = { WORK, WORK_DEFAULTS, workList, setWork, DESKTOP, STAY, REST, APART, CLICKS_WITHIN, isClaudeApp, programOf, createFront, spotFor, createClicks, createTransitions, createDone };
