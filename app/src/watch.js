const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

// Runs fullscreen.ps1 as a child. The script is passed as -Command text, so no execution policy
// flags are needed. onChange(boolean) reports changes; onError(message) is called once if it dies.
function watchFullscreen({ tempDir, onChange, onError }) {
  const script = fs.readFileSync(path.join(__dirname, 'fullscreen.ps1'), 'utf8');
  const exe = path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  // Add-Type writes temporary files: keep them inside the app's own folder.
  fs.mkdirSync(tempDir, { recursive: true });
  const child = spawn(exe, ['-NoProfile', '-NonInteractive', '-Command', script], {
    windowsHide: true,
    env: { ...process.env, TEMP: tempDir, TMP: tempDir, PSModuleAnalysisCachePath: 'NUL' },
  });

  let stopped = false;
  let errors = '';
  let pending = '';
  const fail = (message) => {
    if (stopped) return;
    stopped = true;
    child.kill();
    onError(message);
  };

  child.stdout.on('data', (chunk) => {
    const lines = (pending + chunk).split(/\r?\n/);
    pending = lines.pop();
    for (const line of lines) if (!stopped && (line === '1' || line === '0')) onChange(line === '1');
  });
  child.stderr.on('data', (chunk) => { errors = (errors + chunk).slice(-2000); });
  child.stdin.on('error', () => {});
  child.on('error', (err) => fail(err.message));
  child.on('close', (code) => fail(`fullscreen watcher exited (${code}) ${errors}`));

  return {
    stop() {
      stopped = true;
      child.stdin.end();
      child.kill();
    },
  };
}

module.exports = { watchFullscreen };
