// The Linux watcher with a made-up X server and session bus.
const test = require('node:test');
const assert = require('node:assert');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const { startLinuxWatch, buildReport, parseTree, parseWindowProps, readRootLine, playerNames, appId } = require('../src/lib/platform/linux-watch');
const { parseReport } = require('../src/lib/report');
const { isGame, createWatcher } = require('../src/lib/watching');

const monitor = { x: 0, y: 0, width: 1920, height: 1080 };
const props = (extra = {}) => ({
  fullscreen: false, maximized: false, hidden: false, above: false, overlay: false, pid: 1, desktop: 0,
  frame: [0, 0, 0, 0], shadow: [0, 0, 0, 0], ...extra,
});

test('xprop and xwininfo output is read without looking at titles', () => {
  const state = {};
  assert.ok(readRootLine('_NET_ACTIVE_WINDOW(WINDOW): window id # 0x3a00003', state));
  assert.ok(readRootLine('_NET_CLIENT_LIST_STACKING(WINDOW): window id # 0x1c00007, 0x3a00003', state));
  assert.ok(readRootLine('_NET_CURRENT_DESKTOP(CARDINAL) = 1', state));
  assert.ok(!readRootLine('something else', state));
  assert.deepStrictEqual(state, { active: 0x3a00003, order: [0x1c00007, 0x3a00003], desktop: 1 });

  const window = parseWindowProps([
    '_NET_WM_STATE(ATOM) = _NET_WM_STATE_MAXIMIZED_VERT, _NET_WM_STATE_MAXIMIZED_HORZ',
    '_NET_WM_WINDOW_TYPE(ATOM) = _NET_WM_WINDOW_TYPE_NORMAL',
    '_NET_WM_PID(CARDINAL) = 4321', '_NET_WM_DESKTOP(CARDINAL) = 1',
    '_NET_FRAME_EXTENTS(CARDINAL) = 1, 2, 30, 4', '_GTK_FRAME_EXTENTS:  not found.',
  ].join('\n'));
  assert.deepStrictEqual(window, props({ maximized: true, pid: 4321, desktop: 1, frame: [1, 2, 30, 4] }));
  assert.ok(parseWindowProps('_NET_WM_WINDOW_TYPE(ATOM) = _NET_WM_WINDOW_TYPE_DOCK').overlay);

  const tree = parseTree([
    '     0x3a00003 "secret 9x9+9+9 title": ("a" "A")  800x600+0+0  +-10+20',
    '     0x999 (has no name): ()  10x10+0+0  +0+0',
  ].join('\n'), new Set([0x3a00003]));
  assert.deepStrictEqual([...tree], [[0x3a00003, { x: -10, y: 20, width: 800, height: 600 }]]);
});

const report = (windows, extra = {}) => buildReport({ monitors: [monitor], windows, active: 1, ownPid: 99, exeOf: () => '/usr/bin/x', ...extra });

test('fullscreen, frames and hidden windows are judged', () => {
  const full = report([{ id: 1, props: props({ fullscreen: true }), rect: monitor }]);
  assert.deepStrictEqual([full.screens[0].full, full.screens[0].cover, full.windows[0].max], [true, 1, true]);
  assert.deepStrictEqual(full.fg, { exe: '/usr/bin/x', monitor });
  assert.ok(!report([{ id: 1, props: props({ maximized: true }), rect: monitor }]).screens[0].full);

  const framed = report([{ id: 1, props: props({ frame: [1, 1, 30, 1] }), rect: { x: 100, y: 100, width: 500, height: 300 } }]);
  assert.deepStrictEqual(framed.windows, [{ id: 1, x: 99, y: 70, width: 502, height: 331, max: false }]);

  const nothing = report([
    { id: 2, props: props({ overlay: true }), rect: monitor },
    { id: 3, props: props({ pid: 99 }), rect: monitor },
    { id: 4, props: props({ hidden: true }), rect: monitor },
    { id: 5, props: props({ desktop: 3 }), rect: monitor },
  ], { active: 0 });
  assert.deepStrictEqual([nothing.windows, nothing.fg, nothing.screens[0].full], [[], null, false]);

  // A large window above a fullscreen one: the screen is not that one's.
  const over = report([
    { id: 2, props: props(), rect: { x: 0, y: 0, width: 1200, height: 800 } },
    { id: 1, props: props({ fullscreen: true }), rect: monitor },
  ]);
  assert.ok(!over.screens[0].full);
  assert.deepStrictEqual(report([{ id: 1, props: props(), rect: { x: 0, y: 0, width: 500, height: 500 } }], { ledges: false }).windows, []);
});

