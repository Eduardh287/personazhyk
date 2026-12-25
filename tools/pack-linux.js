// Builds personazhyk-linux-x64.tar.gz from the official Electron archive and this app:
//   node tools/pack-linux.js <electron-vX.Y.Z-linux-x64.zip> [output folder, default dist]
// No packages are needed. The tar is written here, so the permission bits are right even when the
// script runs on Windows.
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const ROOT = path.join(__dirname, '..');
const NAME = 'personazhyk';
const EXECUTABLE = /^(electron|chrome-sandbox|chrome_crashpad_handler)$|\.so(\.[\d.]+)?$/;
const LINK = 0o120000;

// The entries of a zip: [{ name, mode, data }]; a link's data is its target. mode is 0 if the zip
// was not made on a Unix system.
function readZip(buffer) {
  let end = buffer.length - 22;
  while (end >= 0 && buffer.readUInt32LE(end) !== 0x06054b50) end -= 1;
  if (end < 0) throw new Error('not a zip file');
  const count = buffer.readUInt16LE(end + 10);
  let at = buffer.readUInt32LE(end + 16);
  if (count === 0xffff || at === 0xffffffff) throw new Error('zip64 is not supported');
  const entries = [];
  for (let i = 0; i < count; i++) {
    if (buffer.readUInt32LE(at) !== 0x02014b50) throw new Error('the zip file is damaged');
    const host = buffer.readUInt8(at + 5);
    const method = buffer.readUInt16LE(at + 10);
    const packed = buffer.readUInt32LE(at + 20);
    const nameLength = buffer.readUInt16LE(at + 28);
    const local = buffer.readUInt32LE(at + 42);
    const attributes = buffer.readUInt32LE(at + 38);
    const name = buffer.toString('utf8', at + 46, at + 46 + nameLength);
    at += 46 + nameLength + buffer.readUInt16LE(at + 30) + buffer.readUInt16LE(at + 32);
    const start = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28);
    const raw = buffer.subarray(start, start + packed);
    if (method !== 0 && method !== 8) throw new Error(`unknown compression of ${name}`);
    if (name.endsWith('/')) continue; // folders are made from the file names
    entries.push({ name, mode: host === 3 ? attributes >>> 16 : 0, data: method === 8 ? zlib.inflateRawSync(raw) : raw });
  }
  return entries;
}

// A name that would leave the folder it is unpacked into.
const unsafe = (name) => name.startsWith('/') || name.split('/').includes('..') || name.includes('\\');

function header({ name, mode, size, type, link, time }) {
  const block = Buffer.alloc(512);
  let prefix = '';
  let short = name;
  if (Buffer.byteLength(short) > 100) {
    const cut = name.indexOf('/', name.length - 101);
    prefix = name.slice(0, cut);
    short = name.slice(cut + 1);
    if (cut < 0 || Buffer.byteLength(prefix) > 155 || Buffer.byteLength(short) > 100) throw new Error(`name too long: ${name}`);
  }
  if (Buffer.byteLength(link ?? '') > 100) throw new Error(`link too long: ${name}`);
  const octal = (value, at, length) => block.write(`${value.toString(8).padStart(length - 1, '0')}\0`, at, 'ascii');
  block.write(short, 0, 'utf8');
  octal(mode, 100, 8);
  octal(0, 108, 8); // owner and group: root, and no names
  octal(0, 116, 8);
  octal(size, 124, 12);
  octal(time, 136, 12);
  block.write(type, 156, 'ascii');
  if (link) block.write(link, 157, 'utf8');
  block.write('ustar\x0000', 257, 'ascii');
  block.write(prefix, 345, 'utf8');
  block.fill(' ', 148, 156);
  block.write(`${block.reduce((sum, byte) => sum + byte, 0).toString(8).padStart(6, '0')}\0 `, 148, 'ascii');
  return block;
}

// files: [{ name, mode, data }] or [{ name, link }]. Returns the tar.
function writeTar(files, time = Math.floor(Date.now() / 1000)) {
  const parts = [];
  const folders = new Set();
  for (const { name, mode = 0o644, data = Buffer.alloc(0), link } of files) {
    const steps = name.split('/');
    for (let i = 1; i < steps.length; i++) {
      const folder = `${steps.slice(0, i).join('/')}/`;
      if (folders.has(folder)) continue;
      folders.add(folder);
      parts.push(header({ name: folder, mode: 0o755, size: 0, type: '5', time }));
    }
    const size = link ? 0 : data.length;
    parts.push(header({ name, mode: link ? 0o777 : mode, size, type: link ? '2' : '0', link, time }));
    if (size) parts.push(data, Buffer.alloc((512 - (size % 512)) % 512));
  }
  parts.push(Buffer.alloc(1024));
  return Buffer.concat(parts);
}

