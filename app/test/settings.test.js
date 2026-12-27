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

const busy = (t, name, times = Infinity, method = 'readFileSync') => {
  const real = fs[method];
  let left = times;
  t.mock.method(fs, method, (from, ...rest) => {
    if (from === name && left-- > 0) throw Object.assign(new Error('EBUSY: resource busy'), { code: 'EBUSY' });
    return real(from, ...rest);
  });
};
const load = (full) => {
  const told = [];
  const settings = loadSettings(full, { tell: (text) => told.push(text) });
  return { settings, told: told.join() };
};
const stored = (name, more = {}) => {
  const full = path.join(dir, name);
  saveSettings(full, { ...defaults, color: 'teal', name: 'Боря', ...more });
  return full;
};
const read = (full) => fs.readFileSync(full, 'utf8');

test('a file with a byte order mark is read', () => {
  const { settings, told } = load(file('bom.json', '\uFEFF{"color": "teal"}'));
  assert.strictEqual(settings.color, 'teal');
  assert.strictEqual(told, '');
});

test('each save leaves a copy, and a failed copy does not fail the save', (t) => {
  const full = stored('copy.json');
  assert.strictEqual(read(`${full}.bak`), read(full));
  if (process.platform !== 'win32') assert.strictEqual(fs.statSync(`${full}.bak`).mode & 0o777, 0o600);
  busy(t, `${full}.bak.tmp`, Infinity, 'openSync');
  const logged = [];
  saveSettings(full, { ...defaults, color: 'pink' }, (line) => logged.push(line));
  assert.strictEqual(loadSettings(full).color, 'pink');
  assert.match(logged.join(), /copy of the settings/);
});

test('a file that is busy for a moment is read again', (t) => {
  const full = stored('moment.json');
  busy(t, full, 2);
  const { settings, told } = load(full);
  assert.strictEqual(settings.color, 'teal');
  assert.strictEqual(told, '');
});

test('a damaged file is put aside and the copy is used', () => {
  const full = stored('hurt.json');
  fs.writeFileSync(full, '{"color": "te');
  const { settings, told } = load(full);
  assert.strictEqual(settings.name, 'Боря');
  assert.match(told, /відновлено з копії.*settings\.json\.damaged/);
  assert.strictEqual(read(`${full}.damaged`), '{"color": "te');
});

test('a damaged file without a copy is put aside and said so', () => {
  const full = file('alone.json', 'junk');
  const { settings, told } = load(full);
  assert.strictEqual(settings.color, 'purple');
  assert.match(told, /копії немає.*settings\.json\.damaged/);
  assert.strictEqual(read(`${full}.damaged`), 'junk');
});

test('a missing file is restored from the copy', () => {
  const full = stored('gone.json');
  fs.rmSync(full);
  const { settings, told } = load(full);
  assert.strictEqual(settings.name, 'Боря');
  assert.match(told, /зник/);
});

test('a file that cannot be read is never saved over, and its data is used once it can', (t) => {
  const full = stored('locked.json', { city: 'Київ' });
  const before = read(full);
  fs.rmSync(`${full}.bak`);
  busy(t, full);
  const { settings, told } = load(full);
  assert.match(told, /не читається.*типові/);
  settings.color = 'pink'; // changed by the user meanwhile
  assert.throws(() => saveSettings(full, settings), /not saving over/);
  t.mock.restoreAll();
  assert.strictEqual(read(full), before);
  const late = saveSettings(full, settings);
  assert.deepStrictEqual([late.name, late.city, late.color], ['Боря', 'Київ', 'pink']);
  assert.deepStrictEqual(loadSettings(full), late);
  assert.strictEqual(saveSettings(full, late), undefined);
});

