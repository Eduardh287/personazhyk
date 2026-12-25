const test = require('node:test');
const assert = require('node:assert');
const { createStroke, flick } = require('../src/lib/play');
const motion = require('../src/lib/motion');
const { createBrain } = require('../src/lib/brain');

const size = { width: 54, height: 51 };
const areas = [{ x: 0, y: 0, width: 1536, height: 816 }, { x: -1366, y: 149, width: 1366, height: 720 }];
const floor = (i) => motion.floorOf(areas[i], size);
const home = { x: 700, y: floor(0) };
const base = { claude: 'idle', idle: 'stand', watching: null, full: [false, false], ledges: [], music: false,
  areas, home, size, calm: false, hideOnFullscreen: true };
const seeded = (seed) => () => ((seed = (seed * 48271) % 2147483647) / 2147483647);

// A pet that has waved hello and stands at home.
function settled(over = {}) {
  const brain = createBrain({ rng: seeded(1) });
  const step = (now, more) => brain.tick({ ...base, ...over, ...more, now });
  step(0);
  step(3000);
  step(3100);
  return { brain, step };
}

test('the cursor going back and forth is a stroke, passing over or resting is not', () => {
  const run = (xs, over = () => true) => {
    const move = createStroke();
    return xs.filter((x, i) => move(i * 50, { x, y: 0 }, over(i))).length;
  };
  assert.strictEqual(run([0, 15, 30, 15, 0, 15, 30, 15, 0]), 1);
  assert.strictEqual(run([0, 10, 20, 30, 40, 50, 60, 70]), 0); // across
  assert.strictEqual(run([0, 3, 0, 3, 0, 3, 0, 3, 0]), 0); // a shaking hand
  assert.strictEqual(run([0, 15, 30, 15, 0, 15, 30, 15, 0], (i) => i !== 4), 0); // left the pet meanwhile
  const slow = createStroke();
  assert.ok([0, 30, 0, 30, 0, 30, 0].every((x, i) => !slow(i * 1000, { x, y: 0 }, true)));
});

test('only a quick release throws', () => {
  const drag = (speed) => Array.from({ length: 12 }, (_, i) => ({ t: i * 14, x: i * 14 * speed, y: 0 }));
  assert.strictEqual(flick(drag(0.3)), null);
  assert.ok(Math.abs(flick(drag(2)).x - 2) < 0.01);
  assert.strictEqual(flick([...drag(2), { t: 500, x: 308, y: 0 }]), null); // stopped before letting go
  assert.strictEqual(flick([]), null);
});

test('a thrown pet stays on the screens and comes to rest on a floor, dizzy', () => {
  for (const [x, y] of [[3, -3], [-3, -3], [3, 0], [0, -3], [-2, 1], [1.2, -0.2]]) {
    const { legs, end } = motion.toss({ x: 700, y: 300 }, { x, y }, { areas, size });
    for (const leg of legs) {
      const { to } = leg;
      assert.ok(to.x >= -1366 && to.x <= 1536 - 54 && to.y >= 0 && to.y <= floor(1), `${x},${y}: ${to.x},${to.y}`);
    }
    assert.ok(end.y === floor(0) && end.x >= 0 && end.x <= 1536 - 54 || end.y === floor(1) && end.x <= -54, `${end.x},${end.y}`);
    assert.strictEqual(legs.at(-1).scene, 'dizzy');
    assert.deepStrictEqual(legs.at(-1).to, end);
  }
});

test('a throw bounces off an outer edge and crosses to a neighbouring screen', () => {
  const one = [areas[0]];
  const right = motion.toss({ x: 1400, y: 300 }, { x: 2, y: 0 }, { areas: one, size }).legs;
  assert.ok(right.some((l) => l.flip)); // came back off the edge
  const left = motion.toss({ x: 100, y: 500 }, { x: -2, y: -1 }, { areas, size });
  assert.ok(left.end.x < 0);
});

