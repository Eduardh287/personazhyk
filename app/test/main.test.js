// The main process with a stand-in for Electron, for what only it puts together: the tour among the
// rest of the pet's life. Nothing real is started: no window, no watcher, no server.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');
const { STEPS, LENGTH, START_AFTER, AGAIN } = require('../src/lib/tour');
const { CELL, gridOf } = require('../src/pet');

const SRC = path.join(__dirname, '..', 'src');

// No run of these tests may reach the network, also not by something that goes on after its test.
const offline = () => {
  throw new Error('no network in tests');
};
for (const lib of [require('node:http'), require('node:https')]) Object.assign(lib, { get: offline, request: offline });
globalThis.fetch = async () => offline();

// Loads main.js afresh with the settings given, at a quiet working-day noon.
async function start(t, settings, at = new Date(2026, 4, 5, 12, 0), extra = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pet-main-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'settings.json');
  fs.writeFileSync(file, JSON.stringify({ faceit: false, versionCheck: false, reactions: false, sound: false, ...settings }));
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: at.getTime() });
  const sent = [];
  const ipc = {};
  let launcher;
  let event;
  let report;
  let menu = [];
  let told = 0; // how often the settings window was told of the status
  const windows = [];
  class Window {
    constructor(bounds) {
      this.bounds = { x: 0, y: 0, width: bounds.width, height: bounds.height };
      this.visible = false;
      this.webContents = {
        send: (channel, message) => channel === 'scene' && sent.push(message),
        on: () => {}, setWindowOpenHandler: () => {},
      };
      windows.push(this);
    }
    setAlwaysOnTop() {}
    setIgnoreMouseEvents() {}
    setVisibleOnAllWorkspaces() {}
    on() {}
    once(name, callback) { if (name === 'ready-to-show') this.ready = callback; }
    loadFile() { setTimeout(() => this.ready?.(), 1); }
    getBounds() { return { ...this.bounds }; }
    getContentBounds() { return this.getBounds(); }
    setBounds(next) { this.bounds = { ...next }; }
    isVisible() { return this.visible; }
    isDestroyed() { return false; }
    showInactive() { this.visible = true; }
    hide() { this.visible = false; }
    moveTop() {}
  }
  const display = { id: 1, bounds: { x: 0, y: 0, width: 1536, height: 864 }, workArea: { x: 0, y: 0, width: 1536, height: 816 }, scaleFactor: 1.25 };
  const cursor = { x: 10, y: 10 };
  const electron = {
    app: {
      requestSingleInstanceLock: () => true, setAppUserModelId: () => {}, on: () => {}, whenReady: () => Promise.resolve(),
      getPath: () => dir, getVersion: () => '0.1.0', quit: () => {}, exit: () => {}, getLoginItemSettings: () => ({ launchItems: [] }),
      ...extra.app,
    },
    BrowserWindow: Window,
    Menu: { buildFromTemplate: (template) => template },
    Tray: class { setToolTip() {} setContextMenu(next) { menu = next; } setImage() {} },
    dialog: { showErrorBox: (title, message) => assert.fail(`${title}: ${message}`), showMessageBox: extra.showMessageBox },
    ipcMain: { on: (name, handler) => { ipc[name] = handler; } },
    powerMonitor: { getSystemIdleTime: () => 0 },
    screen: {
      getPrimaryDisplay: () => display, getAllDisplays: () => [display], getDisplayMatching: () => display,
      getCursorScreenPoint: () => ({ ...cursor }), on: () => {},
    },
    session: { defaultSession: { webRequest: { onBeforeRequest: () => {} }, setPermissionRequestHandler: () => {} } },
    shell: { openExternal: extra.openExternal },
  };
  const fakes = {
    electron,
    './lib/platform/watcher': { startWatcher: ({ onReport }) => { report = onReport; return { stop() {}, status: () => null }; } },
    './lib/platform/placement': { createPlacement: (screen) => screen },
    './lib/platform': { backend: () => 'native', toDip: (_s, r) => r, x11Relaunch: () => null },
    './lib/server': {
      loadToken: () => 'x', writeServerFile: () => {},
      startServer: async ({ onEvent }) => { event = onEvent; return { on: () => {}, address: () => ({ port: 1 }) }; },
    },
    './launcher': { createLauncher: (deps) => { launcher = deps; return { open: () => {}, statusChanged: () => { told += 1; }, changed: () => {} }; } },
    './tray-icon': { trayIcon: () => null },
    './lib/faceit': { watchClient: ({ onResult }) => { onResult(false); return { stop() {} }; } },
    ...extra.fakes,
  };
  const load = Module._load;
  t.mock.method(Module, '_load', function (request, parent, ...rest) {
    if (parent?.filename.startsWith(SRC) && Object.hasOwn(fakes, request)) return fakes[request];
    return load.call(this, request, parent, ...rest);
  });
  for (const name of ['main.js', 'helpers-window.js']) delete require.cache[path.join(SRC, name)];
  require(path.join(SRC, 'main.js'));
  await new Promise(setImmediate);
  // The clock goes on in small steps, so that the timers set along the way run too.
  const run = (ms) => {
    for (let left = ms; left > 0; left -= 100) t.mock.timers.tick(Math.min(100, left));
  };
  run(100);
  return {
    run,
    last: () => sent.at(-1),
    notes: () => [...new Set(sent.map((m) => m.name))],
    saved: () => JSON.parse(fs.readFileSync(file, 'utf8')),
    launcher,
    menu: () => menu.map((item) => item.label),
    pick: (label, checked) => menu.find((item) => item.label === label).click({ checked }),
    ask: (on) => event({ hook_event_name: on ? 'PermissionRequest' : 'SessionEnd', session_id: 's1' }),
    screens: (full) => report({ screens: [{ x: 0, y: 0, width: 1536, height: 864, full, cover: 0 }], fg: null, windows: [], media: [], display: false }),
    // A game in front, filling the screen.
    game: (exe) => report({ screens: [{ x: 0, y: 0, width: 1536, height: 864, full: true, cover: 7 }], windows: [], media: [], display: false,
      fg: { exe, where: '', monitor: { x: 0, y: 0, width: 1536, height: 864 } } }),
    // Another program comes to the front.
    program: (exe) => report({ screens: [], windows: [{ x: 0, y: 0, width: 800, height: 600, id: 1, max: false }], media: [], display: false,
      fg: { exe, where: '', monitor: { x: 0, y: 0, width: 1536, height: 864 } } }),
    // The pet is dragged by this much and let go.
    drag: (dx) => {
      const from = { sender: windows[0].webContents };
      ipc.dragging(from, true);
      cursor.x += dx;
      ipc.dragging(from, false);
    },
    told: () => told,
    frames: () => sent,
    window: () => windows[0],
    openBox: () => ipc['open-box']({ sender: windows[0].webContents }),
    event: (hookEvent) => event(hookEvent),
    // A press on the pet and a release without moving.
    click: () => {
      const from = { sender: windows[0].webContents };
      ipc.dragging(from, true);
      ipc.dragging(from, false);
    },
    errors: () => (fs.existsSync(path.join(dir, 'error.log')) ? fs.readFileSync(path.join(dir, 'error.log'), 'utf8') : ''),
  };
}

