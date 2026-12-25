// The macOS packing tool on tiny made-up zips, and the installer with stand-in system commands.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { spawnSync } = require('node:child_process');
const { editPlist, pack } = require('../../tools/pack-mac');

const ROOT = path.join(__dirname, '..', '..');
const VERSION = require(path.join(ROOT, 'app', 'package-lock.json')).packages['node_modules/electron'].version;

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
    local.writeUInt16LE(Buffer.byteLength(name), 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt8(3, 5); // made on Unix
    entry.writeUInt16LE(8, 10);
    entry.writeUInt32LE(data.length, 20);
    entry.writeUInt16LE(Buffer.byteLength(name), 28);
    entry.writeUInt32LE((mode << 16) >>> 0, 38);
    entry.writeUInt32LE(offset, 42);
    locals.push(local, Buffer.from(name), data);
    central.push(entry, Buffer.from(name));
    offset += 30 + Buffer.byteLength(name) + data.length;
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
    const name = [text(345, 155), text(0, 100)].filter(Boolean).join('/');
    files.set(name, { mode: parseInt(text(100, 8), 8), type: text(156, 1), link: text(157, 100), data: buffer.subarray(at + 512, at + 512 + size) });
    at += 512 + Math.ceil(size / 512) * 512;
  }
  return files;
}

const PLIST = `<?xml version="1.0"?>
<plist version="1.0"><dict>
  <key>CFBundleName</key>
  <string>Electron</string>
  <key>CFBundleIdentifier</key>
  <string>com.github.Electron</string>
  <key>LSMinimumSystemVersion</key>
  <string>13.0</string>
</dict></plist>
`;

function machO(cpu) {
  const header = Buffer.alloc(8);
  header.writeUInt32LE(0xfeedfacf, 0);
  header.writeUInt32LE(cpu, 4);
  return header;
}

const FRAMEWORK = 'Electron.app/Contents/Frameworks/Electron Framework.framework';
const darwin = (cpu, version = VERSION) => zip([
  ['Electron.app/Contents/MacOS/Electron', machO(cpu), 0o100755],
  ['Electron.app/Contents/Info.plist', PLIST, 0o100644],
  [`${FRAMEWORK}/Versions/A/Electron Framework`, 'code', 0o100755],
  [`${FRAMEWORK}/Versions/Current`, 'A', 0o120755],
  [`${FRAMEWORK}/Electron Framework`, 'Versions/Current/Electron Framework', 0o120755],
  ['LICENSE', 'mit', 0o100644],
  ['version', version, 0o100644],
]);
const ARM = 0x0100000c;
const INTEL = 0x01000007;

function build(t, zips) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pet-pack-mac-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const paths = zips.map((data, i) => {
    const file = path.join(dir, `${i}.zip`); // the name says nothing about the chip
    fs.writeFileSync(file, data);
    return file;
  });
  const target = pack({ zips: paths, out: path.join(dir, 'dist'), commit: 'abc' });
  return { dir, target, files: readTar(zlib.gunzipSync(fs.readFileSync(target))) };
}

test('both chips go into one archive with links, modes and the app inside', (t) => {
  const { target, files } = build(t, [darwin(INTEL), darwin(ARM)]);
  assert.strictEqual(path.basename(target), 'personazhyk-mac.tar.gz');
  for (const arch of ['arm64', 'x64']) {
    const app = `personazhyk/${arch}/Personazhyk.app/Contents`;
    const framework = `${app}/Frameworks/Electron Framework.framework`;
    assert.deepStrictEqual([files.get(`${framework}/Versions/Current`).type, files.get(`${framework}/Versions/Current`).link], ['2', 'A']);
    assert.strictEqual(files.get(`${framework}/Electron Framework`).link, 'Versions/Current/Electron Framework');
    assert.strictEqual(files.get(`${app}/MacOS/Electron`).mode, 0o755);
    assert.strictEqual(files.get(`${app}/Info.plist`).mode, 0o644);
    const plist = files.get(`${app}/Info.plist`).data.toString();
    assert.match(plist, /<key>CFBundleName<\/key>\s*<string>Personazhyk</);
    assert.match(plist, /<key>LSUIElement<\/key>\s*<true\/>/);
    assert.ok(files.has(`${app}/Resources/app/src/main.js`));
    assert.ok(files.has(`${app}/Resources/app/src/lib/platform/mac-windows.js`));
    assert.ok(files.has(`${app}/Resources/app/hook/hook.js`));
    assert.strictEqual(JSON.parse(files.get(`${app}/Resources/app/build-info.json`).data).commit, 'abc');
    assert.ok(![...files.keys()].some((f) => f.includes('/test/') || f.endsWith('package-lock.json')));
  }
  const script = files.get('personazhyk/install.command');
  assert.strictEqual(script.mode, 0o755);
  assert.ok(!script.data.includes('\r'));
  assert.match(script.data.toString(), /^MINIMUM=13$/m);
  assert.ok(files.has('personazhyk/ПРОЧИТАЙ.txt'));
});