test('the report has the shape of the Windows one', () => {
  const windows = parseReport('{"screens":[[0,0,1920,1080,1,7]],"fg":["a",0,0,1920,1080],"windows":[[7,0,0,500,400,0]],"media":[["vlc","Video"]],"display":true}');
  const linux = report([{ id: 1, props: props({ fullscreen: true }), rect: monitor }]);
  for (const key of ['screens', 'windows']) assert.deepStrictEqual(Object.keys(linux[key][0]).sort(), Object.keys(windows[key][0]).sort());
  assert.deepStrictEqual(Object.keys(linux).sort(), Object.keys(windows).sort());
  assert.deepStrictEqual(Object.keys(linux.fg).sort(), Object.keys(windows.fg).sort());
});

test('games, players and browsers are recognised by Linux paths and bus names', () => {
  assert.ok(isGame('/home/u/.local/share/Steam/steamapps/common/Game/bin/game'));
  assert.ok(isGame('/mnt/d/SteamLibrary/steamapps/common/Proton 9/files/bin/wine64-preloader'));
  assert.ok(!isGame('/home/u/.local/share/Steam/ubuntu12_32/steam'));
  assert.ok(isGame('/opt/mc/java', ['/opt/mc']));

  assert.deepStrictEqual(playerNames('string "org.mpris.MediaPlayer2.vlc" string "org.mpris.MediaPlayer2.playerctld"'), ['org.mpris.MediaPlayer2.vlc']);
  assert.deepStrictEqual(playerNames("(['org.mpris.MediaPlayer2.firefox.instance_1_2'],)"), ['org.mpris.MediaPlayer2.firefox.instance_1_2']);

  const video = (exe, bus, program = exe) => {
    const watching = createWatcher();
    const seen = { screens: [{ full: true, cover: 1 }], fg: { exe, screen: 0 }, media: [{ app: appId(`org.mpris.MediaPlayer2.${bus}`, program), type: 'Music' }], display: /vlc/.test(bus) };
    watching.update(seen, 0);
    return watching.update(seen, 2000)?.kind ?? null;
  };
  assert.strictEqual(video('/usr/lib/firefox/firefox', 'firefox.instance_1_2'), 'video');
  assert.strictEqual(video('/usr/lib/chromium/chromium', 'chromium.instance5'), 'video');
  assert.strictEqual(video('/opt/google/chrome/chrome', 'chromium.instance5'), 'video');
  assert.strictEqual(video('/opt/brave.com/brave/brave', 'chromium.instance5'), 'video');
  assert.strictEqual(video('/usr/bin/vlc', 'vlc'), 'video');
  assert.strictEqual(video('/usr/bin/spotify', 'spotify'), null);
});

const fakeChild = () => Object.assign(new EventEmitter(), { stdout: new PassThrough(), kill() {} });
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function fakeSystem(tools) {
  const calls = [];
  const run = async (file, args) => {
    calls.push([file, ...args].join(' '));
    if (file === 'xprop') return '_NET_WM_STATE(ATOM) = _NET_WM_STATE_FULLSCREEN\n_NET_WM_PID(CARDINAL) = 7';
    if (file === 'xwininfo') return '  0x1 "t": ()  1920x1080+0+0  +0+0';
    if (args.join(' ').includes('ListNames')) return 'string "org.mpris.MediaPlayer2.vlc"';
    if (args.join(' ').includes('PlaybackStatus')) return 'variant string "Playing"';
    return 'uint32 7';
  };
  return { calls, run, which: (name) => (tools.includes(name) ? name : null), exeOf: () => '/usr/bin/vlc', monitors: () => [monitor], env: { DISPLAY: ':0' } };
}

