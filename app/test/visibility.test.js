const test = require('node:test');
const assert = require('node:assert');
const { shouldShow } = require('../src/lib/visibility');

test('visibility decision for every combination', () => {
  for (const manualHidden of [false, true]) {
    for (const blocked of [false, true]) {
      assert.strictEqual(shouldShow({ manualHidden, blocked }), !manualHidden && !blocked);
    }
  }
});

test('leaving fullscreen does not undo a manual hide', () => {
  assert.strictEqual(shouldShow({ manualHidden: true, blocked: false }), false);
});

test('FACEIT hides the pet whatever else is true', () => {
  assert.strictEqual(shouldShow({ manualHidden: false, blocked: false, faceit: true }), false);
});
