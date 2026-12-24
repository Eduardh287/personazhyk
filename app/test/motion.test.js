const test = require('node:test');
const assert = require('node:assert');
const m = require('../src/lib/motion');

const size = { width: 54, height: 51 };
const areas = [{ x: 0, y: 0, width: 1536, height: 816 }, { x: -1366, y: 149, width: 1366, height: 720 }];
const floor = (i) => m.floorOf(areas[i], size);

test('a run moves evenly and faces where it goes', () => {
  const plan = [m.move({ x: 500, y: 100 }, { x: 400, y: 100 }, 0.1)];
  assert.strictEqual(plan[0].ms, 1000);
  assert.strictEqual(plan[0].flip, true); // to the left
  assert.strictEqual(m.at(plan, 500).x, 450);
  assert.strictEqual(m.at(plan, 1000).done, true);
  assert.strictEqual(m.at(plan, 5000).x, 400);
});

test('a jump rises above both ends and lands exactly', () => {
  const plan = [m.jump({ x: 0, y: 700 }, { x: 100, y: 400 })];
  assert.ok(m.at(plan, plan[0].ms / 2).y < 550);
  assert.deepStrictEqual([m.at(plan, plan[0].ms).x, m.at(plan, plan[0].ms).y], [100, 400]);
});

test('a fall speeds up and ends on the floor', () => {
  const leg = m.fall({ x: 10, y: 300 }, 765);
  assert.ok(m.at([leg], leg.ms / 2).y < (300 + 765) / 2);
  assert.strictEqual(m.at([leg], leg.ms).y, 765);
});

test('the way to the other screen goes along the floor and jumps over the border', () => {
  const from = { x: 1400, y: floor(0) };
  const to = { x: -1300, y: floor(1) };
  const plan = m.route(from, to, { areas, size });
  assert.deepStrictEqual(plan.map((l) => l.scene), ['run', 'jump', 'run']);
  assert.deepStrictEqual(plan.at(-1).to, to);
  assert.strictEqual(plan[0].to.x, 0); // stops at the border
  assert.strictEqual(plan[1].to.x, -54);
  plan.slice(1).forEach((leg, i) => assert.deepStrictEqual(leg.from, plan[i].to));
});

test('from a high home the pet hops down first and up at the end', () => {
  const plan = m.route({ x: 100, y: 200 }, { x: 900, y: 300 }, { areas, size });
  assert.deepStrictEqual(plan.map((l) => l.scene), ['jump', 'run', 'jump']);
  assert.strictEqual(plan[0].to.y, floor(0));
});

test('no way to go gives no legs', () => {
  assert.deepStrictEqual(m.route({ x: 5, y: 5 }, { x: 5, y: 5 }, { areas, size }), []);
});

test('hurry shortens a long plan only', () => {
  const plan = [m.move({ x: 0, y: 0 }, { x: 1000, y: 0 }, 0.1)];
  assert.strictEqual(m.duration(m.hurry(plan, 1000)), 1000);
  assert.strictEqual(m.hurry(plan, 20000), plan);
});
