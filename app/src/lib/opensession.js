// A click on the «?»: brings forward where that session asks. There is no official way to open one
// session of the Claude app; claude://code/continue?session=<id> is what users report, unverified,
// and only ever built from a plain UUID. A terminal or VS Code is brought forward only when its
// window can be told by processes alone (focus.ps1), never by a title or contents.
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const APP = 'claude://';
const NO_WINDOW = 'Не знайшов вікно сесії';
const SAID = { many: 'Кілька вікон: не знаю, яке', none: NO_WINDOW, failed: NO_WINDOW };

// session: { id, from: 'app' | 'terminal' | 'vscode' | undefined, pid, cloud }.
// Returns { links } to try in turn, { focus: pid } or { say }.
function plan(session, platform = process.platform) {
  const { id, from, pid, cloud } = session;
  if (!cloud && (from === 'terminal' || from === 'vscode')) {
    return platform === 'win32' && Number.isInteger(pid) && pid > 0 ? { focus: pid } : { say: NO_WINDOW };
  }
  const links = !cloud && UUID.test(id) ? [`${APP}code/continue?session=${id}`, APP] : [APP];
  return { links };
}

// Runs focus.ps1 for the process. Resolves 'ok', 'many', 'none' or 'failed'.
function focusWindow(pid, { tempDir, spawnChild = spawn, systemRoot = process.env.SystemRoot }) {
  return new Promise((resolve) => {
    try {
      const script = fs.readFileSync(path.join(__dirname, '..', 'focus.ps1'), 'utf8');
      const exe = path.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
      fs.mkdirSync(tempDir, { recursive: true });
      const child = spawnChild(exe, ['-NoProfile', '-NonInteractive', '-Command', script], {
        windowsHide: true, timeout: 15000, stdio: ['ignore', 'pipe', 'ignore'],
        env: { ...process.env, TEMP: tempDir, TMP: tempDir, PSModuleAnalysisCachePath: 'NUL', PET_FOCUS_PID: String(pid) },
      });
      let out = '';
      child.stdout.on('data', (chunk) => { out += chunk; });
      child.on('error', () => resolve('failed'));
      child.on('close', () => resolve(/^(ok|many|none)\b/.exec(out.trim())?.[1] ?? 'failed'));
    } catch {
      resolve('failed');
    }
  });
}

// open: shell.openExternal; focus: (pid) => focusWindow(...). Returns words for the user, or ''.
async function openSession(session, { open, focus, platform }) {
  const todo = plan(session, platform);
  if (todo.say) return todo.say;
  if (todo.focus) return SAID[await focus(todo.focus)] ?? '';
  for (const link of todo.links) {
    try {
      await open(link);
      return '';
    } catch {
      // the next one, plainer
    }
  }
  return 'Не вдалося відкрити Claude';
}

// Which waiting session the «?» stands for, and in what colour. asks: the waiting sessions; crew: of
// roster.js; petAsks: the pet's own session is one of them. Returns { id, color }.
function askTarget(asks, crew, petAsks) {
  const desk = (s) => crew.desks.find((d) => d.id === s.id);
  const chosen = asks.find((s) => (petAsks ? !desk(s) : desk(s))) ?? asks[0];
  return { id: chosen?.id ?? null, color: (chosen && desk(chosen)?.color) ?? crew.color };
}

// When to open. later(): after a click that may still become four, restarted by each; cancel(): it
// did; now(): at once. One opening at a time. what: handed to open, as it was at the click.
function createOpener({ open, delay, timers = globalThis }) {
  let timer = null;
  let running = false;

  const cancel = () => timers.clearTimeout(timer);

  async function now(what) {
    cancel();
    if (running) return;
    running = true;
    try {
      await open(what);
    } finally {
      running = false;
    }
  }

  function later(what) {
    cancel();
    timer = timers.setTimeout(() => now(what), delay);
  }

  return { now, later, cancel };
}

module.exports = { plan, focusWindow, openSession, askTarget, createOpener };
