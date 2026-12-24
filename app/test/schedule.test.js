const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DEFAULTS, OLD_DEFAULTS, CALM, FREE, activityAt, loadSchedule, saveSchedule } = require('../src/lib/schedule');
const { GRIDS } = require('../src/pet');

const at = (h, m = 0) => new Date(2026, 0, 15, h, m);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pet-schedule-'));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

test('the default day, with exact borders and midnight wrap', () => {
  for (const [h, m, expected] of [
    [23, 0, 'sleep'], [0, 0, 'sleep'], [6, 59, 'sleep'],
    [7, 0, 'exercise'], [7, 19, 'exercise'], [7, 20, 'teeth'], [7, 30, 'breakfast'], [9, 54, 'breakfast'], [9, 55, 'dishes'], [9, 59, 'dishes'],
    [10, 0, 'walk'], [10, 59, 'walk'], [13, 0, 'lunch'], [13, 59, 'dishes'],
    [18, 0, 'walk'], [18, 45, 'cooking'], [19, 0, 'dinner'], [19, 59, 'dishes'],
    [22, 0, 'telescope'], [22, 45, 'teeth'], [22, 59, 'teeth'],
  ]) assert.strictEqual(activityAt(at(h, m)), expected, `${h}:${m}`);
  for (const [h, m] of [[11, 0], [15, 30], [17, 59]]) assert.ok(FREE.workday.includes(activityAt(at(h, m))), `${h}:${m}`);
  for (const [h, m] of [[20, 0], [21, 59]]) assert.ok(FREE.evening.includes(activityAt(at(h, m))), `${h}:${m}`);
});

test('after a meal it washes up, never for more than half of it', () => {
  const short = { ...DEFAULTS, lunch: [['13:00', '13:04']], dinner: [['23:50', '00:10']], sleep: [] };
  assert.strictEqual(activityAt(at(13, 1), short), 'lunch');
  assert.strictEqual(activityAt(at(13, 2), short), 'dishes');
  assert.strictEqual(activityAt(at(0, 4), short), 'dinner');
  assert.strictEqual(activityAt(at(0, 5), short), 'dishes');
  assert.ok(GRIDS.dishes);
});

test('free time takes turns every 20 minutes and follows the hour and the weekend', () => {
  const week = [];
  for (let slot = 0; slot < 14 * 72; slot++) {
    const date = new Date(2026, 0, 12, 0, slot * 20); // a Monday, two weeks
    week.push({ date, name: activityAt(date) });
  }
  const when = (name) => week.filter((s) => s.name === name).map((s) => s.date);
  for (const name of ['paint', 'read', 'flower', 'plane', 'fish', 'meditate', 'puzzle', 'coffee', 'stand']) assert.ok(when(name).length > 0, name);
  assert.ok(when('flower').every((d) => d.getHours() >= 7 && d.getHours() < 20));
  assert.ok(when('puzzle').every((d) => d.getHours() >= 20 && d.getHours() < 22));
  const share = (weekend) => {
    const free = week.filter((s) => (s.date.getDay() % 6 === 0) === weekend && s.date.getHours() >= 14 && s.date.getHours() < 18);
    return free.filter((s) => s.name === 'fish').length / free.length;
  };
  assert.ok(share(true) > share(false));
  for (const name of [...Object.values(FREE).flat(), ...CALM, ...Object.keys(DEFAULTS)]) assert.ok(GRIDS[name], name);
});

test('a file of the first version: untouched hours move on, edited ones stay, nothing is lost', () => {
  const file = path.join(dir, 'old.json');
  const read = () => JSON.parse(fs.readFileSync(file, 'utf8'));
  const old = JSON.stringify(OLD_DEFAULTS);
  fs.writeFileSync(file, old);
  assert.deepStrictEqual(loadSchedule(file), DEFAULTS);
  assert.deepStrictEqual(read(), DEFAULTS);
  assert.strictEqual(fs.readFileSync(`${file}.old`, 'utf8'), old);

  const edited = { sleep: [['22:30', '06:00']], breakfast: [['7:00', '10:00']], walk: [['18:00', '20:00']], note: 'mine' };
  fs.rmSync(`${file}.old`);
  fs.writeFileSync(file, JSON.stringify(edited));
  const loaded = loadSchedule(file);
  assert.deepStrictEqual(loaded, { ...DEFAULTS, sleep: edited.sleep, walk: edited.walk }); // "7:00" is the old default too
  assert.deepStrictEqual([read().note, read().sleep, read().walk, read().lunch], ['mine', edited.sleep, edited.walk, DEFAULTS.lunch]);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(`${file}.old`, 'utf8')), edited);

  // Once migrated, the old hours chosen again are the user's own.
  saveSchedule(file, { ...loaded, breakfast: OLD_DEFAULTS.breakfast });
  assert.deepStrictEqual(loadSchedule(file).breakfast, OLD_DEFAULTS.breakfast);
});

test('calm activities take turns every 20 minutes', () => {
  const seen = new Set([0, 20, 40].map((m) => activityAt(new Date(at(3).getTime() + m * 60000), { ...DEFAULTS, sleep: [] })));
  assert.strictEqual(seen.size, CALM.length);
});

test('custom ranges: empty, not wrapping, overlapping', () => {
  const schedule = { ...Object.fromEntries(Object.keys(DEFAULTS).map((n) => [n, []])),
    sleep: [['01:00', '02:00']], breakfast: [['08:00', '08:00']], walk: [['00:00', '03:00']] };
  assert.strictEqual(activityAt(at(1, 30), schedule), 'sleep'); // sleep wins
  assert.strictEqual(activityAt(at(2, 30), schedule), 'walk');
  assert.ok(FREE.workday.includes(activityAt(at(8), schedule)));
  assert.ok(CALM.includes(activityAt(at(23, 30), schedule)));
});

test('the file is created once and bad fields fall back to the defaults', () => {
  const file = path.join(dir, 'schedule.json');
  assert.deepStrictEqual(loadSchedule(file), DEFAULTS);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(file, 'utf8')), DEFAULTS);

  const custom = '{"sleep": [["22:30", "6:00"]], "breakfast": [["25:00", "26:00"]], "walk": [], "exercise": []}';
  fs.writeFileSync(file, custom);
  assert.deepStrictEqual(loadSchedule(file), { ...DEFAULTS, sleep: [['22:30', '6:00']], walk: [], exercise: [] });
  assert.strictEqual(fs.readFileSync(file, 'utf8'), custom);

  for (const text of ['', '{', 'null', '[]', '{"sleep": "23:00"}']) {
    fs.writeFileSync(file, text);
    assert.deepStrictEqual(loadSchedule(file), DEFAULTS, text);
  }
});

test('festive from the first of December to the seventh of January', () => {
  const on = (m, d) => require('../src/lib/schedule').isFestive(new Date(2026, m - 1, d, 12));
  assert.deepStrictEqual([on(11, 30), on(12, 1), on(12, 31), on(1, 7), on(1, 8)], [false, true, true, true, false]);
});
