const test = require('node:test');
const assert = require('node:assert');
const { CELL, GRID, cellScale, hitTest, petRects } = require('../src/pet');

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
