const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { STAGES, NEW_FLOWER, water } = require('../src/lib/flower');
const { loadSettings, saveSettings } = require('../src/lib/settings');

test('the flower grows once a day and stops in bloom', () => {
  const day = (d, h = 12) => new Date(2026, 4, d, h);
  let flower = water(NEW_FLOWER, day(1));
  assert.strictEqual(flower.stage, 1);
  assert.strictEqual(water(flower, day(1, 18)), flower);
  for (let d = 2; d < 20; d++) flower = water(flower, day(d));
  assert.strictEqual(flower.stage, STAGES - 1);
});

test('growth is kept in the settings and damage falls back', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pet-flower-'));
  const file = path.join(dir, 'settings.json');
  try {
    assert.deepStrictEqual(loadSettings(file).flower, { stage: 0, day: '' });
    saveSettings(file, { ...loadSettings(file), flower: { stage: 3, day: '2026-5-3' } });
    assert.deepStrictEqual(loadSettings(file).flower, { stage: 3, day: '2026-5-3' });
    for (const [bad, stage] of [['x', 0], [{ stage: 99 }, STAGES - 1], [{ stage: 1.5 }, 0], [null, 0]]) {
      fs.writeFileSync(file, JSON.stringify({ flower: bad }));
      assert.strictEqual(loadSettings(file).flower.stage, stage);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
