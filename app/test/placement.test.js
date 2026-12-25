// Window placement on Linux with a made-up compositor: it lays two monitors out one way, the X
// server the other way round, and shifts each window by the difference for the monitor it was
// created on. No real system, window or tool is used.
const test = require('node:test');
const assert = require('node:assert');
const { createPlacement } = require('../src/lib/platform/placement');
const { findHyprctl, parseMonitors, parseClients, watchedWindows } = require('../src/lib/platform/hyprland');
const { startLinuxWatch } = require('../src/lib/platform/linux-watch');
const { toolNotice, collect } = require('../src/lib/platform/diagnostics');

const PID = 4242;
const env = { WAYLAND_DISPLAY: 'wayland-0', DISPLAY: ':0', HYPRLAND_INSTANCE_SIGNATURE: 'test' };
const size = { width: 120, height: 100 };
const monitor = (id, x, extra = {}) => ({
  id, x, y: 0, width: 1920, height: 1080, scale: 1, transform: 0, reserved: [0, 30, 0, 0],
  activeWorkspace: { id: id + 1 }, specialWorkspace: { id: 0 }, ...extra,
});

// Electron's view: the same two monitors, the other way round.
function electronScreen(count = 2) {
  const listeners = {};
  const displays = [{ id: 11, x: 1920 }, { id: 12, x: 0 }].slice(0, count).map(({ id, x }) => {
    const bounds = { x, y: 0, width: 1920, height: 1080 };
    return { id, scaleFactor: 1, bounds, workArea: bounds };
  });
  const screen = {
    pointer: { x: 0, y: 0 },
    getAllDisplays: () => displays,
    getPrimaryDisplay: () => displays[0],
    getCursorScreenPoint: () => screen.pointer,
    on: (event, fn) => { listeners[event] = fn; },
  };
  return screen;
}

function compositor() {
  const system = {
    monitors: [monitor(0, 0), monitor(1, 1920)], windows: [], calls: [], lua: true, refuses: false, broken: false,
    scale: 1, now: () => 0, delay: 0,
  };
  // What has reached the compositor: the newest request at least "delay" ms old.
  const arrived = (w) => (w.history.filter((h) => system.now() - h.at >= system.delay).at(-1) ?? w.history[0]).req;
  const place = (w, req) => ({
    x: Math.round(req.x / system.scale + w.shift), y: Math.round(req.y / system.scale),
    width: Math.round(req.width / system.scale), height: Math.round(req.height / system.scale),
  });
  const clients = () => system.windows.map((w, i) => {
    const real = place(w, arrived(w));
    return {
      address: `0x${i + 1}00`, pid: PID, title: w.title, at: [real.x, real.y], size: [real.width, real.height],
      workspace: { id: 1 }, mapped: true, hidden: false, floating: true, pinned: w.pinned, fullscreen: 0, focusHistoryID: 1,
    };
  });
  // Hyprland 0.55+ with a Lua config reads a dispatcher as Lua, older ones as words.
  const dispatch = (args) => {
    const lua = /^hl\.dsp\.window\.pin\(\{ action = "enable", window = "address:0x(\d+)" \}\)$/.exec(args[1]);
    const words = args[1] === 'pin' && /^address:0x(\d+)$/.exec(args[2]);
    const match = system.lua ? args.length === 2 && lua : words;
    if (system.refuses || !match) return 'error: invalid dispatcher\n';
    const window = system.windows[Number(match[1]) / 100 - 1];
    window.pinned = system.lua ? true : !window.pinned;
    return 'ok\n';
  };
  const answer = (args) => {
    if (system.broken) throw new Error('no socket');
    system.calls.push(args.join(' '));
    if (args[0] === 'dispatch') return dispatch(args);
    return JSON.stringify(args.includes('monitors') ? system.monitors : clients());
  };
  system.hyprctl = { run: async (args) => answer(args), runSync: answer };
  // A window as Electron offers it: getBounds repeats what was asked for.
  system.window = (shift) => {
    const state = { req: { x: 0, y: 0, ...size }, shift, pinned: false, title: '', on: {}, everywhere: false, visible: true, zoom: 1 };
    state.history = [{ req: state.req, at: -Infinity }];
    state.win = {
      setBounds: (b) => {
        state.req = { ...state.req, ...b };
        state.history.push({ req: state.req, at: system.now() });
      },
      getBounds: () => ({ ...state.req }),
      setTitle: (title) => { state.title = title; },
      setVisibleOnAllWorkspaces: (on) => { state.everywhere = on; },
      isVisible: () => state.visible,
      isDestroyed: () => false,
      on: (event, fn) => { state.on[event] = fn; },
      webContents: { setZoomFactor: (k) => { state.zoom = k; }, on() {} },
    };
    system.windows.push(state);
    return state;
  };
  system.real = (w) => place(w, arrived(w));
  return system;
}

