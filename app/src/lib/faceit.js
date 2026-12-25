// Is the FACEIT client running? Only process names are asked for, and only the listed ones.
const { execFile } = require('node:child_process');
const path = require('node:path');
const { isProcessName } = require('./settings');

const POLL = 5000;
const MISSES = 5; // failed checks in a row before the last answer is dropped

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

// Asks now and then every few seconds; onResult(running) after each check. A failed or slow check
// keeps the last answer, so it cannot bring the pet back in the middle of a match. With no answer
// yet, or after MISSES failures in a row, it is "not running": errors must not hide the pet forever.
function watchClient({ names, onResult, onError = () => {}, list, interval = POLL, platform = process.platform }) {
  // There is no FACEIT client outside Windows, and no tasklist either.
  if (!list && platform !== 'win32') {
    const answer = setImmediate(onResult, false);
    return { stop: () => clearImmediate(answer) };
  }
  list ??= tasklist;
  let stopped = false;
  let timer = null;
  let running = false;
  let misses = 0;
  async function check() {
    try {
      running = await isRunning(names, list);
      misses = 0;
    } catch (err) {
      if (misses === 0) onError(`cannot check for FACEIT: ${err.message}`);
      misses += 1;
      if (misses >= MISSES) running = false;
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
