// The occasional reactions while Claude is free: to the program in front (only the name of its exe),
// to the battery and to long work at the computer. Pure: time and idle time come in from outside.
const { exeName } = require('./watching');

const MINUTE = 60 * 1000;
const IN_FRONT = 10 * 1000; // a program only passed by on the way to another does not count
const AGAIN = 60 * MINUTE; // the same program's reaction
const APART = 10 * MINUTE; // between a reaction and the next one that can wait
const PLUG_WAIT = 2 * MINUTE; // later than this the charger is old news
const PLUG_AGAIN = 10 * MINUTE; // a loose cable
const LOW = 0.2;
const REARM = 0.25; // clearly above LOW: only then is the next low charge news again
const RETRY = MINUTE; // after an interrupted warning of low charge
const WORK = 90 * MINUTE; // at the computer without a break
const BREAK = 5 * MINUTE; // this long without any input is a break
const HERE = MINUTE; // the reminder to rest needs input this recent: not to an empty chair
const LOOK_EVERY = 1000; // ms between two looks at the idle time

// Exe names without ".exe", in lower case; Windows and Linux names together. A call in a browser
// cannot be told from any other page, so only programs made for calls are here.
const PROGRAMS = {
  coding: ['code', 'code - insiders', 'codium', 'vscodium', 'cursor', 'windsurf', 'devenv', 'idea', 'idea64',
    'pycharm', 'pycharm64', 'webstorm', 'webstorm64', 'phpstorm', 'phpstorm64', 'clion', 'clion64', 'rider', 'rider64',
    'goland', 'goland64', 'rustrover', 'rustrover64', 'studio', 'studio64', 'sublime_text', 'notepad++', 'zed', 'zed-editor', 'eclipse'],
  call: ['zoom', 'teams', 'ms-teams', 'teams-for-linux', 'skype', 'skypeforlinux', 'webex', 'ciscocollabhost'],
  writing: ['winword', 'powerpnt', 'wps', 'wpp', 'soffice.bin'],
  design: ['figma', 'figma-linux', 'photoshop'],
  telegram: ['telegram', 'telegram-desktop'],
};

// scene of pet.js, how long, words over the pet. wakes: worth showing even to a pet that sleeps.
const REACTIONS = {
  lowbattery: { ms: 10000, note: 'Мало заряду!', wakes: true },
  charging: { ms: 5000, wakes: true },
  breather: { ms: 12000, note: 'Перепочинь!', wakes: true },
  coding: { ms: 8000 },
  call: { ms: 8000 },
  writing: { ms: 8000 },
  design: { ms: 8000 },
  telegram: { ms: 8000 },
};

const kindOf = (exe) => Object.keys(PROGRAMS).find((kind) => PROGRAMS[kind].includes(exeName(exe))) ?? null;

function createReactions() {
  let front = null; // { kind, since }
  let onAc = null; // is the charger in; null until the battery has been heard from
  let low = false;
  let warned = false; // of low charge, to the end
  let pluggedAt = null;
  let since = null; // at the computer without a break since then
  let here = false; // somebody is at the computer right now
  let looked = -Infinity;
  let latest = -Infinity; // the latest time seen
  let last = -Infinity; // any reaction
  const shownAt = new Map();

  const ago = (name, now) => now - (shownAt.get(name) ?? -Infinity);

  // The clock was set back: every remembered time goes back with it, or it would lie ahead.
  function clock(now) {
    const back = latest - now;
    latest = now;
    if (!(back > 0)) return;
    looked -= back;
    last -= back;
    if (since !== null) since -= back;
    if (pluggedAt !== null) pluggedAt -= back;
    if (front) front.since -= back;
    for (const [name, at] of shownAt) shownAt.set(name, at - back);
  }

  // A computer without a battery says it is charged and on the charger, and never anything else.
  function battery({ level, charging }, now) {
    clock(now);
    if (charging && onAc === false) pluggedAt = now;
    if (!charging) pluggedAt = null;
    if (level >= REARM) warned = false; // a loose cable does not repeat the warning
    onAc = charging;
    low = !charging && level <= LOW;
  }

  // exe: of the program in front. idle: () => seconds since the last input, or null where the
  // system cannot tell: then there is no reminder to rest. A video or game is use without input.
  function see({ now, exe, idle, watching }) {
    clock(now);
    const kind = kindOf(exe);
    if (kind !== (front?.kind ?? null)) front = kind && { kind, since: now };
    const gap = now - looked;
    if (gap < LOOK_EVERY) return;
    looked = now;
    const quiet = idle === null || watching ? 0 : idle() * 1000;
    const present = idle !== null && quiet < BREAK;
    here = present && quiet < HERE;
    // After a gap (the computer slept, the pet was stopped) the count starts anew.
    if (!present) since = null;
    else if (gap >= BREAK) since = now;
    else since ??= now;
  }

  function wanted(now) {
    if (low && !warned && ago('lowbattery', now) >= RETRY) return 'lowbattery';
    if (pluggedAt !== null && now - pluggedAt < PLUG_WAIT && ago('charging', now) >= PLUG_AGAIN) return 'charging';
    if (now - last < APART) return null;
    if (here && since !== null && now - since >= WORK) return 'breather';
    if (front && now - front.since >= IN_FRONT && ago(front.kind, now) >= AGAIN) return front.kind;
    return null;
  }

  // The reaction that is due, as { name, ms, note, wakes }, or null. It stays due until shown.
  function due(now) {
    clock(now);
    const name = wanted(now);
    return name && { name, ...REACTIONS[name] };
  }

  function shown(name, now) {
    clock(now);
    shownAt.set(name, now);
    last = now;
    if (name === 'charging') pluggedAt = null;
    if (name === 'breather') since = now;
  }

  // It was shown to the end, nothing cut it short.
  function done(name) {
    if (name === 'lowbattery') warned = true;
  }

  return { battery, see, due, shown, done };
}

module.exports = { PROGRAMS, REACTIONS, createReactions };
