// Linux behaviour with stand-ins only: no real tools, processes or home folder are used.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { serverFile } = require('../hook/hook');
const { install, keepMode, remove, status } = require('../hook/install');
const { isWayland, x11Relaunch, backend, toDip, physicalMonitors } = require('../src/lib/platform');
const desktop = require('../src/lib/platform/desktop');
const { GUARD, hookRuntime } = require('../src/lib/platform/hook-runtime');
const { redact, distroName, commitOf, collect, safeLine } = require('../src/lib/platform/diagnostics');
const { startWatcher } = require('../src/lib/platform/watcher');
const { readAutostart, writeAutostart } = require('../src/lib/autostart');
const { watchClient } = require('../src/lib/faceit');
const { findNode, findGit, findTool, npmCli } = require('../src/lib/programs');
const { createUpdater } = require('../src/lib/update');

const temp = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pet-platform-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};

test('the hook looks where Electron keeps userData, named after the package', () => {
  assert.strictEqual(require('../package.json').name, 'personazhyk');
  assert.strictEqual(require('../package.json').productName, undefined);
  assert.strictEqual(serverFile({}, 'linux', '/home/u'), '/home/u/.config/personazhyk/server.json');
  assert.strictEqual(serverFile({ XDG_CONFIG_HOME: '/cfg' }, 'linux', '/home/u'), '/cfg/personazhyk/server.json');
  assert.strictEqual(serverFile({}, 'darwin', '/Users/u'), '/Users/u/Library/Application Support/personazhyk/server.json');
  assert.strictEqual(serverFile({ APPDATA: 'C:\\A' }, 'win32'), 'C:\\A\\personazhyk\\server.json');
  assert.strictEqual(serverFile({ PERSONAZHYK_SERVER_FILE: 'x' }, 'linux', '/h'), 'x');
});

test('under Wayland the pet relaunches once with the X11 switch', () => {
  const env = { WAYLAND_DISPLAY: 'wayland-0', DISPLAY: ':0' };
  assert.deepStrictEqual(x11Relaunch({ argv: ['electron', '.', '--launcher', '--ozone-platform=wayland'], env, platform: 'linux' }),
    ['.', '--launcher', '--ozone-platform=x11']);
  assert.strictEqual(x11Relaunch({ argv: ['e', '--ozone-platform=x11'], env, platform: 'linux' }), null);
  assert.strictEqual(x11Relaunch({ argv: ['e'], env: { ...env, PERSONAZHYK_X11_RELAUNCH: '1' }, platform: 'linux' }), null);
  assert.strictEqual(x11Relaunch({ argv: ['e'], env: { WAYLAND_DISPLAY: 'w' }, platform: 'linux' }), null); // no XWayland
  assert.strictEqual(x11Relaunch({ argv: ['e'], env, platform: 'win32' }), null);
  assert.ok(!isWayland({ XDG_SESSION_TYPE: 'x11' }, 'linux'));
  assert.strictEqual(backend({ argv: ['e', '--ozone-platform=x11'], env, platform: 'linux' }), 'xwayland');
  assert.strictEqual(backend({ argv: ['e'], env, platform: 'linux' }), 'wayland');
  assert.strictEqual(backend({ argv: [], env: {}, platform: 'linux' }), 'x11');
});

test('X11 pixels and screen units are converted both ways; Windows keeps its own call', () => {
  const screen = {
    getPrimaryDisplay: () => ({ scaleFactor: 2 }),
    getAllDisplays: () => [{ bounds: { x: 0, y: 0, width: 1920, height: 1080 } }],
  };
  assert.deepStrictEqual(physicalMonitors(screen), [{ x: 0, y: 0, width: 3840, height: 2160 }]);
  assert.deepStrictEqual(toDip(screen, physicalMonitors(screen)[0]), { x: 0, y: 0, width: 1920, height: 1080 });
  assert.strictEqual(toDip({ screenToDipRect: () => 'windows' }, {}), 'windows');
});

