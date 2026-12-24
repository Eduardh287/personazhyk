// What the pet does while Claude is idle, by time of day. Editable in schedule.json.
const fs = require('node:fs');

const DEFAULTS = Object.freeze({
  sleep: [['23:00', '07:00']],
  breakfast: [['07:00', '10:00']],
  walk: [['10:00', '11:00'], ['18:00', '20:00']],
});

const CALM = ['coffee', 'read', 'stand'];
const CALM_MS = 20 * 60 * 1000;

function minutes(text) {
  const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(text);
  return match ? match[1] * 60 + Number(match[2]) : null;
}

const isRange = (r) => Array.isArray(r) && r.length === 2 && r.every((t) => typeof t === 'string' && minutes(t) !== null);

// A range may cross midnight; an empty one ("08:00"-"08:00") never matches.
function inRange(now, [from, to]) {
  const a = minutes(from);
  const b = minutes(to);
  return a <= b ? now >= a && now < b : now >= a || now < b;
}

// The order of the keys is the priority when ranges overlap.
function activityAt(date, schedule = DEFAULTS) {
  const now = date.getHours() * 60 + date.getMinutes();
  const found = Object.keys(DEFAULTS).find((name) => schedule[name].some((range) => inRange(now, range)));
  return found ?? CALM[Math.floor(date.getTime() / CALM_MS) % CALM.length];
}

// Festive dress: all December and the first week of January.
const isFestive = (date) => date.getMonth() === 11 || (date.getMonth() === 0 && date.getDate() <= 7);

// Creates the file on first start and never overwrites it afterwards.
// A damaged file or field falls back to the default.
function loadSchedule(file) {
  let data = {};
  try {
    data = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')) ?? {};
  } catch (err) {
    if (err.code === 'ENOENT') {
      try {
        fs.writeFileSync(file, JSON.stringify(DEFAULTS, null, 2), { flag: 'wx' });
      } catch {
        // the defaults work without the file
      }
    }
  }
  return Object.fromEntries(Object.entries(DEFAULTS).map(([name, fallback]) => [
    name,
    Array.isArray(data[name]) && data[name].every(isRange) ? data[name] : fallback,
  ]));
}

const MAX_RANGES = 4;

// Takes a schedule from the settings window. Throws if anything in it is not understood.
function checkSchedule(data) {
  return Object.fromEntries(Object.keys(DEFAULTS).map((name) => {
    const ranges = data?.[name];
    if (!Array.isArray(ranges) || ranges.length > MAX_RANGES || !ranges.every(isRange)) throw new Error(`bad "${name}" hours`);
    return [name, ranges.map(([from, to]) => [from, to])];
  }));
}

function saveSchedule(file, data) {
  const checked = checkSchedule(data);
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(checked, null, 2));
  fs.renameSync(tmp, file);
}

module.exports = { DEFAULTS, CALM, MAX_RANGES, activityAt, loadSchedule, checkSchedule, saveSchedule, isFestive };
