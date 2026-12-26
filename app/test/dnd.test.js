const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { HOUR, dndValue, dndKind } = require('../src/lib/dnd');
const { loadSettings } = require('../src/lib/settings');
const { shouldShow } = require('../src/lib/visibility');
const { gridOf, petRects, hitTest } = require('../src/pet');

test('for an hour, until switched off, or off', () => {
  assert.strictEqual(dndKind(dndValue('hour', 1000), 1000), 'hour');
  assert.strictEqual(dndKind(dndValue('hour', 1000), 1000 + HOUR), 'off');
  assert.strictEqual(dndKind(dndValue('hour', 10 * HOUR), 0), 'off'); // the clock was set back
  assert.strictEqual(dndKind(dndValue('on', 0), 1e15), 'on');
  assert.strictEqual(dndKind(dndValue('off', 0), 0), 'off');
});

test('it survives a restart; odd values are off', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pet-dnd-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const load = (dnd) => {
    fs.writeFileSync(path.join(dir, 's.json'), JSON.stringify({ dnd }));
    return loadSettings(path.join(dir, 's.json')).dnd;
  };
  assert.deepStrictEqual([load(-1), load(5000), load(-7), load('on'), load(undefined)], [-1, 5000, 0, 0, 0]);
});

test('the pet is hidden unless a question waits, and then only the «?» is painted', () => {
  assert.strictEqual(shouldShow({ quiet: true }), false);
  assert.strictEqual(shouldShow({ quiet: false }), true);
  const frame = { scene: 'alert', mark: { ask: { color: 'teal', count: 2 } } };
  const grid = gridOf(frame);
  for (const [x, y, w, h] of petRects(frame)) {
    assert.ok(x >= grid.x && y >= grid.y && x + w <= grid.x + grid.w && y + h <= grid.y + grid.h);
    assert.ok(y + h <= 4, 'nothing but the bubble');
  }
  assert.ok(hitTest(14.5, -5, frame));
  assert.ok(!hitTest(9, 6, frame)); // no bug under it
});