function setup({ electron = electronScreen(), system = compositor(), ...options } = {}) {
  let time = 10000;
  system.now = () => time;
  const screen = createPlacement(electron, { platform: 'linux', env, ownPid: PID, hyprctl: system.hyprctl, now: () => time, auto: false, ...options });
  const look = async (times = 1) => {
    for (let i = 0; i < times; i++) {
      time += 300;
      await screen.tick();
    }
  };
  const wait = (ms) => { time += ms; };
  return { screen, electron, system, look, wait };
}

test('outside Linux Electron\'s own screen is used', () => {
  const electron = electronScreen();
  assert.strictEqual(createPlacement(electron, { platform: 'win32', env }), electron);
});

test('hyprctl is used only in a Hyprland session that has it', () => {
  const which = () => '/usr/bin/hyprctl';
  assert.ok(findHyprctl({ env, platform: 'linux', which }));
  assert.strictEqual(findHyprctl({ env: {}, platform: 'linux', which }), null);
  assert.strictEqual(findHyprctl({ env, platform: 'linux', which: () => null }), null);
  assert.strictEqual(findHyprctl({ env, platform: 'win32', which }), null);
});

test('monitors are read with bars, scale and rotation', () => {
  const [first, second] = parseMonitors(JSON.stringify([
    monitor(1, 1280, { transform: 1 }), monitor(0, 0, { scale: 1.5 }), monitor(2, 9000, { disabled: true }),
  ]));
  assert.deepStrictEqual(first.bounds, { x: 0, y: 0, width: 1280, height: 720 });
  assert.deepStrictEqual(first.workArea, { x: 0, y: 30, width: 1280, height: 690 });
  assert.deepStrictEqual([second.bounds.width, second.bounds.height], [1080, 1920]);
  assert.throws(() => parseMonitors('[]'));
});

test('a shifted window is read back and put where it was meant to be', async () => {
  const { screen, system, look } = setup();
  const pet = system.window(-1920); // created on the monitor that X11 puts on the right
  screen.manage(pet.win, 'pet');
  pet.win.setBounds({ x: 1710, y: 900, ...size });
  assert.strictEqual(system.real(pet).x, -210); // off screen, as seen on a real system
  await look(5);
  assert.strictEqual(system.real(pet).x, 1710);
  assert.strictEqual(pet.win.getBounds().x, 1710); // the app never sees the correction
  assert.deepStrictEqual(screen.status().shift, { x: 1920, y: 0 });
  assert.ok(pet.everywhere);

  // A further move is already right, on either monitor.
  pet.win.setBounds({ x: 2900, y: 900 });
  assert.strictEqual(system.real(pet).x, 2900);

  // The compositor moves the window to its other monitor's shift: corrected again.
  pet.shift = 1920;
  await look(5);
  assert.strictEqual(system.real(pet).x, 2900);
  assert.strictEqual(screen.status().lost, false);
});

test('each window has its own shift, and only our titles tell them apart', async () => {
  const { screen, system, look } = setup();
  const pet = system.window(-1920);
  const row = system.window(1920);
  screen.manage(pet.win, 'pet');
  screen.manage(row.win, 'row', { x: 300, y: 800, width: 400, height: 100 });
  pet.win.setBounds({ x: 500, y: 900 });
  await look(5);
  assert.deepStrictEqual([system.real(pet).x, system.real(row).x], [500, 300]);
});

test('the pointer is given in the same coordinates as the windows', async () => {
  const { screen, electron, system, look } = setup();
  const pet = system.window(-1920);
  screen.manage(pet.win, 'pet');
  pet.win.setBounds({ x: 500, y: 900 });
  await look(5);
  // 10 px into the pet: X11 reports it beside the position that was asked for.
  electron.pointer = { x: pet.req.x + 10, y: pet.req.y + 20 };
  assert.deepStrictEqual(screen.getCursorScreenPoint(), { x: 510, y: 920 });
});

const dispatched = (system) => system.calls.filter((c) => c.startsWith('dispatch'));
const LUA = 'dispatch hl.dsp.window.pin({ action = "enable", window = "address:0x100" })';

