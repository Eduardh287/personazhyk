const test = require('node:test');
const assert = require('node:assert');
const { createBrain } = require('../src/lib/brain');
const { floorOf } = require('../src/lib/motion');

const size = { width: 54, height: 51 };
const areas = [{ x: 0, y: 0, width: 1536, height: 816 }, { x: -1366, y: 149, width: 1366, height: 720 }];
const home = { x: 1400, y: floorOf(areas[0], size) };
const base = { claude: 'idle', idle: 'stand', watching: null, full: [false, false], ledges: [], music: false,
  areas, home, size, calm: false, hideOnFullscreen: true };
const seeded = (seed) => () => ((seed = (seed * 48271) % 2147483647) / 2147483647);

// Runs the brain from `from` to `to` ms the way the app does, returning every frame.
function run(brain, over, from, to) {
  const frames = [];
  for (let now = from; now <= to;) {
    const frame = brain.tick({ ...base, ...over, now });
    frames.push({ now, ...frame });
    now += frame.wait;
  }
  return frames;
}
const names = (frames) => [...new Set(frames.map((f) => f.scene))];

test('it waves on start and then settles', () => {
  const frames = run(createBrain({ rng: seeded(1) }), {}, 0, 6000);
  assert.strictEqual(frames[0].scene, 'wave');
  assert.strictEqual(frames.at(-1).scene, 'stand');
});

test('a fullscreen video makes it run to the other screen, watch there, and come back', () => {
  const brain = createBrain({ rng: seeded(1) });
  run(brain, {}, 0, 5000);
  const watching = { kind: 'video', screen: 0, since: 5000 };
  const there = run(brain, { watching, full: [true, false] }, 5000, 9000);
  assert.ok(names(there).includes('run') && names(there).includes('jump'));
  assert.strictEqual(there.at(-1).scene, 'film');
  assert.ok(there.at(-1).x < 0);
  const back = run(brain, {}, 9000, 20000);
  assert.deepStrictEqual([back.at(-1).x, back.at(-1).y], [home.x, home.y]);
});

test('Claude asking comes before the scene and stays off the game screen if there is another', () => {
  const brain = createBrain({ rng: seeded(1) });
  const over = { watching: { kind: 'game', screen: 0, since: 0 }, full: [true, false] };
  run(brain, over, 0, 4000);
  const asking = run(brain, { ...over, claude: 'ask' }, 4000, 5000).at(-1);
  assert.strictEqual(asking.scene, 'sofaAsk');
  assert.ok(asking.x < 0);
  const alone = run(brain, { ...over, claude: 'ask', full: [true], areas: [areas[0]] }, 5000, 9000).at(-1);
  assert.ok(!alone.hidden);
  assert.strictEqual(alone.scene, 'sofaAsk');
});

test('calm mode never runs or jumps: it just appears where it has to be', () => {
  const brain = createBrain({ rng: seeded(5) });
  const frames = run(brain, { calm: true }, 0, 20 * 60 * 1000);
  assert.ok(frames.every((f) => f.x === home.x && f.y === home.y));
  const moved = brain.tick({ ...base, calm: true, now: 30 * 60 * 1000, watching: { kind: 'video', screen: 0, since: 0 } });
  assert.ok(moved.x < 0 && !moved.moving);
});

test('left alone it does things and always returns home', () => {
  const brain = createBrain({ rng: seeded(7) });
  const ledges = [{ id: 1, screen: 0, y: 300, x1: 200, x2: 900 }];
  const frames = run(brain, { ledges }, 0, 40 * 60 * 1000);
  const seen = names(frames);
  for (const scene of ['run', 'jump', 'perch', 'look']) assert.ok(seen.includes(scene), scene);
  const last = frames.filter((f) => f.scene === 'stand').at(-1);
  assert.deepStrictEqual([last.x, last.y], [home.x, home.y]);
});

