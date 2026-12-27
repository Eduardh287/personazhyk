// The packing tool on a tiny made-up zip, and the start script where there is a shell.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { spawnSync } = require('node:child_process');
const { readZip, runtimeFiles, appFiles, pack } = require('../../tools/pack-linux');

// entries: [name, content, unix mode]. No checksums: the reader does not look at them.
function zip(entries) {
  const locals = [];
  const central = [];
  let offset = 0;
  for (const [name, content, mode] of entries) {
    const data = zlib.deflateRawSync(Buffer.from(content));
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(8, 8);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt16LE(name.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt8(3, 5); // made on Unix
    entry.writeUInt16LE(8, 10);
    entry.writeUInt32LE(data.length, 20);
    entry.writeUInt16LE(name.length, 28);
    entry.writeUInt32LE((mode << 16) >>> 0, 38);
    entry.writeUInt32LE(offset, 42);
    locals.push(local, Buffer.from(name), data);
    central.push(entry, Buffer.from(name));
    offset += 30 + name.length + data.length;
  }
  const directory = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

function readTar(buffer) {
  const files = new Map();
  for (let at = 0; buffer[at] !== 0;) {
    const text = (from, length) => buffer.toString('utf8', at + from, at + from + length).replace(/\0.*$/s, '');
    const size = parseInt(text(124, 12), 8);
    const sum = [...buffer.subarray(at, at + 512)].reduce((a, b, i) => a + (i >= 148 && i < 156 ? 32 : b), 0);
    assert.strictEqual(parseInt(text(148, 8), 8), sum, 'checksum');
    const name = [text(345, 155), text(0, 100)].filter(Boolean).join('/');
    files.set(name, { mode: parseInt(text(100, 8), 8), type: text(156, 1), link: text(157, 100), data: buffer.subarray(at + 512, at + 512 + size) });
    at += 512 + Math.ceil(size / 512) * 512;
  }
  return files;
}

const temp = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pet-pack-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};

const electron = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package-lock.json'), 'utf8')).packages['node_modules/electron'].version;
const fake = [
  ['electron', 'ELF', 0o100755], ['chrome-sandbox', 'ELF', 0o100755], ['libfake.so', 'x', 0o100644],
  ['version', electron, 0o100644], ['locales/uk.pak', 'x', 0o100644], ['libalias', 'libfake.so', 0o120777],
];

test('the archive holds the runtime and the app, with the right modes', (t) => {
  const dir = temp(t);
  const file = path.join(dir, 'electron.zip');
  fs.writeFileSync(file, zip(fake));
  const target = pack({ zip: file, out: path.join(dir, 'out'), commit: 'abc1234' });
  const files = readTar(zlib.gunzipSync(fs.readFileSync(target)));
  const mode = (name) => files.get(`personazhyk/${name}`)?.mode;
  for (const name of ['electron', 'chrome-sandbox', 'libfake.so', 'personazhyk.sh']) assert.strictEqual(mode(name), 0o755, name);
  for (const name of ['locales/uk.pak', 'ПРОЧИТАЙ.txt', 'resources/app/src/main.js', 'resources/app/src/lib/platform/linux-watch.js', 'resources/app/hook/hook.js']) {
    assert.strictEqual(mode(name), 0o644, name);
  }
  assert.strictEqual(files.get('personazhyk/locales/').type, '5');
  assert.deepStrictEqual([files.get('personazhyk/libalias').type, files.get('personazhyk/libalias').link], ['2', 'libfake.so']);
  assert.ok(!files.get('personazhyk/personazhyk.sh').data.includes('\r'));
  assert.deepStrictEqual(JSON.parse(files.get('personazhyk/resources/app/build-info.json').data), { version: '0.2.1', commit: 'abc1234' });
  assert.ok(![...files.keys()].some((n) => /node_modules|\/test\/|\.git|package-lock/.test(n)));
});

test('a wrong or unsafe zip is refused', (t) => {
  const dir = temp(t);
  const file = path.join(dir, 'electron.zip');
  fs.writeFileSync(file, zip([['electron', 'x', 0o100755], ['version', '1.0.0', 0o100644]]));
  assert.throws(() => pack({ zip: file, out: dir, commit: '' }), /Electron 1\.0\.0/);
  assert.throws(() => runtimeFiles(readZip(zip([['electron.exe', 'x', 0]]))), /linux-x64/);
  assert.throws(() => runtimeFiles(readZip(zip([['electron', 'x', 0o100755], ['../x', 'x', 0o100644]]))), /unsafe/);
  assert.throws(() => runtimeFiles(readZip(zip([['electron', 'x', 0o100755], ['l', '../../etc', 0o120777]]))), /unsafe/);
});

test('files git does not track stay out of the archive', (t) => {
  const root = temp(t);
  fs.mkdirSync(path.join(root, 'app', 'src'), { recursive: true });
  for (const name of ['app/package.json', 'app/src/main.js', 'app/src/private.js']) fs.writeFileSync(path.join(root, name), '{}');
  const git = (...args) => assert.strictEqual(spawnSync('git', ['-C', root, ...args]).status, 0);
  git('init', '-q');
  git('add', 'app/package.json', 'app/src/main.js');
  assert.deepStrictEqual(appFiles(root).map((f) => f.name).sort(), ['resources/app/package.json', 'resources/app/src/main.js']);
});

const shell = spawnSync('sh', ['-c', 'readlink -f . && stat -c %a .']).status === 0;

// The unpacked folder with a stand-in for Electron, and a way to run the start script in it.
function unpacked(t, program) {
  const dir = temp(t);
  const script = path.join(__dirname, '..', '..', 'tools', 'linux', 'personazhyk.sh');
  fs.writeFileSync(path.join(dir, 'personazhyk.sh'), fs.readFileSync(script, 'utf8').replace(/\r\n/g, '\n'));
  fs.writeFileSync(path.join(dir, 'electron'), `#!/bin/sh\n${program}\n`, { mode: 0o755 });
  fs.mkdirSync(path.join(dir, 'proc', 'kernel'), { recursive: true });
  const log = path.join(dir, 'config', 'personazhyk', 'start.log');
  const start = (extra = {}, args = []) => spawnSync('sh', ['personazhyk.sh', ...args], {
    cwd: dir, encoding: 'utf8',
    env: {
      ...process.env, XDG_CONFIG_HOME: 'config', PERSONAZHYK_PROC: 'proc', PERSONAZHYK_NO_DIALOG: '1',
      PERSONAZHYK_MACHINE: 'x86_64', PERSONAZHYK_GRACE: '2', DISPLAY: ':0',
      PERSONAZHYK_UID: '1000', // the tests may run as root, in a container
      ...extra,
    },
  });
  return { dir, log, start };
}

test('the start script stops honestly when the sandbox cannot work', { skip: !shell }, (t) => {
  const { dir, log, start } = unpacked(t, 'echo "args: $*"');
  const restrict = path.join(dir, 'proc', 'kernel', 'apparmor_restrict_unprivileged_userns');
  fs.writeFileSync(restrict, '1\n');
  const blocked = start();
  assert.strictEqual(blocked.status, 1);
  assert.match(blocked.stderr, /chmod 4755/);
  assert.match(blocked.stderr, /config\/personazhyk\/start\.log/);
  assert.doesNotMatch(fs.readFileSync(log, 'utf8'), /args:/);
  fs.writeFileSync(restrict, '0\n');
  // The script leaves after the grace: on a slow machine that may be before the pet has written.
  assert.strictEqual(start({ PERSONAZHYK_GRACE: '60' }).status, 0);
  assert.match(fs.readFileSync(log, 'utf8'), /args: --ozone-platform=x11 --launcher/);
  assert.doesNotMatch(fs.readFileSync(log, 'utf8'), /no-sandbox/);
  assert.match(start({ PERSONAZHYK_MACHINE: 'aarch64' }).stderr, /x86_64/);
  const root = start({ PERSONAZHYK_UID: '0' });
  assert.strictEqual(root.status, 1);
  assert.match(root.stderr, /root/);
});

test('the start script lets the pet run on by itself and reports a failed start', { skip: !shell }, async (t) => {
  const running = unpacked(t, 'sleep 5; echo late >late');
  assert.strictEqual(running.start({ PERSONAZHYK_GRACE: '1' }).status, 0);
  const late = path.join(running.dir, 'late');
  assert.ok(!fs.existsSync(late), 'the script waited for the pet to end');
  for (let i = 0; i < 100 && !fs.existsSync(late); i++) await new Promise((resolve) => setTimeout(resolve, 100));
  assert.ok(fs.existsSync(late));

  const broken = unpacked(t, 'echo "no such library"; exit 3').start({ PERSONAZHYK_GRACE: '60' }); // a slow machine
  assert.strictEqual(broken.status, 3);
  assert.match(broken.stderr, /no such library/);
});

test('a start with the system stays in the foreground', { skip: !shell }, (t) => {
  const { dir, start } = unpacked(t, 'sleep 3; echo "$*" >done');
  assert.strictEqual(start({ PERSONAZHYK_GRACE: '1' }, ['--autostart']).status, 0);
  assert.match(fs.readFileSync(path.join(dir, 'done'), 'utf8'), /--autostart/);
});

// Linux only: a shell on Windows prints the folder its own way (/tmp/... for C:\...).
test('the printed commands work for a folder with an apostrophe in its name', { skip: !shell || process.platform === 'win32' }, (t) => {
  const { dir } = unpacked(t, 'true');
  const odd = path.join(dir, "Ann's pet");
  fs.mkdirSync(odd);
  fs.copyFileSync(path.join(dir, 'personazhyk.sh'), path.join(odd, 'personazhyk.sh'));
  fs.writeFileSync(path.join(dir, 'proc', 'kernel', 'apparmor_restrict_unprivileged_userns'), '1\n');
  const blocked = spawnSync('sh', [path.join(odd, 'personazhyk.sh')], {
    cwd: dir, encoding: 'utf8',
    env: { ...process.env, XDG_CONFIG_HOME: 'config', PERSONAZHYK_PROC: path.join(dir, 'proc'), PERSONAZHYK_NO_DIALOG: '1', PERSONAZHYK_MACHINE: 'x86_64', PERSONAZHYK_UID: '1000' },
  });
  const line = blocked.stderr.split('\n').find((l) => l.startsWith('sudo chmod 4755 '));
  const told = spawnSync('sh', ['-c', `printf %s ${line.slice('sudo chmod 4755 '.length)}`], { encoding: 'utf8' });
  assert.strictEqual(told.status, 0, told.stderr);
  assert.strictEqual(told.stdout, path.join(fs.realpathSync(odd), 'chrome-sandbox'));
});
