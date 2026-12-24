// Finds node.exe and git.exe by full path. A bare name would also be looked up in the current
// folder, and inside Electron process.execPath is electron.exe, not node.exe.
const fs = require('node:fs');
const path = require('node:path');

function find(name, extra, { env = process.env, exists = fs.existsSync } = {}) {
  const fromPath = (env.Path ?? env.PATH ?? '').split(';').map((dir) => dir.replace(/^"|"$/g, ''));
  const installed = extra.map(([variable, folder]) => env[variable] && path.win32.join(env[variable], folder));
  const found = [...fromPath, ...installed]
    .filter((dir) => dir && path.win32.isAbsolute(dir))
    .map((dir) => path.win32.join(dir, name))
    .find((file) => exists(file));
  return found ?? null;
}

const findNode = (options) => find('node.exe', [['ProgramFiles', 'nodejs'], ['LOCALAPPDATA', 'Programs\\nodejs']], options);
const findGit = (options) => find('git.exe', [['ProgramFiles', 'Git\\cmd'], ['LOCALAPPDATA', 'Programs\\Git\\cmd']], options);

// npm is run as a script of node.exe: npm.cmd would need a shell.
const npmCli = (node) => path.win32.join(path.win32.dirname(node), 'node_modules', 'npm', 'bin', 'npm-cli.js');

module.exports = { findNode, findGit, npmCli };