test('when the window under it closes, it falls to the floor', () => {
  const brain = createBrain({ rng: seeded(7) });
  const ledges = [{ id: 1, screen: 0, y: 300, x1: 200, x2: 900 }];
  let now = 0;
  let frame = brain.tick({ ...base, ledges, now });
  while (frame.scene !== 'perch') frame = brain.tick({ ...base, ledges, now: (now += frame.wait) });
  assert.strictEqual(frame.y, 300 - size.height);
  const fallen = run(brain, {}, now + 100, now + 1500);
  assert.strictEqual(fallen.at(-1).y, floorOf(areas[0], size));
});

test('the dog walk goes about and ends at home', () => {
  const brain = createBrain({ rng: seeded(3) });
  const frames = run(brain, { idle: 'walk' }, 0, 60 * 1000);
  assert.deepStrictEqual(names(frames), ['walk']);
  assert.ok(new Set(frames.map((f) => f.x)).size > 50);
  const after = run(brain, {}, 60 * 1000, 80 * 1000).at(-1);
  assert.deepStrictEqual([after.x, after.y], [home.x, home.y]);
});

test('finished work is celebrated and music is danced to', () => {
  const brain = createBrain({ rng: seeded(1) });
  run(brain, {}, 0, 4000);
  run(brain, { claude: 'work' }, 4000, 20000);
  assert.strictEqual(run(brain, {}, 20000, 21000)[0].scene, 'celebrate');
  assert.ok(names(run(brain, { music: true }, 30000, 40000)).includes('dance'));
});

test('free time still dances to music, meals and sleep do not', () => {
  for (const [idle, dances] of [['paint', true], ['plane', true], ['lunch', false], ['sleep', false]]) {
    const brain = createBrain({ rng: seeded(1) });
    run(brain, { idle }, 0, 4000);
    assert.strictEqual(names(run(brain, { idle, music: true }, 5000, 20000)).includes('dance'), dances, idle);
  }
});

test('working while a video plays, it peeks towards the video', () => {
  const brain = createBrain({ rng: seeded(1) });
  const watching = { kind: 'video', screen: 1, since: 0 };
  const there = run(brain, { claude: 'work', watching }, 0, 8000).at(-1);
  assert.deepStrictEqual([there.scene, there.peek], ['work', -1]);
  assert.strictEqual(run(brain, { claude: 'work', watching: { ...watching, kind: 'game' } }, 9000, 12000).at(-1).peek, 0);
  assert.strictEqual(run(brain, { claude: 'work' }, 13000, 20000).at(-1).peek, 0);
});

test('dropping it somewhere stops what it was doing', () => {
  const brain = createBrain({ rng: seeded(3) });
  run(brain, { idle: 'walk' }, 0, 2000);
  brain.drop({ x: 100, y: 200 }, 2000);
  const frame = brain.tick({ ...base, home: { x: 100, y: 200 }, now: 2000 });
  assert.deepStrictEqual([frame.x, frame.y, frame.scene], [100, 200, 'stand']);
});

test('a game going fullscreen under a perched pet sends it away at once', () => {
  const brain = createBrain({ rng: seeded(7) });
  const ledges = [{ id: 1, screen: 0, y: 300, x1: 200, x2: 900 }];
  let now = 0;
  let frame = brain.tick({ ...base, ledges, now });
  while (frame.scene !== 'perch') frame = brain.tick({ ...base, ledges, now: (now += frame.wait) });
  const frames = run(brain, { full: [true, false] }, now + 100, now + 2500);
  assert.ok(!names(frames).includes('look'));
  assert.ok(frames.filter((f) => f.now >= now + 2000).every((f) => f.x < 0));
});

const MIN = 60 * 1000;