test('programs are looked up with the Linux rules', () => {
  const has = (...files) => ({ env: { PATH: '.:rel:/opt/n/bin' }, exists: (f) => files.includes(f), platform: 'linux', home: '/home/u' });
  assert.strictEqual(findNode(has('/opt/n/bin/node')), '/opt/n/bin/node');
  assert.strictEqual(findGit(has('/usr/bin/git')), '/usr/bin/git');
  assert.strictEqual(findNode(has('rel/node', 'node')), null);
  assert.strictEqual(findTool('claude', has('/home/u/.local/bin/claude')), '/home/u/.local/bin/claude');
  assert.strictEqual(npmCli('/usr/bin/node', 'linux'), '/usr/lib/node_modules/npm/bin/npm-cli.js');
});

test('outside Windows the pet\'s own Electron runs the hook, even beside a system Node.js', (t) => {
  const env = { PATH: '' };
  const only = (...files) => ({ platform: 'linux', execPath: '/opt/pet/electron', env, exists: (f) => files.includes(f) });
  const own = hookRuntime(only('/usr/bin/node', '/bin/sh', '/opt/pet/electron'));
  assert.deepStrictEqual(own, { command: '/bin/sh', prefix: ['-c', GUARD, 'sh', '/opt/pet/electron'], program: '/opt/pet/electron' });
  assert.strictEqual(hookRuntime(only('/usr/bin/node')), '/usr/bin/node');
  assert.strictEqual(hookRuntime(only()), null);
  assert.strictEqual(hookRuntime({ platform: 'win32', env: {}, exists: () => false }), null);

  const file = path.join(temp(t), 'settings.json');
  const script = path.join(__dirname, '..', 'hook', 'hook.js');
  const program = process.execPath; // stands for Electron and /bin/sh: status() checks that they exist
  const runtime = (electronPath) => ({ command: program, prefix: ['-c', GUARD, 'sh', electronPath] });
  install(file, runtime(program), script);
  assert.strictEqual(status(file, script), 'yes');
  const hook = JSON.parse(fs.readFileSync(file, 'utf8')).hooks.Stop[0].hooks[0];
  assert.deepStrictEqual(hook.args.slice(0, 5), ['-c', GUARD, 'sh', program, '-e']);
  install(file, runtime(path.join(__dirname, 'gone')), script);
  assert.strictEqual(status(file, script), 'partial');
  remove(file);
  assert.strictEqual(status(file, script), 'no');
});

const hasShell = spawnSync('sh', ['-c', 'exit 0']).status === 0;

test('the hook guard runs no path as code and is silent when the pet is gone', { skip: !hasShell }, (t) => {
  const dir = temp(t);
  const odd = path.join(dir, "it's $(touch pwned) `x`;");
  fs.mkdirSync(odd);
  const program = path.join(odd, 'electron');
  fs.writeFileSync(program, '#!/bin/sh\necho "$ELECTRON_RUN_AS_NODE $*"\n', { mode: 0o755 });
  const start = (target) => spawnSync('sh', ['-c', GUARD, 'sh', target, '-e', 'a b'], { cwd: dir, encoding: 'utf8' });
  assert.strictEqual(start(program).stdout, '1 -e a b\n');
  assert.ok(!fs.existsSync(path.join(dir, 'pwned')));
  const gone = start(path.join(dir, 'moved', 'electron'));
  assert.deepStrictEqual([gone.status, gone.stdout, gone.stderr], [0, '', '']);
});

test('a rewritten settings file keeps its permissions, a new one is private', () => {
  const calls = [];
  const io = { chmodSync: (f, mode) => calls.push([f, mode]), statSync: () => ({ mode: 0o100640 }) };
  keepMode('tmp', 'old', { platform: 'linux', io });
  keepMode('tmp', null, { platform: 'linux', io });
  keepMode('tmp', 'old', { platform: 'win32', io });
  assert.deepStrictEqual(calls, [['tmp', 0o640], ['tmp', 0o600]]);
});

