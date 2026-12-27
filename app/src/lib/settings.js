const fs = require('node:fs');
const { NEW_FLOWER, checkFlower } = require('./flower');
const { NAME_MAX, PROJECT_NAME_MAX, cleanName } = require('./names');
const { DEFAULT_SYMBOL, isSymbol } = require('./symbols');
const { SESSION_COLORS, REMEMBERED } = require('./projects');
const { cleanBirthday } = require('./holidays');
const { isChannel } = require('./cloud');
const { NEW_FAMILY, checkFamily } = require('./family');
const { NO_OUTFIT, NEW_MEMORY, checkMemory, checkOutfit } = require('./memory');
const { NEW_FOUND, checkFound } = require('./newversion');
const { WORK_DEFAULTS } = require('./compact');
const { CHARACTERS } = require('./activities');

const COLORS = ['purple', 'teal', 'blue', 'pink'];
const BROWSER_MEDIA = ['video', 'music']; // what browser playback counts as
const CITY_MAX = 60;
// How often it jokes around or dozes, see activities.CHARACTERS.
const CHARACTER_NAMES = Object.keys(CHARACTERS);

const DEFAULTS = Object.freeze({
  x: null, y: null, hideOnFullscreen: true, calm: false,
  color: 'purple', name: '', projects: Object.freeze([]), browserMedia: 'video', sound: true, faceit: true, flower: NEW_FLOWER,
  family: NEW_FAMILY, // counters and dates of the family scenes, see family.js
  reactions: true, // to the program in front, the battery and long work
  memory: NEW_MEMORY, // experience, mood and the counts of the day, see memory.js
  outfit: NO_OUTFIT, // what it wears: an id of memory.ITEMS per slot; empty: nothing
  character: 'normal',
  themes: true, // scenes by the game's genre and costumes of films, see themes.js
  tourSeen: false, // the newcomer tour was finished or skipped, see tour.js
  weather: false, // asks Open-Meteo about the city below, only when switched on
  city: '',
  cloud: false, // shows cloud sessions: reads the owner's channel on ntfy.sh, only when switched on
  cloudChannel: '', // its secret name, made up when first switched on
  birthday: '', // 'DD.MM'; empty: none
  compact: true, // «Режим роботи»: small and quiet by itself in the programs checked below
  workPrograms: WORK_DEFAULTS, // see compact.WORK
  spots: Object.freeze({}), // program -> { x, y }: where the pet was left while it was in front
  clicks: Object.freeze({}), // program -> small or not, as chosen by four clicks
  // Edited by hand only. FACEIT.exe is the file name of the installed FACEIT client.
  faceitProcesses: Object.freeze(['FACEIT.exe']),
  versionCheck: true, // once a day: is there a newer commit on GitHub? see newversion.js
  versionFound: NEW_FOUND,
  dnd: 0, // «Не турбувати», see dnd.js
});

function checkProjects(value) {
  if (!Array.isArray(value)) return [];
  const valid = value.filter((p) => typeof p?.id === 'string' && p.id && p.id.length <= 200 && SESSION_COLORS.includes(p.color));
  let over = valid.length - REMEMBERED; // the oldest go, but none added by hand
  return valid.filter((p) => p.added === true || over-- <= 0)
    .map((p) => ({
      id: p.id, name: cleanName(p.name, PROJECT_NAME_MAX), color: p.color, picked: p.picked === true,
      symbol: isSymbol(p.symbol) ? p.symbol : DEFAULT_SYMBOL,
      ...(p.added === true && { added: true }),
    }));
}

const isProcessName = (value) => typeof value === 'string' && /^[\w .()-]{1,60}\.exe$/i.test(value);

const PROGRAM_MOST = 100; // programs remembered
// { program: value }, the newest kept; bad entries are left out.
function checkPrograms(value, valid) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value)
    .filter(([key, item]) => key.length <= 100 && valid(item)).slice(-PROGRAM_MOST));
}
const isSpot = (spot) => Number.isFinite(spot?.x) && Number.isFinite(spot?.y);