test('a window is pinned once: the Lua way, or the word way on an older Hyprland', async () => {
  for (const [lua, calls] of [[true, [LUA]], [false, [LUA, 'dispatch pin address:0x100']]]) {
    const { screen, system, look } = setup();
    system.lua = lua;
    const pet = system.window(0);
    screen.manage(pet.win, 'pet');
    pet.win.setBounds({ x: 500, y: 900 });
    await look(8);
    assert.deepStrictEqual(dispatched(system), calls);
    assert.strictEqual(pet.pinned, true); // the toggle was not asked twice
    assert.strictEqual(screen.status().unpinned, false);
  }
});

test('a window that cannot be pinned is said so, after a few tries', async () => {
  const { screen, system, look } = setup();
  system.refuses = true;
  const pet = system.window(0);
  screen.manage(pet.win, 'pet');
  pet.win.setBounds({ x: 500, y: 900 });
  await look(10);
  assert.strictEqual(dispatched(system).length, 4);
  assert.match(screen.status().lastError, /invalid dispatcher/);
  assert.match(screen.status().text, /Не вдалося закріпити/);
});

test('a window that cannot be brought back on screen is never silently lost', async () => {
  const { screen, system, look } = setup();
  const pet = system.window(0);
  screen.manage(pet.win, 'pet');
  let lost = 0;
  screen.onLost(() => { lost += 1; });
  Object.defineProperty(pet, 'shift', { get: () => -9000 - pet.req.x }); // whatever is asked for
  pet.win.setBounds({ x: 500, y: 900 });
  await look(60);
  assert.strictEqual(lost, 1);
  assert.strictEqual(screen.status().lost, true);
  assert.match(screen.status().text, /поза екраном/);
});

test('a window that cannot reach another monitor is kept where it is seen', async () => {
  const { screen, system, look } = setup();
  const pet = system.window(0);
  screen.manage(pet.win, 'pet');
  // The compositor holds the window on its first monitor.
  Object.defineProperty(pet, 'shift', { get: () => Math.min(0, 1800 - pet.req.x) });
  pet.win.setBounds({ x: 2900, y: 900 });
  await look(60);
  assert.strictEqual(screen.status().confined, true);
  assert.strictEqual(screen.status().lost, false);
  assert.strictEqual(system.real(pet).x, 1800);
  assert.strictEqual(pet.win.getBounds().x, 1800);
});

test('without the real layout the pet keeps to one monitor and can be moved on', () => {
  const electron = electronScreen();
  const screen = createPlacement(electron, { platform: 'linux', env, hyprctl: null });
  screen.prefer({ x: 100, y: 500 });
  assert.deepStrictEqual(screen.getAllDisplays().map((d) => d.id), [12]);
  assert.strictEqual(screen.getDisplayMatching({ x: 3000, y: 0, ...size }).id, 12);
  assert.strictEqual(screen.status().unverified, true);
  assert.match(screen.status().text, /одного монітора/);
  const spot = screen.recover({ x: 100, y: 500 }, size);
  assert.deepStrictEqual(spot, { x: 1920 + 1920 - 120 - 40, y: 980 });
  assert.deepStrictEqual(screen.getAllDisplays().map((d) => d.id), [11]);
  screen.recover(spot, size);
  assert.deepStrictEqual(screen.getAllDisplays().map((d) => d.id), [12]); // and round again

  const x11 = createPlacement(electron, { platform: 'linux', env: { DISPLAY: ':0' } });
  assert.strictEqual(x11.getAllDisplays().length, 2);
  assert.strictEqual(x11.status().several, false);
  const one = createPlacement(electronScreen(1), { platform: 'linux', env, hyprctl: null });
  assert.strictEqual(one.status().text, '');
});

test('a hyprctl that does not answer falls back to one monitor', async () => {
  const broken = compositor();
  broken.broken = true;
  const { screen } = setup({ system: broken });
  assert.strictEqual(screen.getAllDisplays().length, 1);
  assert.strictEqual(screen.hyprctl, null);
  assert.match(screen.status().lastError, /no socket/);

  const later = setup();
  assert.strictEqual(later.screen.getAllDisplays().length, 2);
  later.system.broken = true;
  await later.look(3);
  assert.strictEqual(later.screen.getAllDisplays().length, 1);
  later.system.broken = false;
  await later.look();
  assert.strictEqual(later.screen.getAllDisplays().length, 2);
});

