const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const c = require('../src/lib/compact');
const { createBrain } = require('../src/lib/brain');
const { loadSettings } = require('../src/lib/settings');
const { parseReport } = require('../src/lib/report');
const { gridOf, petRects, hitTest, GRIDS } = require('../src/pet');

const program = (exe, more = {}) => c.programOf({ exe, screen: 0, ...more }, { platform: 'win32' });
const code = program('C:\\Apps\\Code.exe');
const chrome = program('C:\\Apps\\chrome.exe');
const desktop = program('', { where: 'desktop' });
const auto = { choices: {}, auto: true };

test('what counts as a program in front', () => {
  assert.deepStrictEqual(code, { key: 'code', work: 'vscode', side: true, screen: 0 });
  assert.deepStrictEqual([chrome.key, chrome.work, chrome.side], ['chrome', null, false]);
  assert.deepStrictEqual([program('Telegram.exe').work, program('Telegram.exe').side], ['telegram', true]);
  assert.deepStrictEqual([program('WINWORD.EXE').work, program('WINWORD.EXE').side], ['word', false]);
  assert.strictEqual(program('C:\\Users\\u\\.local\\bin\\claude.exe').work, null); // the command line
  assert.strictEqual(desktop.key, c.DESKTOP);
  for (const ignored of [program('', { where: 'shell' }), program('C:\\pet\\electron.exe', { where: 'own' }),
    program(''), program('C:\\Windows\\SearchHost.exe'), program('', { none: true }),
    c.programOf(null), c.programOf({ exe: 'code', screen: 0 }, { knows: false })]) {
    assert.strictEqual(ignored, null);
  }
  // Elsewhere no window at all is the empty desktop.
  assert.strictEqual(c.programOf({ exe: '', screen: 0, none: true }, { platform: 'linux' }).key, c.DESKTOP);
});

test('the Claude app is told from the Claude Code command line', () => {
  for (const exe of ['C:\\Program Files\\WindowsApps\\Claude_1.2.3.0_x64__abc\\app\\claude.exe',
    'C:\\Users\\u\\AppData\\Local\\AnthropicClaude\\app-1.0.0\\claude.exe', '/Applications/Claude.app/Contents/MacOS/claude']) {
    assert.ok(c.isClaudeApp(exe), exe);
  }
  for (const exe of ['C:\\Users\\u\\.local\\bin\\claude.exe', 'C:\\Users\\u\\AppData\\Local\\Claude-Data\\x\\claude-code\\2.1\\ab\\claude.exe',
    '/usr/bin/claude', 'C:\\Windows\\System32\\cmd.exe', '']) {
    assert.ok(!c.isClaudeApp(exe), exe);
  }
});

test('the report says what in front is not a program', () => {
  const line = (fg) => parseReport(`{"screens":[],"fg":${fg},"windows":[],"media":[]}`).fg;
  assert.strictEqual(line('["",0,0,100,100,"desktop"]').where, 'desktop');
  assert.ok(!('where' in line('["a.exe",0,0,100,100,""]')));
});

test('the pet follows a program only after it has stayed in front', () => {
  const front = c.createFront();
  front.see(0, code);
  assert.strictEqual(front.current().key, c.DESKTOP);
  assert.strictEqual(front.due(500), 1500);
  front.see(1000, chrome); // Alt+Tab about
  front.see(1500, code);
  front.see(3000, null); // the Alt+Tab list itself
  front.see(3100, code);
  front.see(4000, code);
  assert.strictEqual(front.current().key, c.DESKTOP);
  front.see(5100, code);
  assert.strictEqual(front.current().key, 'code');
});

test('small in editors, not in browsers, and full again after 30 s on the desktop', () => {
  const front = c.createFront();
  const at = (now, what) => {
    front.see(now, what);
    return front.mode(now, auto);
  };
  assert.strictEqual(at(0, code), false);
  assert.strictEqual(at(2000, code), true);
  at(10000, desktop);
  assert.strictEqual(at(12000, desktop), true);
  assert.strictEqual(front.due(12000), 28000);
  assert.strictEqual(at(39000, desktop), true);
  assert.strictEqual(at(40000, desktop), false);
  at(50000, code);
  assert.strictEqual(at(52000, code), true);
  at(53000, chrome);
  assert.strictEqual(at(55000, chrome), false);
});

test('clicks choose for their program and nothing overrides them; the switch stops the rest', () => {
  const front = c.createFront();
  front.see(0, code);
  assert.strictEqual(front.grab(), 'code'); // the user acts: this is the program they see
  assert.strictEqual(front.mode(0, { choices: { code: false }, auto: true }), false);
  assert.strictEqual(front.mode(1, { choices: {}, auto: false }), false);
  assert.strictEqual(front.mode(2, { choices: { code: true }, auto: false }), true);
});