const BACKUP = '.bak';
const DAMAGED = '.damaged';
const ASIDE = 'settings.json.damaged'; // the name told to the user
// A file may be held for a moment by an antivirus or a sync program: some 1.2 s per file at a start,
// 4 s at the one made because a file could not be read.
const TRIES = 13;
const PATIENT = 41;
const WAIT = 100;

// Files that must not be saved over yet. { read }: something could not be read, and this is what was
// loaded without it. { copy }: damaged files that could not be put aside, [from, to].
const held = new Map();

// The keys the app fills in by itself over days: what is on disk beats what has happened since a
// start that could not read it (experience and mood gained meanwhile are lost).
const GROWN = ['memory', 'family', 'flower', 'versionFound'];

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

// { data } or { state: 'missing' | 'unreadable' | 'damaged' }
function readObject(file, tries = TRIES) {
  let text;
  for (let attempt = 1; text === undefined; attempt++) {
    try {
      text = fs.readFileSync(file, 'utf8');
    } catch (err) {
      if (err.code === 'ENOENT') return { state: 'missing' };
      if (attempt >= tries) return { state: 'unreadable', why: err.message };
      pause(WAIT);
    }
  }
  try {
    const data = JSON.parse(text.replace(/^\uFEFF/, '')); // Notepad adds the mark
    if (isObject(data)) return { data };
  } catch {
    // damaged
  }
  return { state: 'damaged' };
}

const size = (file) => {
  try {
    return fs.statSync(file).size;
  } catch {
    return 0;
  }
};

function copyAside(from, to) {
  try {
    // An empty file is no reason to lose what was put aside before.
    if (size(from) > 0 || size(to) === 0) fs.copyFileSync(from, to);
    return true;
  } catch {
    return false;
  }
}

// What the files say, and what the user should be told about them.
function readFiles(file, log, tries) {
  const main = readObject(file, tries);
  const copy = readObject(file + BACKUP, tries);
  let data = copy.data ?? {};
  if (main.data) {
    // An older version writes only the keys it knows and leaves the copy alone: the rest is there.
    const rest = { ...copy.data };
    if (Object.hasOwn(main.data, 'wear')) delete rest.outfit; // what it wore was chosen since
    data = { ...rest, ...main.data };
  }
  const found = Boolean(main.data ?? copy.data);
  // A file that is there but cannot be read may hold anything: nothing is saved until it can.
  // The copy is not needed beside a healthy file that lacks nothing it could give.
  const whole = main.data && Object.keys(DEFAULTS).every((key) => Object.hasOwn(main.data, key));
  const unread = [main, ...(whole ? [] : [copy])].find((one) => one.state === 'unreadable');
  if (unread) {
    log(`cannot use the settings file: unreadable, ${unread.why}`);
    const what = main.state === 'unreadable' ? 'Файл налаштувань' : 'Копія файлу налаштувань';
    const then = main.data ? '' : copy.data ? ' Поки що налаштування взято з копії.' : ' Поки що налаштування типові.';
    // The patient start was made because of this: it does not restart by itself again.
    const next = tries === PATIENT ? 'Зміни не зберігаються. Закрийте жучка й запустіть його знову.'
      : 'Зміни не зберігаються, доки не прочитається: тоді жучок перезапуститься.';
    return { data, found, unread: true, after: '', notice: `${what} не читається.${then} ${next}` };
  }
  if (main.data) return { data, found };
  if (main.state === 'missing' && copy.state !== 'damaged') {
    return { data, found, notice: copy.data && 'Файл налаштувань зник, тому їх відновлено з копії.' };
  }
  // Whatever is left of the user's data is put aside before anything is saved over it.
  const aside = [[file, main], [file + BACKUP, copy]].filter(([, one]) => one.state === 'damaged')
    .map(([from]) => [from, from + DAMAGED]);
  const uncopied = aside.filter(([from, to]) => !copyAside(from, to));
  log(`cannot use the settings file: ${main.state}`);
  const what = main.state === 'missing' ? 'Файл налаштувань зник, а копія пошкоджена' : 'Файл налаштувань пошкоджений';
  const lost = main.state === 'missing' ? '' : copy.state === 'missing' ? ' (копії немає)' : ' (копія теж)';
  const then = copy.data ? ', тому їх відновлено з копії.' : `${lost}, тому налаштування зараз типові.`;
  const name = main.state === 'missing' ? `${ASIDE.replace(DAMAGED, BACKUP + DAMAGED)}` : ASIDE;
  const saved = `Старий файл збережено поруч як ${name}.`;
  const kept = uncopied.length ? `Щоб не зіпсувати його, зміни збережуться лише після того, як вдасться зробити копію ${name}.` : saved;
  return { data, found, copy: uncopied, after: uncopied.length ? `${what}${then} ${saved}` : undefined, notice: `${what}${then} ${kept}` };
}

