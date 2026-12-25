// Builds personazhyk-mac.tar.gz from the official Electron archives and this app:
//   node tools/pack-mac.js <darwin zip> [<darwin zip of the other chip>] [--out <folder>]
// With both zips (arm64 and x64) one archive serves every Mac: tools/mac/install.command picks.
// The zips are read in memory and the tar is written here, never unpacked onto the disk: the
// frameworks in the app hold symbolic links and executable bits that NTFS would lose.
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { readZip, writeTar, appFiles, gitCommit, unix } = require('./pack-linux');

const ROOT = path.join(__dirname, '..');
const NAME = 'personazhyk';
const BUNDLE = 'Personazhyk.app'; // ASCII: the path is typed in Terminal and stored in hooks
const LINK = 0o120000;
const PLIST = 'Electron.app/Contents/Info.plist';
const PROGRAM = 'Electron.app/Contents/MacOS/Electron';
const CPU = { 0x0100000c: 'arm64', 0x01000007: 'x64' };

const unsafe = (name) => name.startsWith('/') || name.split('/').includes('..') || name.includes('\\');

// The chip a Mach-O program is for: the zip's file name is not trusted for it.
function archOf(program) {
  const arch = program.length >= 8 && program.readUInt32LE(0) === 0xfeedfacf ? CPU[program.readUInt32LE(4)] : undefined;
  if (!arch) throw new Error('the program in the zip is neither arm64 nor x64');
  return arch;
}

// Sets one key of an XML property list, adding it if it is not there.
function setKey(plist, key, value) {
  const xml = typeof value === 'boolean' ? `<${value}/>` : `<string>${value}</string>`;
  const found = new RegExp(`(<key>${key}</key>\\s*)(<string>[^<]*</string>|<true/>|<false/>)`);
  if (found.test(plist)) return plist.replace(found, (_, start) => `${start}${xml}`);
  const end = plist.lastIndexOf('</dict>');
  if (end < 0) throw new Error('Info.plist is not an XML property list');
  return `${plist.slice(0, end)}\t<key>${key}</key>\n\t${xml}\n${plist.slice(end)}`;
}

// The app's own name and identifier, and no Dock icon. The official build has no sealed
// signature over Info.plist or Resources, so changing them breaks nothing.
function editPlist(text, version) {
  const values = {
    CFBundleDisplayName: 'Персонажик',
    CFBundleName: 'Personazhyk',
    CFBundleIdentifier: 'local.personazhyk.pet',
    CFBundleShortVersionString: version,
    CFBundleVersion: version,
    LSUIElement: true,
  };
  return Object.entries(values).reduce((plist, [key, value]) => setKey(plist, key, value), text);
}

// What of one Electron archive goes in: { arch, version, minimum, app: [...], notices: [...] }.
function runtimeFiles(entries, appVersion) {
  const program = entries.find((e) => e.name === PROGRAM);
  const plist = entries.find((e) => e.name === PLIST);
  if (!program || !plist) throw new Error('there is no Electron.app in this zip: is it a darwin one?');
  const app = [];
  const notices = [];
  for (const { name, mode, data } of entries) {
    if (unsafe(name)) throw new Error(`unsafe name in the zip: ${name}`);
    if (mode === 0) throw new Error(`no permissions stored for ${name}: not an official darwin zip`);
    if (!name.startsWith('Electron.app/')) {
      notices.push({ name, mode: 0o644, data });
      continue;
    }
    const to = `${BUNDLE}/${name.slice('Electron.app/'.length)}`;
    if ((mode & 0o170000) === LINK) {
      const link = data.toString('utf8');
      if (link.startsWith('/') || unsafe(path.posix.join(path.posix.dirname(name), link))) throw new Error(`unsafe link in the zip: ${name}`);
      app.push({ name: to, link });
    } else {
      const content = name === PLIST ? Buffer.from(editPlist(data.toString('utf8'), appVersion)) : data;
      app.push({ name: to, mode: (mode & 0o111) !== 0 ? 0o755 : 0o644, data: content });
    }
  }
  return {
    arch: archOf(program.data),
    version: notices.find((f) => f.name === 'version')?.data.toString('utf8').trim().replace(/^v/, ''),
    minimum: /<key>LSMinimumSystemVersion<\/key>\s*<string>(\d+)/.exec(plist.data.toString('utf8'))?.[1] ?? '13',
    app,
    notices,
  };
}

function pack({ zips, out, root = ROOT, commit = gitCommit(root) }) {
  const { version: appVersion } = JSON.parse(fs.readFileSync(path.join(root, 'app', 'package.json'), 'utf8'));
  const lock = path.join(root, 'app', 'package-lock.json');
  const wanted = fs.existsSync(lock) ? JSON.parse(fs.readFileSync(lock, 'utf8')).packages['node_modules/electron']?.version : undefined;

  const builds = zips.map((zip) => runtimeFiles(readZip(fs.readFileSync(zip)), appVersion));
  for (const { version } of builds) {
    if (wanted && version !== wanted) throw new Error(`the zip holds Electron ${version ?? '(unknown)'}, the app needs ${wanted}`);
  }
  const arches = builds.map((b) => b.arch);
  if (new Set(arches).size !== arches.length) throw new Error(`two zips for ${arches[0]}: one of each chip is needed`);

  const code = appFiles(root).map((f) => ({ ...f, name: f.name.replace(/^resources\//, '') }));
  code.push({ name: 'app/build-info.json', data: Buffer.from(JSON.stringify({ version: appVersion, commit })) });

  const files = [];
  for (const { arch, app } of builds) {
    for (const f of [...app, ...code.map((c) => ({ ...c, name: `${BUNDLE}/Contents/Resources/${c.name}` }))]) {
      files.push({ ...f, name: `${arch}/${f.name}` });
    }
  }
  const script = unix(path.join(__dirname, 'mac', 'install.command')).toString('utf8')
    .replace(/^MINIMUM=.*$/m, `MINIMUM=${Math.max(...builds.map((b) => Number(b.minimum)))}`);
  files.push({ name: 'install.command', mode: 0o755, data: Buffer.from(script) });
  files.push({ name: 'ПРОЧИТАЙ.txt', data: unix(path.join(__dirname, 'mac', 'ПРОЧИТАЙ.txt')) });
  files.push(...builds[0].notices);
  if (fs.existsSync(path.join(root, 'LICENSE'))) files.push({ name: 'LICENSE.personazhyk', data: unix(path.join(root, 'LICENSE')) });

  fs.mkdirSync(out, { recursive: true });
  const target = path.join(out, `${NAME}-mac${arches.length === 1 ? `-${arches[0]}` : ''}.tar.gz`);
  fs.writeFileSync(target, zlib.gzipSync(writeTar(files.map((f) => ({ ...f, name: `${NAME}/${f.name}` })))));
  return target;
}

module.exports = { archOf, editPlist, runtimeFiles, pack };

if (require.main === module) {
  const args = process.argv.slice(2);
  const at = args.indexOf('--out');
  const out = at >= 0 ? args.splice(at, 2)[1] : path.join(ROOT, 'dist');
  if (args.length < 1 || args.length > 2 || !out) {
    console.error('Usage: node tools/pack-mac.js <darwin zip> [<darwin zip of the other chip>] [--out <folder>]');
    process.exitCode = 1;
  } else {
    try {
      console.log(`Written ${pack({ zips: args, out })}`);
    } catch (err) {
      console.error(err.message);
      process.exitCode = 1;
    }
  }
}
