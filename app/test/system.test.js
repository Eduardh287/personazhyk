// No real system here: the registry, the process list and the desktop are all stand-ins.
const test = require('node:test');
const assert = require('node:assert');
const { clientNames, hasProcess, isRunning, watchClient } = require('../src/lib/faceit');
const { APP_ID, readAutostart, writeAutostart } = require('../src/lib/autostart');
const { findNode, findGit } = require('../src/lib/programs');
const { icoFromPng, shortcutSpec } = require('../src/lib/shortcut');
const { checkSchedule, DEFAULTS } = require('../src/lib/schedule');

const row = '"FACEIT.exe","123","Console","1","10 000 K"\r\n';
const none = 'INFO: No tasks are running which match the specified criteria.\r\n';

test('only the client counts, never the anti-cheat', async () => {
  assert.ok(hasProcess(row, 'faceit.exe'));
  assert.ok(!hasProcess(none, 'FACEIT.exe'));
  assert.ok(!hasProcess('"FACEIT-launcher.exe","1"', 'FACEIT.exe'));
  assert.deepStrictEqual(clientNames(['FACEIT.exe', 'faceitservice.exe', 'FACEIT AC.exe', 'faceitac.exe', 'x & y.exe']), ['FACEIT.exe']);
  const asked = [];
  const list = async (name) => (asked.push(name), name === 'FACEIT.exe' ? row : none);
  assert.ok(await isRunning(['faceitservice.exe', 'FACEIT.exe'], list));
  assert.deepStrictEqual(asked, ['FACEIT.exe']);
});

test('a failing check never hides the pet', async () => {
  const errors = [];
  const result = await new Promise((resolve) => {
    const watch = watchClient({
      names: ['FACEIT.exe'],
      list: async () => { throw new Error('boom'); },
      onError: (m) => errors.push(m),
      onResult: (running) => { resolve(running); setImmediate(() => watch.stop()); },
      interval: 5,
    });
  });
  assert.strictEqual(result, false);
  assert.strictEqual(errors.length, 1);
});

// The answers watchClient gives when the list behaves like this, one entry per check.
function answers(script) {
  return new Promise((resolve) => {
    const seen = [];
    let n = 0;
    const watch = watchClient({
      names: ['FACEIT.exe'],
      list: async () => {
        if (script[n++] === 'error') throw new Error('slow');
        return script[n - 1] === 'on' ? row : none;
      },
      onResult: (running) => {
        seen.push(running);
        if (seen.length === script.length) {
          watch.stop();
          resolve(seen);
        }
      },
      interval: 1,
    });
  });
}

test('a failed check keeps the last answer, but not forever', async () => {
  assert.deepStrictEqual(await answers(['on', 'error', 'on']), [true, true, true]);
  assert.deepStrictEqual(await answers(['off', 'error']), [false, false]);
  const broken = ['on', 'error', 'error', 'error', 'error', 'error'];
  assert.deepStrictEqual(await answers(broken), [true, true, true, true, true, false]);
});

test('autostart reflects what Windows says', () => {
  const calls = [];
  let answer = { openAtLogin: false, launchItems: [] };
  const app = { getLoginItemSettings: (o) => (calls.push(o), answer), setLoginItemSettings: (o) => calls.push(o) };
  writeAutostart(app, 'C:\\e\\electron.exe', 'C:\\my app', true, 'win32');
  assert.deepStrictEqual(calls[0], { path: 'C:\\e\\electron.exe', args: ['C:\\my app'], openAtLogin: true, enabled: true });
  assert.strictEqual(readAutostart(app, 'e', 'a', 'win32'), false);
  answer = { openAtLogin: true, launchItems: [{ name: APP_ID, enabled: true }] };
  assert.strictEqual(readAutostart(app, 'e', 'a', 'win32'), true);
  answer.launchItems[0].enabled = false; // switched off in Task Manager
  assert.strictEqual(readAutostart(app, 'e', 'a', 'win32'), false);
});

test('programs are found by full path only', () => {
  const env = { Path: '.;bin;"C:\\tools"', ProgramFiles: 'C:\\Program Files' };
  const has = (...files) => ({ env, exists: (f) => files.includes(f), platform: 'win32' });
  assert.strictEqual(findNode(has('C:\\tools\\node.exe')), 'C:\\tools\\node.exe');
  assert.strictEqual(findNode(has('node.exe', 'bin\\node.exe')), null);
  assert.strictEqual(findGit(has('C:\\Program Files\\Git\\cmd\\git.exe')), 'C:\\Program Files\\Git\\cmd\\git.exe');
});

test('the shortcut starts the app from source with the settings window', () => {
  const spec = shortcutSpec({ desktop: 'C:\\d', execPath: 'C:\\e\\electron.exe', appDir: 'C:\\my app' });
  assert.strictEqual(spec.options.target, 'C:\\e\\electron.exe');
  assert.strictEqual(spec.options.args, '"C:\\my app" --launcher');
  const ico = icoFromPng(Buffer.from('png!'), 256);
  assert.deepStrictEqual([ico.length, ico.readUInt16LE(2), ico.readUInt8(6), ico.readUInt32LE(14)], [26, 1, 0, 4]);
});

test('hours from the settings window are checked', () => {
  assert.deepStrictEqual(checkSchedule(DEFAULTS), DEFAULTS);
  assert.throws(() => checkSchedule({ ...DEFAULTS, sleep: [['25:00', '07:00']] }));
  assert.throws(() => checkSchedule({ sleep: [] }));
  assert.throws(() => checkSchedule({ ...DEFAULTS, walk: Array(5).fill(['10:00', '11:00']) }));
});