test('every program that made it small has a checkbox; only Telegram is off by default', () => {
  const { PROGRAMS } = require('../src/lib/reactions');
  const names = c.WORK.flatMap((w) => w.names);
  for (const kind of ['coding', 'writing', 'design', 'telegram']) {
    for (const name of PROGRAMS[kind]) assert.ok(names.includes(name), name);
  }
  assert.ok(!names.some((name) => PROGRAMS.call.includes(name)));
  assert.deepStrictEqual(c.WORK.filter((w) => !w.on).map((w) => w.id), ['telegram']);
});

test('a checkbox shows the choice made by clicks, and switching it replaces that choice only', () => {
  const settings = { workPrograms: c.WORK_DEFAULTS, clicks: { telegram: true, code: false, chrome: true, '*desktop': true } };
  const on = (list, id) => list.find((w) => w.id === id).on;
  assert.deepStrictEqual([on(c.workList(settings), 'telegram'), on(c.workList(settings), 'vscode'), on(c.workList(settings), 'claude')], [true, false, true]);
  const changed = c.setWork(settings, 'telegram', false);
  assert.deepStrictEqual(changed.clicks, { code: false, chrome: true, '*desktop': true });
  assert.deepStrictEqual(changed.workPrograms, c.WORK_DEFAULTS);
});

test('the checkboxes and the main switch decide; clicks still go first', () => {
  const front = c.createFront();
  const telegram = program('Telegram.exe');
  front.see(0, telegram);
  front.see(2000, telegram);
  const mode = (more) => front.mode(3000, { ...auto, ...more });
  assert.strictEqual(mode({}), false);
  assert.strictEqual(mode({ programs: { ...c.WORK_DEFAULTS, telegram: true } }), true);
  assert.strictEqual(mode({ programs: { ...c.WORK_DEFAULTS, telegram: true }, auto: false }), false);
  assert.strictEqual(mode({ choices: { telegram: true }, auto: false }), true);
});

test('each program has its place, kept on the screens there are', () => {
  const areas = [{ x: 0, y: 0, width: 1000, height: 900 }, { x: 1000, y: 0, width: 800, height: 600 }];
  const size = { width: 54, height: 51 };
  const settings = { x: 100, y: 849, spots: { chrome: { x: 300, y: 400 }, winword: { x: 5000, y: 100 } } };
  const spot = (p) => c.spotFor(settings, p, areas, size);
  assert.deepStrictEqual(spot(code), { x: 946, y: 300 });
  assert.deepStrictEqual(spot({ ...code, screen: 1 }), { x: 1746, y: 200 });
  assert.deepStrictEqual(spot(chrome), { x: 300, y: 400 });
  assert.deepStrictEqual(spot(program('game.exe')), { x: 100, y: 849 });
  assert.deepStrictEqual(spot(program('winword.exe')), { x: 1746, y: 100 }); // its monitor is gone
  assert.deepStrictEqual(spot(program('constructor.exe')), { x: 100, y: 849 });
});

test('four quick clicks, not slow ones', () => {
  const clicks = c.createClicks();
  assert.deepStrictEqual([0, 500, 1000, 1500].map((t) => clicks.add(t)), [false, false, false, true]);
  assert.deepStrictEqual([2000, 3000, 4000, 5000].map((t) => clicks.add(t)), [false, false, false, false]);
  clicks.reset();
  assert.strictEqual(clicks.add(5100), false);
});

test('the transition plays at most once in three minutes, after clicks always', () => {
  const t = c.createTransitions();
  assert.ok(t.may(0, false));
  t.played(0, false);
  assert.ok(!t.may(60000, false));
  assert.ok(t.may(60000, true));
  assert.ok(t.may(c.APART, false));
});

test('finished work leaves a short mark', () => {
  const done = c.createDone();
  const work = { id: 'a', state: 'work' };
  assert.strictEqual(done.see(0, [work]), false);
  done.event({ hook_event_name: 'Stop', session_id: 'a' });
  assert.strictEqual(done.see(15000, []), true);
  assert.strictEqual(done.see(19000, []), false);
  const stop = { hook_event_name: 'Stop', session_id: 'a' };
  const turn = (start, ...events) => {
    done.see(start, [work]);
    for (const event of events) done.event(event);
    return done.see(start + 15000, []);
  };
  assert.strictEqual(turn(20000), false); // forgotten: no Stop came
  assert.strictEqual(turn(30000, { ...stop, hook_event_name: 'StopFailure' }), false);
  assert.strictEqual(turn(40000, { ...stop, hook_event_name: 'Interrupt' }), false);
  assert.strictEqual(turn(60000, stop, { ...stop, hook_event_name: 'UserPromptSubmit' }), false);
  assert.strictEqual(turn(80000, stop, { ...stop, hook_event_name: 'SubagentStop', agent_id: 'x' }), true);
  done.see(100000, [work]);
  done.event(stop);
  assert.strictEqual(done.see(101000, []), false); // too short to mention
});