const bubble = (pet) => STEPS.findIndex((step) => step.note === pet.last().name);

test('a newcomer is shown the tour once, to the end', async (t) => {
  const pet = await start(t, {});
  pet.run(START_AFTER - 2000);
  assert.strictEqual(bubble(pet), -1);
  pet.run(4000);
  assert.strictEqual(bubble(pet), 0);
  assert.ok(pet.menu().includes('Пропустити знайомство'));
  assert.strictEqual(pet.launcher.status().pet, 'shown');
  assert.throws(() => pet.launcher.mouse('feed'), /знайомство/);
  assert.throws(() => pet.launcher.playPreview('dance'), /знайомство/);
  pet.run(LENGTH + 2000);
  assert.strictEqual(bubble(pet), -1);
  for (const { note, scene } of STEPS) assert.ok(pet.notes().includes(note), scene);
  assert.ok(!pet.menu().includes('Пропустити знайомство'));
  assert.strictEqual(pet.saved().tourSeen, true);
  assert.strictEqual(pet.errors(), '');
});

test('a question interrupts the tour at once, and it comes back later', async (t) => {
  const pet = await start(t, {});
  pet.run(START_AFTER + 8000);
  assert.strictEqual(bubble(pet), 1);
  pet.ask(true);
  assert.strictEqual(pet.last().scene, 'ask');
  assert.strictEqual(bubble(pet), -1);
  pet.run(AGAIN * 2);
  assert.strictEqual(bubble(pet), -1);
  assert.notStrictEqual(pet.saved().tourSeen, true);
  pet.ask(false);
  pet.run(3000);
  assert.strictEqual(bubble(pet), 0); // long enough since: again from the start
  pet.run(LENGTH + 2000);
  assert.strictEqual(pet.saved().tourSeen, true);
});

test('a click skips the tour for good; the settings window shows it again', async (t) => {
  const pet = await start(t, {});
  pet.run(START_AFTER + 2000);
  assert.strictEqual(bubble(pet), 0);
  pet.click();
  assert.strictEqual(bubble(pet), -1);
  assert.strictEqual(pet.saved().tourSeen, true);
  assert.deepStrictEqual(pet.saved().clicks, {});
  pet.run(AGAIN * 2);
  assert.strictEqual(bubble(pet), -1);
  assert.match(pet.launcher.replayTour(), /пів хвилини/);
  pet.run(100);
  assert.strictEqual(bubble(pet), 0);
});

test('after the first bubble clicks do not skip the tour; the tray item does', async (t) => {
  const pet = await start(t, {});
  pet.run(START_AFTER + STEPS[0].ms + 2000);
  for (let i = 0; i < 6; i += 1) pet.click();
  assert.ok(bubble(pet) > 0);
  pet.run(100);
  assert.notStrictEqual(pet.saved().tourSeen, true);
  assert.deepStrictEqual(pet.saved().clicks, {}); // and nothing else changes
  pet.pick('Пропустити знайомство');
  assert.strictEqual(bubble(pet), -1);
  assert.strictEqual(pet.saved().tourSeen, true);
});

// One finished turn of Claude, long enough to be celebrated.
function work(pet) {
  pet.event({ hook_event_name: 'UserPromptSubmit', session_id: 's2' });
  pet.run(12000);
  pet.event({ hook_event_name: 'Stop', session_id: 's2' });
}

test('work finished during the tour interrupts it, and is celebrated', async (t) => {
  const pet = await start(t, {});
  pet.run(START_AFTER + 2000);
  work(pet);
  assert.strictEqual(bubble(pet), -1);
  pet.run(1000);
  assert.strictEqual(pet.last().scene, 'celebrate');
  assert.notStrictEqual(pet.saved().tourSeen, true);
  pet.run(AGAIN + 5000);
  assert.ok(bubble(pet) >= 0);
});

