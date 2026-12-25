// What is macOS's own: "start with the system", the desktop shortcut, all Spaces and the checks on
// where the app runs from.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const LABEL = 'local.personazhyk.pet'; // also the bundle identifier, see tools/pack-mac.js
const SHORTCUT = 'Персонажик';

const agentFile = ({ home = os.homedir() } = {}) => path.join(home, 'Library', 'LaunchAgents', `${LABEL}.plist`);

const xml = (text) => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const unxml = (text) => text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

// A copy from the archive is complete by itself; a source copy starts Electron with the app folder.
const inBundle = (execPath, appDir) => appDir.startsWith(`${path.dirname(path.dirname(execPath))}${path.sep}`);

// macOS runs a freshly downloaded app from a random read-only copy, or the user runs it from a
// disk image: a path from there is gone later, so nothing may remember it.
const passing = (execPath) => /\/AppTranslocation\/|^\/Volumes\//.test(execPath);

// A LaunchAgent, not Electron's login item: that one may fail without a word for an app that is
// not signed by a developer and notarized (Electron's documentation).
function writeAutostart({ on, execPath, appDir, home = os.homedir() }) {
  const file = agentFile({ home });
  if (!on) return fs.rmSync(file, { force: true });
  if (passing(execPath)) throw new Error('Спершу встановіть Персонажика через install.command, потім увімкніть автозапуск.');
  // --autostart: a start with the system must not open the settings window.
  const args = [execPath, ...(inBundle(execPath, appDir) ? [] : [appDir]), '--autostart'];
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    '<dict>',
    `<key>Label</key><string>${LABEL}</string>`,
    '<key>ProgramArguments</key>',
    `<array>${args.map((a) => `<string>${xml(a)}</string>`).join('')}</array>`,
    '<key>RunAtLoad</key><true/>',
    '<key>ProcessType</key><string>Interactive</string>',
    '</dict>',
    '</plist>',
    '',
  ].join('\n'));
}

// On only if the agent is there and what it starts still exists.
function readAutostart({ home = os.homedir() } = {}) {
  try {
    const list = /<array>(.*)<\/array>/s.exec(fs.readFileSync(agentFile({ home }), 'utf8'))[1];
    const args = [...list.matchAll(/<string>(.*?)<\/string>/g)].map((m) => unxml(m[1]));
    return args.length > 0 && args.filter((a) => !a.startsWith('--')).every((a) => fs.existsSync(a));
  } catch {
    return false;
  }
}

// A link to the app on the desktop. Opening it shows the settings window (see main.js).
function writeShortcut({ desktop, execPath, appDir }) {
  if (passing(execPath) || !inBundle(execPath, appDir)) throw new Error('Ярлик можна створити лише для встановленої програми (install.command).');
  const app = path.dirname(path.dirname(path.dirname(execPath))); // <name>.app/Contents/MacOS/<program>
  const file = path.join(desktop, SHORTCUT);
  try {
    if (!fs.lstatSync(file).isSymbolicLink()) throw new Error(`На робочому столі вже є «${SHORTCUT}», його не чіпаю.`);
    fs.unlinkSync(file);
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  fs.symlinkSync(app, file);
  return file;
}

// Shown on every Space, also over another program's fullscreen. Without skipTransformProcessType
// Electron would switch the kind of the process back and forth; the app has no Dock icon anyway.
function onAllSpaces(win, platform = process.platform) {
  if (platform !== 'darwin') return;
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
  win.setHiddenInMissionControl?.(true);
}

module.exports = { LABEL, agentFile, passing, writeAutostart, readAutostart, writeShortcut, onAllSpaces };
