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

test('every reaction has its own picture, and the bug in it catches the mouse', () => {
  const scenes = ['coding', 'call', 'writing', 'design', 'telegram', 'lowbattery', 'charging', 'breather'];
  assert.strictEqual(new Set(scenes.map((scene) => JSON.stringify(petRects({ scene })))).size, scenes.length);
  for (const scene of scenes) {
    for (let tick = 0; tick < 24; tick++) assert.ok(hitTest(9, 2, { scene, tick }), `${scene} ${tick}`);
  }
  assert.ok(!hitTest(8, -8, { scene: 'lowbattery' })); // the battery over its head
});

test('the lines of code in the editor scene are indented differently', () => {
  const starts = petRects({ scene: 'coding' }).filter(([, , , h]) => h === 0.7).map(([x]) => x);
  assert.strictEqual(new Set(starts).size, 3);
});

test('hearts, stars and crumbs of the mouse scenes never catch the mouse, the bug does', () => {
  for (const scene of ['happy', 'poke', 'giggle', 'eat', 'full', 'fly', 'dizzy', 'dart', 'caught']) {
    for (let tick = 0; tick < 24; tick++) assert.ok(hitTest(9, scene === 'giggle' ? 2.5 : 6, { scene, tick }), `${scene} ${tick}`);
  }
  for (const [scene, tick] of [['happy', 2], ['poke', 0], ['giggle', 1], ['dizzy', 0], ['dart', 0], ['caught', 1]]) {
    assert.ok(petRects({ scene, tick, solid: true }).length < petRects({ scene, tick }).length, scene);
  }
});

test('the room gets one thing at a time, all inside its grid', () => {
  const { THINGS } = require('../src/pet');
  const grid = GRIDS.room;
  const count = (things) => petRects({ scene: 'room', things }).length;
  for (let things = 1; things <= THINGS; things++) {
    assert.ok(count(things) > count(things - 1), String(things));
    for (const [x, y, w, h] of petRects({ scene: 'room', things })) {
      assert.ok(x >= grid.x && y >= grid.y && x + w <= grid.x + grid.w && y + h <= 14, `${things}: ${[x, y, w, h]}`);
    }
  }
});

test('granny and the puppy come to a pet that goes on working at its desk', () => {
  const work = (tick) => petRects({ scene: 'work', tick }).map(String);
  for (const scene of ['pies', 'slippers']) {
    assert.deepStrictEqual(GRIDS[scene], GRIDS.work, scene);
    for (const tick of [0, 3, 12, 30]) {
      const shown = petRects({ scene, tick }).map(String);
      assert.ok(work(tick).every((rect) => shown.includes(rect)), `${scene} ${tick}`);
    }
  }
});

test('every thing stays on the pet inside every grid, and never catches the mouse', () => {
  const { ITEMS } = require('../src/lib/memory');
  for (const { id, slot } of ITEMS) {
    const outfit = { [slot]: id };
    assert.ok(petRects({ outfit }).length > petRects().length, id);
    for (const [scene, grid] of Object.entries(GRIDS)) {
      for (let tick = 0; tick < 24; tick += 1) {
        for (const [x, y, w, h] of petRects({ scene, tick, outfit, flip: tick % 2 === 0 })) {
          assert.ok(x >= grid.x && y >= grid.y && x + w <= grid.x + grid.w && y + h <= grid.y + grid.h, `${id} ${scene} ${tick}`);
        }
      }
    }
  }
  assert.deepStrictEqual(petRects({ outfit: { head: 'nonsense', neck: 'constructor' } }), petRects());
  assert.ok(!hitTest(8.8, -1.7, { outfit: { head: 'crown' } }));
  // the santa hat takes the head, and the family wears nothing of the pet's
  const cap = { head: 'cap' };
  assert.deepStrictEqual(petRects({ outfit: cap, festive: true }), petRects({ festive: true }));
  const added = (scene) => petRects({ scene, outfit: cap }).length - petRects({ scene }).length;
  assert.strictEqual(added('feast'), added('stand'));
});

test('the box of an update is a target of its own beside the pet, in any scene', () => {
  const { boxHit, gridOf } = require('../src/pet');
  for (const scene of Object.keys(GRIDS)) {
    const frame = { scene, box: true };
    const grid = gridOf(frame);
    assert.strictEqual(grid.x + grid.w / 2, 9, scene);
    const x = grid.x + 3;
    assert.ok(boxHit(x, 11, frame) && hitTest(x, 11, frame), scene);
    assert.ok(!boxHit(x, 11, { scene }), scene);
    assert.ok(!boxHit(9, 6, frame), scene); // the pet itself stays the pet
    for (const [rx, ry, w, h] of petRects(frame)) {
      assert.ok(rx >= grid.x && ry >= grid.y && rx + w <= grid.x + grid.w && ry + h <= grid.y + grid.h, scene);
    }
  }
});

test('hiding behind the blanket, nothing worn shows under the sofa', () => {
  const dress = [{ scarf: true }, { outfit: { neck: 'scarf' } }, { costume: 'warlord' }, { outfit: { neck: 'bowtie' }, festive: true }];
  for (const worn of dress) {
    for (let t = 0; t < 32; t += 0.5) {
      const under = petRects({ scene: 'hide', tick: Math.floor(t), t, ...worn }).filter(([, y, , h]) => y + h > 13.001);
      // Only the two feet of the sofa stand on the floor.
      assert.deepStrictEqual(under.map(([x, y]) => [x, y]), [[-1, 13], [17, 13]], `${JSON.stringify(worn)} at ${t}`);
    }
  }
});

test('the box of an update has its own room: it covers nothing of any scene', () => {
  const { gridOf } = require('../src/pet');
  const { WIDE_SCENES } = require('../src/lib/holidays');
  // Never shown while these play: they have the box in the picture itself.
  const scenes = Object.keys(GRIDS).filter((scene) => !['parcel', 'herald', 'unbox', 'alert'].includes(scene)); // nor over the «?»
  assert.ok([...WIDE_SCENES].every((scene) => scenes.includes(scene)));
  const crossed = new Set();
  for (const scene of scenes) {
    for (const flip of [false, true]) {
      for (let t = 0; t < 60; t += 0.5) {
        const frame = { scene, flip, t, tick: Math.floor(t), turn: 2, cheer: true, festive: true, scarf: true, things: 9, growth: 3 };
        const bare = petRects(frame);
        const boxed = petRects({ ...frame, box: true });
        const box = boxed.slice(bare.length);
        assert.ok(box.length > 0);
        if (bare.some(([x, y, w, h]) => box.some(([bx, by, bw, bh]) => x < bx + bw && bx < x + w && y < by + bh && by < y + h))) crossed.add(scene);
      }
    }
    const grid = gridOf({ scene, box: true });
    assert.strictEqual(grid.x + grid.w / 2, GRIDS[scene].x + GRIDS[scene].w / 2, `${scene}: the pet stays put`);
  }
  assert.deepStrictEqual([...crossed], []);
});
