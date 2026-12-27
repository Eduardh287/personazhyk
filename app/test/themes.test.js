const test = require('node:test');
const assert = require('node:assert');
const { GAME_SCENES, isGameScene } = require('../src/lib/themes');
const { createBrain } = require('../src/lib/brain');
const { floorOf } = require('../src/lib/motion');
const { WIDE_SCENES } = require('../src/lib/holidays');
const { GRIDS, petRects, hitTest } = require('../src/pet');
const { isAnimation } = require('../src/previews');

const size = { width: 54, height: 51 };
const areas = [{ x: 0, y: 0, width: 1536, height: 816 }, { x: 1536, y: 0, width: 1536, height: 816 }];
const home = { x: 1400, y: floorOf(areas[0], size) };
const base = { claude: 'idle', idle: 'stand', watching: { kind: 'game', screen: 0, since: 0 }, full: [true, false], ledges: [], music: false,
  areas, home, size, calm: false, hideOnFullscreen: true, theme: 'gRacing' };
// The pet once it has arrived.
function at(input, now, brain = createBrain({ rng: () => 0.5 })) {
  brain.tick({ ...input, now: now - 5000 });
  return brain.tick({ ...input, now });
}

test('the themed scene takes the place of the sofa, on one screen and on two, calm or not', () => {
  for (const calm of [false, true]) {
    assert.strictEqual(at({ ...base, calm }, 20000).scene, 'gRacing');
    assert.strictEqual(at({ ...base, calm, areas: [areas[0]], full: [true] }, 20000).scene, 'gRacing');
  }
  assert.strictEqual(at({ ...base, theme: null }, 20000).scene, 'game');
  assert.strictEqual(at({ ...base, watching: { kind: 'video', screen: 0, since: 0 } }, 20000).scene, 'film');
  assert.strictEqual(at({ ...base, compact: true }, 20000).scene, 'gRacing');
});

test('cheering, the break, a question and Claude at work stay during a game', () => {
  const cheering = at(base, 85000);
  assert.deepStrictEqual([cheering.scene, cheering.cheer], ['gRacing', true]);
  assert.strictEqual(at(base, 20000).cheer, false);
  assert.strictEqual(at({ ...base, theme: null }, 85000).scene, 'cheer');
  assert.strictEqual(at(base, 120 * 60 * 1000 + 1000).scene, 'break');
  assert.strictEqual(at({ ...base, claude: 'ask' }, 20000).scene, 'sofaAsk');
  assert.strictEqual(at({ ...base, claude: 'work' }, 20000).scene, 'work');
});

test('every themed scene is wide or desk-sized, stays inside, is previewed and catches the mouse only on the pet', () => {
  for (const scene of Object.values(GAME_SCENES)) {
    const grid = GRIDS[scene];
    assert.ok(isGameScene(scene) && isAnimation(scene), scene);
    assert.strictEqual(WIDE_SCENES.has(scene), grid.w > GRIDS.work.w, scene);
    for (let tick = 0; tick < 480; tick += 1) {
      for (const [x, y, w, h] of petRects({ scene, tick, t: tick + 0.5, cheer: true, dy: -0.5 })) {
        assert.ok(w > 0 && h > 0 && x >= grid.x && y >= grid.y && x + w <= grid.x + grid.w && y + h <= grid.y + grid.h, `${scene} ${tick} ${[x, y, w, h]}`);
      }
    }
    // The props and the others beside it let clicks through.
    // Beyond the pet and what it sits in or holds, at any height and moment.
    for (let px = grid.x; px < grid.x + grid.w; px += 1) {
      if (px >= -6 && px < 23) continue;
      for (let py = grid.y; py < grid.y + grid.h; py += 1) {
        for (const tick of [3, 27, 150]) assert.ok(!hitTest(px + 0.5, py + 0.5, { scene, tick, cheer: true }), `${scene} ${px} ${py}`);
      }
    }
  }
});

test('a game is above a holiday, the costume and the things worn', () => {
  for (const scene of Object.values(GAME_SCENES)) {
    const plain = JSON.stringify(petRects({ scene, tick: 3 }));
    const dressed = petRects({ scene, tick: 3, festive: true, scarf: true, costume: 'warlord', outfit: { head: 'crown', eyes: 'shades', neck: 'scarf' } });
    assert.strictEqual(JSON.stringify(dressed), plain, scene);
  }
});