test('the watcher reports changes only and stops', async () => {
  const system = fakeSystem(['xprop', 'xwininfo', 'dbus-send']);
  const spy = fakeChild();
  const reports = [];
  const watcher = startLinuxWatch({ ...system, spawnChild: () => spy, onReport: (r) => reports.push(r), interval: 50 });
  spy.stdout.write('_NET_ACTIVE_WINDOW(WINDOW): window id # 0x1\n_NET_CLIENT_LIST_STACKING(WINDOW): window id # 0x1\n');
  await wait(600);
  watcher.stop();
  const last = reports.at(-1);
  assert.strictEqual(last.screens[0].full, true);
  assert.strictEqual(last.fg.exe, '/usr/bin/vlc');
  assert.deepStrictEqual(last.media, [{ app: 'vlc vlc', type: 'Music' }]);
  assert.strictEqual(last.display, true);
  assert.ok(reports.length <= 2, `${reports.length} reports`);
  assert.strictEqual(watcher.status().windows, 1);
  assert.ok(system.calls.every((c) => !/WM_NAME|Metadata/.test(c)));
  const count = system.calls.length;
  await wait(120);
  assert.strictEqual(system.calls.length, count);
});

test('missing tools switch off their part and are listed', async () => {
  const system = fakeSystem([]);
  const reports = [];
  const watcher = startLinuxWatch({ ...system, spawnChild: () => assert.fail('nothing to spawn'), onReport: (r) => reports.push(r), interval: 1000 });
  await wait(350);
  watcher.stop();
  assert.deepStrictEqual(system.calls, []);
  assert.deepStrictEqual([reports[0].windows, reports[0].media, reports[0].fg], [[], [], null]);
  assert.deepStrictEqual(watcher.status().tools, { xprop: null, xwininfo: null, 'dbus-send': null, gdbus: null });
});

test('a dead xprop -spy is started again, at once a limited number of times', async (t) => {
  const children = [];
  const errors = [];
  const watcher = startLinuxWatch({
    ...fakeSystem(['xprop']), delays: [1], slow: 100, interval: 1000, onReport() {}, onError: (m) => errors.push(m),
    spawnChild: () => children[children.push(fakeChild()) - 1],
  });
  t.after(() => watcher.stop());
  children[0].emit('close', 1);
  await wait(30);
  children[1].emit('close', 1);
  await wait(30);
  assert.deepStrictEqual([children.length, errors.length], [2, 2]); // the quick tries are used up
  await wait(150);
  assert.strictEqual(children.length, 3); // and it is still tried, later
  assert.match(watcher.status().lastError, /xprop -spy/);
});

const spyOf = (t, options) => {
  const children = [];
  const errors = [];
  const reports = [];
  const watcher = startLinuxWatch({
    delays: [1], slow: 5, interval: 10, onReport: (r) => reports.push(r), onError: (m) => errors.push(m),
    spawnChild: () => children[children.push(fakeChild()) - 1], ...options,
  });
  t.after(() => watcher.stop());
  const until = async (check) => {
    for (let i = 0; i < 300 && !check(); i += 1) await wait(5);
    assert.ok(check());
  };
  return { children, errors, reports, watcher, until };
};

