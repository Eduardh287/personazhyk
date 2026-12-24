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
    assert.strictEqual(grid.y + grid.h, 14, scene);
    for (let tick = 0; tick < 48; tick++) {
      for (const [turn, dy] of [[0, 0], [1, -0.5], [2, -0.5]]) {
        for (const [x, y, w, h, color] of petRects({ scene, tick, turn, dy, blink: tick % 2 === 0 })) {
          assert.ok(x >= grid.x && y >= grid.y && x + w <= grid.x + grid.w && y + h <= grid.y + grid.h,
            `${scene} tick ${tick}: ${[x, y, w, h]}`);
          assert.match(color, /^#[0-9A-F]{6}$/i);
        }
      }
    }
  }
});