test('autostart and the shortcut are desktop files', (t) => {
  const home = temp(t);
  const env = {};
  assert.strictEqual(desktop.quoteExec('/a b/$x"'), '"/a b/\\\\$x\\\\""');
  assert.strictEqual(desktop.quoteExec('100%'), '"100%%"');
  assert.throws(() => desktop.quoteExec('a\nb'));
  assert.strictEqual(desktop.readAutostart({ env, home }), false);
  const program = path.join(home, 'a $b 100%');
  fs.writeFileSync(program, '');
  desktop.writeAutostart({ on: true, execPath: program, appDir: home, env, home });
  const file = desktop.autostartFile({ env, home });
  assert.match(fs.readFileSync(file, 'utf8'), /"--ozone-platform=x11" "--autostart"$/m);
  assert.strictEqual(desktop.readAutostart({ env, home }), true);
  fs.rmSync(program);
  assert.strictEqual(desktop.readAutostart({ env, home }), false); // the pet's folder is gone
  fs.writeFileSync(program, '');
  fs.appendFileSync(file, 'Hidden=true\n');
  assert.strictEqual(desktop.readAutostart({ env, home }), false);
  desktop.writeAutostart({ on: false, env, home });
  assert.ok(!fs.existsSync(file));

  const files = desktop.writeShortcut({
    desktop: path.join(home, 'Desktop'), execPath: 'e', appDir: 'a', icon: '/i.png', home,
    env: { PERSONAZHYK_LAUNCHER: '/p/personazhyk.sh' },
  });
  assert.strictEqual(files.length, 2);
  assert.match(fs.readFileSync(files[1], 'utf8'), /^Exec="\/p\/personazhyk\.sh" "--launcher"$/m);
});

test('on Linux Electron login items are not touched', (t) => {
  const home = temp(t);
  const before = process.env.XDG_CONFIG_HOME;
  process.env.XDG_CONFIG_HOME = home;
  t.after(() => (before === undefined ? delete process.env.XDG_CONFIG_HOME : (process.env.XDG_CONFIG_HOME = before)));
  const app = {}; // no getLoginItemSettings, as on Linux
  writeAutostart(app, process.execPath, __dirname, true, 'linux');
  assert.strictEqual(readAutostart(app, process.execPath, __dirname, 'linux'), true);
  writeAutostart(app, process.execPath, __dirname, false, 'linux');
  assert.strictEqual(readAutostart(app, process.execPath, __dirname, 'linux'), false);
});

test('there is no FACEIT to look for outside Windows', async () => {
  const running = await new Promise((resolve) => watchClient({ names: ['FACEIT.exe'], platform: 'linux', onResult: resolve }));
  assert.strictEqual(running, false);
});

test('other systems get no watcher, and no error', () => {
  const watcher = startWatcher({ platform: 'freebsd' });
  assert.strictEqual(watcher.status(), null);
  watcher.stop();
});

test('an unpacked archive refuses to update in plain words', async (t) => {
  const appDir = path.join(temp(t), 'app');
  fs.mkdirSync(appDir);
  fs.writeFileSync(path.join(appDir, 'build-info.json'), '{"commit":"abc1234"}');
  await assert.rejects(createUpdater({ appDir, git: null, node: null }).check(), { code: 'archive' });
  assert.strictEqual(commitOf(appDir), 'abc1234');
});

test('the commit is read from a clone and from a linked worktree', () => {
  const sha = 'a'.repeat(40);
  const disk = (files) => (f) => {
    const key = f.replace(/\\/g, '/').replace(/^[A-Za-z]:/, '');
    if (!(key in files)) throw new Error('ENOENT');
    return files[key];
  };
  assert.strictEqual(commitOf('/r/app', disk({ '/r/.git/HEAD': 'ref: refs/heads/main\n', '/r/.git/refs/heads/main': `${sha}\n` })), 'aaaaaaa');
  assert.strictEqual(commitOf('/r/app', disk({
    '/r/.git': 'gitdir: /m/.git/worktrees/r\n', '/m/.git/worktrees/r/HEAD': 'ref: refs/heads/p\n',
    '/m/.git/worktrees/r/commondir': '../..\n', '/m/.git/packed-refs': `${sha} refs/heads/p\n`,
  })), 'aaaaaaa');
  assert.strictEqual(commitOf('/r/app', disk({})), '');
});

