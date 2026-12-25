const test = require('node:test');
const assert = require('node:assert');
const { CELL, GRID, GRIDS, cellScale, hitTest, petRects } = require('../src/pet');

test('only painted cells catch the mouse', () => {
  assert.ok(hitTest(9, 6)); // body
  assert.ok(hitTest(0.5, 6.5)); // claw
  assert.ok(!hitTest(0.5, 0)); // empty corner
  assert.ok(!hitTest(8.5, 12)); // between the legs
});

test('legs stay on the ground while the body bobs', () => {
  for (const dy of [0, -0.5]) {
    const legs = petRects({ dy }).slice(0, 4);
    assert.ok(legs.every(([, y, , h]) => y + h === 14 && y === 11 + dy));
  }
});

test('the canvas fits the window at every display scaling', () => {
  for (const dpr of [1, 1.25, 1.5, 1.75, 2]) {
    const scale = cellScale(dpr);
    assert.ok(Number.isInteger(scale) && scale >= 1);
    assert.ok(GRID.w * scale / dpr <= GRID.w * CELL, `width at ${dpr}`);
    assert.ok(GRID.h * scale / dpr <= GRID.h * CELL, `height at ${dpr}`);
  }
});

test('every scene stays inside its grid, centred on the pet and standing on the same ground', () => {
  for (const [scene, grid] of Object.entries(GRIDS)) {
    assert.strictEqual(grid.x + grid.w / 2, 9, scene);
    assert.strictEqual(grid.y + grid.h, 14 + (grid.below ?? 0), scene);
    for (let tick = 0; tick < 48; tick++) {
      for (const [turn, dy, flip] of [[0, 0, false], [1, -0.5, true], [2, -0.5, false], [2, 0, true]]) {
        const rects = petRects({ scene, tick, turn, dy, flip, blink: tick % 2 === 0, festive: tick % 3 !== 0, scarf: tick % 5 !== 0 });
        assert.ok(rects.length > 0, scene);
        for (const [x, y, w, h, color] of rects) {
          assert.ok(x >= grid.x && y >= grid.y && x + w <= grid.x + grid.w && y + h <= grid.y + grid.h,
            `${scene} tick ${tick}: ${[x, y, w, h]}`);
          assert.match(color, /^#[0-9A-F]{6}$/i);
        }
      }
    }
  }
});

test('flip mirrors the picture around the middle, for the hit test too', () => {
  const frame = { scene: 'walk', tick: 0 };
  assert.ok(hitTest(19.5, 11, frame)); // the dog walks ahead
  assert.ok(!hitTest(-1.5, 11, frame));
  assert.ok(hitTest(-1.5, 11, { ...frame, flip: true }));
});

test('decorations, rain and reaching paws never catch the mouse', () => {
  assert.ok(petRects({ festive: true }).length > petRects().length);
  assert.ok(!hitTest(11, -1.2, { scene: 'stand', festive: true })); // the pompom
  assert.ok(!hitTest(-2.3, -6, { scene: 'umbrella', tick: 0 })); // a falling drop
  assert.ok(hitTest(2, -3, { scene: 'umbrella' })); // the umbrella itself does
  assert.ok(!hitTest(19.5, 2, { scene: 'catch', tick: 1 })); // the reaching paw
  assert.ok(hitTest(9, 6, { scene: 'catch' }));
});

test('a colour repaints the bug and nothing but the bug', () => {
  const { PALETTES } = require('../src/pet');
  const purple = Object.values(PALETTES.purple);
  for (const color of ['teal', 'blue', 'pink']) {
    for (const scene of ['stand', 'work', 'film', 'sleep']) {
      const before = petRects({ scene });
      petRects({ scene, color }).forEach(([, , , , c], i) => {
        const was = before[i][4];
        assert.strictEqual(c, purple.includes(was) ? Object.values(PALETTES[color])[purple.indexOf(was)] : was);
      });
    }
  }
  assert.deepStrictEqual(petRects({ color: 'nonsense' }), petRects());
});

const DAY_SCENES = ['exercise', 'teeth', 'lunch', 'cooking', 'dinner', 'flower', 'fish', 'paint', 'puzzle', 'plane', 'meditate', 'telescope'];

test('each activity has its own picture, and the flower grows inside it', () => {
  const pictures = DAY_SCENES.map((scene) => {
    assert.ok(GRIDS[scene], scene);
    return JSON.stringify(petRects({ scene }));
  });
  assert.strictEqual(new Set(pictures).size, DAY_SCENES.length);
  const grid = GRIDS.flower;
  const stages = [0, 1, 2, 3, 4, 5].map((growth) => {
    for (let tick = 0; tick < 48; tick++) {
      for (const [x, y, w, h] of petRects({ scene: 'flower', growth, tick })) {
        assert.ok(x >= grid.x && y >= grid.y && x + w <= grid.x + grid.w && y + h <= 14, `${growth}: ${[x, y, w, h]}`);
      }
    }
    return JSON.stringify(petRects({ scene: 'flower', growth }));
  });
  assert.strictEqual(new Set(stages).size, 6);
});

test('the scarf goes on the pet, and the family stays as it is', () => {
  const { PALETTES } = require('../src/pet');
  assert.ok(petRects({ scarf: true }).length > petRects().length);
  for (const scene of ['feast', 'birthday', 'feastwork', 'photo']) {
    const count = (scarf) => petRects({ scene, scarf, tick: 30 }).length;
    assert.strictEqual(count(true) - count(false), petRects({ scarf: true }).length - petRects().length, scene);
  }
  // Four relatives of four colours, none of them one that can be picked for the pet in «Вигляд».
  const colors = new Set(petRects({ scene: 'feast', color: 'blue' }).map((r) => r[4]));
  for (const name of ['orange', 'red', 'green', 'yellow', 'blue']) assert.ok(colors.has(PALETTES[name].body), name);
  assert.ok(!colors.has(PALETTES.purple.body));
});

test('back at the laptop after a question, the pet does not walk there again', () => {
  const picture = (seated, tick) => JSON.stringify(petRects({ scene: 'feastwork', seated, tick }));
  assert.notStrictEqual(picture(true, 0), picture(false, 0));
  assert.strictEqual(picture(true, 30), picture(false, 30));
});

test('the heart over the family photo never catches the mouse', () => {
  const count = (solid) => petRects({ scene: 'photo', tick: 12, solid }).length;
  assert.strictEqual(count(false) - count(true), 5);
});

test('the present is opened before the scarf is worn', () => {
  const scarves = (tick) => petRects({ scene: 'gift', tick }).filter(([, y, w, , c]) => c === '#E24B4A' && w === 14 && y > 7).length;
  assert.strictEqual(scarves(0), 0);
  assert.strictEqual(scarves(30), 1);
});

test('fireworks and sparkles never catch the mouse', () => {
  const solid = (scene, tick) => petRects({ scene, tick, solid: true }).length;
  assert.ok(solid('fireworks', 9) < petRects({ scene: 'fireworks', tick: 9 }).length);
  assert.ok(solid('gift', 30) < petRects({ scene: 'gift', tick: 30 }).length);
});

test('water, smoke, stars and a flying plane never catch the mouse', () => {
  assert.ok(!hitTest(20, 13, { scene: 'fish' }));
  assert.ok(!hitTest(-5.5, -7, { scene: 'telescope' })); // the moon
  assert.ok(!hitTest(30, 3, { scene: 'plane', tick: 20 }));
  for (const scene of DAY_SCENES) assert.ok(hitTest(9, scene === 'meditate' ? 3 : 4, { scene }), scene);
});
