const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { loadSettings, saveSettings } = require('../src/lib/settings');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pet-test-'));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

const defaults = { x: null, y: null, hideOnFullscreen: true, calm: false };
const file = (name, text) => {
  const full = path.join(dir, name);
  fs.writeFileSync(full, text);
  return full;
};

test('missing, corrupt or odd files give defaults', () => {
  assert.deepStrictEqual(loadSettings(path.join(dir, 'none.json')), defaults);
  for (const text of ['', '{"x": 1', 'null', '42', '[]']) {
    assert.deepStrictEqual(loadSettings(file('bad.json', text)), defaults, text);
  }
});

test('wrong types are replaced field by field', () => {
  const full = file('mixed.json', '{"x": "10", "y": 20, "hideOnFullscreen": "no"}');
  assert.deepStrictEqual(loadSettings(full), { x: null, y: 20, hideOnFullscreen: true, calm: false });
});

test('saved settings load back', () => {
  const full = path.join(dir, 'ok.json');
  const settings = { x: -5, y: 7, hideOnFullscreen: false, calm: true };
  saveSettings(full, settings);
  assert.deepStrictEqual(loadSettings(full), settings);
});
