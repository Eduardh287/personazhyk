const test = require('node:test');
const assert = require('node:assert');
const { cleanBirthday, isBirthday, wearsScarf, holidayAt } = require('../src/lib/holidays');
const { activityAt, DEFAULTS } = require('../src/lib/schedule');

const at = (month, day, h, m = 0, year = 2026) => new Date(year, month - 1, day, h, m);

test('a birthday is a day and a month, and anything else is refused', () => {
  assert.strictEqual(cleanBirthday(' 1.1 '), '01.01');
  assert.strictEqual(cleanBirthday('29.02'), '29.02');
  assert.strictEqual(cleanBirthday(''), '');
  assert.strictEqual(cleanBirthday('   '), '');
  for (const bad of ['30.02', '31.04', '0.05', '5.13', '01-01', '01.01.1990', 'завтра', null, 101]) {
    assert.strictEqual(cleanBirthday(bad), null, String(bad));
  }
});

test('a birthday on 29 February is celebrated on the 28th in other years', () => {
  assert.ok(isBirthday(at(2, 29, 12, 0, 2028), '29.02'));
  assert.ok(!isBirthday(at(2, 28, 12, 0, 2028), '29.02'));
  assert.ok(isBirthday(at(2, 28, 12, 0, 2027), '29.02'));
  assert.ok(!isBirthday(at(3, 1, 12, 0, 2027), '29.02'));
  assert.ok(!isBirthday(at(2, 28, 12, 0, 2027), ''));
});

test('family holidays bring a feast from five to eleven, and New Year\'s Eve from six to one', () => {
  for (const [date, expected] of [
    [at(12, 24, 16, 59), null], [at(12, 24, 17), 'feast'], [at(12, 25, 22, 59), 'feast'], [at(12, 25, 23), null],
    [at(1, 1, 17), 'feast'], [at(12, 26, 19), null], [at(12, 31, 17, 59), null], [at(12, 31, 18), 'feast'],
    [at(12, 31, 23, 59), 'feast'], [at(1, 1, 0, 15), 'feast'], [at(1, 1, 0, 59), 'feast'], [at(1, 1, 1), null],
  ]) assert.strictEqual(holidayAt(date, '', false), expected, date.toString());
});

test('the birthday has its own feast with a cake', () => {
  assert.strictEqual(holidayAt(at(1, 1, 17), '01.01', false), 'birthday');
  assert.strictEqual(holidayAt(at(1, 1, 23), '01.01', false), null);
  assert.strictEqual(holidayAt(at(12, 31, 17), '31.12', false), 'birthday');
  assert.strictEqual(holidayAt(at(12, 31, 23, 30), '31.12', false), 'feast');
});

test('only the New Year\'s night and the fireworks override sleep', () => {
  assert.strictEqual(activityAt(at(1, 1, 0)), 'fireworks');
  assert.strictEqual(activityAt(at(1, 1, 0, 14)), 'fireworks');
  assert.strictEqual(activityAt(at(1, 1, 0, 15)), 'feast');
  assert.strictEqual(activityAt(at(12, 31, 23, 30)), 'feast');
  assert.strictEqual(activityAt(at(1, 1, 1)), 'sleep');
  const early = { ...DEFAULTS, sleep: [['21:00', '11:00']] };
  assert.strictEqual(activityAt(at(12, 24, 21, 30), early), 'sleep');
  assert.strictEqual(activityAt(at(12, 24, 10, 15), early), 'sleep');
  assert.strictEqual(activityAt(at(1, 1, 18), DEFAULTS, '01.01'), 'birthday');
});

test('the present is opened at ten on holidays and the birthday, and worn the rest of the day', () => {
  // The 28th of February stands in for a birthday that is no holiday (29.02 in a common year).
  for (const [month, day] of [[12, 24], [12, 25], [12, 31], [1, 1], [2, 28]]) {
    assert.strictEqual(activityAt(at(month, day, 10), DEFAULTS, '29.02'), 'gift');
    assert.strictEqual(activityAt(at(month, day, 10, 29), DEFAULTS, '29.02'), 'gift');
    assert.notStrictEqual(activityAt(at(month, day, 10, 30), DEFAULTS, '29.02'), 'gift');
    assert.ok(!wearsScarf(at(month, day, 10, 29), '29.02'));
    assert.ok(wearsScarf(at(month, day, 10, 30), '29.02'));
    assert.ok(wearsScarf(at(month, day, 23, 59), '29.02'));
  }
  assert.notStrictEqual(activityAt(at(12, 26, 10)), 'gift');
  assert.ok(!wearsScarf(at(12, 26, 12), ''));
});

test('in the season every pastime gets its turn in the evening, at different times on different days', () => {
  const evening = (date) => [0, 20, 40, 60, 80, 100].map((m) => activityAt(at(12, date, 20, m)));
  assert.notDeepStrictEqual(evening(20), evening(21));
  const seen = new Set([20, 21, 22, 23, 26, 27, 28, 29].flatMap(evening));
  for (const name of ['puzzle', 'read', 'coffee', 'paint', 'stand', 'tree', 'photo']) assert.ok(seen.has(name), name);
});

test('the tree and the family photo come into free time from 20 December to 7 January only', () => {
  const day = (month, date) => new Set(Array.from({ length: 36 }, (_, i) => activityAt(
    new Date(at(month, date, 8).getTime() + i * 20 * 60 * 1000), { ...DEFAULTS, lunch: [], walk: [], breakfast: [] },
  )));
  for (const [month, date] of [[12, 20], [1, 7]]) {
    assert.ok(day(month, date).has('tree') && day(month, date).has('photo'), `${date}.${month}`);
  }
  for (const [month, date] of [[12, 19], [1, 8], [6, 1]]) {
    assert.ok(!day(month, date).has('tree') && !day(month, date).has('photo'), `${date}.${month}`);
  }
});
