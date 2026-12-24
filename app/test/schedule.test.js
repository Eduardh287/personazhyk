const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DEFAULTS, CALM, activityAt, loadSchedule } = require('../src/lib/schedule');

const at = (h, m = 0) => new Date(2026, 0, 15, h, m);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pet-schedule-'));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

test('the default day, with exact borders and midnight wrap', () => {
  for (const [h, m, expected] of [
    [23, 0, 'sleep'], [23, 59, 'sleep'], [0, 0, 'sleep'], [6, 59, 'sleep'],
    [7, 0, 'breakfast'], [9, 59, 'breakfast'],
    [10, 0, 'walk'], [10, 59, 'walk'], [18, 0, 'walk'], [19, 59, 'walk'],
  ]) assert.strictEqual(activityAt(at(h, m)), expected, `${h}:${m}`);
  for (const [h, m] of [[11, 0], [15, 30], [17, 59], [20, 0], [22, 59]]) {
    assert.ok(CALM.includes(activityAt(at(h, m))), `${h}:${m}`);
  }
});

test('calm activities take turns every 20 minutes', () => {
  const seen = new Set([0, 20, 40].map((m) => activityAt(new Date(at(14).getTime() + m * 60000))));
  assert.strictEqual(seen.size, CALM.length);
});

test('custom ranges: empty, not wrapping, overlapping', () => {
  const schedule = { sleep: [['01:00', '02:00']], breakfast: [['08:00', '08:00']], walk: [['00:00', '03:00']] };
  assert.strictEqual(activityAt(at(1, 30), schedule), 'sleep'); // sleep wins
  assert.strictEqual(activityAt(at(2, 30), schedule), 'walk');
  assert.ok(CALM.includes(activityAt(at(8), schedule)));
  assert.ok(CALM.includes(activityAt(at(23, 30), schedule)));
});

test('the file is created once and bad fields fall back to the defaults', () => {
  const file = path.join(dir, 'schedule.json');
  assert.deepStrictEqual(loadSchedule(file), DEFAULTS);
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(file, 'utf8')), DEFAULTS);

  const custom = '{"sleep": [["22:30", "6:00"]], "breakfast": [["25:00", "26:00"]], "walk": []}';
  fs.writeFileSync(file, custom);
  assert.deepStrictEqual(loadSchedule(file), { sleep: [['22:30', '6:00']], breakfast: DEFAULTS.breakfast, walk: [] });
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
