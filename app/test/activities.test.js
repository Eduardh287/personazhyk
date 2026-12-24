const test = require('node:test');
const assert = require('node:assert');
const a = require('../src/lib/activities');
const { floorOf } = require('../src/lib/motion');

const size = { width: 54, height: 51 };
const areas = [{ x: 0, y: 0, width: 1536, height: 816 }, { x: -1366, y: 149, width: 1366, height: 720 }];
const ledge = { id: 7, screen: 0, y: 300, x1: 200, x2: 900 };
// A repeatable stand-in for Math.random.
const seeded = (seed) => () => ((seed = (seed * 48271) % 2147483647) / 2147483647);

test('calm mode never picks anything that moves', () => {
  const rng = seeded(1);
  for (let i = 0; i < 200; i++) assert.ok(!a.ACTIVITIES[a.pick(rng, { calm: true, hasLedge: true })].moving);
});

test('no window jumping without a window', () => {
  const rng = seeded(2);
  for (let i = 0; i < 200; i++) assert.notStrictEqual(a.pick(rng, { calm: false, hasLedge: false }), 'window');
});

test('every activity starts and ends at home, joined up and inside the screens', () => {
  const rng = seeded(3);
  for (const home of [{ x: 1442, y: floorOf(areas[0], size) }, { x: 300, y: 200 }, { x: -700, y: 500 }]) {
    for (const name of [...Object.keys(a.ACTIVITIES), 'dance']) {
      for (let i = 0; i < 20; i++) {
        const { legs } = a.plan(name, { home, areas, size, rng, ledges: home.x > 0 ? [ledge] : [] });
        if (legs.length === 0) continue; // no window on that screen
        assert.deepStrictEqual(legs[0].from, home, name);
        assert.deepStrictEqual(legs.at(-1).to, home, name);
        legs.slice(1).forEach((leg, n) => assert.deepStrictEqual(leg.from, legs[n].to, name));
        for (const { to } of legs) {
          assert.ok(areas.some((r) => to.x >= r.x && to.x + size.width <= r.x + r.width && to.y >= r.y && to.y + size.height <= r.y + r.height),
            `${name}: ${to.x},${to.y}`);
        }
      }
    }
  }
});

test('walking the dog uses the walk scene on the floor', () => {
  const from = { x: 700, y: floorOf(areas[0], size) };
  const { legs } = a.stroll({ from, areas, size, rng: seeded(4) });
  assert.ok(legs.every((l) => l.scene === 'walk' && l.to.y === from.y));
});
