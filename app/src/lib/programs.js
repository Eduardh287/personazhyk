// Finds programs (node.exe and git.exe on Windows) by full path. A bare name would also be looked up in the current
// folder, and inside Electron process.execPath is electron.exe, not node.exe.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// Linux and macOS: PATH, then the usual folders (a program started from the desktop may have a
// shorter PATH than a terminal). Absolute folders only.
function findTool(name, { env = process.env, exists = fs.existsSync, platform = process.platform, home = os.homedir() } = {}) {
  const usual = ['/usr/local/bin', '/usr/bin', '/bin', '/opt/homebrew/bin', home && path.posix.join(home, '.local', 'bin')];
  const found = [...(env.PATH ?? '').split(platform === 'win32' ? ';' : ':'), ...usual]
    .filter((dir) => dir && path.posix.isAbsolute(dir))
    .map((dir) => path.posix.join(dir, name))
    .find((file) => exists(file));
  return found ?? null;
}

function find(name, extra, { env = process.env, exists = fs.existsSync } = {}) {
  const fromPath = (env.Path ?? env.PATH ?? '').split(';').map((dir) => dir.replace(/^"|"$/g, ''));
  const installed = extra.map(([variable, folder]) => env[variable] && path.win32.join(env[variable], folder));
  const found = [...fromPath, ...installed]
    .filter((dir) => dir && path.win32.isAbsolute(dir))
    .map((dir) => path.win32.join(dir, name))
    .find((file) => exists(file));
  return found ?? null;
}

const windows = (options) => (options?.platform ?? process.platform) === 'win32';
const findNode = (options) => (windows(options)
  ? find('node.exe', [['ProgramFiles', 'nodejs'], ['LOCALAPPDATA', 'Programs\\nodejs']], options)
  : findTool('node', options));
const findGit = (options) => (windows(options)
  ? find('git.exe', [['ProgramFiles', 'Git\\cmd'], ['LOCALAPPDATA', 'Programs\\Git\\cmd']], options)
  : findTool('git', options));

// Windows only: the native installer's claude.exe, or the claude.cmd that npm makes.
function findClaude({ env = process.env, exists = fs.existsSync, home = os.homedir() } = {}) {
  const own = [path.win32.join(home, '.local', 'bin', 'claude.exe'), env.APPDATA && path.win32.join(env.APPDATA, 'npm', 'claude.cmd')];
  return find('claude.exe', [], { env, exists }) ?? find('claude.cmd', [], { env, exists }) ?? own.find((file) => file && exists(file)) ?? null;
}

// npm is run as a script of node.exe: npm.cmd would need a shell.
const npmCli = (node, platform = process.platform) => (platform === 'win32'
  ? path.win32.join(path.win32.dirname(node), 'node_modules', 'npm', 'bin', 'npm-cli.js')
  : path.posix.join(path.posix.dirname(node), '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'));

module.exports = { findTool, findNode, findGit, findClaude, npmCli };
