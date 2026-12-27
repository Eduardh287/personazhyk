const test = require('node:test');
const assert = require('node:assert');
const { GRIDS } = require('../src/pet');
const { STEPS, LENGTH, START_AFTER, AGAIN, createTour } = require('../src/lib/tour');

const calm = { stop: false, celebrating: false, busy: false, present: true };
const began = (seen = false) => {
  const tour = createTour({ seen });
  tour.tick(0, calm);
  return tour;
};

test('about half a minute, in short bubbles over scenes the pet can draw', () => {
  assert.ok(LENGTH >= 25000 && LENGTH <= 35000);
  for (const { scene, note } of STEPS) {
    assert.ok(GRIDS[scene], scene);
    assert.ok(note.split('\n').every((line) => [...line].length <= 42), note);
  }
  const all = STEPS.map((s) => s.note.replace(/\n/g, ' ')).join(' ');
  for (const word of ['«?»', 'Хмаринка', '4 швидкі кліки', 'Налаштування', 'пропустити']) assert.ok(all.includes(word), word);
  assert.ok(STEPS.some((s) => s.cloud) && STEPS.some((s) => s.small) && STEPS.some((s) => s.scene === 'ask'));
});

test('once, a little after the start, step by step to the end', () => {
  const tour = began();
  assert.strictEqual(tour.tick(START_AFTER - 1, calm), null);
  let now = START_AFTER;
  const notes = [];
  for (let step = tour.tick(now, calm); !step.finished; step = tour.tick(now, calm)) {
    notes.push(step.note);
    assert.ok(step.left > 0);
    now += step.left;
  }
  assert.deepStrictEqual(notes, STEPS.map((s) => s.note));
  assert.strictEqual(now, START_AFTER + LENGTH);
  assert.ok(tour.seen() && !tour.running());
  assert.strictEqual(tour.tick(now + AGAIN * 10, calm), null);
});

test('who has seen it is not shown it again', () => {
  const tour = began(true);
  assert.strictEqual(tour.tick(10 * AGAIN, calm), null);
});

test('it does not begin over a question, a hidden pet, a video, a celebration, work or an empty chair', () => {
  for (const wrong of [{ stop: true }, { celebrating: true }, { busy: true }, { present: false }]) {
    const tour = began();
    assert.strictEqual(tour.tick(START_AFTER, { ...calm, ...wrong }), null, JSON.stringify(wrong));
    assert.ok(tour.tick(START_AFTER + 1000, calm), JSON.stringify(wrong));
  }
});

test('interrupted, it comes back later from the start and is not taken as seen', () => {
  const tour = began();
  tour.tick(START_AFTER, calm);
  const at = START_AFTER + 8000;
  assert.strictEqual(tour.tick(at, { ...calm, stop: true }), null);
  assert.ok(!tour.running() && !tour.seen());
  assert.strictEqual(tour.tick(at + AGAIN - 1, calm), null);
  assert.strictEqual(tour.tick(at + AGAIN, calm).note, STEPS[0].note);
  tour.interrupt(at + AGAIN + 1); // the pet was stopped
  assert.ok(!tour.running() && !tour.seen());
});

test('skipped, it does not come back; asked for, it starts at once unless something is in the way', () => {
  const tour = began();
  assert.ok(!tour.skip());
  tour.tick(START_AFTER, calm);
  assert.ok(tour.skip() && tour.seen() && !tour.running());
  assert.strictEqual(tour.tick(10 * AGAIN, calm), null);
  tour.replay();
  assert.strictEqual(tour.tick(10 * AGAIN, { ...calm, stop: true }), null);
  assert.strictEqual(tour.tick(10 * AGAIN + 1, { ...calm, celebrating: true }), null);
  assert.ok(tour.tick(10 * AGAIN + 2, { ...calm, busy: true, present: false }));
  // Interrupted, the asked one comes back too, at a quiet moment.
  tour.tick(10 * AGAIN + 100, { ...calm, stop: true });
  assert.strictEqual(tour.tick(11 * AGAIN + 100, { ...calm, busy: true }), null);
  assert.ok(tour.tick(11 * AGAIN + 101, calm));
});

test('a clock set back does not hold it up', () => {
  const tour = began();
  tour.tick(START_AFTER, calm);
  assert.strictEqual(tour.tick(100, calm).note, STEPS[0].note);
  tour.tick(200, { ...calm, stop: true });
  tour.tick(-3600000, calm);
  assert.ok(tour.tick(-3600000 + AGAIN, calm));
});

test('a celebration coming due interrupts a running one', () => {
  const tour = began();
  tour.tick(START_AFTER, calm);
  assert.strictEqual(tour.tick(START_AFTER + 1000, { ...calm, celebrating: true }), null);
  assert.ok(!tour.running() && !tour.seen());
});

test('a click counts as skipping only during the first bubble, and only it says so', () => {
  const tour = began();
  assert.ok(!tour.greeting(0));
  tour.tick(START_AFTER, calm);
  assert.ok(tour.greeting(START_AFTER + STEPS[0].ms - 1));
  assert.ok(!tour.greeting(START_AFTER + STEPS[0].ms));
  assert.match(STEPS[0].note, /клацніть по мені зараз/);
  for (const { note } of STEPS.slice(1)) {
    if (/клік/.test(note)) assert.match(note, /Після знайомства/);
  }
});

test('a jump in time in the middle interrupts it, it is not taken as seen', () => {
  const tour = began();
  tour.tick(START_AFTER, calm);
  assert.strictEqual(tour.tick(START_AFTER + 3600000, calm), null);
  assert.ok(!tour.running() && !tour.seen());
});
