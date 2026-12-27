// The settings window's own logic, with a stand-in for Electron and for the updater.
const test = require('node:test');
const assert = require('node:assert');
const path = require('node:path');
const Module = require('node:module');

const SRC = path.join(__dirname, '..', 'src');

function start(t, updater = {}) {
  const windows = [];
  const handlers = {};
  const logged = [];
  class Window {
    constructor() {
      this.events = {};
      this.page = {};
      this.webContents = { mainFrame: {}, send: () => {}, setWindowOpenHandler: () => {}, on: (name, fn) => { this.page[name] = fn; } };
      windows.push(this);
    }
    on(name, fn) { this.events[name] = fn; }
    once() {}
    removeMenu() {}
    loadFile() {}
    show() {}
    focus() {}
    isMinimized() { return false; }
    destroy() { this.events.closed(); }
  }
  const electron = {
    app: { getPath: () => __dirname, getLoginItemSettings: () => ({ launchItems: [] }), focus: () => {} },
    BrowserWindow: Window,
    ipcMain: { handle: (name, fn) => { handlers[name] = fn; } },
    nativeTheme: {},
  };
  const fakes = {
    electron,
    './lib/update': {
      MESSAGES: require('../src/lib/update').MESSAGES, unfinished: () => Boolean(updater.unfinished), updating: () => Boolean(updater.updating), createUpdater: () => updater,
    },
    './tray-icon': { trayIcon: () => null },
  };
  const load = Module._load;
  t.mock.method(Module, '_load', function (request, parent, ...rest) {
    if (parent?.filename.startsWith(SRC) && Object.hasOwn(fakes, request)) return fakes[request];
    return load.call(this, request, parent, ...rest);
  });
  delete require.cache[path.join(SRC, 'launcher.js')];
  const { createLauncher } = require(path.join(SRC, 'launcher.js'));
  const nothing = () => ({});
  const launcher = createLauncher({
    appDir: path.join(__dirname, '..'), settings: () => ({ workPrograms: {}, spots: {}, clicks: {} }), schedule: nothing, status: nothing, memory: nothing,
    weather: nothing, cloud: nothing, newVersion: () => null, logError: (line) => logged.push(line),
  });
  const ask = (channel, ...args) => {
    const win = windows.at(-1);
    return handlers[channel]({ sender: win.webContents, senderFrame: win.webContents.mainFrame }, ...args);
  };
  return { launcher, windows, logged, ask };
}

test('a crashed settings page is closed, and the next open makes a new window', (t) => {
  const { launcher, windows, logged } = start(t);
  launcher.open();
  windows[0].page['render-process-gone']({}, { reason: 'crashed' });
  assert.match(logged.join(), /renderer gone: crashed/);
  launcher.open();
  assert.strictEqual(windows.length, 2);
});

test('an update whose npm install failed still waits for a restart', async (t) => {
  const failed = Object.assign(new Error('npm'), { pending: { finishOnRestart: false } });
  const { launcher, ask } = start(t, {
    check: async () => ({ upToDate: false, sha: 'a' }),
    apply: async () => { throw failed; },
  });
  launcher.open();
  await ask('launcher:action', 'check');
  assert.deepStrictEqual(await ask('launcher:action', 'apply'), { ok: false, error: 'npm' });
  assert.deepStrictEqual((await ask('launcher:get')).value.update, { finishOnRestart: false });
});

test('the warning about the settings is above the tabs, not on one of them', () => {
  const page = require('node:fs').readFileSync(path.join(SRC, 'launcher.html'), 'utf8');
  assert.ok(page.indexOf('id="warning"') < page.indexOf('<section'));
});

test('«Завершити оновлення» starts nothing while the update is still downloading', async (t) => {
  const { launcher, ask } = start(t, { unfinished: true, updating: true });
  launcher.open();
  const answer = await ask('launcher:action', 'restart');
  assert.match(answer.error, /ще завантажується/);
});