test('saved places and choices load; bad ones are left out', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pet-compact-'));
  const file = path.join(dir, 's.json');
  fs.writeFileSync(file, JSON.stringify({ compact: false, spots: { code: { x: 1, y: 2 }, bad: { x: 'a' } }, clicks: { code: true, bad: 1 } }));
  const settings = loadSettings(file);
  assert.deepStrictEqual([settings.compact, settings.spots, settings.clicks], [false, { code: { x: 1, y: 2 } }, { code: true }]);
  fs.rmSync(dir, { recursive: true, force: true });
});

const areas = [{ x: 0, y: 0, width: 1000, height: 900 }];
const input = (now, more = {}) => ({
  now, claude: 'idle', idle: 'stand', watching: null, full: [false], ledges: [], music: false, areas,
  home: { x: 500, y: 849 }, size: { width: 54, height: 51 }, calm: false, cursor: null, hideOnFullscreen: true, preview: null, reaction: null, ...more,
});

test('small: no scenes of free time and no jumping; the video and the preview are full size', () => {
  const brain = createBrain({ rng: () => 0.5 });
  const quiet = (now, more) => brain.tick(input(now, { compact: true, ...more }));
  assert.deepStrictEqual([quiet(0).scene, quiet(1).small], ['stand', true]);
  for (let now = 1000; now < 600000; now += 1000) {
    const frame = quiet(now, { idle: 'feast', music: true, reaction: { name: 'telegram', ms: 8000 } });
    assert.deepStrictEqual([frame.scene, frame.x, frame.y], ['stand', 500, 849]);
  }
  assert.strictEqual(quiet(600000, { idle: 'sleep' }).scene, 'sleep');
  assert.strictEqual(quiet(601000, { claude: 'work' }).scene, 'work');
  assert.strictEqual(quiet(602000, { claude: 'ask' }).scene, 'ask');
  assert.strictEqual(quiet(603000, { preview: 'dance' }).small, false);
  assert.strictEqual(quiet(604000, { watching: { kind: 'video', screen: 0, since: 604000 } }).small, false);
  assert.strictEqual(brain.tick(input(605000)).small, false);
});

test('small, it goes straight to a new place', () => {
  const brain = createBrain();
  brain.tick(input(0, { compact: true }));
  const home = { x: 900, y: 300 };
  const moving = brain.tick(input(100, { compact: true, home }));
  assert.deepStrictEqual([moving.scene, moving.moving], ['run', true]);
  const arrived = brain.tick(input(5000, { compact: true, home }));
  assert.deepStrictEqual([arrived.x, arrived.y], [900, 300]);
});

test('the transition folds, tiptoes and shows the sign; a question cuts it short', () => {
  const brain = createBrain();
  brain.tick(input(0));
  const to = { x: 900, y: 300 };
  assert.ok(brain.hush(1000, { compact: true, to, fold: true }));
  const at = (now, more) => brain.tick(input(now, { compact: true, home: to, ...more }));
  assert.deepStrictEqual([at(1100).scene, at(1100).small], ['pack', false]);
  assert.deepStrictEqual([at(2400).scene, at(2400).small], ['tiptoe', true]);
  const sign = at(3600);
  assert.deepStrictEqual([sign.scene, sign.note, sign.x, sign.hush], ['sign', 'Тихо, працюють', 900, true]);
  assert.strictEqual(at(6000).scene, 'stand');

  brain.hush(7000, { compact: false, to, fold: true });
  assert.strictEqual(brain.tick(input(7100, { home: to })).scene, 'tiptoe');
  assert.strictEqual(brain.tick(input(7800, { home: to })).scene, 'unpack');

  brain.hush(10000, { compact: true, to, fold: true });
  assert.strictEqual(at(10100, { claude: 'ask' }).scene, 'ask');
  brain.hush(20000, { compact: true, to, fold: true });
  assert.ok(!at(20100, { waiting: true }).hush); // another session's question too
});

test('nothing to fold: only the tiptoe and the sign', () => {
  const brain = createBrain();
  brain.tick(input(0));
  brain.hush(1000, { compact: true, to: { x: 500, y: 849 }, fold: false });
  assert.strictEqual(brain.tick(input(1100, { compact: true })).scene, 'tiptoe');
});

