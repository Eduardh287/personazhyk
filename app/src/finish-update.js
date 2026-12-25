// Runs under node.exe after the pet has quit, only when an update brought a new Electron:
//   node finish-update.js <pid of the pet> <app folder> <log file>
// Installs the packages and Electron, then starts the pet again with its settings window.
const { execFileSync, spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { npmCli } = require('./lib/programs');

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

async function finish(pid, appDir, log, { run = execFileSync, start = spawn, running = alive, node = process.execPath } = {}) {
  const note = (text) => fs.appendFileSync(log, `${new Date().toISOString()} ${text}\n`);
  for (let i = 0; i < 120 && running(pid); i++) await new Promise((resolve) => setTimeout(resolve, 500));
  if (running(pid)) return note('the pet did not quit, nothing was installed');
  const options = { cwd: appDir, windowsHide: true, stdio: 'pipe', timeout: 900000 };
  try {
    run(node, [npmCli(node), 'install', '--no-audit', '--no-fund'], options);
    run(node, [path.join(appDir, 'node_modules', 'electron', 'install.js')], options);
    note('update finished');
  } catch (err) {
    note(`install failed, run "npm.cmd install" in ${appDir}: ${err.message}`);
  }
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const name = process.platform === 'win32' ? 'electron.exe' : 'electron';
  const electron = path.join(appDir, 'node_modules', 'electron', 'dist', name);
  if (fs.existsSync(electron)) start(electron, [appDir, '--launcher'], { cwd: appDir, env, detached: true, stdio: 'ignore' }).unref();
  else note('electron.exe is missing, see README');
}

module.exports = { finish };
if (require.main === module) finish(Number(process.argv[2]), process.argv[3], process.argv[4]);
