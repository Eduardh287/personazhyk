const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { parseReport } = require('./lib/report');

const RETRY = [5000, 30000, 120000]; // waits before starting a dead watcher again
const STABLE = 10 * 60 * 1000; // after running this long it gets all its tries back
const SLOW = 3 * 60 * 1000; // once those are used up, it is still tried now and then

// Runs watch.ps1 as a child. The script is passed as -Command text, so no execution policy
// flags are needed. onReport(report) reports changes; onError(message) is called when it dies, though
// not for every slow try that only fails the same way; a report such a try had sent is taken back with
// onReport(null).
function startWatch({ tempDir, onReport, onError, spawnChild = spawn, delays = RETRY, slow = SLOW, systemRoot = process.env.SystemRoot }) {
  const script = fs.readFileSync(path.join(__dirname, 'watch.ps1'), 'utf8');
  const exe = path.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  // Add-Type writes temporary files: keep them inside the app's own folder.
  fs.mkdirSync(tempDir, { recursive: true });

  let stopped = false;
  let tries = 0;
  let told = null; // what was said last
  let reported = false; // a report is out that nothing has taken back
  let timer = null;
  let child = null;
  // For «Про систему»: counts only.
  let running = false;
  let reports = 0;
  let latest = null;
  let lastError = null;

  function run() {
    const startedAt = Date.now();
    let dead = false;
    let errors = '';
    let pending = '';
    const fail = (message) => {
      if (stopped || dead) return;
      dead = true;
      running = false;
      lastError = String(message).slice(0, 500);
      child?.kill();
      if (Date.now() - startedAt >= STABLE) tries = 0;
      const repeat = tries > delays.length && message === told; // a slow try, failing as before
      timer = setTimeout(run, delays[tries] ?? slow);
      tries += 1;
      told = message;
      if (!repeat) onError(message);
      else if (reported) onReport(null);
      reported = false;
    };

    child = null;
    try {
      child = spawnChild(exe, ['-NoProfile', '-NonInteractive', '-Command', script], {
        windowsHide: true,
        env: { ...process.env, TEMP: tempDir, TMP: tempDir, PSModuleAnalysisCachePath: 'NUL', PET_PID: String(process.pid) },
      });
    } catch (err) {
      fail(err.message);
      return;
    }
    running = true;
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      const lines = (pending + chunk).split(/\r?\n/);
      pending = lines.pop();
      for (const line of lines) {
        const report = stopped || dead ? null : parseReport(line);
        if (!report) continue;
        reports += 1;
        latest = report;
        reported = true;
        onReport(report);
      }
    });
    child.stderr.on('data', (chunk) => { errors = (errors + chunk).slice(-2000); });
    child.stdin.on('error', () => {});
    child.on('error', (err) => fail(err.message));
    child.on('close', (code) => fail(`watcher exited (${code}) ${errors}`));
  }
  run();

  return {
    status: () => ({ running: running && !stopped, reports, windows: latest?.windows.length ?? 0, players: latest?.media.length ?? 0, lastError }),
    stop() {
      stopped = true;
      clearTimeout(timer);
      child?.stdin.end();
      child?.kill();
    },
  };
}

module.exports = { startWatch };