// A missing or damaged file must never stop the app: the copy is used, else defaults field by field.
// tell(notice, after): after is what is left to say once a save has worked; undefined: the same.
function loadSettings(file, { log = () => {}, tell = () => {}, patient = false } = {}) {
  const { data, found, notice, after, unread, copy } = readFiles(file, log, patient ? PATIENT : TRIES);
  if (notice) tell(notice, after);
  const settings = check(data);
  // Nothing is known of the person's choices: what they may have switched off stays off.
  if (unread && !found) Object.assign(settings, { versionCheck: false, tourSeen: true });
  if (unread) held.set(file, { read: JSON.stringify(settings) });
  else if (copy?.length) held.set(file, { copy });
  else held.delete(file);
  return settings;
}

// Field by field: what is missing or wrong gets its default.
function check(data) {
  const memory = checkMemory(data.memory);
  // Keys of a newer version are kept as they are.
  const unknown = Object.entries(data)
    .filter(([key]) => !Object.hasOwn(DEFAULTS, key) && key !== 'wear' && key !== '__proto__');
  return {
    ...Object.fromEntries(unknown),
    x: Number.isFinite(data.x) ? data.x : DEFAULTS.x,
    y: Number.isFinite(data.y) ? data.y : DEFAULTS.y,
    hideOnFullscreen:
      typeof data.hideOnFullscreen === 'boolean' ? data.hideOnFullscreen : DEFAULTS.hideOnFullscreen,
    calm: typeof data.calm === 'boolean' ? data.calm : DEFAULTS.calm,
    color: COLORS.includes(data.color) ? data.color : DEFAULTS.color,
    name: cleanName(data.name),
    projects: checkProjects(data.projects),
    browserMedia: BROWSER_MEDIA.includes(data.browserMedia) ? data.browserMedia : DEFAULTS.browserMedia,
    flower: checkFlower(data.flower),
    family: checkFamily(data.family),
    memory,
    outfit: checkOutfit(data.outfit, memory.xp, data.wear),
    character: CHARACTER_NAMES.includes(data.character) ? data.character : DEFAULTS.character,
    themes: typeof data.themes === 'boolean' ? data.themes : DEFAULTS.themes,
    tourSeen: data.tourSeen === true,
    weather: typeof data.weather === 'boolean' ? data.weather : DEFAULTS.weather,
    city: cleanName(data.city, CITY_MAX),
    cloud: typeof data.cloud === 'boolean' ? data.cloud : DEFAULTS.cloud,
    cloudChannel: isChannel(data.cloudChannel) ? data.cloudChannel : DEFAULTS.cloudChannel,
    birthday: cleanBirthday(data.birthday) ?? DEFAULTS.birthday,
    sound: typeof data.sound === 'boolean' ? data.sound : DEFAULTS.sound,
    faceit: typeof data.faceit === 'boolean' ? data.faceit : DEFAULTS.faceit,
    compact: typeof data.compact === 'boolean' ? data.compact : DEFAULTS.compact,
    workPrograms: Object.fromEntries(Object.entries(WORK_DEFAULTS)
      .map(([id, on]) => [id, typeof data.workPrograms?.[id] === 'boolean' ? data.workPrograms[id] : on])),
    spots: checkPrograms(data.spots, isSpot),
    clicks: checkPrograms(data.clicks, (item) => typeof item === 'boolean'),
    versionCheck: typeof data.versionCheck === 'boolean' ? data.versionCheck : DEFAULTS.versionCheck,
    versionFound: checkFound(data.versionFound),
    dnd: data.dnd === -1 || (Number.isFinite(data.dnd) && data.dnd > 0) ? data.dnd : DEFAULTS.dnd,
    reactions: typeof data.reactions === 'boolean' ? data.reactions : DEFAULTS.reactions,
    faceitProcesses: Array.isArray(data.faceitProcesses) && data.faceitProcesses.length <= 5
      && data.faceitProcesses.every(isProcessName) ? data.faceitProcesses : [...DEFAULTS.faceitProcesses],
  };
}

