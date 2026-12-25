// What the pet does while Claude is idle, by time of day. Editable in schedule.json.
const fs = require('node:fs');
const { holidayAt, isTreeSeason } = require('./holidays');

// The order of the keys is the priority when ranges overlap.
const DEFAULTS = Object.freeze({
  sleep: [['23:00', '07:00']],
  exercise: [['07:00', '07:20']],
  teeth: [['07:20', '07:30'], ['22:45', '23:00']],
  breakfast: [['07:30', '10:00']],
  lunch: [['13:00', '14:00']],
  cooking: [['18:45', '19:00']],
  dinner: [['19:00', '20:00']],
  walk: [['10:00', '11:00'], ['18:00', '18:45']],
  telescope: [['22:00', '22:45']],
});

// The defaults of the first version, and the keys it did not have.
const OLD_DEFAULTS = Object.freeze({
  sleep: [['23:00', '07:00']],
  breakfast: [['07:00', '10:00']],
  walk: [['10:00', '11:00'], ['18:00', '20:00']],
});
const ADDED = Object.keys(DEFAULTS).filter((name) => !(name in OLD_DEFAULTS));

// Free time: one of these every 20 minutes. Repeats make a thing more frequent.
const CALM = ['coffee', 'read', 'stand'];
const FREE = Object.freeze({
  workday: ['coffee', 'paint', 'read', 'flower', 'stand', 'plane', 'coffee', 'fish', 'read', 'meditate'],
  weekend: ['coffee', 'fish', 'paint', 'read', 'flower', 'stand', 'fish', 'plane', 'meditate'],
  evening: ['puzzle', 'read', 'puzzle', 'coffee', 'paint', 'stand'], // 20:00-22:00
});
const CALM_MS = 20 * 60 * 1000;

function freeTime(date) {
  const hour = date.getHours();
  let list = CALM; // early or late: nothing that needs daylight
  if (hour >= 20 && hour < 22) list = FREE.evening;
  else if (hour >= 7 && hour < 20) list = date.getDay() % 6 === 0 ? FREE.weekend : FREE.workday;
  let turn = Math.floor(date.getTime() / CALM_MS);
  if (isTreeSeason(date)) {
    list = [...list, 'tree', 'photo'];
    // These lists divide a day evenly: one step on each day, or the same hours would repeat.
    turn += Math.round(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / (24 * 60 * 60 * 1000));
  }
  return list[turn % list.length];
}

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

const MEALS = new Set(['breakfast', 'lunch', 'dinner']);
const DISHES_MIN = 5; // the end of a meal goes to washing up, but never more than half of it

// birthday: 'DD.MM' or ''. Holidays go before the schedule (see holidays.js).
function activityAt(date, schedule = DEFAULTS, birthday = '') {
  const now = date.getHours() * 60 + date.getMinutes();
  const holiday = holidayAt(date, birthday, schedule.sleep.some((r) => inRange(now, r)));
  if (holiday) return holiday;
  for (const name of Object.keys(DEFAULTS)) {
    const range = schedule[name].find((r) => inRange(now, r));
    if (!range) continue;
    if (MEALS.has(name)) {
      const [from, to] = range.map(minutes);
      const left = (to - now + 1440) % 1440;
      if (left <= Math.min(DISHES_MIN, Math.floor(((to - from + 1440) % 1440) / 2))) return 'dishes';
    }
    return name;
  }
  return freeTime(date);
}

// Festive dress: all December and the first week of January.
const isFestive = (date) => date.getMonth() === 11 || (date.getMonth() === 0 && date.getDate() <= 7);

const sameRanges = (ranges, old) => Array.isArray(ranges) && ranges.length === old.length
  && ranges.every((r, i) => isRange(r) && r.every((t, end) => minutes(t) === minutes(old[i][end])));

// A file of the first version has none of the new keys. Hours still as that version wrote them
// take the new defaults, anything the user changed stays. Returns null if there is nothing to do.
function migrate(data) {
  if (typeof data !== 'object' || Array.isArray(data) || ADDED.some((name) => name in data)) return null;
  const next = { ...data };
  for (const name of Object.keys(DEFAULTS)) {
    if (!(name in data) || (name in OLD_DEFAULTS && sameRanges(data[name], OLD_DEFAULTS[name]))) next[name] = DEFAULTS[name];
  }
  return next;
}

// Keeps the file as it was in schedule.json.old. If anything fails the file is left alone.
function rewrite(file, data) {
  try {
    try {
      fs.copyFileSync(file, `${file}.old`, fs.constants.COPYFILE_EXCL);
    } catch (err) {
      if (err.code !== 'EEXIST') throw err;
    }
    fs.writeFileSync(`${file}.tmp`, JSON.stringify(data, null, 2));
    fs.renameSync(`${file}.tmp`, file);
  } catch {
    // the new hours work from memory; the next start tries again
  }
}

// Creates the file on first start; afterwards rewrites it only once, to migrate the first version's.
// A damaged file or field falls back to the default.
function loadSchedule(file) {
  let data = {};
  try {
    data = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')) ?? {};
    const migrated = migrate(data);
    if (migrated) {
      data = migrated;
      rewrite(file, data);
    }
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

module.exports = { DISHES_MIN, DEFAULTS, OLD_DEFAULTS, CALM, FREE, MAX_RANGES, activityAt, loadSchedule, checkSchedule, saveSchedule, isFestive };