test('the brain flies a thrown pet and leaves it at its new home', () => {
  const { brain, step } = settled();
  const flight = motion.toss(home, { x: 2, y: -2 }, { areas, size });
  brain.thrown(flight, 4000);
  const flying = step(4200, { home: flight.end });
  assert.deepStrictEqual([flying.scene, flying.moving], ['fly', true]);
  assert.ok(flying.y < home.y);
  assert.strictEqual(brain.click(4300), false); // not in mid-air
  const later = step(4000 + motion.duration(flight.legs) - 100, { home: flight.end });
  assert.deepStrictEqual([later.scene, later.x, later.y], ['dizzy', flight.end.x, flight.end.y]);
  const after = step(4000 + motion.duration(flight.legs) + 100, { home: flight.end });
  assert.deepStrictEqual([after.scene, after.x], ['stand', flight.end.x]);
});

test('a click gets a small reaction, a second one soon after a bigger one, and nothing moves', () => {
  const { brain, step } = settled();
  assert.ok(brain.click(4000));
  assert.strictEqual(step(4010).scene, 'poke');
  assert.ok(brain.click(4200));
  const twice = step(4210);
  assert.deepStrictEqual([twice.scene, twice.x, twice.y], ['giggle', home.x, home.y]);
  assert.ok(brain.click(9000));
  assert.strictEqual(step(9010).scene, 'poke');
  assert.strictEqual(step(11000).scene, 'stand');
});

test('it eats three times, then is full for a while', () => {
  const { brain, step } = settled();
  const feed = (now) => {
    assert.ok(brain.feed(now));
    return step(now + 10);
  };
  for (const now of [5000, 15000, 25000]) assert.strictEqual(feed(now).scene, 'eat');
  const full = feed(35000);
  assert.deepStrictEqual([full.scene, full.note], ['full', 'Я наївся!']);
  assert.strictEqual(feed(11 * 60 * 1000).scene, 'eat');
});

test('a question covers anything the mouse set off, and nothing new starts over it', () => {
  const { brain, step } = settled();
  brain.stroke(4000);
  assert.strictEqual(step(4010).scene, 'happy');
  assert.strictEqual(step(4100, { claude: 'ask' }).scene, 'ask');
  assert.ok(!brain.stroke(4200) && !brain.click(4300) && !brain.feed(4400) && !brain.play(4500));
  brain.thrown(motion.toss(home, { x: 2, y: -2 }, { areas, size }), 5000);
  assert.strictEqual(step(8000).scene !== 'fly', true);

  const playing = settled();
  assert.ok(playing.brain.play(4000));
  playing.step(5500, { claude: 'ask' });
  assert.ok(!playing.brain.playing());
});

test('the game darts about on the floor, counts catches and ends by itself at home', () => {
  const { brain, step } = settled();
  assert.ok(brain.play(4000));
  const seen = new Set();
  let now = 4000;
  for (; now < 10000; now += 16) {
    const frame = step(now);
    assert.ok(frame.game && frame.x >= 0 && frame.x <= 1536 - 54 && frame.y >= 0 && frame.y <= floor(0));
    seen.add(frame.x);
  }
  assert.ok(seen.size > 100);
  assert.ok(brain.caught(now));
  assert.ok(!brain.caught(now + 100)); // one catch at a time
  assert.match(step(now + 110).note, /^Спіймано: 1 · \d+ с$/);
  assert.strictEqual(step(now + 120).scene, 'caught');
  assert.ok(!brain.feed(now + 130));
  const over = step(34100);
  assert.deepStrictEqual([over.note, brain.playing()], ['Рахунок: 1', false]);
  let frame = over;
  for (now = 34100; now < 50000; now += frame.wait) frame = step(now);
  assert.deepStrictEqual([frame.scene, frame.x, frame.y, frame.note], ['stand', home.x, home.y, undefined]);
});

test('the game can be stopped, and calm mode, a video or a fullscreen program end it', () => {
  const stopped = settled();
  stopped.brain.play(4000);
  stopped.step(4100);
  stopped.brain.stopPlay(4200, areas, size);
  assert.strictEqual(stopped.step(4210).note, 'Рахунок: 0');
  for (const over of [{ calm: true }, { watching: { kind: 'video', screen: 1, since: 0 } }, { full: [true, false] }]) {
    const { brain, step } = settled();
    brain.play(4000);
    step(4100, over);
    assert.ok(!brain.playing(), JSON.stringify(over));
  }
});

