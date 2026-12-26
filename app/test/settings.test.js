const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { cleanName, loadSettings, saveSettings } = require('../src/lib/settings');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pet-test-'));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

const extra = { color: 'purple', name: '', projects: [], browserMedia: 'video', sound: true, faceit: true, reactions: true, faceitProcesses: ['FACEIT.exe'], character: 'normal', tourSeen: false, flower: { stage: 0, day: '' }, birthday: '',
  family: { seen: '', days: 0, ill: '', friday: '', trip: false },
  memory: { xp: 0, level: 1, mood: 40, moodAt: 0, day: '', tasks: 0, passed: 0, failed: 0, summed: '', projects: {} }, outfit: { head: '', eyes: '', neck: '' }, weather: false, city: '', cloud: false, cloudChannel: '',
  compact: true, workPrograms: require('../src/lib/compact').WORK_DEFAULTS, spots: {}, clicks: {},
  versionCheck: true, versionFound: { at: 0, from: '', latest: '', news: [], delivered: false, arrived: null, hand: true }, dnd: 0, themes: true };
const defaults = { x: null, y: null, hideOnFullscreen: true, calm: false, ...extra };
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
  assert.deepStrictEqual(loadSettings(full), { x: null, y: 20, hideOnFullscreen: true, calm: false, ...extra });
});

test('saved settings load back', () => {
  const full = path.join(dir, 'ok.json');
  const settings = {
    x: -5, y: 7, hideOnFullscreen: false, calm: true,
    color: 'teal', name: 'Боря', projects: [{ id: 'app', name: 'Мій', color: 'red', picked: true, symbol: 'moon' }], browserMedia: 'video', sound: false, faceit: false, reactions: false, faceitProcesses: ['Other.exe'],
    flower: { stage: 2, day: '2026-5-3' }, birthday: '01.01',
    family: { seen: '2026-05-03', days: 9, ill: '2026-06-01', friday: '2026-05-01', trip: true },
    memory: { xp: 6, level: 2, mood: 55, moodAt: 9, day: '2026-05-03', tasks: 1, passed: 2, failed: 3, summed: '2026-05-02', projects: { app: 1 } },
    character: 'sleepy', tourSeen: true, outfit: { head: 'bow', eyes: '', neck: 'scarf' }, weather: true, city: 'Київ', cloud: true, cloudChannel: `zhuchok-${'0a'.repeat(20)}`,
    compact: false, workPrograms: { ...require('../src/lib/compact').WORK_DEFAULTS, telegram: true, vscode: false }, spots: { code: { x: 10, y: 20 } }, clicks: { code: false, '*desktop': true },
    versionCheck: false, versionFound: { at: 5, from: 'abc1234', latest: 'b'.repeat(40), news: ['Нова шапка'], delivered: true, arrived: null, hand: true }, dnd: -1, themes: false,
  };
  saveSettings(full, settings);
  assert.deepStrictEqual(loadSettings(full), settings);
});

test('damaged project entries are dropped or cleaned', () => {
  const full = file('projects.json', JSON.stringify({ projects: [
    null, { id: 'a', color: 'nope' }, { id: '', color: 'red' }, { id: 'b', color: 'red', name: 'x'.repeat(40), picked: 'yes', more: 1 },
    { id: 'c', color: 'red', symbol: '__proto__' },
  ] }));
  assert.deepStrictEqual(loadSettings(full).projects, [
    { id: 'b', name: 'x'.repeat(30), color: 'red', picked: false, symbol: 'star' }, // saved before symbols
    { id: 'c', name: '', color: 'red', picked: false, symbol: 'star' },
  ]);
});

test('a project added by hand stays added and is not cut off by newer ones', () => {
  const of = (id, more) => ({ id, name: '', color: 'red', picked: false, symbol: 'star', ...more });
  const projects = [of('Garden', { added: true }), ...Array.from({ length: 30 }, (_, i) => of(`p${i}`))];
  const loaded = loadSettings(file('added.json', JSON.stringify({ projects }))).projects;
  assert.deepStrictEqual(loaded, [projects[0], ...projects.slice(2)]);
});

test('a birthday is read back as day and month, and a wrong one is none', () => {
  assert.strictEqual(loadSettings(file('b.json', '{"birthday": "1.1"}')).birthday, '01.01');
  for (const text of ['{"birthday": "31.02"}', '{"birthday": 101}', '{"birthday": "01.01.1990"}']) {
    assert.strictEqual(loadSettings(file('b.json', text)).birthday, '', text);
  }
});

test('a thing not yet unlocked is not worn, and odd memory or weather values are dropped', () => {
  const full = file('wear.json', '{"wear": "crown", "weather": "yes", "city": 5, "memory": {"xp": -3, "mood": "high", "day": "today"}}');
  assert.deepStrictEqual(loadSettings(full), defaults);
  assert.deepStrictEqual(loadSettings(file('wear.json', '{"wear": "bow", "memory": {"xp": 5}}')).outfit, { head: 'bow', eyes: '', neck: '' });
});

test('a name is one short clean line', () => {
  assert.strictEqual(cleanName('  Жук\n\u202Eрог  '), 'Жукрог');
  assert.strictEqual(cleanName('а'.repeat(40)), 'а'.repeat(12));
  assert.strictEqual(cleanName(7), '');
});

test('unknown colours and odd process names fall back to the defaults', () => {
  const full = file('odd.json', '{"color": "__proto__", "faceitProcesses": ["a.exe & calc"]}');
  assert.deepStrictEqual(loadSettings(full), defaults);
});