test('a long wait brings out a letter and a long stretch of work an energy drink', () => {
  const brain = createBrain({ rng: seeded(1) });
  const step = (claude, now) => brain.tick({ ...base, claude, now }).scene;
  assert.strictEqual(step('ask', 0), 'ask');
  assert.strictEqual(step('ask', 2 * MIN - 1), 'ask');
  assert.strictEqual(step('ask', 2 * MIN), 'letter');
  assert.strictEqual(step('work', 3 * MIN), 'work');
  assert.strictEqual(step('ask', 4 * MIN), 'ask'); // a new question starts over
  assert.strictEqual(step('work', 62 * MIN), 'work');
  assert.strictEqual(step('work', 63 * MIN), 'energy'); // an hour since 3 min, the pause to ask counts
});

test('music brings out the guitar', () => {
  const brain = createBrain({ rng: seeded(1) });
  const frames = run(brain, { music: true }, 0, 30000);
  assert.ok(names(frames).includes('guitar'));
  assert.strictEqual(run(brain, { music: true, idle: 'sleep' }, 31000, 32000).at(-1).scene, 'guitar');
  assert.ok(!names(run(brain, {}, 33000, 34000)).includes('guitar'));
});

test('it swipes at a cursor that comes near, rarely, and never while busy', () => {
  const far = { x: 0, y: 0 };
  const near = { x: home.x - 30, y: home.y + 20 };
  const brain = createBrain({ rng: seeded(1) });
  run(brain, { cursor: far }, 0, 5000);
  const caught = brain.tick({ ...base, cursor: near, now: 6000 });
  assert.deepStrictEqual([caught.scene, caught.flip, caught.x, caught.y], ['catch', true, home.x, home.y]);
  run(brain, { cursor: far }, 7000, 15000);
  assert.strictEqual(brain.tick({ ...base, cursor: near, now: 16000 }).scene, 'stand'); // cooling down
  run(brain, { cursor: far }, 17000, 20000);
  assert.strictEqual(brain.tick({ ...base, cursor: near, claude: 'work', now: 6 * MIN }).scene, 'work');
});

test('it fishes from the nearer side edge, facing the water, and comes back', () => {
  for (const [x, edge, flip] of [[1400, areas[0].width - size.width, false], [100, 0, true]]) {
    const brain = createBrain({ rng: seeded(1) });
    const over = { home: { x, y: home.y } };
    run(brain, over, 0, 4000);
    const there = run(brain, { ...over, idle: 'fish' }, 5000, 20000);
    assert.ok(names(there).includes('run'));
    assert.deepStrictEqual([there.at(-1).scene, there.at(-1).x, there.at(-1).flip], ['fish', edge, flip]);
    const back = run(brain, over, 21000, 40000).at(-1);
    assert.deepStrictEqual([back.x, back.flip], [x, false]);
  }
});

test('calm mode and a drag keep it from going fishing; Claude calls it back', () => {
  const calm = run(createBrain({ rng: seeded(1) }), { idle: 'fish', calm: true }, 0, 60 * 1000);
  assert.ok(calm.every((f) => f.x === home.x && f.scene !== 'fish' && f.scene !== 'run'));

  const brain = createBrain({ rng: seeded(1) });
  run(brain, { idle: 'fish' }, 0, 10000);
  brain.drop({ x: 700, y: home.y }, 11000);
  const dropped = { idle: 'fish', home: { x: 700, y: home.y } };
  assert.ok(run(brain, dropped, 11000, 25000).every((f) => f.x === 700));
  run(brain, { home: dropped.home }, 26000, 27000);
  assert.strictEqual(run(brain, dropped, 28000, 45000).at(-1).scene, 'fish'); // the next time it does go
  const working = run(brain, { ...dropped, claude: 'work' }, 46000, 60000).at(-1);
  assert.deepStrictEqual([working.scene, working.x], ['work', 700]);
});

test('an activity is not broken off by wandering about or dancing', () => {
  const frames = run(createBrain({ rng: seeded(7) }), { idle: 'paint' }, 0, 30 * MIN);
  assert.deepStrictEqual(names(frames), ['paint']);
  assert.ok(frames.every((f) => f.x === home.x && f.y === home.y));
});