for (const [what, settings, before] of [
  ['the holiday table', { birthday: '05.05' }, new Date(2026, 4, 5, 16, 59, 30)],
  ['friends on a Friday', {}, new Date(2026, 4, 8, 17, 59, 30)],
]) {
  test(`${what} coming due interrupts the tour, which does not flicker back`, async (t) => {
    const pet = await start(t, settings, before);
    pet.run(START_AFTER + 2000);
    assert.ok(bubble(pet) >= 0);
    pet.run(20000);
    assert.strictEqual(bubble(pet), -1);
    const drawn = pet.notes().length;
    pet.run(AGAIN * 2);
    assert.strictEqual(bubble(pet), -1);
    assert.ok(pet.notes().length <= drawn + 2);
    assert.notStrictEqual(pet.saved().tourSeen, true);
    assert.strictEqual(pet.errors(), '');
  });
}

test('the tour does not take the game away', async (t) => {
  const pet = await start(t, { tourSeen: true });
  pet.launcher.mouse('play');
  assert.throws(() => pet.launcher.replayTour(), /Спіймай/);
  assert.strictEqual(pet.launcher.status().playing, true);
  assert.strictEqual(bubble(pet), -1);
});

test('the settings window hears that the tour ended an animation', async (t) => {
  const pet = await start(t, { tourSeen: true });
  pet.launcher.playPreview('dance');
  const before = pet.told();
  pet.launcher.replayTour();
  pet.run(100);
  assert.ok(pet.told() > before);
  assert.strictEqual(pet.launcher.status().preview, null);
});

test('a drag during the tour saves the place under the program in front', async (t) => {
  const pet = await start(t, {});
  pet.program('C:\\x\\first.exe');
  pet.run(START_AFTER + 2000);
  assert.ok(bubble(pet) >= 0);
  pet.program('C:\\x\\second.exe');
  pet.run(3000);
  pet.drag(-100);
  pet.run(100);
  assert.deepStrictEqual(Object.keys(pet.saved().spots), ['second']);
});

test('not over something fullscreen, not while stopped, not under «Не турбувати»', async (t) => {
  const pet = await start(t, {});
  pet.screens(true);
  pet.run(AGAIN);
  assert.strictEqual(bubble(pet), -1);
  pet.screens(false);
  pet.launcher.change('dnd', 'on');
  pet.run(10000);
  assert.strictEqual(bubble(pet), -1);
  assert.match(pet.launcher.replayTour(), /Зараз не можу/);
  pet.launcher.setStopped(true);
  pet.launcher.change('dnd', 'off');
  pet.run(10000);
  assert.strictEqual(bubble(pet), -1);
  pet.launcher.setStopped(false);
  pet.run(5000);
  assert.ok(bubble(pet) >= 0);
  assert.strictEqual(pet.errors(), '');
});

test('the wardrobe, the character and the error report reach the pet', async (t) => {
  const pet = await start(t, { tourSeen: true, memory: { xp: 5 }, wear: 'bow' });
  assert.strictEqual(pet.last().outfit.head, 'bow');
  pet.launcher.change('wear', { slot: 'neck', id: 'scarf' });
  assert.deepStrictEqual(pet.last().outfit, { head: 'bow', eyes: '', neck: 'scarf' });
  assert.throws(() => pet.launcher.change('wear', { slot: 'head', id: 'crown' }));
  assert.throws(() => pet.launcher.change('wear', 'bow'));
  pet.launcher.change('character', 'joker');
  assert.strictEqual(pet.saved().character, 'joker');
  assert.throws(() => pet.launcher.change('character', 'спокійний'));
  assert.match(pet.launcher.report('no'), /^Персонажик: звіт про помилку[\s\S]*Hooks: не підключені/);
  assert.strictEqual(bubble(pet), -1);
});

test('a game gets the scene of its genre, and the checkbox turns that off', async (t) => {
  const pet = await start(t, { tourSeen: true, hideOnFullscreen: false, memory: { xp: 200 }, outfit: { head: 'crown' } });
  pet.game('C:\\Riot Games\\VALORANT\\live\\VALORANT.exe');
  pet.run(5000);
  assert.strictEqual(pet.last().scene, 'gShooter');
  pet.launcher.change('themes', false);
  pet.run(100);
  assert.strictEqual(pet.last().scene, 'game');
  assert.strictEqual(pet.saved().themes, false);
  pet.launcher.change('themes', true);
  pet.run(100);
  assert.strictEqual(pet.last().scene, 'gShooter');
  pet.ask(true);
  assert.strictEqual(pet.last().scene, 'sofaAsk');
  pet.ask(false);
  pet.game('C:\\Riot Games\\Some Game\\x.exe');
  pet.run(1000);
  assert.strictEqual(pet.last().scene, 'game'); // no known genre
  assert.strictEqual(pet.errors(), '');
});

test('a film costume is worn in its weeks, not at a holiday table, and not when switched off', async (t) => {
  const pet = await start(t, { tourSeen: true }, new Date(2027, 0, 12, 12, 0));
  assert.strictEqual(pet.last().costume, 'warlord');
  pet.launcher.change('themes', false);
  pet.run(100);
  assert.strictEqual(pet.last().costume, '');
});

test('the holiday table comes before the costume', async (t) => {
  const pet = await start(t, { tourSeen: true }, new Date(2026, 11, 25, 18, 0));
  assert.strictEqual(pet.last().scene, 'feast');
  assert.strictEqual(pet.last().costume, '');
});