const client = (address, extra = {}) => ({
  address, pid: 7, title: 'SECRET title', at: [0, 0], size: [800, 600], workspace: { id: 1 }, mapped: true,
  hidden: false, floating: false, pinned: false, fullscreen: 0, focusHistoryID: 3, ...extra,
});

test('the watcher takes Hyprland\'s window list and keeps no title', async () => {
  const screens = parseMonitors(JSON.stringify([monitor(0, 0, { reserved: [0, 0, 0, 0] })]));
  const list = JSON.stringify([
    client('0x10'),
    client('0x20', { fullscreen: 2, at: [0, 0], size: [1920, 1080], focusHistoryID: 0 }),
    client('0x30', { workspace: { id: 9 } }),
    client('0x40', { fullscreen: true, fullscreenMode: 1 }),
  ]);
  const clients = parseClients(list, PID);
  assert.ok(!JSON.stringify(clients).includes('SECRET'));
  const seen = watchedWindows(clients, screens);
  assert.strictEqual(seen.active, 0x20);
  assert.deepStrictEqual(seen.windows.map((w) => [w.id, w.props.fullscreen, w.props.maximized]),
    [[0x20, true, false], [0x10, false, false], [0x40, false, true]]);

  const reports = [];
  const watcher = startLinuxWatch({
    hyprctl: { run: async (args) => (args.includes('monitors') ? JSON.stringify([monitor(0, 0)]) : list) },
    monitors: () => [screens[0].bounds], env: { DISPLAY: ':0' }, ownPid: PID, which: () => null,
    exeOf: () => '/usr/bin/app', spawnChild: () => assert.fail('nothing to spawn'), onReport: (r) => reports.push(r), interval: 1000,
  });
  await new Promise((resolve) => setTimeout(resolve, 350));
  watcher.stop();
  assert.strictEqual(reports[0].screens[0].full, true);
  assert.strictEqual(reports[0].windows.length, 3);
  assert.ok(!JSON.stringify([reports, watcher.status()]).includes('SECRET'));
  assert.strictEqual(toolNotice(watcher.status()), '');
});

test('a missing xwininfo is named with its package', () => {
  const tools = { xprop: '/usr/bin/xprop', xwininfo: null };
  assert.match(toolNotice({ tools }), /xwininfo.*xorg-xwininfo/);
  assert.strictEqual(toolNotice({ tools: { ...tools, xwininfo: 'x' } }), '');
  assert.strictEqual(toolNotice(null), '');
  const { rows } = collect({
    appDir: '/a', version: '1', electron: '45', hooks: 'no', petState: 'shown', errorLog: '/log',
    watcher: { tools, windows: 0, players: 0, reports: 0, x11: true },
    placement: { hyprland: true, shift: { x: 1920, y: 0 } }, platform: 'linux', env, argv: ['e', '--ozone-platform=x11'],
    home: '/home/u', user: 'someone', commit: '', read: () => { throw new Error('ENOENT'); }, exists: () => false,
  });
  const table = Object.fromEntries(rows);
  assert.match(table['Увага'], /xwininfo/);
  assert.match(table['Положення вікон'], /Hyprland.*зсув 1920, 0/);
});

test('a window the compositor does not list is reported, and the pet keeps to one monitor', async () => {
  const { screen, system, look } = setup();
  const pet = system.window(0);
  screen.manage(pet.win, 'pet');
  pet.win.setBounds({ x: 500, y: 900 });
  let told = 0;
  screen.onLost(() => { told += 1; });
  pet.title = 'something else';
  await look(12);
  assert.strictEqual(told, 1);
  assert.strictEqual(screen.getAllDisplays().length, 1);
  assert.match(screen.status().text, /Не вдається перевірити/);
});

for (const scale of [1.6, 2]) {
  test(`unscaled XWayland on a monitor of scale ${scale}: position, size, zoom and pointer`, async () => {
    const { screen, electron, system, look } = setup();
    system.scale = scale;
    const pet = system.window(-960);
    screen.manage(pet.win, 'pet');
    pet.win.setBounds({ x: 700, y: 400, ...size });
    await look(8);
    const at = system.real(pet); // whole pixels: one off at most
    assert.ok(Math.abs(at.x - 700) <= 1 && Math.abs(at.y - 400) <= 1, `${at.x}, ${at.y}`);
    assert.deepStrictEqual([at.width, at.height], [size.width, size.height]);
    assert.strictEqual(pet.zoom, scale);
    assert.deepStrictEqual(pet.win.getBounds(), { x: 700, y: 400, ...size });
    assert.strictEqual(screen.status().scale, scale);

    // A later move and another size are right at once.
    pet.win.setBounds({ x: 900, y: 380, width: 184, height: 120 });
    const moved = system.real(pet);
    assert.ok(Math.abs(moved.x - 900) <= 1 && Math.abs(moved.y - 380) <= 1, `${moved.x}, ${moved.y}`);
    assert.deepStrictEqual([moved.width, moved.height], [184, 120]);
    electron.pointer = { x: pet.req.x + 10 * scale, y: pet.req.y + 20 * scale };
    assert.deepStrictEqual(screen.getCursorScreenPoint(), { x: 910, y: 400 });
  });
}

