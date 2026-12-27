// The settings window. Its page can only ask for the few things listed here.
const { app, BrowserWindow, clipboard, dialog, ipcMain, nativeTheme, shell } = require('electron');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { describe } = require('../hook/hook');
const hooks = require('../hook/install');
const { pluginZip } = require('./lib/cloud-plugin');
const { readAutostart } = require('./lib/autostart');
const { findNode } = require('./lib/programs');
const { findProject } = require('./lib/projects');
const { workList } = require('./lib/compact');
const desktopFiles = require('./lib/platform/desktop');
const macFiles = require('./lib/platform/mac');
const { RUN_AS_NODE, hookRuntime } = require('./lib/platform/hook-runtime');
const { isFestive } = require('./lib/schedule');
const { costumeAt, costumeUntil } = require('./lib/themes');
const { icoFromPng, shortcutSpec } = require('./lib/shortcut');
const { MESSAGES, createUpdater, unfinished, updating } = require('./lib/update');
const { trayIcon } = require('./tray-icon');

// The only addresses the window opens, in the system browser. The page names one, never gives it.
const LINKS = {
  openMeteo: 'https://open-meteo.com/',
  ccBy: 'https://creativecommons.org/licenses/by/4.0/',
};

const claudeFile = () => path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'settings.json');

