// The report a person sends to somebody else: hostile lines in, nothing of theirs out.
const test = require('node:test');
const assert = require('node:assert');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { collect, report, safeLine } = require('../src/lib/platform/diagnostics');
const { findClaude } = require('../src/lib/programs');
const { startWatch } = require('../src/watch');

const channel = `zhuchok-${'0a'.repeat(20)}`;
// None of these may show up, whatever the log says.
const SECRETS = ['Olena', 'Petrenko', 'Олена', 'olena', 'SecretGarden', 'Таємний', 'rose-session', channel, 'zhuchok-',
  'Жмеринка', '07.03', 'C:\\', 'D:\\', '\\\\nas', '/home/', '/Users/', '/srv/', '~/', 'token=', '@example', '.json:'];

const stamp = '2026-05-04T10:20:30.123Z';
const HOSTILE = [
  `${stamp} cannot save settings: EPERM: operation not permitted, rename 'C:\\Users\\Olena Petrenko\\AppData\\Roaming\\personazhyk\\settings.json.tmp'`,
  `${stamp} watcher exited (1) At line:1 char:1 D:\\Проєкти\\Таємний проєкт\\x.ps1 Олена`,
  `    at Object.<anonymous> (C:\\Users\\Olena Petrenko\\SecretGarden\\main.js:1:2)`,
  `${stamp} settings window: unknown project SecretGarden in \\\\nas\\olena\\share`,
  `${stamp} cannot write the cloud plugin: ENOENT /srv/olena/rose-session/${channel}`,
  `${stamp} weather for Жмеринка failed: HTTP 503 https://ntfy.sh/${channel}?token=abc olena@example.com`,
  `${stamp} 07.03 SecretGarden birthday of Olena /home/olena/x /Users/olena/y ~/z`,
  `${stamp} renderer gone: crashed`,
  `${stamp} renderer gone: SecretGarden`,
  `rose-session: not a line of ours ENOENT`,
];

const disk = (files) => (file) => {
  if (!(file in files)) throw new Error('ENOENT');
  return files[file];
};
const windows = {
  appDir: '/nowhere', version: '0.1.0', electron: '45.8.2', hooks: 'yes', petState: 'shown', errorLog: 'log',
  platform: 'win32', arch: 'x64', kernel: '10.0.26100', home: 'C:\\Users\\Olena Petrenko', user: 'Olena Petrenko', commit: 'abc1234',
  env: { SystemRoot: 'C:\\Windows', Path: 'C:\\Users\\Olena Petrenko\\bin' }, argv: ['electron'], cpu: 'Some CPU',
  displays: [{ width: 1920, height: 1080, scale: 1.25 }], read: disk({ log: HOSTILE.join('\r\n') }),
  exists: (f) => ['C:\\Users\\Olena Petrenko\\bin\\node.exe', 'C:\\Users\\Olena Petrenko\\bin\\claude.cmd'].includes(f),
  watcher: { running: true, windows: 4, players: 0, reports: 12, lastError: 'watcher exited (1) C:\\Users\\Olena Petrenko\\SecretGarden EACCES' },
};
const clean = (text) => SECRETS.forEach((secret) => assert.ok(!text.includes(secret), `${secret} got into:\n${text}`));

test('nothing of the person gets into the report, whatever the log holds', () => {
  const text = report(windows);
  clean(text);
  assert.match(text, /^Персонажик: звіт про помилку/);
  assert.match(text, /2026-05-04 10:20 UTC cannot save settings EPERM/);
  assert.match(text, /watcher exited \(1\)/);
  assert.match(text, /cannot write the cloud plugin ENOENT/);
  assert.match(text, /інша помилка HTTP 503/);
  assert.match(text, /renderer gone crashed/);
  assert.match(text, /Помилка стеження: watcher exited \(1\) EACCES/);
});

test('Windows has its own rows instead of «not implemented»', () => {
  const text = report(windows);
  for (const row of ['Система: Windows 11 (10.0.26100)', 'Монітори: 1: 1920×1080 (125%)', 'PowerShell (для стеження): НЕМАЄ',
    'Node.js (для hooks): є', 'команда claude: знайдена', 'Стеження: працює: вікон 4, плеєрів 0, звітів 12']) {
    assert.ok(text.includes(row), `${row}\n${text}`);
  }
  assert.ok(!text.includes('не реалізоване'));
  const { rows } = collect({ ...windows, watcher: null, petState: 'stopped', kernel: '10.0.19045' });
  const table = Object.fromEntries(rows);
  assert.strictEqual(table['Стеження'], 'не працює (жучок: stopped)');
  assert.match(table['Система'], /^Windows 10/);
  assert.ok(!('Сесія' in table) && !('Середовище' in table));
  assert.ok(!JSON.stringify(rows).includes('Olena'));
});