test('the marks have room over the bug and stay inside it; only the «?» catches the mouse', () => {
  for (const mark of [{ done: true }, { ask: { color: 'teal', count: 1 } }, { ask: { color: 'red', count: 12 } }]) {
    for (const scene of ['stand', 'sleep', 'work', 'ask', 'letter', 'sign']) {
      const grid = gridOf({ scene, mark });
      assert.strictEqual(grid.x + grid.w / 2, 9, scene);
      assert.strictEqual(grid.y + grid.h, 14, scene);
      for (const [x, y, w, h] of petRects({ scene, mark, turn: 2 })) {
        assert.ok(x >= grid.x && y >= grid.y && x + w <= grid.x + grid.w && y + h <= grid.y + grid.h, `${scene} ${[x, y, w, h]}`);
      }
    }
    assert.strictEqual(hitTest(14.5, -5, { mark }), Boolean(mark.ask));
  }
  assert.strictEqual(gridOf({ scene: 'stand' }), GRIDS.stand);
  // Its own question is in the colour of the project, not the usual orange as well.
  assert.ok(!petRects({ scene: 'ask', turn: 2, mark: { ask: { color: 'teal', count: 1 } } }).some((r) => r[4] === '#E8890C'));
});

test('the same program on another screen is followed there, after it has stayed', () => {
  const front = c.createFront();
  const other = { ...code, screen: 1 };
  front.see(0, code);
  front.see(2000, code);
  front.see(3000, other);
  front.see(4000, code); // two windows: back before the time is up
  front.see(4500, other);
  front.see(6000, other);
  assert.strictEqual(front.current().screen, 0);
  front.see(6500, other);
  assert.deepStrictEqual([front.current().key, front.current().screen], ['code', 1]);
});

test('with no normal window the taskbar or nothing in front is the desktop', () => {
  for (const fg of [{ none: true }, { where: 'shell' }, { exe: 'SearchHost.exe' }]) {
    assert.strictEqual(c.programOf({ exe: '', screen: 0, bare: true, ...fg }, { platform: 'win32' }).key, c.DESKTOP);
    assert.strictEqual(c.programOf({ exe: '', screen: 0, bare: false, ...fg }, { platform: 'win32' }), null);
  }
  assert.strictEqual(program('', { where: 'own', bare: true }), null);
  assert.strictEqual(program('C:\\Apps\\Code.exe', { bare: true }).key, 'code');
});

test('clicks while a video or game is watched do not count', () => {
  const clicks = c.createClicks();
  assert.deepStrictEqual([0, 100, 200].map((t) => clicks.add(t)), [false, false, false]);
  assert.strictEqual(clicks.add(300, true), false);
  assert.strictEqual(clicks.add(400), false);
});

test('a transition ends with its mode', () => {
  const brain = createBrain();
  brain.tick(input(0));
  brain.hush(1000, { compact: true, to: { x: 500, y: 849 }, fold: true });
  assert.strictEqual(brain.tick(input(1100, { compact: true })).scene, 'pack');
  const back = brain.tick(input(1200));
  assert.deepStrictEqual([back.scene, Boolean(back.hush), back.small], ['stand', false, false]);
});

test('an automatic transition waits for nothing but does not cut off the mouse', () => {
  const brain = createBrain();
  brain.tick(input(0));
  const to = { x: 500, y: 849 };
  brain.feed(1000);
  assert.strictEqual(brain.hush(1100, { compact: true, to, fold: true, auto: true }), false);
  assert.strictEqual(brain.tick(input(1200, { compact: true })).scene, 'eat');
  brain.thrown({ legs: [{ scene: 'fly', from: to, to, ms: 1000, lift: 0, flip: false }], end: to }, 10000);
  assert.strictEqual(brain.hush(10100, { compact: true, to, fold: true, auto: true }), false);
  assert.ok(brain.hush(10200, { compact: true, to, fold: true })); // asked for by clicks
});

test('it tells whether the latest work ended with Stop', () => {
  const done = c.createDone();
  const busy = [{ id: 'a', state: 'work' }];
  done.see(0, busy);
  done.event({ hook_event_name: 'Stop', session_id: 'a' });
  done.see(20000, []);
  assert.ok(done.ended());
  done.see(30000, busy);
  done.event({ hook_event_name: 'Interrupt', session_id: 'a' });
  done.see(50000, []);
  assert.ok(!done.ended());
});

test('just after the four clicks a further one rests', () => {
  const clicks = c.createClicks();
  [0, 100, 200, 300].forEach((t) => clicks.add(t));
  assert.ok(clicks.resting(700));
  assert.ok(!clicks.resting(1400));
});