test('a spy that keeps dying is tried on slowly, and said once', async (t) => {
  const spy = spyOf(t, fakeSystem(['xprop']));
  for (let i = 0; i < 5; i += 1) {
    await spy.until(() => spy.children.length > i);
    spy.children[i].emit('close', 1);
  }
  await spy.until(() => spy.children.length === 6);
  assert.strictEqual(spy.errors.length, 2);
  // One that tells something and dies at once is not news every time.
  for (let i = 5; i < 8; i += 1) {
    await spy.until(() => spy.children.length > i);
    spy.children[i].stdout.write('_NET_CURRENT_DESKTOP(CARDINAL) = 0\n');
    await wait(5);
    spy.children[i].emit('close', 1);
  }
  assert.strictEqual(spy.errors.length, 2);
});

test('a spy that had run for long gets its quick tries back', async (t) => {
  let time = 0;
  const spy = spyOf(t, { ...fakeSystem(['xprop']), now: () => time, slow: 60000 });
  spy.children[0].emit('close', 1);
  await spy.until(() => spy.children.length === 2);
  time += 11 * 60 * 1000;
  spy.children[1].emit('close', 1);
  await spy.until(() => spy.children.length === 3); // a quick one, not the slow one
});

test('with the spy dead the window in front is still the real one', async (t) => {
  let front = '0x1';
  const system = fakeSystem(['xprop', 'xwininfo']);
  const run = async (file, args) => {
    if (args[0] === '-root' && file === 'xprop') return `_NET_ACTIVE_WINDOW(WINDOW): window id # ${front}\n_NET_CLIENT_LIST_STACKING(WINDOW): window id # ${front}\n`;
    if (file === 'xwininfo') return '  0x1 "a": ()  1920x1080+0+0  +0+0\n  0x2 "b": ()  500x500+0+0  +0+0';
    return `_NET_WM_PID(CARDINAL) = ${args[1] === '0x1' ? 7 : 8}`;
  };
  const spy = spyOf(t, { ...system, run, exeOf: (pid) => `/usr/bin/p${pid}`, slow: 60000 });
  spy.children[0].stdout.write('_NET_ACTIVE_WINDOW(WINDOW): window id # 0x1\n_NET_CLIENT_LIST_STACKING(WINDOW): window id # 0x1\n');
  await spy.until(() => spy.reports.at(-1)?.fg?.exe === '/usr/bin/p7');
  spy.children[0].emit('close', 1);
  await spy.until(() => spy.children.length === 2);
  spy.children[1].emit('close', 1);
  front = '0x2';
  await spy.until(() => spy.reports.at(-1)?.fg?.exe === '/usr/bin/p8');
});

test('a scale Hyprland prints rounded still gives the real logical size', () => {
  const { parseMonitors } = require('../src/lib/platform/hyprland');
  const size = (width, height, scale, transform = 0) => {
    const [monitor] = parseMonitors(JSON.stringify([{ id: 0, x: 0, y: 0, width, height, scale, transform }]));
    return [monitor.bounds.width, monitor.bounds.height];
  };
  // Hyprland scales in steps of 1/120 and prints two decimals.
  assert.deepStrictEqual(size(2560, 1440, 1.33), [1920, 1080]); // 4/3
  assert.deepStrictEqual(size(3840, 2160, 1.67), [2304, 1296]); // 5/3
  assert.deepStrictEqual(size(2256, 1504, 1.57), [1440, 960]); // 47/30
  assert.deepStrictEqual(size(1920, 1200, 1.07), [1800, 1125]); // 16/15
  assert.deepStrictEqual(size(2560, 1440, 1.33, 1), [1080, 1920]);
  assert.deepStrictEqual(size(1920, 1080, 1.2), [1600, 900]);
  assert.deepStrictEqual(size(1366, 768, 1), [1366, 768]);
  // Nothing near the printed number gives whole sizes: it is taken as printed.
  assert.deepStrictEqual(size(1366, 768, 1.37), [997, 561]);
});

