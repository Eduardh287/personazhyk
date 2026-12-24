// The settings window. Its page can only ask for the few things listed here.
const { app, BrowserWindow, dialog, ipcMain, nativeTheme, shell } = require('electron');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const hooks = require('../hook/install');
const { readAutostart } = require('./lib/autostart');
const { findNode } = require('./lib/programs');
const { isFestive } = require('./lib/schedule');
const { icoFromPng, shortcutSpec } = require('./lib/shortcut');
const { MESSAGES, createUpdater, unfinished } = require('./lib/update');
const { trayIcon } = require('./tray-icon');

const claudeFile = () => path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'settings.json');

function createLauncher({ appDir, settings, schedule, status, change, setSchedule, setStopped, logError }) {
  let win = null;
  let found = null; // what the last update check showed
  let installed = null; // the result of an applied update, until the restart
  let applying = false;
  let busy = false;
  let lastStatus = '';
  const script = path.join(appDir, 'hook', 'hook.js');

  function claude() {
    const file = claudeFile();
    try {
      return { file, state: hooks.status(file, script) };
    } catch {
      return { file, state: 'error' };
    }
  }

  // What is left to do after an update: finish installing, only restart, or nothing.
  const pending = () => (unfinished(appDir) ? { finishOnRestart: true } : installed);

  function snapshot() {
    const { color, name, browserMedia, sound, faceit, calm, hideOnFullscreen, faceitProcesses } = settings();
    return {
      ...status(),
      settings: {
        color, name, browserMedia, sound, faceit, calm, hideOnFullscreen,
        autostart: readAutostart(app, process.execPath, appDir),
      },
      faceitProcesses,
      festive: isFestive(new Date()),
      schedule: schedule(),
      hooks: claude(),
      update: applying ? null : pending(), // mid-install it is not "unfinished" yet
    };
  }

  const push = () => win?.webContents.send('launcher:state', snapshot());

  // Called often: only tell the page when what it shows has changed.
  function statusChanged() {
    const next = JSON.stringify(status());
    if (next === lastStatus) return;
    lastStatus = next;
    push();
  }

  async function ask(button, message, detail) {
    const { response } = await dialog.showMessageBox(win, {
      type: 'question', title: 'Персонажик', message, detail,
      buttons: ['Скасувати', button], defaultId: 0, cancelId: 0, noLink: true,
    });
    return response === 1;
  }

  const backupNote = (file) => `Зміниться файл:\n${file}\n\nПеред зміною поруч буде збережено його копію `
    + 'settings.json.bak-personazhyk-<час> (якщо файл уже є). Інші налаштування та чужі hooks лишаються, '
    + 'файл буде переформатовано.';

  const ACTIONS = {
    stop: () => setStopped(true),
    show: () => setStopped(false),
    quit: () => app.quit(),
    shortcut() {
      const icon = path.join(app.getPath('userData'), 'pet.ico');
      fs.writeFileSync(icon, icoFromPng(trayIcon(settings().color, 144, 1).toPNG(), 144));
      const spec = shortcutSpec({ desktop: app.getPath('desktop'), execPath: process.execPath, appDir, icon });
      const operation = fs.existsSync(spec.file) ? 'replace' : 'create';
      if (!shell.writeShortcutLink(spec.file, operation, spec.options)) throw new Error('Не вдалося створити ярлик.');
      return `Ярлик створено: ${spec.file}`;
    },
    async connect() {
      const node = findNode();
      if (!node) throw new Error('Не знайдено Node.js (node.exe). Встановіть Node.js і спробуйте знову.');
      const file = claudeFile();
      const ok = await ask('Підключити', 'Підключити жучка до Claude Code?',
        `${backupNote(file)}\n\nДодадуться hooks, які запускають ${node} зі скриптом ${script}. `
        + 'Потрібен Claude Code 2.1.335 або новіший.');
      if (!ok) return '';
      const { changed, backup } = hooks.install(file, node, script);
      if (!changed) return 'Уже підключено.';
      return `Підключено. Відкрийте нову сесію Claude Code.${backup ? ` Копія: ${backup}` : ''}`;
    },
    async disconnect() {
      const file = claudeFile();
      if (!await ask('Відключити', 'Відключити жучка від Claude Code?', backupNote(file))) return '';
      const { changed, backup } = hooks.remove(file);
      if (!changed) return 'Нічого відключати.';
      return `Відключено.${backup ? ` Копія: ${backup}` : ''}`;
    },
    async check() {
      found = null;
      const result = await createUpdater({ appDir }).check();
      if (!result.upToDate) found = result;
      return result;
    },
    async apply() {
      if (!found) throw new Error('Спершу натисніть «Перевірити оновлення».');
      applying = true;
      try {
        installed = await createUpdater({ appDir }).apply(found);
      } finally {
        applying = false;
      }
      found = null;
      return installed;
    },
    restart() {
      const todo = pending();
      if (!todo) return;
      if (todo.finishOnRestart) {
        const node = findNode();
        if (!node) throw new Error(MESSAGES['no-node']);
        const env = { ...process.env };
        delete env.ELECTRON_RUN_AS_NODE;
        const log = path.join(app.getPath('userData'), 'update.log');
        const args = [path.join(__dirname, 'finish-update.js'), String(process.pid), appDir, log];
        spawn(node, args, { env, detached: true, stdio: 'ignore', windowsHide: true }).unref();
      } else {
        app.relaunch({ args: [appDir, '--launcher'] });
      }
      app.quit();
    },
  };

  const fromLauncher = (e) => win !== null && e.sender === win.webContents && e.senderFrame === win.webContents.mainFrame;

  // Every request answers { ok, value } or { ok: false, error }, and the page gets a fresh state.
  function handle(channel, work) {
    ipcMain.handle(channel, async (e, ...args) => {
      if (!fromLauncher(e)) return { ok: false, error: 'refused' };
      try {
        return { ok: true, value: await work(...args) };
      } catch (err) {
        logError(`settings window: ${err.message}`);
        return { ok: false, error: err.message };
      } finally {
        push();
      }
    });
  }

  handle('launcher:get', () => snapshot());
  handle('launcher:set', (key, value) => change(key, value));
  handle('launcher:schedule', (data) => setSchedule(data));
  handle('launcher:action', async (name) => {
    if (!Object.hasOwn(ACTIONS, name)) throw new Error('unknown action');
    if (busy) throw new Error('Зачекайте, попередня дія ще триває.');
    busy = true;
    try {
      return await ACTIONS[name]();
    } finally {
      busy = false;
    }
  });

  function open() {
    if (win) {
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
      return;
    }
    win = new BrowserWindow({
      width: 780,
      height: 580,
      minWidth: 620,
      minHeight: 460,
      show: false,
      title: 'Персонажик',
      icon: trayIcon(settings().color, 144, 1),
      backgroundColor: nativeTheme.shouldUseDarkColors ? '#1E1D22' : '#FFFFFF',
      webPreferences: {
        preload: path.join(__dirname, 'launcher-preload.js'),
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        spellcheck: false,
        devTools: false,
      },
    });
    win.removeMenu();
    win.on('closed', () => {
      win = null;
    });
    win.on('focus', push); // autostart and hooks may have been changed elsewhere
    win.webContents.on('will-navigate', (e) => e.preventDefault());
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.once('ready-to-show', () => win.show());
    win.loadFile(path.join(__dirname, 'launcher.html'));
  }

  return { open, statusChanged };
}

module.exports = { createLauncher };