test('the desks have the home box to stay by in the game, over the score, and not after', () => {
  const { brain, step } = settled();
  brain.play(4000);
  for (let now = 4000; now < 9000; now += 16) {
    const frame = step(now);
    assert.deepStrictEqual([frame.game, frame.base], [true, home]);
  }
  brain.stopPlay(9000, areas, size);
  const score = step(9010);
  assert.deepStrictEqual([score.game, score.base], [true, home]);
  assert.strictEqual(step(13000).base, undefined);
});

test('a late click or stroke after the game neither reacts nor wipes the score', () => {
  const { brain, step } = settled();
  brain.play(4000);
  step(4100);
  brain.stopPlay(4200, areas, size);
  assert.ok(brain.quiet(4300));
  assert.ok(!brain.click(4300) && !brain.stroke(4400) && !brain.feed(4500));
  assert.match(step(4600).note, /^Рахунок/);
  assert.ok(brain.quiet(7500)); // the score has just gone
  assert.ok(!brain.quiet(9000));
  assert.ok(brain.click(9000));

  const ended = settled();
  ended.brain.play(4000);
  ended.step(4100, { watching: { kind: 'video', screen: 1, since: 0 } });
  assert.ok(ended.brain.quiet(4500) && !ended.brain.quiet(5200));
});

test('at work during a feast, where it is drawn off the middle, it takes no reaction', () => {
  const { brain, step } = settled({ idle: 'feast' });
  assert.strictEqual(step(4000, { claude: 'work' }).scene, 'feastwork');
  assert.ok(!brain.click(4100) && !brain.stroke(4200) && !brain.feed(4300));
  assert.strictEqual(brain.cannot('feed', 4400), 'feast');
  assert.strictEqual(step(4500, { claude: 'work' }).scene, 'feastwork');
});

test('a reaction or a flight is dropped when a video or something fullscreen comes', () => {
  const video = { kind: 'video', screen: 1, since: 0 };
  for (const over of [{ watching: video }, { full: [true, false] }]) {
    const { brain, step } = settled();
    brain.stroke(4000);
    assert.strictEqual(step(4010).scene, 'happy');
    assert.notStrictEqual(step(4100, over).scene, 'happy', JSON.stringify(over));

    const thrown = settled();
    const flight = motion.toss(home, { x: 2, y: -2 }, { areas, size });
    thrown.brain.thrown(flight, 4000);
    thrown.step(4100, { home: flight.end });
    assert.notStrictEqual(thrown.step(4200, { home: flight.end, ...over }).scene, 'fly', JSON.stringify(over));
  }
  // Already watching when it is stroked: that one stays.
  const { brain, step } = settled({ watching: video });
  step(20000);
  step(20100);
  brain.stroke(20200);
  assert.strictEqual(step(20300).scene, 'happy');
});

test('calm mode ends a flight', () => {
  const { brain, step } = settled();
  const flight = motion.toss(home, { x: 2, y: -2 }, { areas, size });
  brain.thrown(flight, 4000);
  step(4100, { home: flight.end });
  const frame = step(4200, { home: flight.end, calm: true });
  assert.deepStrictEqual([frame.scene, frame.x, frame.y], ['stand', flight.end.x, flight.end.y]);
});

test('from a filled screen there is no throw, and a throw never goes onto one', () => {
  assert.strictEqual(motion.toss(home, { x: -2, y: -1 }, { areas, size, full: [true, false] }), null);
  const flight = motion.toss({ x: 100, y: 500 }, { x: -3, y: -1 }, { areas, size, full: [false, true] });
  assert.ok(flight.legs.every((leg) => leg.to.x >= 0));
});

test('the game says why it cannot start', () => {
  for (const [over, why] of [[{ calm: true }, 'calm'], [{ watching: { kind: 'video', screen: 1, since: 0 } }, 'watching'], [{ claude: 'ask' }, 'asking']]) {
    const { brain } = settled(over);
    assert.strictEqual(brain.cannot('play', 4000), why);
    assert.ok(!brain.play(4000));
  }
  assert.strictEqual(settled().brain.cannot('play', 4000), null);
});