test('with the themed looks switched off the Steam library is not read', async (t) => {
  const pet = await start(t, { tourSeen: true, hideOnFullscreen: false, themes: false });
  const listed = t.mock.method(fs, 'readdirSync');
  const libraries = () => listed.mock.calls.filter((call) => String(call.arguments[0]).includes('steamapps')).length;
  pet.game('D:\\Lib\\steamapps\\common\\Some\\a.exe');
  pet.run(5000);
  assert.strictEqual(pet.last().scene, 'game');
  assert.strictEqual(libraries(), 0);
  pet.launcher.change('themes', true); // the same look-up does happen when on
  pet.run(100);
  assert.ok(libraries() > 0);
});

test('in a game the film costume is off, also on the sofa of an unknown game', async (t) => {
  const pet = await start(t, { tourSeen: true }, new Date(2026, 11, 28, 12, 0));
  pet.run(2000);
  assert.strictEqual(pet.last().costume, 'warlord');
  pet.game('C:\\Riot Games\\VALORANT\\live\\ShooterGame\\Binaries\\Win64\\VALORANT-Win64-Shipping.exe');
  pet.run(3000);
  assert.deepStrictEqual([pet.last().scene, pet.last().costume], ['gShooter', '']);
  pet.game('D:\\Games\\Riot Games\\Unknown\\a.exe');
  pet.run(3000);
  assert.deepStrictEqual([pet.last().scene, pet.last().costume], ['game', '']);
});

test('during a game Claude at work sits at the laptop in the genre\'s kit, and the «?» stays above', async (t) => {
  const pet = await start(t, { tourSeen: true, hideOnFullscreen: false }, new Date(2026, 11, 28, 12, 0));
  const valorant = 'C:\\Riot Games\\VALORANT\\live\\VALORANT.exe';
  const look = () => [pet.last().scene, pet.last().kit, pet.last().costume];
  pet.game(valorant);
  pet.run(3000);
  assert.deepStrictEqual(look(), ['gShooter', '', '']);
  pet.event({ hook_event_name: 'UserPromptSubmit', session_id: 's1' });
  pet.run(3000);
  assert.deepStrictEqual(look(), ['work', 'gShooter', '']);
  pet.ask(true);
  assert.deepStrictEqual(look(), ['sofaAsk', '', '']);
  pet.ask(false);
  pet.event({ hook_event_name: 'UserPromptSubmit', session_id: 's1' });
  pet.game('C:\\Riot Games\\Unknown\\a.exe');
  pet.run(3000);
  assert.deepStrictEqual(look(), ['work', '', '']);
  pet.game(valorant);
  pet.launcher.change('themes', false);
  pet.run(1000);
  assert.deepStrictEqual(look(), ['work', '', '']);
  assert.strictEqual(pet.errors(), '');
});

// A packed copy with a newer commit on GitHub. The subject tries to pass for markup and an address.
const newversion = require('../src/lib/newversion');
const OLD = 'a'.repeat(40);
const NEW = 'b'.repeat(40);
const LINE = 'Дивіться https://evil.example <b>тут</b>';
const TITLE = 'An English commit title';

const PENDING = [{ sha: NEW, commit: { message: `${TITLE}\n\nНовини: ${LINE}` } }, { sha: OLD, commit: { message: 'old' } }];

async function withUpdate(t, settings = {}, answer = 1, commits = PENDING) {
  const opened = [];
  const asked = [];
  const pet = await start(t, { versionCheck: true, tourSeen: true, ...settings }, undefined, {
    openExternal: async (url) => opened.push(url),
    showMessageBox: async (options) => { asked.push(options); return { response: answer }; },
    fakes: {
      './lib/newversion': {
        ...newversion,
        installedBuild: async () => ({ commit: OLD, archive: true }),
        createVersionCheck: (options) => newversion.createVersionCheck({ ...options, get: async () => commits }),
      },
    },
  });
  // The answer comes between two steps of the clock.
  const run = async (ms) => {
    for (let left = ms; left > 0; left -= 500) {
      pet.run(500);
      await new Promise(setImmediate);
    }
  };
  const scenes = () => new Set(pet.frames().map((frame) => frame.scene));
  return { ...pet, run, scenes, opened, asked };
}

test('a new version is brought by the courier, walked around once and left as a box', async (t) => {
  const pet = await withUpdate(t);
  const home = [];
  for (let i = 0; i < 60; i += 1) {
    await pet.run(500);
    home.push(pet.window().getBounds().x);
  }
  for (const scene of ['parcel', 'herald', 'sign']) assert.ok(pet.scenes().has(scene), scene);
  assert.ok(new Set(home).size > 3, 'it walks');
  assert.strictEqual(pet.last().box, true);
  assert.strictEqual(pet.saved().versionFound.delivered, true);
  assert.deepStrictEqual(pet.opened, []); // nothing is opened or asked by itself
  assert.deepStrictEqual(pet.asked, []);
});

test('in the calm mode the parcel comes but the pet does not walk', async (t) => {
  const pet = await withUpdate(t, { calm: true });
  await pet.run(30000);
  assert.ok(pet.scenes().has('parcel'));
  assert.ok(!pet.scenes().has('herald'));
});

test('compact mode and «Не турбувати» show only the box', async (t) => {
  await t.test('compact', async (t) => {
    const pet = await withUpdate(t);
    pet.program('C:\\x\\Code.exe');
    await pet.run(30000);
    // Before the program counts as in front the parcel may have started; compact mode cuts it off.
    const after = pet.frames().slice(pet.frames().findIndex((frame) => frame.small));
    for (const frame of after) assert.ok(!['parcel', 'herald'].includes(frame.scene) && frame.name !== 'Є оновлення!', frame.scene);
    assert.deepStrictEqual([pet.last().small, pet.last().box], [true, true]);
  });
  await t.test('do not disturb', async (t) => {
    const pet = await withUpdate(t, { dnd: -1 });
    await pet.run(30000);
    for (const scene of ['parcel', 'herald', 'sign']) assert.ok(!pet.scenes().has(scene), scene);
    assert.deepStrictEqual([pet.last().scene, pet.last().box, pet.last().mark], ['alert', true, null]);
    assert.strictEqual(pet.window().isVisible(), true);
  });
});

