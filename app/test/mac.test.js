// macOS parts with stand-ins: nothing here has run on a Mac.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const mac = require('../src/lib/platform/mac');
const { startMacWatch, macReport, programName, displayHolders, playing } = require('../src/lib/platform/mac-watch');
const { toDip } = require('../src/lib/platform');
const { collect } = require('../src/lib/platform/diagnostics');
const { readAutostart, writeAutostart } = require('../src/lib/autostart');
const { hookRuntime } = require('../src/lib/platform/hook-runtime');
const { createWatcher } = require('../src/lib/watching');

const temp = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pet-mac-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};

const MONITOR = { x: 0, y: 0, width: 1512, height: 982 };
const window = (id, pid, rect, layer = 0) => ({ id, pid, layer, alpha: 1, ...rect });
const BAR = window(1, 100, { x: 0, y: 0, width: 1512, height: 37 }, 24);
const PATHS = {
  7: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  8: '/Applications/Visual Studio Code.app/Contents/MacOS/Electron',
};

test('programs are named after their bundle, by the names the pet knows', () => {
  assert.strictEqual(programName(PATHS[8]), '/Applications/Visual Studio Code.app/Contents/MacOS/code');
  assert.strictEqual(path.posix.basename(programName(PATHS[7])), 'chrome');
  assert.strictEqual(programName('/Users/u/Library/Application Support/Steam/steamapps/common/G/G.app/Contents/MacOS/x'),
    '/Users/u/Library/Application Support/Steam/steamapps/common/G/G.app/Contents/MacOS/g');
  assert.strictEqual(programName(''), '');
});

test('only those who keep the display awake count, and only browsers and players as video', () => {
  const holders = displayHolders([
    'Assertion status system-wide:',
    '   PreventUserIdleDisplaySleep    1',
    'Listed by owning process:',
    '   pid 7(Google Chrome): [0x1] 00:00:10 NoDisplaySleepAssertion named: "Playing video"',
    '   pid 9(Safari): [0x2] 00:00:10 PreventUserIdleDisplaySleep named: "x"',
    '   pid 10(caffeinate): [0x3] 00:00:10 PreventUserIdleDisplaySleep named: "x"',
    '   pid 11(Spotify): [0x4] 00:00:10 PreventUserIdleSystemSleep named: "x"',
  ].join('\n'));
  assert.deepStrictEqual(holders, ['Google Chrome', 'Safari', 'caffeinate']);
  assert.deepStrictEqual(playing([...holders, 'IINA']), [
    { app: 'chrome chrome', type: 'Video' }, { app: 'chrome safari', type: 'Video' }, { app: 'iina', type: 'Video' },
  ]);
});

test('a fullscreen window is told from a zoomed one, and front programs are found', () => {
  const report = (windows, seen = {}) => macReport({ monitors: [MONITOR], windows, paths: PATHS, media: [], ownPid: 50, seen });
  const zoomed = window(2, 8, { x: 0, y: 37, width: 1512, height: 945 });
  let result = report([BAR, zoomed]);
  assert.strictEqual(result.screens[0].full, false);
  assert.strictEqual(result.windows[0].max, true);
  assert.strictEqual(path.posix.basename(result.fg.exe), 'code');
  // Below the camera housing with the menu bar gone: full, but only once a menu bar has been seen.
  assert.strictEqual(report([zoomed]).screens[0].full, false);
  assert.deepStrictEqual(report([zoomed], { menuBar: true }).screens[0], { ...MONITOR, full: true, cover: 2 });
  assert.strictEqual(report([window(3, 7, MONITOR)]).screens[0].full, true);
  // The pet's own windows are not seen.
  assert.deepStrictEqual(report([window(4, 50, MONITOR)]).windows, []);
});

test('a fullscreen video in a browser is a video for the pet', () => {
  const report = macReport({
    monitors: [MONITOR], windows: [window(3, 7, MONITOR)], paths: PATHS, media: playing(['Google Chrome']), ownPid: 50,
  });
  const seen = { ...report, fg: { exe: report.fg.exe, screen: 0 } };
  for (const browser of ['video', 'music']) {
    const watcher = createWatcher();
    watcher.update(seen, 0, [], browser);
    assert.strictEqual(watcher.update(seen, 5000, [], browser)?.kind, 'video', browser);
  }
});

