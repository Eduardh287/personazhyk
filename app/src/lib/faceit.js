// Is the FACEIT client running? Only process names are asked for, and only the listed ones.
const { execFile } = require('node:child_process');
const path = require('node:path');
const { isProcessName } = require('./settings');

const POLL = 5000;

// An anti-cheat service runs all the time and must not hide the pet forever. Services are also
// left out by the session filter below; this is the second guard, for a hand-edited list.
const clientNames = (names) => names.filter((name) => isProcessName(name) && !/service|anti-?cheat|^faceit ?ac\b/i.test(name));

// tasklist prints CSV rows, or a sentence in the Windows language when nothing matches.
const hasProcess = (output, name) => output.split(/\r?\n/)
  .some((line) => line.toLowerCase().startsWith(`"${name.toLowerCase()}",`));

function tasklist(name) {
  const exe = path.join(process.env.SystemRoot, 'System32', 'tasklist.exe');
  const args = ['/FI', `IMAGENAME eq ${name}`, '/FI', 'SESSION ne 0', '/FO', 'CSV', '/NH'];
  return new Promise((resolve, reject) => {
    execFile(exe, args, { windowsHide: true, timeout: 4000 }, (err, stdout) => (err ? reject(err) : resolve(stdout)));
  });
}

async function isRunning(names, list = tasklist) {
  for (const name of clientNames(names)) {
    if (hasProcess(await list(name), name)) return true;
  }
  return false;
}

// Asks now and then every few seconds; onResult(running) after each answer. A failed check
// counts as "not running": the pet must never disappear because of an error.
function watchClient({ names, onResult, onError = () => {}, list = tasklist, interval = POLL }) {
  let stopped = false;
  let timer = null;
  let failed = false;
  async function check() {
    let running = false;
    try {
      running = await isRunning(names, list);
      failed = false;
    } catch (err) {
      if (!failed) onError(`cannot check for FACEIT: ${err.message}`);
      failed = true;
    }
    if (stopped) return;
    onResult(running);
    timer = setTimeout(check, interval);
  }
  check();
  return {
    stop() {
      stopped = true;
      clearTimeout(timer);
    },
  };
}

module.exports = { clientNames, hasProcess, isRunning, watchClient };
