const test = require('node:test');
const assert = require('node:assert');
const { clampPosition } = require('../src/lib/position');

const size = { width: 100, height: 100 };
const main = { x: 0, y: 0, width: 1920, height: 1040 };
const left = { x: -1280, y: 0, width: 1280, height: 720 };

test('keeps a position that is already on screen', () => {
  assert.deepStrictEqual(clampPosition({ x: 300, y: 200 }, size, [main]), { x: 300, y: 200 });
  assert.deepStrictEqual(clampPosition({ x: -500, y: 100 }, size, [main, left]), { x: -500, y: 100 });
});

test('brings the pet back when its monitor is gone', () => {
  assert.deepStrictEqual(clampPosition({ x: -900, y: 300 }, size, [main]), { x: 0, y: 300 });
  assert.deepStrictEqual(clampPosition({ x: 9000, y: 9000 }, size, [main]), { x: 1820, y: 940 });
});

test('moves a partly hidden pet fully into the screen it overlaps most', () => {
  assert.deepStrictEqual(clampPosition({ x: -70, y: 100 }, size, [main, left]), { x: -100, y: 100 });
});

test('uses the bottom-right corner without a saved position', () => {
  assert.deepStrictEqual(clampPosition({ x: null, y: null }, size, [main]), { x: 1780, y: 940 });
  assert.deepStrictEqual(clampPosition(null, size, [main]), { x: 1780, y: 940 });
});