test('points are left as they are on macOS', () => {
  const screen = { getPrimaryDisplay: () => ({ scaleFactor: 2 }) };
  assert.deepStrictEqual(toDip(screen, { x: 10, y: 20, width: 30, height: 40 }, 'darwin'), { x: 10, y: 20, width: 30, height: 40 });
});

function child() {
  const process = new EventEmitter();
  process.stdout = new PassThrough();
  process.stderr = new PassThrough();
  process.kill = () => { process.killed = true; };
  return process;
}
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test('the watcher reports changes, restarts a finished script and retries a failed one', async () => {
  const started = [];
  const reports = [];
  const errors = [];
  const watcher = startMacWatch({
    monitors: () => [{ bounds: MONITOR }], ownPid: 50, delays: [1],
    spawnChild: () => { started.push(child()); return started.at(-1); },
    pmset: async () => { throw new Error('no pmset'); },
    onReport: (r) => reports.push(r), onError: (m) => errors.push(m),
  });
  const line = `${JSON.stringify({ windows: [window(3, 7, MONITOR)], paths: PATHS })}\n`;
  started[0].stdout.write(line.slice(0, 20));
  started[0].stdout.write(line.slice(20) + line);
  await wait(20);
  assert.strictEqual(reports.length, 1); // the same again is not reported
  assert.match(watcher.status().lastError, /pmset/);
  started[0].emit('close', 0);
  await wait(150);
  assert.strictEqual(started.length, 2);
  assert.deepStrictEqual(errors, []);
  started[1].stderr.write('boom');
  await wait(5);
  started[1].emit('close', 1);
  await wait(30);
  assert.strictEqual(started.length, 3);
  assert.match(errors[0], /boom/);
  watcher.stop();
  assert.strictEqual(started[2].killed, true);
});

test('a script that goes silent is killed and started again', async () => {
  const started = [];
  const watcher = startMacWatch({
    monitors: () => [], delays: [1], silent: 10,
    spawnChild: () => { started.push(child()); return started.at(-1); },
    onReport: () => {}, onError: () => {},
  });
  await wait(100);
  assert.strictEqual(started[0].killed, true);
  assert.strictEqual(started.length, 2);
  watcher.stop();
});

test('a script that keeps failing is tried on slowly, and said once', async (t) => {
  const started = [];
  const errors = [];
  const reports = [];
  const watcher = startMacWatch({
    monitors: () => [{ bounds: MONITOR }], delays: [1], slow: 5, pmset: async () => '',
    onReport: (r) => reports.push(r), onError: (m) => errors.push(m),
    spawnChild: () => { started.push(child()); return started.at(-1); },
  });
  t.after(() => watcher.stop());
  const running = async (i) => {
    for (let n = 0; n < 100 && started.length <= i; n += 1) await wait(5);
  };
  for (let i = 0; i < 5; i += 1) {
    await running(i);
    started[i].emit('close', 1);
  }
  assert.strictEqual(errors.length, 2);
  // One that reports once and dies: not news, but what it told is taken back.
  for (let i = 5; i < 8; i += 1) {
    await running(i);
    started[i].stdout.write(`${JSON.stringify({ windows: [window(3, 7, MONITOR)], paths: PATHS })}\n`);
    await wait(20);
    assert.notStrictEqual(reports.at(-1), null);
    started[i].emit('close', 1);
    assert.strictEqual(reports.at(-1), null);
  }
  assert.strictEqual(errors.length, 2);
});

test('the script for osascript is valid JavaScript and asks for no window title', () => {
  const script = fs.readFileSync(path.join(__dirname, '..', 'src', 'lib', 'platform', 'mac-windows.js'), 'utf8');
  assert.doesNotThrow(() => new Function(script));
  assert.ok(!script.includes('kCGWindowName'));
});