function createLauncher({ appDir, settings, schedule, status, change, memory, weather, cloud, setSchedule, setStopped, playPreview, mouse, logError, about, report, linuxNotice, settingsWarning, recoverPet, resetSpots, newVersion, replayTour }) {
  let win = null;
  let found = null; // what the last update check showed
  let installed = null; // the result of an applied update, until the restart
  let applying = false;
  let busy = false;
  let lastStatus = '';
  let shownReport = ''; // the error report as the page shows it: exactly that is copied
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
    const { themes, color, name, birthday, projects, browserMedia, sound, faceit, reactions, calm, hideOnFullscreen, compact, versionCheck, faceitProcesses, outfit, city, weather: ask, cloud: listen, character } = settings();
    return {
      ...status(),
      platform: process.platform,
      settings: {
        themes, color, name, birthday, projects, browserMedia, sound, faceit, reactions, calm, hideOnFullscreen, compact, versionCheck, outfit, city, weather: ask, cloud: listen, character,
        autostart: readAutostart(app, process.execPath, appDir),
      },
      faceitProcesses,
      work: workList(settings()),
      newVersion: newVersion(),
      memory: memory(),
      weather: weather(),
      cloud: cloud(),
      festive: isFestive(new Date()),
      costume: themes ? costumeAt(new Date()) : '',
      costumeUntil: themes ? costumeUntil(new Date()) : '',
      schedule: schedule(),
      hooks: claude(),
      update: applying ? null : pending(), // mid-install it is not "unfinished" yet
      notice: process.platform === 'linux' ? linuxNotice?.() : null,
      warning: settingsWarning?.() ?? '',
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
    async addFolder() {
      const { canceled, filePaths } = await dialog.showOpenDialog(win, {
        title: 'Тека проєкту', properties: ['openDirectory'],
      });
      if (canceled || !filePaths[0]) return '';
      // The name the hook would send for a session in this folder; the path is not kept.
      const name = describe({ cwd: filePaths[0] }, {}).session_folder;
      if (!name) throw new Error('З цієї теки назву проєкту не отримати. Виберіть іншу.');
      return change('addProject', name);
    },
    tour: () => replayTour(),
    copyReport() {
      if (!shownReport) throw new Error('Спершу натисніть «Повідомити про помилку».');
      clipboard.writeText(shownReport);
      return 'Скопійовано. Вставте в повідомлення й надішліть самі.';
    },
    openMeteo: () => shell.openExternal(LINKS.openMeteo),
    ccBy: () => shell.openExternal(LINKS.ccBy),
    stop: () => setStopped(true),
    show: () => setStopped(false),
    quit: () => app.quit(),
    feed: () => mouse('feed'),
    play: () => mouse('play'),
    stopPlay: () => mouse('stop'),
    resetSpots() {
      resetSpots();
      return 'Місця й вибір кліками забуто.';
    },
    recover() {
      if (process.platform !== 'linux') throw new Error('unknown action');
      recoverPet();
      return 'Жучка перенесено на наступний монітор. Якщо його все ще не видно, натисніть ще раз.';
    },
    shortcut() {
      if (process.platform === 'linux') {
        const png = path.join(app.getPath('userData'), 'pet.png');
        fs.writeFileSync(png, trayIcon(settings().color, 144, 1).toPNG());
        const files = desktopFiles.writeShortcut({ desktop: app.getPath('desktop'), execPath: process.execPath, appDir, icon: png });
        return `Ярлик створено в меню програм і на робочому столі (${files.length} файли). Якщо значок на столі не запускається, натисніть на ньому праву кнопку й дозвольте запуск.`;
      }
      if (process.platform === 'darwin') {
        const file = macFiles.writeShortcut({ desktop: app.getPath('desktop'), execPath: process.execPath, appDir });
        return `Ярлик створено: ${file}`;
      }
      if (process.platform !== 'win32') throw new Error('На цій системі ярлик ще не підтримується.');
      const icon = path.join(app.getPath('userData'), 'pet.ico');
      fs.writeFileSync(icon, icoFromPng(trayIcon(settings().color, 144, 1).toPNG(), 144));
      const spec = shortcutSpec({ desktop: app.getPath('desktop'), execPath: process.execPath, appDir, icon });
      const operation = fs.existsSync(spec.file) ? 'replace' : 'create';
      if (!shell.writeShortcutLink(spec.file, operation, spec.options)) throw new Error('Не вдалося створити ярлик.');
      return `Ярлик створено: ${spec.file}`;
    },
    async newChannel() {
      if (!await ask('Новий канал', 'Замінити секретну назву каналу?', 'Старий плагін у вашому акаунті перестане працювати з жучком: збережіть і завантажте новий.')) return '';
      change('cloudChannel', true);
      return 'Канал замінено. Збережіть плагін і завантажте його замість старого.';
    },
    async cloudPlugin() {
      const { cloud: on, cloudChannel } = settings();
      if (!on || !cloudChannel) throw new Error('Спершу ввімкніть «Показувати хмарні сесії».');
      const { canceled, filePath } = await dialog.showSaveDialog(win, {
        title: 'Плагін для хмари',
        defaultPath: path.join(app.getPath('downloads'), 'zhuchok-hmara.zip'),
        filters: [{ name: 'zip', extensions: ['zip'] }],
      });
      if (canceled || !filePath) return '';
      fs.writeFileSync(filePath, pluginZip(cloudChannel), { mode: 0o600 });
      return `Збережено: ${filePath}. У файлі є секретна назва каналу: нікому його не передавайте.`;
    },
    async connect() {
      if (process.platform === 'darwin' && macFiles.passing(process.execPath)) {
        throw new Error('Програма запущена з тимчасового місця. Встановіть її через install.command і підключіть ще раз.');
      }
      const node = hookRuntime();
      if (!node) {
        throw new Error(process.platform === 'win32'
          ? 'Не знайдено Node.js (node.exe). Встановіть Node.js і спробуйте знову.'
          : 'Не знайдено Node.js і не вдалося запустити вбудований замінник. Встановіть Node.js і спробуйте знову.');
      }
      const runner = typeof node === 'string' ? node : `${node.program} (як Node.js, ${RUN_AS_NODE})`;
      const file = claudeFile();
      const ok = await ask('Підключити', 'Підключити жучка до Claude Code?',
        `${backupNote(file)}\n\nДодадуться hooks, які запускають ${runner} зі скриптом ${script}. `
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
      } catch (err) {
        if (err.pending) {
          installed = err.pending; // merged: the running code is the old one
          found = null;
        }
        throw err;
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
        if (updating(appDir)) throw new Error(MESSAGES.updating);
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
  // Not through handle(): that would send the whole state back every time.
  ipcMain.handle('launcher:about', (e) => (fromLauncher(e) ? about(claude().state) : null));
  // Only made and shown: nothing is sent anywhere.
  handle('launcher:report', () => {
    shownReport = report(claude().state);
    return { text: shownReport };
  });
  handle('launcher:set', (key, value) => change(key, value));
  handle('launcher:removeProject', async (id) => {
    const project = typeof id === 'string' ? findProject(settings().projects, id) : undefined;
    if (!project) throw new Error('unknown project');
    const sure = await ask('Видалити', `Видалити проєкт «${project.name || project.id}» зі списку?`,
      'Його назва, колір і позначка забудуться, теки й файли не зміняться. Якщо в цьому проєкті зараз працює сесія, він з\'явиться знову одразу; інакше, коли Claude знову там працюватиме.');
    if (sure) change('removeProject', project.id);
  });
  handle('launcher:schedule', (data) => setSchedule(data));
  handle('launcher:preview', (scene) => playPreview(scene));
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

  // tab: the section to show, or nothing for the one already there.
  function open(tab) {
    // An app without a Dock icon is not brought to the front by opening a window.
    if (process.platform === 'darwin') app.focus({ steal: true });
    if (win) {
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
      if (tab) win.webContents.send('launcher:tab', tab);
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
    // A crashed page stays blank: the window goes, and the next open makes a new one.
    win.webContents.on('render-process-gone', (_e, details) => {
      logError(`settings renderer gone: ${details.reason}`);
      win?.destroy();
    });
    win.on('focus', push); // autostart and hooks may have been changed elsewhere
    win.webContents.on('will-navigate', (e) => e.preventDefault());
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.once('ready-to-show', () => win.show());
    win.loadFile(path.join(__dirname, 'launcher.html'), tab ? { hash: tab } : {});
  }

  return { open, statusChanged, changed: push };
}

module.exports = { createLauncher };