test('a video or game gets no courier and no walk, only the box', async (t) => {
  const pet = await withUpdate(t);
  pet.game('C:\\Steam\\steamapps\\common\\x\\x.exe');
  await pet.run(30000);
  for (const scene of ['parcel', 'herald', 'sign']) assert.ok(!pet.scenes().has(scene), scene);
  assert.strictEqual(pet.last().box, true);
});

test('a question of Claude breaks the walk off at once and hides the box', async (t) => {
  const pet = await withUpdate(t);
  for (let i = 0; i < 60 && pet.last().scene !== 'herald'; i += 1) await pet.run(500);
  assert.strictEqual(pet.last().scene, 'herald');
  pet.ask(true);
  await pet.run(3000);
  assert.deepStrictEqual([pet.last().scene, Boolean(pet.last().box)], ['ask', false]);
});

test('the box shows the news as text; only «Завантажити» opens the fixed page', async (t) => {
  await t.test('later', async (t) => {
    const pet = await withUpdate(t, {}, 1);
    await pet.run(30000);
    pet.openBox();
    await pet.run(1000);
    assert.strictEqual(pet.asked.length, 1);
    assert.deepStrictEqual(pet.asked[0].buttons, ['Завантажити', 'Пізніше']);
    assert.strictEqual(pet.asked[0].cancelId, 1);
    assert.ok(pet.asked[0].detail.includes(`Що нового:\n• ${LINE}`));
    assert.ok(!pet.asked[0].detail.includes(TITLE));
    assert.deepStrictEqual(pet.opened, []);
    assert.strictEqual(pet.last().box, true); // the box stays
  });
  await t.test('a release without news', async (t) => {
    const pet = await withUpdate(t, {}, 1, [{ sha: NEW, commit: { message: TITLE } }, { sha: OLD, commit: { message: 'old' } }]);
    await pet.run(30000);
    pet.openBox();
    await pet.run(1000);
    assert.ok(pet.asked[0].detail.startsWith('Вийшла нова версія. Опису змін для неї немає.'));
    assert.ok(!pet.asked[0].detail.includes('•') && !pet.asked[0].detail.includes(TITLE));
  });
  await t.test('download', async (t) => {
    const pet = await withUpdate(t, {}, 0);
    await pet.run(30000);
    pet.openBox();
    await pet.run(1000);
    assert.deepStrictEqual(pet.opened, ['https://github.com/Eduardh287/personazhyk']);
  });
});

test('after the update the box is unpacked once, and then there is no box', async (t) => {
  const pet = await withUpdate(t, {
    versionFound: { at: 1, from: 'c'.repeat(40), latest: OLD, news: ['Нова шапка'], delivered: true, hand: true },
  });
  await pet.run(30000);
  // The copy is what was told of, and GitHub has moved on since: unpack, then the next parcel.
  assert.ok(pet.scenes().has('unbox'));
  assert.ok(pet.notes().includes('Оновився! Нове:\nНова шапка'));
  assert.strictEqual(pet.saved().versionFound.arrived, null);
});

const asks = (session) => ({ hook_event_name: 'PermissionRequest', session_id: session });
const over = (session) => ({ hook_event_name: 'SessionEnd', session_id: session });

// Steps on until the pet shows this scene.
async function until(pet, scene) {
  for (let i = 0; i < 60 && pet.last()?.scene !== scene; i += 1) await pet.run(500);
  assert.strictEqual(pet.last().scene, scene);
}

// The box is drawn beside a standing pet only, so for a look at it the pet must not be off on one of
// its own runs, which are picked by chance.
const stands = (t) => t.mock.method(Math, 'random', () => 0.3);

test('a walk cut short still counts: the courier does not come again, the box stays', async (t) => {
  stands(t);
  const pet = await withUpdate(t);
  await until(pet, 'herald');
  assert.strictEqual(pet.saved().versionFound.delivered, true);
  pet.event(asks('s1'));
  await pet.run(3000);
  const from = pet.frames().length;
  pet.event(over('s1'));
  await pet.run(30000);
  assert.ok(!pet.frames().slice(from).some((frame) => frame.scene === 'parcel'));
  assert.strictEqual(pet.last().box, true);
});

test('a courier cut short during his own scene comes again', async (t) => {
  const pet = await withUpdate(t);
  await until(pet, 'parcel');
  pet.event(asks('s1'));
  await pet.run(3000);
  assert.notStrictEqual(pet.saved().versionFound.delivered, true);
  const from = pet.frames().length;
  pet.event(over('s1'));
  await pet.run(30000);
  assert.ok(pet.frames().slice(from).some((frame) => frame.scene === 'parcel'));
});