test('one zip makes an archive for that chip; wrong zips are refused', (t) => {
  assert.strictEqual(path.basename(build(t, [darwin(ARM)]).target), 'personazhyk-mac-arm64.tar.gz');
  assert.throws(() => build(t, [darwin(ARM), darwin(ARM)]), /arm64/);
  assert.throws(() => build(t, [darwin(ARM, '1.0.0')]), /1\.0\.0/);
  assert.throws(() => build(t, [zip([['electron', 'x', 0o100755]])]), /Electron\.app/);
  assert.throws(() => build(t, [zip([
    ['Electron.app/Contents/MacOS/Electron', machO(ARM), 0o100755],
    ['Electron.app/Contents/Info.plist', PLIST, 0o100644],
    ['Electron.app/out', '../../x', 0o120755],
  ])]), /unsafe link/);
});

test('keys of a property list are replaced or added', () => {
  const text = editPlist(PLIST, '2.0');
  assert.match(text, /<string>local\.personazhyk\.pet<\/string>/);
  assert.match(text, /<key>CFBundleVersion<\/key>\s*<string>2\.0<\/string>\s*/);
  assert.match(text, /<\/dict><\/plist>/);
});

// The installer is run with a shell, the system's own commands replaced by ones that only note down
// how they were called.
const shell = process.platform === 'win32' ? 'C:\\Program Files\\Git\\usr\\bin\\sh.exe' : '/bin/sh';
test('the installer picks the chip, takes the download mark off and opens the app', { skip: !fs.existsSync(shell) }, (t) => {
  const { dir, files } = build(t, [darwin(ARM), darwin(INTEL)]);
  const unpacked = path.join(dir, 'unpacked');
  fs.mkdirSync(path.join(unpacked, 'arm64', 'Personazhyk.app'), { recursive: true });
  fs.mkdirSync(path.join(unpacked, 'x64', 'Personazhyk.app'), { recursive: true });
  fs.writeFileSync(path.join(unpacked, 'arm64', 'Personazhyk.app', 'chip'), 'arm64');
  fs.writeFileSync(path.join(unpacked, 'x64', 'Personazhyk.app', 'chip'), 'x64');
  fs.writeFileSync(path.join(unpacked, 'install.command'), files.get('personazhyk/install.command').data);
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(bin);
  const fake = (name, body) => fs.writeFileSync(path.join(bin, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
  const note = 'echo "$(basename "$0") $*" >>"$HOME/calls"';
  fake('uname', 'echo Darwin');
  fake('id', 'echo 501');
  fake('sw_vers', 'echo "$FAKE_VERSION"');
  fake('sysctl', 'echo "$FAKE_ARM"');
  fake('pgrep', '[ -f "$HOME/opened" ] && [ -z "$FAKE_DIES" ]'); // running once it was opened
  fake('sleep', ':');
  fake('ditto', 'cp -R "$1" "$2"');
  fake('xattr', `${note}; [ "$1" != -r ] || { echo "$FAKE_MARKS"; exit "\${FAKE_XATTR:-0}"; }`);
  fake('codesign', `${note}; exit 1`);
  fake('open', `${note}; : >"$HOME/opened"`);
  const home = path.join(dir, 'home');
  fs.mkdirSync(home);
  const posix = (p) => (process.platform === 'win32' ? p.replace(/^([A-Za-z]):/, '/$1').replace(/\\/g, '/') : p);
  const run = (env) => {
    fs.rmSync(path.join(home, 'opened'), { force: true });
    return spawnSync(shell, ['-c', `PERSONAZHYK_PATH="${posix(bin)}:$PATH" HOME="${posix(home)}" sh "${posix(path.join(unpacked, 'install.command'))}"`],
      { encoding: 'utf8', env: { ...process.env, FAKE_VERSION: '15.5', FAKE_ARM: '1', ...env } });
  };
  // Without the tests' variable only the system's folders are searched: no foreign "xattr".
  assert.match(files.get('personazhyk/install.command').data.toString(), /^PATH=\$\{PERSONAZHYK_PATH:-\/usr\/bin:\/bin:\/usr\/sbin:\/sbin\}/m);
  const chip = () => fs.readFileSync(path.join(home, 'Applications', 'Personazhyk.app', 'chip'), 'utf8');

  const first = run({});
  assert.strictEqual(first.status, 0, first.stderr);
  assert.strictEqual(chip(), 'arm64');
  assert.match(first.stdout, /підписати програму не вдалося/); // a failed signature only warns
  const calls = fs.readFileSync(path.join(home, 'calls'), 'utf8');
  assert.match(calls, /xattr -dr com\.apple\.quarantine .*Applications\/Personazhyk\.app/);
  assert.match(calls, /open .*Personazhyk\.app --args --launcher/);

  assert.strictEqual(run({ FAKE_ARM: '' }).status, 0); // Intel, over the old copy
  assert.strictEqual(chip(), 'x64');
  for (const [env, message] of [
    [{ FAKE_XATTR: '1' }, /перевірити позначку/], // a check that fails is not a pass
    [{ FAKE_MARKS: 'x: com.apple.quarantine' }, /зняти позначку/],
    [{ FAKE_DIES: '1' }, /одразу закрилась/],
  ]) {
    const failed = run(env);
    assert.strictEqual(failed.status, 1);
    assert.match(failed.stderr, message);
    assert.ok(!failed.stdout.includes('Готово'));
  }
  const old = run({ FAKE_VERSION: '12.7' });
  assert.strictEqual(old.status, 1);
  assert.match(old.stderr, /macOS 13/);
});