test('the system report holds no user name and no home path', () => {
  assert.strictEqual(redact('/home/olena/x C:\\Users\\Olena Petrenko\\y', {}), '~/x ~ Petrenko\\y');
  assert.strictEqual(redact('/srv/h/o/x of olena', { home: '/srv/h/o', user: 'olena' }), '~/x of <user>');
  assert.strictEqual(redact('al: /media/al/x, also normal', { user: 'al' }), '<user>: /media/<user>/x, also normal');
  assert.strictEqual(distroName(() => 'NAME=x\nPRETTY_NAME="Some Linux 1"\n'), 'Some Linux 1');
  const files = {
    '/etc/os-release': 'PRETTY_NAME="Ubuntu 24.04 LTS"',
    '/log': 'old\n\n2026 cannot read /home/olena/.config/personazhyk/x\n',
  };
  const read = (f) => {
    if (!(f in files)) throw new Error('ENOENT');
    return files[f];
  };
  const { rows, errors } = collect({
    appDir: '/opt/p/resources/app', version: '0.1.0', electron: '45', hooks: 'no', petState: 'shown', errorLog: '/log',
    watcher: { windows: 3, players: 1, reports: 2, x11: true, lastError: 'xwininfo: /home/olena/no' },
    platform: 'linux', arch: 'x64', kernel: '6.8', home: '/home/olena', user: 'olena', commit: 'abc1234',
    env: { XDG_SESSION_TYPE: 'wayland', DISPLAY: ':0', XDG_CURRENT_DESKTOP: 'GNOME', PATH: '/usr/bin' },
    argv: ['e', '--ozone-platform=x11'], read, exists: (f) => ['/usr/bin/xprop', '/usr/bin/claude'].includes(f),
  });
  const table = Object.fromEntries(rows);
  assert.strictEqual(table['Система'], 'Ubuntu 24.04 LTS');
  assert.match(table['Версія'], /0\.1\.0 \(abc1234\)/);
  assert.match(table['Інструменти'], /xprop \(вікна\): є; xwininfo \(розміри вікон\): НЕМАЄ/);
  assert.match(table['Claude Code'], /знайдена; тека \.claude: НЕМАЄ/);
  assert.ok(table['Обмеження Wayland']);
  assert.strictEqual(errors.length, 2);
  assert.ok(!JSON.stringify([rows, errors]).includes('olena'));
});

test('a home folder is hidden in any case, with either slash, also with a space in the name', () => {
  const who = { home: 'C:\\Users\\Ivan Petrenko', user: 'Ivan Petrenko' };
  for (const text of ['C:/Users/Ivan Petrenko/x', 'c:\\users\\ivan petrenko\\x', '"C:\\\\Users\\\\Ivan Petrenko\\\\x"']) {
    assert.doesNotMatch(redact(text, who), /ivan|petrenko/i, text);
    assert.match(redact(text, who), /^"?~/, text);
  }
  assert.strictEqual(redact('by IVAN PETRENKO', who), 'by <user>');
});

test('every line the pet logs about itself is named in the error report', () => {
  const src = path.join(__dirname, '..', 'src');
  const code = fs.readdirSync(src, { recursive: true }).filter((f) => f.endsWith('.js'))
    .map((f) => fs.readFileSync(path.join(src, f), 'utf8')).join('\n');
  const lines = [...code.matchAll(/\b(?:logError|log)\(`([^`$]*[^`$ :,(])/g)].map((m) => m[1]);
  assert.ok(lines.includes('cannot use the settings file'));
  for (const line of lines) assert.doesNotMatch(safeLine(`2026-01-02T03:04:05.000Z ${line}: x`), /інша помилка/, line);
});