for (const [what, hurt] of [['damaged', (full) => fs.writeFileSync(full, '{"na')], ['missing', (full) => fs.rmSync(full)]]) {
  test(`a locked copy of a ${what} file is not overwritten by defaults`, (t) => {
    const full = stored(`locked-copy-${what}.json`);
    const copy = read(`${full}.bak`);
    hurt(full);
    busy(t, `${full}.bak`);
    const { settings } = load(full);
    assert.throws(() => saveSettings(full, settings), /not saving over/);
    t.mock.restoreAll();
    assert.strictEqual(read(`${full}.bak`), copy);
    assert.strictEqual(saveSettings(full, settings).name, 'Боря');
  });
}

test('a locked copy is waited for also when the file is healthy but older', (t) => {
  const full = stored('older-locked.json', { city: 'Київ' });
  fs.writeFileSync(full, '{"color": "blue"}');
  busy(t, `${full}.bak`);
  const { settings } = load(full);
  assert.throws(() => saveSettings(full, settings), /not saving over/);
  t.mock.restoreAll();
  const late = saveSettings(full, settings);
  assert.deepStrictEqual([late.city, late.color], ['Київ', 'blue']);
});

test('what the app gathered without the file does not replace what it had gathered', (t) => {
  const project = (id, more) => ({ id, name: '', color: 'red', picked: false, symbol: 'star', ...more });
  const full = stored('grown.json', {
    memory: { ...extra.memory, xp: 500, level: 4 }, projects: [project('a', { name: 'Мій' })],
    spots: { code: { x: 1, y: 1 } }, cloudChannel: `zhuchok-${'0a'.repeat(20)}`,
  });
  busy(t, full);
  fs.rmSync(`${full}.bak`);
  const { settings } = load(full);
  Object.assign(settings, {
    memory: { ...settings.memory, mood: 90 }, projects: [project('a'), project('b')],
    spots: { idea: { x: 2, y: 2 } }, cloudChannel: `zhuchok-${'0b'.repeat(20)}`,
  });
  t.mock.restoreAll();
  const late = saveSettings(full, settings);
  assert.strictEqual(late.memory.xp, 500);
  assert.deepStrictEqual(late.projects.map((p) => [p.id, p.name]), [['a', 'Мій'], ['b', '']]);
  assert.deepStrictEqual(Object.keys(late.spots), ['code', 'idea']);
  assert.strictEqual(late.cloudChannel, `zhuchok-${'0a'.repeat(20)}`);
});

test('a file that goes away while locked has nothing left to protect', (t) => {
  const full = stored('leaves.json');
  fs.rmSync(`${full}.bak`);
  busy(t, full);
  const { settings } = load(full);
  t.mock.restoreAll();
  fs.rmSync(full);
  saveSettings(full, settings);
  assert.strictEqual(loadSettings(full).color, 'purple');
});

test('a damaged file that cannot be put aside is not saved over until it is', (t) => {
  const full = file('stuck.json', 'junk');
  busy(t, full, Infinity, 'copyFileSync');
  const { settings, told } = load(full);
  assert.match(told, /лише після того/);
  assert.throws(() => saveSettings(full, settings), /not saving over/);
  t.mock.restoreAll();
  saveSettings(full, settings);
  assert.strictEqual(read(`${full}.damaged`), 'junk');
});

test('both damaged files are kept, and an empty one does not replace what was put aside', () => {
  const full = file('both.json', 'first');
  fs.writeFileSync(`${full}.bak`, 'second');
  const { told } = load(full);
  assert.match(told, /копія теж/);
  assert.deepStrictEqual([read(`${full}.damaged`), read(`${full}.bak.damaged`)], ['first', 'second']);
  fs.writeFileSync(full, '');
  fs.writeFileSync(`${full}.bak`, '');
  load(full);
  assert.deepStrictEqual([read(`${full}.damaged`), read(`${full}.bak.damaged`)], ['first', 'second']);
});

test('keys an older version does not write come back from the copy', () => {
  const full = stored('back.json', { city: 'Київ', outfit: { head: 'bow', eyes: '', neck: '' } });
  fs.writeFileSync(full, '{"color": "blue"}'); // what an older version wrote
  const { settings, told } = load(full);
  assert.strictEqual(settings.color, 'blue');
  assert.strictEqual(settings.city, 'Київ');
  assert.strictEqual(told, '');
});