// Write to a temporary file first so a crash cannot leave a half-written one.
function write(file, text) {
  const tmp = `${file}.tmp`;
  const handle = fs.openSync(tmp, 'w', 0o600); // the channel's name is private
  try {
    fs.writeFileSync(handle, text);
    fs.fsyncSync(handle); // or a power cut may leave an empty file under the new name
  } finally {
    fs.closeSync(handle);
  }
  fs.renameSync(tmp, file);
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// The files have been read at last: their data, with what was changed since the start on top.
// before: what was loaded then; now: what the app holds.
function takeIn(before, now, disk) {
  const changed = (key, value = now[key], old = before[key]) => !same(value, old);
  const result = { ...now, ...disk };
  for (const key of Object.keys(now)) {
    if (!GROWN.includes(key) && changed(key)) result[key] = now[key];
  }
  for (const key of ['spots', 'clicks']) {
    result[key] = { ...disk[key], ...Object.fromEntries(Object.entries(now[key] ?? {})
      .filter(([name, value]) => changed(key, value, before[key]?.[name]))) };
  }
  // Projects are also added by the app: only those the user has picked or added beat the file's.
  const mine = (now.projects ?? []).filter((p) => changed('projects', p, before.projects?.find((o) => o.id === p.id))
    && (p.picked || p.added || !disk.projects?.some((o) => o.id === p.id)));
  const removed = (before.projects ?? []).filter((o) => !now.projects?.some((p) => p.id === o.id));
  result.projects = [...(disk.projects ?? []).filter((p) => ![...mine, ...removed].some((o) => o.id === p.id)), ...mine];
  // A channel made up where none was seen must not replace the one the cloud plugin knows (so «Новий
  // канал» is lost if no channel could be read). One chosen instead of a channel that was seen stays.
  if (disk.cloudChannel && !(before.cloudChannel && changed('cloudChannel'))) result.cloudChannel = disk.cloudChannel;
  return check(result);
}

// Returns nothing, or the settings as saved when they took in data that could not be read before:
// the app must then start again from them.
function saveSettings(file, settings, log = () => {}) {
  const hold = held.get(file);
  let result = settings;
  if (hold?.read) {
    const late = readFiles(file, log, 1);
    if (late.unread) throw new Error('a settings file cannot be read, not saving over it');
    if (late.copy?.length) throw new Error('the damaged settings file cannot be copied, not saving over it');
    if (late.found) result = takeIn(JSON.parse(hold.read), settings, check(late.data));
  } else if (hold?.copy) {
    if (!hold.copy.every(([from, to]) => copyAside(from, to))) throw new Error('the damaged settings file cannot be copied, not saving over it');
  }
  const text = JSON.stringify(result, null, 2);
  write(file, text);
  held.delete(file);
  try {
    write(file + BACKUP, text);
  } catch (err) {
    log(`cannot save the copy of the settings: ${err.message}`);
  }
  return same(check(result), check(settings)) ? undefined : result;
}

module.exports = { BROWSER_MEDIA, CHARACTER_NAMES, CITY_MAX, COLORS, NAME_MAX, cleanName, isProcessName, loadSettings, saveSettings };