test('free text of a Linux system is reduced to known names', () => {
  const text = report({
    ...windows, platform: 'linux', kernel: '6.8.0-41-olena-box', home: '/home/olena', user: 'olena',
    argv: ['e', '--ozone-platform=x11'],
    env: { XDG_SESSION_TYPE: 'SecretGarden', XDG_CURRENT_DESKTOP: 'rose-session:GNOME', DISPLAY: ':0' },
    read: disk({ '/etc/os-release': 'PRETTY_NAME="Ubuntu 24.04 Olena Edition"', log: HOSTILE.join('\n') }),
    commit: 'SecretGarden', watcher: { windows: 1, players: 1, reports: 1, x11: true, lastError: 'xwininfo: /home/olena/no' },
    placement: { hyprland: true, shift: { x: 0, y: 0 }, lastError: 'hyprctl failed in /home/olena/SecretGarden' },
  });
  clean(text);
  assert.match(text, /Система: Ubuntu 24\.04\n/);
  assert.match(text, /Ядро, архітектура: 6\.8\.0, x64/);
  assert.match(text, /Середовище: інше:GNOME/);
  assert.match(text, /Помилка стеження: xwininfo\n/);
});

test('a continuation line is left out, and an empty or missing log says so', () => {
  assert.strictEqual(safeLine('  at x (C:\\Users\\a\\b.js)'), null);
  assert.match(report({ ...windows, read: disk({}) }), /без подробиць\):\nнемає$/);
});

test('claude is found on Windows where its installers put it', () => {
  const home = 'C:\\Users\\u';
  const only = (file) => ({ env: { APPDATA: 'C:\\A' }, home, exists: (f) => f === file });
  assert.ok(findClaude(only('C:\\Users\\u\\.local\\bin\\claude.exe')));
  assert.ok(findClaude(only('C:\\A\\npm\\claude.cmd')));
  assert.strictEqual(findClaude(only('nothing')), null);
});

test('the Windows watcher tells how it is doing', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pet-watch-status-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter(), stdin: new EventEmitter(), kill() {} });
  child.stdout.setEncoding = () => {};
  child.stderr.on = () => {};
  child.stdin.end = () => {};
  const watch = startWatch({ tempDir: dir, onReport: () => {}, onError: () => {}, spawnChild: () => child, delays: [], systemRoot: 'C:\\Windows' });
  assert.deepStrictEqual(watch.status(), { running: true, reports: 0, windows: 0, players: 0, lastError: null });
  child.emit('close', 3);
  assert.strictEqual(watch.status().running, false);
  assert.match(watch.status().lastError, /^watcher exited \(3\)/);
  watch.stop();
});

test('a user named like a word of the report does not show through it', () => {
  const plain = report({ ...windows, user: 'zz-nobody', home: 'C:\\Users\\zz-nobody' });
  for (const user of ['claude', 'Windows', 'Node', 'hooks', 'CPU']) {
    assert.strictEqual(report({ ...windows, user, home: `C:\\Users\\${user}` }), plain, user);
  }
  assert.ok(!plain.includes('<user>'));
});

test('the processor is told only as a known maker and model', () => {
  const cpu = (name) => /Процесор: (.*)/.exec(report({ ...windows, cpu: name }))[1];
  assert.strictEqual(cpu('Intel(R) Core(TM) i7-12700H CPU @ 2.30GHz'), 'Intel Core i7-12700H');
  assert.strictEqual(cpu('AMD Ryzen 7 5800X3D 8-Core Processor'), 'AMD Ryzen 7 5800X3D');
  assert.strictEqual(cpu('Apple M2 Pro'), 'Apple M2 Pro');
  assert.strictEqual(cpu('Intel Olena Petrenko SecretGarden edition'), 'Intel');
  assert.strictEqual(cpu('Olena Petrenko virtual CPU'), 'інший');
  assert.strictEqual(cpu(''), 'інший');
});