const watchOnce = async ({ root, windows, env = { DISPLAY: ':0' }, monitors }) => {
  const reports = [];
  const spy = fakeChild();
  const system = fakeSystem(['xprop', 'xwininfo']);
  const run = async (file, args) => {
    if (file === 'xwininfo') return windows.map((w) => `  ${w.id} "t": ()  ${w.width}x1080+0+0  +${w.x}+0`).join('\n');
    return windows.find((w) => w.id === args[1]).props;
  };
  const watcher = startLinuxWatch({ ...system, env, run, monitors: () => monitors, spawnChild: () => spy, onReport: (r) => reports.push(r), interval: 1000 });
  spy.stdout.write(root);
  await wait(450);
  watcher.stop();
  return reports.at(-1);
};

const two = [{ x: 0, y: 0, width: 960, height: 1080 }, { x: 960, y: 0, width: 960, height: 1080 }];
const state = (wm, ...atoms) => `WM_STATE(WM_STATE):\n\t\twindow state: ${wm}\n\t\ticon window: 0x0\n_NET_WM_STATE(ATOM) = ${atoms.join(', ')}\n`;
const listed = '_NET_ACTIVE_WINDOW(WINDOW): window id # 0x1\n_NET_CLIENT_LIST_STACKING(WINDOW): window id # 0x1, 0x2\n_NET_CURRENT_DESKTOP(CARDINAL) = 0\n';
const I3 = 'I3_SOCKET_PATH(UTF8_STRING) = "/run/i3.sock"\n';

test('on i3 a fullscreen window in sight on the other monitor counts', async () => {
  const windows = (wm) => [
    { id: '0x1', x: 0, width: 500, props: `${state('Normal')}_NET_WM_DESKTOP(CARDINAL) = 0` },
    { id: '0x2', x: 960, width: 960, props: `${state(wm, '_NET_WM_STATE_FULLSCREEN')}_NET_WM_DESKTOP(CARDINAL) = 1` },
  ];
  const full = async (root, wm) => (await watchOnce({ root, windows: windows(wm), monitors: two })).screens.map((s) => s.full);
  assert.deepStrictEqual(await full(listed + I3, 'Normal'), [false, true]);
  // On a workspace that is not shown: i3 withdraws it.
  assert.deepStrictEqual(await full(listed + I3, 'Withdrawn'), [false, false]);
  // Other window managers have one current desktop for all monitors.
  assert.deepStrictEqual(await full(listed, 'Normal'), [false, false]);
  assert.deepStrictEqual(await full(listed, 'Iconic'), [false, false]);
});

test('a tiled borderless window filling the monitor is not fullscreen', async () => {
  const window = (...atoms) => [{ id: '0x1', x: 0, width: 1920, props: state('Normal', ...atoms) }];
  const full = async (windows, extra, env) => (await watchOnce({ root: listed + extra, windows, env, monitors: [monitor] })).screens[0].full;
  assert.strictEqual(await full(window(), I3), false);
  assert.strictEqual(await full(window(), '', { DISPLAY: ':0', XDG_CURRENT_DESKTOP: 'bspwm' }), false);
  assert.strictEqual(await full(window('_NET_WM_STATE_FULLSCREEN'), I3), true);
  // A borderless game on an ordinary desktop.
  assert.strictEqual(await full(window(), '', { DISPLAY: ':0', XDG_CURRENT_DESKTOP: 'ubuntu:GNOME' }), true);
});

test('on Hyprland the fullscreen flag decides for tiled windows', () => {
  const { parseClients, watchedWindows } = require('../src/lib/platform/hyprland');
  const full = (floating, fullscreen) => {
    const client = { address: '0x1', pid: 5, at: [0, 0], size: [1920, 1080], workspace: { id: 1, name: '1' }, floating, fullscreen, focusHistoryID: 0 };
    const seen = watchedWindows(parseClients(JSON.stringify([client]), 99), [{ workspaces: [{ address: null, id: 1, name: '1' }] }]);
    return buildReport({ monitors: [monitor], windows: seen.windows, active: 1, ownPid: 99, exeOf: () => 'x' }).screens[0].full;
  };
  assert.strictEqual(full(false, 0), false);
  assert.strictEqual(full(false, 2), true);
  assert.strictEqual(full(true, 0), true); // a borderless game floats
});