test('a costume takes the place of the things worn, and a holiday sits over it', () => {
  const rects = (frame) => petRects(frame).map(String);
  const outfit = { head: 'crown', eyes: 'shades', neck: 'scarf' };
  const worn = rects({ costume: 'warlord' });
  assert.deepStrictEqual(rects({ costume: 'warlord', outfit }), worn);
  assert.ok(worn.length > rects({}).length);
  assert.deepStrictEqual(rects({ costume: 'nothing', outfit }), rects({ outfit }));
  // The santa hat takes the head, the present's scarf the neck; the rest of the costume stays.
  for (const holiday of [{ festive: true }, { scarf: true }]) {
    const over = rects({ ...holiday, costume: 'warlord' });
    const bare = rects(holiday);
    assert.ok(bare.every((r) => over.includes(r)) && over.length > bare.length);
    assert.ok(over.length - bare.length < worn.length - rects({}).length);
  }
  // Managers wear none of it.
  assert.deepStrictEqual(rects({ scene: 'manager', costume: 'warlord' }), rects({ scene: 'manager' }));
});

test('the costume stays inside every scene that is not a game', () => {
  for (const [scene, grid] of Object.entries(GRIDS).filter(([name]) => !isGameScene(name))) {
    for (let tick = 0; tick < 24; tick += 1) {
      for (const [x, y, w, h] of petRects({ scene, tick, turn: 2, costume: 'warlord' })) {
        assert.ok(x >= grid.x && y >= grid.y && x + w <= grid.x + grid.w && y + h <= grid.y + grid.h, `${scene} ${[x, y, w, h]}`);
      }
    }
  }
});

test('at the laptop every genre is worn over the pet, from behind, and nothing else is', () => {
  const dressed = { festive: true, scarf: true, costume: 'warlord', outfit: { head: 'crown', eyes: 'shades', neck: 'scarf' } };
  const grid = GRIDS.work;
  for (const scene of ['work', 'energy']) {
    const plain = petRects({ scene, tick: 3 });
    const seen = new Set();
    for (const kit of Object.values(GAME_SCENES)) {
      const worn = petRects({ scene, tick: 3, kit });
      assert.ok(worn.length > plain.length, `${scene} ${kit}`);
      seen.add(JSON.stringify(worn));
      // Not the santa hat, the present's scarf, the film's costume or the things worn.
      assert.deepStrictEqual(petRects({ scene, tick: 3, kit, ...dressed }), worn, `${scene} ${kit}`);
      for (let tick = 0; tick < 28; tick += 1) {
        for (const [x, y, w, h] of petRects({ scene, tick, t: tick + 0.5, kit })) {
          assert.ok(x >= grid.x && y >= grid.y && x + w <= grid.x + grid.w && y + h <= grid.y + grid.h, `${scene} ${kit} ${tick}`);
        }
      }
    }
    assert.strictEqual(seen.size, Object.keys(GAME_SCENES).length - 1); // the colony wears the strategy's
    assert.deepStrictEqual(petRects({ scene, tick: 3, kit: '' }), plain);
  }
});

test('no kit on a question, on managers or on the pet away from its laptop', () => {
  const kit = 'gShooter';
  for (const frame of [{ scene: 'ask', turn: 2 }, { scene: 'letter' }, { scene: 'sofaAsk', turn: 2 }, { scene: 'break' },
    { scene: 'stand' }, { scene: 'manager' }, { scene: 'officeChat' }, { scene: 'gRacing' }]) {
    assert.deepStrictEqual(petRects({ ...frame, kit }), petRects(frame), frame.scene);
  }
});

test('a film costume is worn up to and including its last day', () => {
  const { costumeUntil, costumeAt } = require('../src/lib/themes');
  const last = costumeUntil(new Date(2026, 11, 26));
  assert.strictEqual(last, '2027-01-27');
  assert.notStrictEqual(costumeAt(new Date(2027, 0, 27, 23, 59)), '');
  assert.strictEqual(costumeAt(new Date(2027, 0, 28)), '');
  assert.strictEqual(costumeUntil(new Date(2027, 0, 28)), '');
});