test('«Режим роботи»: Telegram is full size until ticked, the tray switch stops it everywhere', async (t) => {
  const pet = await start(t, { tourSeen: true });
  const small = () => {
    pet.run(40000);
    return pet.last().small;
  };
  pet.program('C:\\x\\Telegram.exe');
  assert.strictEqual(small(), false);
  pet.launcher.change('workProgram', { id: 'telegram', on: true });
  assert.strictEqual(small(), true);
  pet.program('C:\\x\\Code.exe');
  assert.strictEqual(small(), true);
  assert.ok(pet.menu().includes('Режим роботи'));
  pet.launcher.change('compact', false);
  assert.strictEqual(small(), false);
  assert.strictEqual(pet.saved().workPrograms.telegram, true);
  assert.throws(() => pet.launcher.change('workProgram', { id: 'chrome', on: true }));
  assert.throws(() => pet.launcher.change('workProgram', { id: 'vscode', on: 'yes' }));
});

test('a question of another session cuts the courier and hides the box', async (t) => {
  const pet = await withUpdate(t);
  pet.event({ hook_event_name: 'UserPromptSubmit', session_id: 's1' });
  pet.event(over('s1'));
  await until(pet, 'parcel');
  // The pet's own session stays the first one; the second asks.
  pet.event({ hook_event_name: 'UserPromptSubmit', session_id: 's1' });
  pet.event(asks('s2'));
  await pet.run(3000);
  assert.ok(!['parcel', 'herald'].includes(pet.last().scene), pet.last().scene);
  assert.strictEqual(Boolean(pet.last().box), false);
});

test('the box hides while only another session asks', async (t) => {
  stands(t);
  const pet = await withUpdate(t);
  await pet.run(30000);
  assert.strictEqual(pet.last().box, true);
  pet.event(asks('s2'));
  await pet.run(2000);
  assert.strictEqual(Boolean(pet.last().box), false);
  pet.event(over('s2'));
  await pet.run(10000);
  assert.strictEqual(pet.last().box, true);
});

test('under «Не турбувати» a question leaves only the «?», then the box is back', async (t) => {
  const pet = await withUpdate(t, { dnd: -1 });
  await pet.run(5000);
  assert.strictEqual(pet.last().box, true);
  pet.event(asks('s1'));
  await pet.run(2000);
  assert.deepStrictEqual([pet.last().scene, Boolean(pet.last().box), Boolean(pet.last().mark?.ask)], ['alert', false, true]);
  pet.event(over('s1'));
  await pet.run(2000);
  assert.deepStrictEqual([pet.last().box, pet.last().mark], [true, null]);
});

test('«Пізніше» in compact mode counts as seen: no courier afterwards', async (t) => {
  const pet = await withUpdate(t, { clicks: { '*desktop': true } });
  await pet.run(5000);
  assert.deepStrictEqual([pet.last().small, pet.last().box], [true, true]);
  pet.openBox();
  await pet.run(1000);
  assert.strictEqual(pet.saved().versionFound.delivered, true);
  const from = pet.frames().length;
  pet.program('C:\\x\\notepad.exe');
  await pet.run(40000);
  const after = pet.frames().slice(from);
  assert.ok(after.some((frame) => !frame.small));
  assert.ok(!after.some((frame) => ['parcel', 'herald'].includes(frame.scene)));
});

test('after unpacking, with nothing newer, there is no box', async (t) => {
  const found = { at: 1, from: 'c'.repeat(40), latest: OLD, news: ['A new hat'], delivered: true };
  const pet = await withUpdate(t, { versionFound: found }, 1, [{ sha: OLD, commit: { message: 'old' } }]);
  await pet.run(30000);
  assert.ok(pet.scenes().has('unbox'));
  assert.ok(!pet.scenes().has('parcel'));
  assert.ok(!pet.frames().some((frame) => frame.box));
});

test('a save that fails is told in the settings window and tried again', async (t) => {
  const pet = await start(t, { tourSeen: true });
  const real = fs.openSync;
  let broken = true;
  t.mock.method(fs, 'openSync', (name, ...rest) => {
    if (broken && String(name).endsWith('settings.json.tmp')) throw Object.assign(new Error('EPERM'), { code: 'EPERM' });
    return real(name, ...rest);
  });
  pet.pick('Спокійний режим', true);
  assert.match(pet.launcher.settingsWarning(), /Не вдалося зберегти/);
  broken = false;
  pet.run(6000);
  assert.strictEqual(pet.launcher.settingsWarning(), '');
  assert.strictEqual(pet.saved().calm, true);
});

test('a step that fails is noted once and does not stop the pet', async (t) => {
  let broken = false;
  const ledges = require('../src/lib/ledges');
  const pet = await start(t, { tourSeen: true }, undefined, {
    fakes: {
      './lib/ledges': { ...ledges, findLedges: (...args) => {
        if (broken) throw new Error('boom');
        return ledges.findLedges(...args);
      } },
    },
  });
  broken = true;
  pet.run(10000);
  assert.strictEqual(pet.errors().split('boom\n').length, 2, pet.errors());
  broken = false;
  pet.ask(true);
  pet.run(2000);
  assert.strictEqual(pet.last().scene, 'ask');
});

const celebrated = (pet, from) => pet.frames().slice(from).some((m) => m.scene === 'celebrate');
const turn = (pet, name) => pet.event({ hook_event_name: name, session_id: 's1' });

test('an interrupted or failed turn is not celebrated, a finished one is', async (t) => {
  const pet = await start(t, { tourSeen: true });
  pet.run(5000);
  for (const [name, party] of [['Interrupt', false], ['StopFailure', false], ['SessionEnd', false], ['Stop', true]]) {
    turn(pet, 'UserPromptSubmit');
    pet.run(20000);
    const from = pet.frames().length;
    turn(pet, name);
    pet.run(8000);
    assert.strictEqual(celebrated(pet, from), party, name);
  }
});

