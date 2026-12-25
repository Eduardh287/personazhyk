// Linux desktop files: "start with the system" and the shortcut to the settings window.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { X11_SWITCH } = require('.');

const FILE = 'personazhyk.desktop';

const configHome = (env, home) => env.XDG_CONFIG_HOME || path.join(home, '.config');
const autostartFile = ({ env = process.env, home = os.homedir() } = {}) => path.join(configHome(env, home), 'autostart', FILE);
const menuFile = ({ env = process.env, home = os.homedir() } = {}) =>
  path.join(env.XDG_DATA_HOME || path.join(home, '.local', 'share'), 'applications', FILE);

// One argument of an Exec line: quoted as the desktop entry rules ask, then escaped once more
// because the whole value is a string in which a backslash is special too.
function quoteExec(value) {
  if (/[\r\n]/.test(value)) throw new Error('a path cannot hold a line break');
  const quoted = `"${value.replace(/["`$\\]/g, '\\$&')}"`;
  return quoted.replace(/\\/g, '\\\\').replace(/%/g, '%%');
}

// An unpacked archive starts through personazhyk.sh, which checks the sandbox and names itself in
// the environment; a source copy starts Electron with the app folder.
const command = ({ execPath, appDir, env = process.env }) =>
  (env.PERSONAZHYK_LAUNCHER ? [env.PERSONAZHYK_LAUNCHER] : [execPath, appDir, X11_SWITCH]);

function entry({ exec, icon }) {
  return [
    '[Desktop Entry]',
    'Type=Application',
    'Name=Персонажик',
    'Comment=Жучок на робочому столі',
    `Exec=${exec.map(quoteExec).join(' ')}`,
    ...(icon ? [`Icon=${icon.replace(/\\/g, '\\\\')}`] : []),
    'Terminal=false',
    'Categories=Utility;',
    '',
  ].join('\n');
}

// The paths an Exec line starts: quoteExec undone, without the switches.
function targets(text) {
  const exec = (/^Exec=(.*)$/m.exec(text)?.[1] ?? '').replace(/\\\\/g, '\\').replace(/%%/g, '%');
  return [...exec.matchAll(/"((?:\\.|[^"\\])*)"/g)].map((m) => m[1].replace(/\\(.)/g, '$1')).filter((a) => !a.startsWith('--'));
}

// On only if the entry is there, not switched off, and what it starts still exists.
function readAutostart(options) {
  try {
    const text = fs.readFileSync(autostartFile(options), 'utf8');
    return !/^(Hidden=true|X-GNOME-Autostart-enabled=false)\s*$/m.test(text) && targets(text).every((t) => fs.existsSync(t));
  } catch {
    return false;
  }
}

function writeAutostart({ on, execPath, appDir, env = process.env, home = os.homedir() }) {
  const file = autostartFile({ env, home });
  if (!on) return fs.rmSync(file, { force: true });
  fs.mkdirSync(path.dirname(file), { recursive: true });
  // --autostart: a start with the system must not open the settings window.
  fs.writeFileSync(file, entry({ exec: [...command({ execPath, appDir, env }), '--autostart'] }));
}

// Written to the desktop and to the applications menu: GNOME shows no desktop icons by itself.
function writeShortcut({ desktop, execPath, appDir, icon, env = process.env, home = os.homedir() }) {
  const text = entry({ exec: [...command({ execPath, appDir, env }), '--launcher'], icon });
  const files = [menuFile({ env, home }), path.join(desktop, FILE)];
  for (const file of files) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
    fs.chmodSync(file, 0o755); // desktops refuse to start a file that may not be run
  }
  return files;
}

module.exports = { FILE, autostartFile, menuFile, quoteExec, entry, readAutostart, writeAutostart, writeShortcut };
