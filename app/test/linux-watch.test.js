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

test('a dead xprop -spy is started again a limited number of times', async () => {
  const children = [];
  const errors = [];
  const watcher = startLinuxWatch({
    ...fakeSystem(['xprop']), delays: [1], interval: 1000, onReport() {}, onError: (m) => errors.push(m),
    spawnChild: () => children[children.push(fakeChild()) - 1],
  });
  children[0].emit('close', 1);
  await wait(30);
  children[1].emit('close', 1);
  await wait(30);
  watcher.stop();
  assert.deepStrictEqual([children.length, errors.length], [2, 2]);
  assert.match(watcher.status().lastError, /xprop -spy/);
});