test('a pet that never stands still is still checked', async () => {
  const { screen, system, look } = setup();
  const pet = system.window(0);
  screen.manage(pet.win, 'pet');
  pet.win.setBounds({ x: 300, y: 900 });
  await look(5);
  pet.shift = -1920; // the compositor changes its mind while the pet walks
  let x = 300;
  // Each step is taken while hyprctl is answering, so no look ever finds the window settled.
  const answer = system.hyprctl.run;
  system.hyprctl.run = async (args) => {
    const text = await answer(args);
    if (args.includes('clients')) pet.win.setBounds({ x: x += 4, y: 900 });
    return text;
  };
  await look(30);
  assert.ok(Math.abs(system.real(pet).x - x) <= 40, `${system.real(pet).x} for ${x}`);
});

test('a slow compositor is waited for, not corrected twice', async () => {
  const { screen, system, look } = setup();
  system.delay = 700;
  const pet = system.window(-1920);
  screen.manage(pet.win, 'pet');
  pet.win.setBounds({ x: 1710, y: 900 });
  const asked = new Set();
  for (let i = 0; i < 30; i++) {
    await look();
    asked.add(pet.req.x);
  }
  assert.deepStrictEqual([...asked], [1710, 3630]); // one correction, no overshoot
  assert.strictEqual(system.real(pet).x, 1710);
  assert.strictEqual(screen.status().confined, false);
});

test('a named workspace without an id is matched by its address', () => {
  const named = { address: '0xabc', name: 'web' };
  const screens = parseMonitors(JSON.stringify([monitor(0, 0, { activeWorkspace: named, specialWorkspace: { id: 0, name: '' } })]));
  const list = [
    client('0x10', { workspace: named, fullscreen: 2 }),
    client('0x20', { workspace: { address: '0xdef', name: 'other' } }),
    client('0x30', { workspace: { id: 0, name: '' } }),
  ];
  assert.deepStrictEqual(watchedWindows(parseClients(JSON.stringify(list), PID), screens).windows.map((w) => w.id), [0x10]);
  const older = parseMonitors(JSON.stringify([monitor(0, 0, { activeWorkspace: { name: 'web' } })]));
  assert.strictEqual(watchedWindows(parseClients(JSON.stringify([client('0x10', { workspace: { name: 'web' } })]), PID), older).windows.length, 1);
});

test('an unreadable answer is reported without quoting it', () => {
  for (const parse of [parseMonitors, parseClients]) {
    assert.throws(() => parse('[{"title": SECRET'), (err) => !err.message.includes('SECRET'));
  }
});

test('a very slow compositor is outwaited', async () => {
  const { screen, system, look } = setup();
  system.delay = 1500;
  const pet = system.window(-1920);
  screen.manage(pet.win, 'pet');
  pet.win.setBounds({ x: 1710, y: 900 });
  await look(60);
  assert.strictEqual(system.real(pet).x, 1710);
  assert.strictEqual(screen.status().confined, false);
  assert.strictEqual(screen.status().lost, false);
});

test('a walking pet on a briefly lagging compositor is not held to one monitor', async () => {
  const { screen, system, look } = setup();
  system.delay = 100;
  const pet = system.window(-1920);
  screen.manage(pet.win, 'pet');
  let x = 300;
  const answer = system.hyprctl.run;
  system.hyprctl.run = async (args) => {
    const text = await answer(args);
    if (args.includes('clients')) pet.win.setBounds({ x: x += 4, y: 900 });
    return text;
  };
  pet.win.setBounds({ x, y: 900 });
  await look(60);
  assert.strictEqual(screen.status().confined, false);
  assert.ok(Math.abs(system.real(pet).x - x) <= 40, `${system.real(pet).x} for ${x}`);
});