test('what was worn in an older version beats the copy', () => {
  const full = stored('worn.json', { memory: { ...extra.memory, xp: 1000, level: 5 }, outfit: { head: 'bow', eyes: '', neck: '' } });
  fs.writeFileSync(full, JSON.stringify({ wear: 'scarf' }));
  const { settings } = load(full);
  assert.deepStrictEqual(settings.outfit, { head: '', eyes: '', neck: 'scarf' });
  assert.ok(!('wear' in settings));
});

test('keys of a newer version are kept', () => {
  const full = file('newer.json', '{"later": {"a": 1}, "__proto__": {"polluted": true}}');
  const settings = loadSettings(full);
  assert.strictEqual(Object.getPrototypeOf(settings), Object.prototype);
  assert.ok(!Object.hasOwn(settings, '__proto__'));
  saveSettings(full, settings);
  assert.deepStrictEqual(loadSettings(full).later, { a: 1 });
});

test('a locked copy does not stand in the way of a healthy file that has every key', (t) => {
  const full = stored('whole.json');
  busy(t, `${full}.bak`);
  const { settings, told } = load(full);
  assert.strictEqual(told, '');
  saveSettings(full, { ...settings, color: 'pink' });
  assert.strictEqual(loadSettings(full).color, 'pink');
});

test('a file held for a couple of seconds is waited for', (t) => {
  const full = stored('seconds.json');
  busy(t, full, 12);
  assert.strictEqual(load(full).told, '');
});

test('a pet started again for its settings waits longer', (t) => {
  const full = stored('patient.json');
  busy(t, full, 30);
  assert.strictEqual(loadSettings(full, { patient: true }).name, 'Боря');
});

test('what a passing trouble leaves to be told is nothing, and of damage what was done', (t) => {
  const full = stored('passing.json');
  const told = [];
  const tell = (text, after) => told.push(after);
  busy(t, full);
  loadSettings(full, { tell });
  t.mock.restoreAll();
  fs.writeFileSync(full, 'junk');
  busy(t, full, Infinity, 'copyFileSync');
  loadSettings(full, { tell });
  assert.strictEqual(told[0], '');
  assert.match(told[1], /пошкоджений.*відновлено з копії.*збережено поруч/);
});

test('with nothing read, what the person may have switched off stays off', (t) => {
  const full = stored('blind.json');
  fs.rmSync(`${full}.bak`);
  busy(t, full);
  const { settings } = load(full);
  assert.deepStrictEqual([settings.versionCheck, settings.tourSeen, settings.weather, settings.cloud], [false, true, false, false]);
  t.mock.restoreAll();
  assert.strictEqual(saveSettings(full, settings).versionCheck, true); // as the file has it
});

test('a project removed and a new channel chosen while the file was locked stay so', (t) => {
  const project = (id) => ({ id, name: '', color: 'red', picked: true, symbol: 'star' });
  const channel = (n) => `zhuchok-${n.repeat(20)}`;
  const full = stored('chosen.json', { projects: [project('a'), project('b')], cloud: true, cloudChannel: channel('0a') });
  busy(t, full); // the copy is read, so the person sees their projects and channel
  const { settings } = load(full);
  Object.assign(settings, { projects: [project('b')], cloudChannel: channel('0b') });
  t.mock.restoreAll();
  const late = saveSettings(full, settings);
  assert.deepStrictEqual(late?.projects.map((p) => p.id) ?? loadSettings(full).projects.map((p) => p.id), ['b']);
  assert.strictEqual(loadSettings(full).cloudChannel, channel('0b'));
});

test('the pet started again for its settings asks to be restarted by hand', (t) => {
  const full = stored('by-hand.json');
  busy(t, full);
  const told = [];
  loadSettings(full, { patient: true, tell: (text) => told.push(text) });
  assert.doesNotMatch(told.join(), /перезапуститься/);
  assert.match(told.join(), /Закрийте жучка й запустіть його знову/);
});
