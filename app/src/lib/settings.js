const fs = require('node:fs');
const { NEW_FLOWER, checkFlower } = require('./flower');
const { NAME_MAX, PROJECT_NAME_MAX, cleanName } = require('./names');
const { DEFAULT_SYMBOL, isSymbol } = require('./symbols');
const { SESSION_COLORS, REMEMBERED } = require('./projects');
const { cleanBirthday } = require('./holidays');
const { isChannel } = require('./cloud');
const { NEW_FAMILY, checkFamily } = require('./family');
const { ITEMS, NEW_MEMORY, checkMemory, itemOpen } = require('./memory');

const COLORS = ['purple', 'teal', 'blue', 'pink'];
const BROWSER_MEDIA = ['video', 'music']; // what browser playback counts as
const CITY_MAX = 60;

const DEFAULTS = Object.freeze({
  x: null, y: null, hideOnFullscreen: true, calm: false,
  color: 'purple', name: '', projects: Object.freeze([]), browserMedia: 'video', sound: true, faceit: true, flower: NEW_FLOWER,
  family: NEW_FAMILY, // counters and dates of the family scenes, see family.js
  reactions: true, // to the program in front, the battery and long work
  memory: NEW_MEMORY, // experience, mood and the counts of the day, see memory.js
  wear: '', // the thing it wears, an id of memory.ITEMS; empty: none
  weather: false, // asks Open-Meteo about the city below, only when switched on
  city: '',
  cloud: false, // shows cloud sessions: reads the owner's channel on ntfy.sh, only when switched on
  cloudChannel: '', // its secret name, made up when first switched on
  birthday: '', // 'DD.MM'; empty: none
  // Edited by hand only. FACEIT.exe is the file name of the installed FACEIT client.
  faceitProcesses: Object.freeze(['FACEIT.exe']),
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

// A missing or damaged file must never stop the app: fall back to defaults field by field.
function loadSettings(file) {
  let data = {};
  try {
    data = JSON.parse(fs.readFileSync(file, 'utf8')) ?? {};
  } catch {
    // keep defaults
  }
  const memory = checkMemory(data.memory);
  return {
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
    wear: ITEMS.some(({ id }) => id === data.wear) && itemOpen(data.wear, memory.xp) ? data.wear : '',
    weather: typeof data.weather === 'boolean' ? data.weather : DEFAULTS.weather,
    city: cleanName(data.city, CITY_MAX),
    cloud: typeof data.cloud === 'boolean' ? data.cloud : DEFAULTS.cloud,
    cloudChannel: isChannel(data.cloudChannel) ? data.cloudChannel : DEFAULTS.cloudChannel,
    birthday: cleanBirthday(data.birthday) ?? DEFAULTS.birthday,
    sound: typeof data.sound === 'boolean' ? data.sound : DEFAULTS.sound,
    faceit: typeof data.faceit === 'boolean' ? data.faceit : DEFAULTS.faceit,
    reactions: typeof data.reactions === 'boolean' ? data.reactions : DEFAULTS.reactions,
    faceitProcesses: Array.isArray(data.faceitProcesses) && data.faceitProcesses.length <= 5
      && data.faceitProcesses.every(isProcessName) ? data.faceitProcesses : [...DEFAULTS.faceitProcesses],
  };
}

// Write to a temporary file first so a crash cannot leave a half-written one.
function saveSettings(file, settings) {
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(settings, null, 2), { mode: 0o600 }); // the channel's name is private
  fs.renameSync(tmp, file);
}

module.exports = { BROWSER_MEDIA, CITY_MAX, COLORS, NAME_MAX, cleanName, isProcessName, loadSettings, saveSettings };
