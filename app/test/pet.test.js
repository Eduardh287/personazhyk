const test = require('node:test');
const assert = require('node:assert');
const { hitTest, petRects } = require('../src/pet');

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
