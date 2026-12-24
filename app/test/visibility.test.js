const test = require('node:test');
const assert = require('node:assert');
const { shouldShow } = require('../src/lib/visibility');

test('visibility decision for every combination', () => {
  for (const manualHidden of [false, true]) {
    for (const hideOnFullscreen of [false, true]) {
      for (const fullscreen of [false, true]) {
        const expected = !manualHidden && !(hideOnFullscreen && fullscreen);
        assert.strictEqual(shouldShow({ manualHidden, hideOnFullscreen, fullscreen }), expected);
      }
    }
  }
});

test('leaving fullscreen does not undo a manual hide', () => {
  assert.strictEqual(shouldShow({ manualHidden: true, hideOnFullscreen: true, fullscreen: false }), false);
});