test('work that ended while the pet was stopped or «Не турбувати» was on is not celebrated later', async (t) => {
  for (const [off, on] of [[(p) => p.launcher.setStopped(true), (p) => p.launcher.setStopped(false)],
    [(p) => p.launcher.change('dnd', 'on'), (p) => p.launcher.change('dnd', 'off')]]) {
    await t.test('', async (sub) => {
      const pet = await start(sub, { tourSeen: true });
      turn(pet, 'UserPromptSubmit');
      pet.run(20000);
      off(pet);
      turn(pet, 'Stop');
      pet.run(3 * 60 * 1000);
      const from = pet.frames().length;
      on(pet);
      pet.run(8000);
      assert.ok(!celebrated(pet, from));
    });
  }
});

test('new work after a stop does not count the old one', async (t) => {
  const pet = await start(t, { tourSeen: true });
  turn(pet, 'UserPromptSubmit');
  pet.run(1000);
  pet.launcher.setStopped(true);
  turn(pet, 'Stop');
  pet.run(2 * 60 * 60 * 1000);
  turn(pet, 'UserPromptSubmit');
  const from = pet.frames().length;
  pet.launcher.setStopped(false);
  pet.run(5000);
  assert.ok(!pet.frames().slice(from).some((m) => m.scene === 'energy'), 'old work taken for new');
});

// The computer's clock, apart from the timers: it can jump while they stand still.
function wallClock(t) {
  const timers = Date.now;
  let off = 0;
  t.mock.method(Date, 'now', () => timers() + off);
  return (ms) => { off += ms; };
}
const HOURS = 60 * 60 * 1000;

test('a question and a running job survive the sleep of the computer', async (t) => {
  const pet = await start(t, { tourSeen: true });
  pet.ask(true);
  pet.event({ hook_event_name: 'UserPromptSubmit', session_id: 's2' });
  pet.run(2000);
  wallClock(t)(3 * HOURS);
  pet.run(2000);
  assert.strictEqual(pet.launcher.status().claude, 'ask');
  pet.ask(false);
  assert.strictEqual(pet.launcher.status().claude, 'work');
  assert.strictEqual(pet.errors(), '');
});

test('an event before the first step after waking does not expire the others', async (t) => {
  const pet = await start(t, { tourSeen: true });
  pet.ask(true);
  wallClock(t)(3 * HOURS);
  pet.event({ hook_event_name: 'UserPromptSubmit', session_id: 's2' });
  assert.strictEqual(pet.launcher.status().claude, 'ask');
});

test('a clock set back freezes nothing', async (t) => {
  const pet = await start(t, { tourSeen: true });
  pet.run(5000);
  const jump = wallClock(t);
  pet.launcher.playPreview('dance');
  jump(-2 * HOURS);
  pet.run(20000);
  assert.strictEqual(pet.launcher.status().preview, null);
  pet.launcher.mouse('play');
  pet.run(2000);
  jump(-2 * HOURS);
  pet.run(40000);
  assert.strictEqual(pet.launcher.status().playing, false);
});

test('a game or video does not count the time the computer slept', async (t) => {
  const pet = await start(t, { tourSeen: true });
  const jump = wallClock(t);
  pet.game('D:\\steamapps\\common\\x\\x.exe');
  pet.run(5000);
  jump(3 * HOURS);
  pet.run(5000);
  assert.ok(!pet.frames().some((m) => m.scene === 'break'));
});

test('a cloud signal sent while the computer slept is heard as of waking', async (t) => {
  let hear;
  const cloud = require('../src/lib/cloud');
  const pet = await start(t, { tourSeen: true }, undefined, {
    fakes: { './lib/cloud': { ...cloud, createCloud: ({ onEvents }) => { hear = onEvents; return { update() {}, status: () => ({}) }; } } },
  });
  const sent = Date.now() + 60000;
  wallClock(t)(3 * HOURS);
  hear([{ event: { hook_event_name: 'UserPromptSubmit', session_id: 'cloud:1', cloud: true }, at: sent }]);
  assert.strictEqual(pet.launcher.status().claude, 'work');
});

const askApp = (pet, id) => pet.event({ hook_event_name: 'PermissionRequest', session_id: id, from: 'app' });
const A = '11111111-1111-1111-1111-111111111111';
const B = '22222222-2222-2222-2222-222222222222';

test('a click on «?» opens the session clicked, even if another asks by then', async (t) => {
  const opened = [];
  const pet = await start(t, { tourSeen: true }, undefined, { openExternal: async (url) => opened.push(url) });
  askApp(pet, A);
  pet.run(2000);
  pet.click();
  pet.event({ hook_event_name: 'SessionEnd', session_id: A });
  askApp(pet, B);
  pet.run(4000);
  assert.deepStrictEqual(opened, [`claude://code/continue?session=${A}`]);
});

test('a fifth quick click after the four opens nothing', async (t) => {
  const opened = [];
  const pet = await start(t, { tourSeen: true }, undefined, { openExternal: async (url) => opened.push(url) });
  askApp(pet, A);
  pet.run(2000);
  for (let i = 0; i < 5; i += 1) {
    pet.click();
    pet.run(100);
  }
  pet.run(5000);
  assert.deepStrictEqual(opened, []);
});