// What of the Electron archive goes in, with its modes.
function runtimeFiles(entries) {
  if (!entries.some((e) => e.name === 'electron')) throw new Error('there is no "electron" program in this zip: is it the linux-x64 one?');
  return entries.map(({ name, mode, data }) => {
    if (unsafe(name)) throw new Error(`unsafe name in the zip: ${name}`);
    if ((mode & 0o170000) === LINK) {
      const link = data.toString('utf8');
      if (link.startsWith('/') || unsafe(path.posix.join(path.posix.dirname(name), link))) throw new Error(`unsafe link in the zip: ${name}`);
      return { name, link };
    }
    const runs = (mode & 0o111) !== 0 || EXECUTABLE.test(path.posix.basename(name));
    return { name, mode: runs ? 0o755 : 0o644, data };
  });
}

// The app: only what runs, and only what git tracks, so that no stray local file gets out. No
// tests, no packages, no lock file (the updater would take it for an unfinished install).
function appFiles(root) {
  const read = (from, to) => ({ name: to, mode: 0o644, data: fs.readFileSync(path.join(root, from)) });
  let tracked;
  try {
    tracked = execFileSync('git', ['-C', root, 'ls-files', '-z', '--', 'app/package.json', 'app/src', 'app/hook'],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).split('\0').filter(Boolean);
  } catch (err) {
    throw new Error(`git is needed to list the app's files: ${err.message}`);
  }
  const code = tracked.filter((f) => f === 'app/package.json' || (/\.(js|html|css)$/.test(f) && f !== 'app/hook/demo.js'));
  return code.map((f) => read(f, `resources/${f}`));
}

function gitCommit(root) {
  try {
    const git = (...args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
    const dirty = git('status', '--porcelain', '--untracked-files=no', '--', 'app') !== '';
    return `${git('rev-parse', '--short', 'HEAD')}${dirty ? '+зміни' : ''}`;
  } catch {
    return '';
  }
}

// Text files are written with LF whatever the checkout made of them: a CR would break the script.
const unix = (file) => Buffer.from(fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n'));

function pack({ zip, out, root = ROOT, commit = gitCommit(root) }) {
  const files = runtimeFiles(readZip(fs.readFileSync(zip)));
  const lock = path.join(root, 'app', 'package-lock.json');
  const version = files.find((f) => f.name === 'version')?.data.toString('utf8').trim().replace(/^v/, '');
  if (fs.existsSync(lock)) {
    const wanted = JSON.parse(fs.readFileSync(lock, 'utf8')).packages['node_modules/electron']?.version;
    if (wanted && version !== wanted) throw new Error(`the zip holds Electron ${version ?? '(unknown)'}, the app needs ${wanted}`);
  }
  const { version: appVersion } = JSON.parse(fs.readFileSync(path.join(root, 'app', 'package.json'), 'utf8'));
  files.push(...appFiles(root));
  files.push({ name: 'resources/app/build-info.json', data: Buffer.from(JSON.stringify({ version: appVersion, commit })) });
  files.push({ name: 'personazhyk.sh', mode: 0o755, data: unix(path.join(__dirname, 'linux', 'personazhyk.sh')) });
  files.push({ name: 'ПРОЧИТАЙ.txt', data: unix(path.join(__dirname, 'linux', 'ПРОЧИТАЙ.txt')) });
  if (fs.existsSync(path.join(root, 'LICENSE'))) files.push({ name: 'LICENSE.personazhyk', data: unix(path.join(root, 'LICENSE')) });

  fs.mkdirSync(out, { recursive: true });
  const target = path.join(out, `${NAME}-linux-x64.tar.gz`);
  fs.writeFileSync(target, zlib.gzipSync(writeTar(files.map((f) => ({ ...f, name: `${NAME}/${f.name}` }))), { level: 9 }));
  return target;
}

module.exports = { readZip, writeTar, runtimeFiles, appFiles, gitCommit, unix, pack };

if (require.main === module) {
  const [zip, out = path.join(ROOT, 'dist')] = process.argv.slice(2);
  if (!zip) {
    console.error('Usage: node tools/pack-linux.js <electron-vX.Y.Z-linux-x64.zip> [output folder]');
    process.exitCode = 1;
  } else {
    try {
      console.log(`Written ${pack({ zip, out })}`);
    } catch (err) {
      console.error(err.message);
      process.exitCode = 1;
    }
  }
}
