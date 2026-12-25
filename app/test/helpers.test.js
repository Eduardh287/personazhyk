const test = require('node:test');
const assert = require('node:assert');
const { MAX, SEAT, progress, updateCrew, seatInOrder, rowLayout, walkTime, bubbleRects, ballAt } = require('../src/lib/helpers');
const { createTracker, WORK_TTL } = require('../src/lib/states');

const walk = () => 1000;
const seats = (crew) => crew.map((h) => [h.id, h.seat, h.left]);

test('helpers take free seats, five at most, and the others wait', () => {
  const ids = ['a', 'b', 'c', 'd', 'e', 'f'];
  let crew = updateCrew([], ids, 0, walk);
  assert.strictEqual(crew.length, MAX);
  assert.ok(!crew.some((h) => h.id === 'f'));

  crew = updateCrew(crew, ids.filter((id) => id !== 'b'), 5000, walk);
  assert.deepStrictEqual(seats(crew)[1], ['b', 1, 5000]); // walking away, seat still taken
  assert.ok(!crew.some((h) => h.id === 'f'));
  crew = updateCrew(crew, ids.filter((id) => id !== 'b'), 6000, walk);
  assert.deepStrictEqual(seats(crew).at(-1), ['f', 1, null]);
  assert.deepStrictEqual(updateCrew(updateCrew(crew, [], 9000, walk), [], 20000, walk), []);
});

test('helpers that start together set off one after another', () => {
  const crew = updateCrew([], ['a', 'b', 'c'], 1000, walk);
  assert.deepStrictEqual(crew.map((h) => h.entered), [1000, 1600, 2200]);
  assert.strictEqual(progress(crew[2], 1500), 0);
  assert.strictEqual(updateCrew(crew, ['a', 'b'], 1100, walk).length, 2); // never set off: just gone
});

test('bugs that stay are seated in the given order, around one walking away', () => {
  let crew = updateCrew([], ['a', 'b', 'c'], 0, walk);
  crew = updateCrew(crew, ['b', 'c'], 5000, walk); // a leaves seat 0
  const seated = seatInOrder(crew, ['c', 'b']);
  assert.deepStrictEqual(seated.map((h) => [h.id, h.seat]), [['a', 0], ['b', 2], ['c', 1]]);
  assert.deepStrictEqual(seatInOrder(updateCrew(seated, ['b', 'c'], 9000, walk), ['c', 'b']).map((h) => [h.id, h.seat]), [['b', 1], ['c', 0]]);
});

test('walking in and out, also when stopped halfway', () => {
  const [h] = updateCrew([], ['a'], 0, walk);
  assert.deepStrictEqual([0, 500, 1000, 9000].map((t) => progress(h, t)), [0, 0.5, 1, 1]);
  const [early] = updateCrew([h], [], 400, walk);
  assert.deepStrictEqual([400, 600, 800].map((t) => progress(early, t)), [0.4, 0.2, 0]);
});

test('the row stays on screen and helpers come from the nearest edge', () => {
  const area = { x: 0, y: 0, width: 1920, height: 1040 };
  const at = (x) => ({ x, y: 944, width: 96, height: 96 });
  for (const x of [0, 100, 600, 912, 1300, 1824]) {
    const { bounds, seats: xs, from } = rowLayout(at(x), area, 48);
    assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 1920, `window at ${x}`);
    assert.strictEqual(bounds.y + bounds.height, 1040);
    for (const seat of xs) {
      assert.ok(seat >= 0 && seat + SEAT.width <= bounds.width, `seat at ${x}`);
      const left = bounds.x + seat;
      assert.ok(left + SEAT.width <= x || left >= x + 96, `seat does not cover the pet at ${x}`);
    }
    assert.strictEqual(from < 0 ? 'left' : 'right', x + 48 < 960 ? 'left' : 'right');
  }
});

test('a walk takes between 0.8 and 6 seconds', () => {
  const layout = { seats: [0, 5000, 300], from: 0 };
  assert.deepStrictEqual([0, 1, 2].map((seat) => walkTime(layout, seat)), [800, 6000, 2500]);
});

test('bubbles show only now and then', () => {
  const shown = Array.from({ length: 110 }, (_, s) => bubbleRects(s * 1000, 0).length > 0);
  assert.strictEqual(shown.filter(Boolean).length, 20);
});

test('the tracker lists subagents by agent_id until they stop or expire', () => {
  const tracker = createTracker();
  const event = (hook_event_name, now, agent_id) => tracker.apply({ hook_event_name, session_id: 's', agent_id }, now);
  event('SubagentStart', 1, 'a');
  event('SubagentStart', 2, 'b');
  event('PostToolUse', 3, 'a'); // still the same helper
  event('PostToolUse', 4, 'unknown'); // never announced: no helper
  event('UserPromptSubmit', 5); // background subagents stay
  event('Stop', 6);
  assert.deepStrictEqual(tracker.helpers(7), ['a', 'b']);
  event('SubagentStop', 8, 'a');
  assert.deepStrictEqual(tracker.helpers(9), ['b']);
  assert.deepStrictEqual(tracker.helpers(WORK_TTL + 10), []);
  event('SubagentStart', 1, 'c');
  tracker.apply({ hook_event_name: 'SessionEnd', session_id: 's' }, 2);
  assert.deepStrictEqual(tracker.helpers(3), []);
});

test('two seated helpers toss a ball now and then', () => {
  const crew = updateCrew([], ['a', 'b'], 0, walk);
  const at = (now, list = crew) => ballAt(list, [0, 48, 96], now);
  assert.strictEqual(at(1000), null); // the second one is still walking
  assert.strictEqual(at(20000, updateCrew([], ['a'], 0, walk)), null);
  assert.strictEqual(at(27000), null); // between two games
  assert.deepStrictEqual(at(20000).players, [0, 1]);
  assert.strictEqual(at(20000).x, 21);
  assert.strictEqual(at(21000).x, 69);
  assert.ok(at(20500).y < at(20000).y);
});
