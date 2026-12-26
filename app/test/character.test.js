const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ACTIVITIES, CHARACTERS, pick, plan } = require('../src/lib/activities');
const { createBrain } = require('../src/lib/brain');
const { watchScene } = require('../src/lib/director');
const { floorOf } = require('../src/lib/motion');
const { loadSettings } = require('../src/lib/settings');

const size = { width: 54, height: 51 };
const areas = [{ x: 0, y: 0, width: 1536, height: 816 }];
const home = { x: 700, y: floorOf(areas[0], size) };
const base = { claude: 'idle', idle: 'stand', watching: null, full: [false], ledges: [], music: false,
  areas, home, size, calm: false, hideOnFullscreen: true };

// The same series of numbers for every brain that asks for it.
function series(seed = 1) {
  let n = seed;
  return () => (n = (n * 48271) % 2147483647) / 2147483647;
}

// The scenes of half an hour of free time, one per change.
function life(character, seed) {
  const brain = createBrain({ rng: series(seed) });
  const seen = [];
  for (let now = 0; now < 30 * 60000;) {
    const frame = brain.tick({ ...base, now, ...(character && { character }) });
    if (seen.at(-1) !== frame.scene) seen.push(frame.scene);
    now += Math.max(1000, frame.wait);
  }
  return seen;
}

test('the usual character is exactly as before, and never naps', () => {
  assert.deepStrictEqual(life('normal', 5), life(undefined, 5));
  assert.deepStrictEqual(life('nonsense', 5), life(undefined, 5));
  assert.ok(!life('normal', 5).includes('sleep'));
  const names = Object.keys(ACTIVITIES);
  for (let roll = 0; roll < 1; roll += 0.01) {
    assert.ok(names.includes(pick(() => roll, { calm: false, hasLedge: true })));
    assert.notStrictEqual(pick(() => roll, { calm: false, hasLedge: true }), 'nap');
  }
  assert.strictEqual(pick(() => 0.999999, { calm: false, hasLedge: false }), 'peek');
});

test('the joker does things more often and the sleepyhead dozes', () => {
  const things = (character) => [1, 2, 3].reduce((sum, seed) => sum + life(character, seed).filter((s) => s !== 'stand').length, 0);
  assert.ok(things('joker') > things('normal') * 1.3, `${things('joker')} ${things('normal')}`);
  const sleepy = [1, 2, 3].flatMap((seed) => life('sleepy', seed));
  assert.ok(sleepy.includes('sleep'));
  assert.deepStrictEqual(plan('nap', { home, areas, size }).legs.map((leg) => leg.scene), ['sleep']);
  // In calm mode it still naps: that moves nothing.
  const rolls = Array.from({ length: 100 }, (_, i) => pick(() => i / 100, { calm: true, hasLedge: true, character: 'sleepy' }));
  assert.ok(rolls.includes('nap') && rolls.every((name) => !ACTIVITIES[name].moving));
});

test('a nap never delays a question or work', () => {
  for (const claude of ['ask', 'work']) {
    const brain = createBrain({ rng: series(3) });
    let now = 0;
    let frame = brain.tick({ ...base, now, character: 'sleepy' });
    while (frame.scene !== 'sleep' && now < 60 * 60000) {
      now += Math.max(1000, frame.wait);
      frame = brain.tick({ ...base, now, character: 'sleepy' });
    }
    assert.strictEqual(frame.scene, 'sleep');
    assert.strictEqual(brain.tick({ ...base, now: now + 100, claude, character: 'sleepy' }).scene, claude);
  }
});

test('the sleepyhead falls asleep sooner over a video', () => {
  assert.strictEqual(watchScene('video', 11.5 * 60000), 'film');
  assert.strictEqual(watchScene('video', 11.5 * 60000, CHARACTERS.sleepy.doze), 'doze');
});

test('the character is kept, and an unknown one is the usual', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pet-character-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 's.json');
  for (const [written, read] of [['joker', 'joker'], ['sleepy', 'sleepy'], ['__proto__', 'normal'], [7, 'normal']]) {
    fs.writeFileSync(file, JSON.stringify({ character: written }));
    assert.strictEqual(loadSettings(file).character, read);
  }
});