test('the desks beside stand clear of the box of an update', async (t) => {
  let crew;
  const versions = {
    ...newversion,
    installedBuild: async () => ({ commit: OLD, archive: true }),
    createVersionCheck: (options) => newversion.createVersionCheck({ ...options, get: async () => PENDING }),
  };
  const pet = await start(t, { versionCheck: true, tourSeen: true }, undefined, {
    fakes: {
      './lib/newversion': versions,
      './helpers-window': { createHelpers: (options) => { crew = options; return { update() {}, clear() {}, busy: () => false }; } },
    },
  });
  for (let i = 0; i < 80; i += 1) {
    pet.run(500);
    await new Promise(setImmediate);
  }
  assert.strictEqual(pet.last().box, true);
  // The first desk starts `gap` px from the pet's middle; the box must end before that.
  const reach = (9 - gridOf({ scene: 'work', box: true }).x) * CELL;
  assert.ok(crew.gap() >= reach, `${crew.gap()} < ${reach}`);
});

test('wide letters and emoji in the name get the room they need', async (t) => {
  const room = async (name) => {
    let width;
    await t.test(name, async (t) => {
      // Breakfast goes by the local hour, so the scene is the same in every time zone. The pastime
      // at start()'s noon depends on the absolute time, and some pictures are wider than a name.
      const pet = await start(t, { name, tourSeen: true }, new Date(2026, 4, 5, 8, 0));
      width = pet.window().getBounds().width;
    });
    return width;
  };
  // What a name takes, at the least, in 600 11px Segoe UI: the pill's own padding is 10 px.
  for (const [name, wide] of [['WWWWWWWWWWWW', 12 * 11], ['ЩЩЩЩЩЩЩЩЩЩЩЩ', 12 * 11], ['🦋🦋🦋🦋🦋🦋', 6 * 15], ['漢字漢字漢字漢字漢字漢字', 12 * 11]]) {
    assert.ok(await room(name) >= wide + 10, name);
  }
  // An ordinary name asks for no more than before.
  assert.strictEqual(await room('Мурчик Базил'), 12 * 8 + 12);
});

test('a clock set back does not stretch the hour of «Не турбувати»', async (t) => {
  const pet = await start(t, { tourSeen: true });
  const jump = wallClock(t);
  pet.launcher.change('dnd', 'hour');
  jump(30 * 60 * 1000);
  pet.run(2000);
  jump(-10 * 60 * 1000);
  pet.run(2000);
  // Some forty minutes of the computer's clock were left; they are thirty again.
  jump(31 * 60 * 1000);
  pet.run(2000);
  assert.strictEqual(pet.launcher.status().dnd, 'off');
});

// Settings that cannot be read while the pet starts, and can once unlock() is called.
async function startLocked(t, argv = []) {
  const real = fs.readFileSync;
  let locked = true;
  t.mock.method(fs, 'readFileSync', (name, ...rest) => {
    if (locked && /pet-main-.*settings\.json$/.test(String(name))) throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' });
    return real(name, ...rest);
  });
  const whole = process.argv;
  process.argv = [...whole, ...argv];
  t.after(() => { process.argv = whole; });
  const calls = [];
  const on = {};
  const app = {
    relaunch: (options) => calls.push(options?.args.includes('--settings-restarted') ? 'relaunch once' : 'relaunch'),
    quit: () => calls.push('quit'),
    on: (name, handler) => { (on[name] ??= []).push(handler); },
  };
  const pet = await start(t, { name: 'Боря', tourSeen: false, versionCheck: false }, undefined, { app });
  const emit = (name) => on[name]?.forEach((handler) => handler());
  return { pet, calls, emit, unlock: () => { locked = false; } };
}

test('settings that could not be read at start are not overwritten, and the pet restarts with them', async (t) => {
  const { pet, calls, unlock } = await startLocked(t);
  assert.match(pet.launcher.settingsWarning(), /не читається/);
  pet.run(START_AFTER + 2000);
  assert.strictEqual(bubble(pet), -1); // no tour for somebody whose settings are not known
  unlock();
  pet.run(5 * 60 * 1000);
  assert.deepStrictEqual(calls, ['relaunch once', 'quit']);
  pet.pick('Спокійний режим', true); // nothing more is saved over what was read
  assert.strictEqual(pet.saved().name, 'Боря');
  assert.strictEqual(pet.saved().calm, false);
});

test('settings read while the pet quits are saved, and it does not come back', async (t) => {
  const { pet, calls, emit, unlock } = await startLocked(t);
  unlock();
  emit('before-quit');
  emit('will-quit');
  assert.deepStrictEqual(calls, []);
  assert.strictEqual(pet.saved().name, 'Боря');
});

test('a pet restarted for its settings never restarts again, it asks to be restarted', async (t) => {
  const { pet, calls, unlock } = await startLocked(t, ['--settings-restarted']);
  unlock();
  pet.run(5 * 60 * 1000);
  assert.deepStrictEqual(calls, []);
  assert.match(pet.launcher.settingsWarning(), /запустіть його знову/);
  assert.doesNotMatch(pet.launcher.settingsWarning(), /не читається/);
  assert.strictEqual(pet.saved().name, 'Боря');
});

test('a cloud session heard after the clock was set back does not hang', async (t) => {
  let hear;
  const cloud = require('../src/lib/cloud');
  const pet = await start(t, { tourSeen: true }, undefined, {
    fakes: { './lib/cloud': { ...cloud, createCloud: ({ onEvents }) => { hear = onEvents; return { update() {}, status: () => ({}) }; } } },
  });
  const jump = wallClock(t);
  jump(3 * HOURS); // slept
  pet.run(2000);
  jump(-2 * HOURS);
  pet.run(2000);
  hear([{ event: { hook_event_name: 'UserPromptSubmit', session_id: 'cloud:1', cloud: true }, at: Date.now() }]);
  assert.strictEqual(pet.launcher.status().claude, 'work');
  pet.run(31 * 60 * 1000);
  assert.strictEqual(pet.launcher.status().claude, 'idle');
});