test('autostart is a LaunchAgent that counts only while its program exists', (t) => {
  const home = temp(t);
  const appDir = path.join(home, 'A & B.app', 'Contents', 'Resources', 'app');
  const execPath = path.join(home, 'A & B.app', 'Contents', 'MacOS', 'Electron');
  fs.mkdirSync(path.dirname(execPath), { recursive: true });
  fs.writeFileSync(execPath, '');
  assert.strictEqual(mac.readAutostart({ home }), false);
  mac.writeAutostart({ on: true, execPath, appDir, home });
  const text = fs.readFileSync(mac.agentFile({ home }), 'utf8');
  assert.match(text, /A &amp; B\.app.*<string>--autostart<\/string>/);
  assert.ok(!text.includes('Resources')); // the bundle holds the app by itself
  assert.strictEqual(mac.readAutostart({ home }), true);
  fs.rmSync(execPath);
  assert.strictEqual(mac.readAutostart({ home }), false);
  mac.writeAutostart({ on: false, home });
  assert.ok(!fs.existsSync(mac.agentFile({ home })));
  assert.throws(() => mac.writeAutostart({ on: true, execPath: '/private/var/folders/x/AppTranslocation/y/d/P.app/Contents/MacOS/Electron', appDir, home }), /install\.command/);
  assert.strictEqual(typeof readAutostart, 'function');
  assert.strictEqual(typeof writeAutostart, 'function');
});

test('all Spaces and fullscreen are asked for on macOS only', () => {
  const calls = [];
  const win = { setVisibleOnAllWorkspaces: (...args) => calls.push(args), setHiddenInMissionControl: () => {} };
  mac.onAllSpaces(win, 'win32');
  mac.onAllSpaces(win, 'linux');
  assert.strictEqual(calls.length, 0);
  mac.onAllSpaces(win, 'darwin');
  assert.strictEqual(calls[0][1].visibleOnFullScreen, true);
});

test('the hook runs through the pet itself and "about" speaks of macOS without names', () => {
  const execPath = '/Users/olha/Applications/Personazhyk.app/Contents/MacOS/Electron';
  assert.strictEqual(hookRuntime({ platform: 'darwin', execPath, exists: () => true, env: {} }).program, execPath);
  const { rows } = collect({
    appDir: '/nowhere', version: '1', hooks: 'no', watcher: { windows: 2, players: 0, reports: 1, lastError: null },
    errorLog: '/nowhere/error.log', platform: 'darwin', env: {}, argv: [], arch: 'arm64', kernel: '25.0.0',
    home: '/Users/olha', user: 'olha', read: () => { throw new Error('none'); }, exists: () => false, commit: '',
    systemVersion: '15.5', cpu: 'Apple M2', execPath,
  });
  const text = JSON.stringify(rows);
  assert.match(text, /macOS 15\.5/);
  assert.match(text, /Apple M2/);
  assert.ok(!text.includes('olha'));
});

test('LibreOffice and PyCharm are known by the names the pet looks for', () => {
  const name = (app, exe) => programName(`/Applications/${app}.app/Contents/MacOS/${exe}`).split('/').pop();
  assert.strictEqual(name('LibreOffice', 'soffice'), 'soffice.bin');
  assert.strictEqual(name('PyCharm CE', 'pycharm'), 'pycharm');
});

test('no report comes out of a script that died while pmset was answering', async (t) => {
  const started = [];
  const reports = [];
  let answer;
  const watcher = startMacWatch({
    monitors: () => [{ bounds: MONITOR }], delays: [60000], onReport: (r) => reports.push(r), onError: () => {},
    pmset: () => new Promise((resolve) => { answer = resolve; }),
    spawnChild: () => { started.push(child()); return started.at(-1); },
  });
  t.after(() => watcher.stop());
  started[0].stdout.write(`${JSON.stringify({ windows: [window(3, 7, MONITOR)], paths: PATHS })}\n`);
  await wait(10);
  started[0].emit('close', 1);
  answer('');
  await wait(10);
  assert.deepStrictEqual(reports, []);
});
