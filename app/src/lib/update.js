// Updating a git clone, on click only: look, show, and after a second click fast-forward.
// Nothing here resets, stashes or forces. Commit subjects and file names are somebody else's text.
const { execFile } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { findGit, findNode, npmCli } = require('./programs');

const SHOWN = 50;

const MESSAGES = {
  'no-git': 'Не знайдено git. Встановіть Git for Windows.',
  dubious: 'Git не довіряє цій теці, бо її власник — інший користувач. Якщо це ваша копія, виконайте в терміналі й спробуйте знову:',
  'no-repo': 'Ця тека не є git-клоном проєкту, тому оновити звідси не можна.',
  'no-origin': 'У репозиторію немає origin, тому нема звідки оновлюватись.',
  detached: 'Репозиторій не на гілці (detached HEAD). Оновіть вручну.',
  dirty: 'У теці проєкту є власні зміни. Нічого не чіпаю: збережіть або приберіть їх і спробуйте знову.',
  'no-branch': 'В origin немає такої гілки.',
  diverged: 'Історія розійшлася: є і ваші коміти, і нові в origin. Оновіть вручну.',
  stale: 'Репозиторій змінився після перевірки. Натисніть «Перевірити оновлення» ще раз.',
  'no-node': 'Не знайдено Node.js (node.exe), тому пакети встановити не можна.',
  updating: 'Оновлення ще завантажується. Зачекайте кілька хвилин і спробуйте знову.',
  archive: 'Ця копія встановлена з архіву, а не через git. Щоб оновити, розпакуйте новий архів замість старої теки.',
};

class Refusal extends Error {
  constructor(code, detail = '') {
    super(`${MESSAGES[code] ?? code}${detail ? ` ${detail}` : ''}`);
    this.code = code;
  }
}

function run(file, args, cwd, timeout = 120000) {
  const env = { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' };
  delete env.ELECTRON_RUN_AS_NODE;
  return new Promise((resolve, reject) => {
    execFile(file, args, { cwd, env, timeout, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) reject(new Error(String(stderr || err.message).trim().slice(-600)));
      else resolve(stdout);
    });
  });
}

const flagged = (file) => file.startsWith('app/hook/') || /(^|\/)package(-lock)?\.json$/.test(file);

// The Electron version the lock file asks for.
function electronVersion(lockText) {
  try {
    return JSON.parse(lockText).packages['node_modules/electron'].version;
  } catch {
    return null;
  }
}

// Are the installed packages and Electron behind what the lock file asks for? Read from disk, so
// an unfinished update is still known after the window or the pet was closed.
function unfinished(appDir) {
  const read = (...parts) => fs.readFileSync(path.join(appDir, ...parts), 'utf8');
  let wanted;
  try {
    wanted = Object.entries(JSON.parse(read('package-lock.json')).packages);
  } catch {
    return false;
  }
  return wanted.some(([key, { version, optional, peer }]) => {
    if (!key.startsWith('node_modules/') || !version) return false;
    try {
      if (JSON.parse(read(key, 'package.json')).version !== version) return true;
      if (key !== 'node_modules/electron') return false;
      read(key, 'path.txt'); // install.js writes it last: without it the unpacking was cut short
      // The Electron package can be new while the program it downloads is still the old one.
      return read(key, 'dist', 'version').trim().replace(/^v/, '') !== version;
    } catch {
      return !optional && !peer;
    }
  });
}

const LOCK = '.electron-update.lock'; // holds the number of the finishing run at work
const LOCK_OLD = 60 * 60 * 1000; // longer than a run can take: the number is another program's by now

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

// Is another finishing run at work in this folder?
function updating(appDir, running = alive) {
  const lock = path.join(appDir, LOCK);
  try {
    const pid = Number(fs.readFileSync(lock, 'utf8'));
    return pid > 0 && pid !== process.pid && Date.now() - fs.statSync(lock).mtimeMs < LOCK_OLD && running(pid);
  } catch {
    return false;
  }
}

// appDir: the app folder. The repository must be the one that holds it at <root>/app.
function createUpdater({ appDir, git = findGit(), node = findNode(), exec = run }) {
  const root = path.dirname(appDir);
  const g = (...args) => exec(git, args, root);
  const quiet = (...args) => g(...args).then((out) => out.trim(), () => null);

  // Everything that must hold both when looking and when applying.
  async function preconditions() {
    // tools/pack-linux.js writes build-info.json; a clone has none.
    if (fs.existsSync(path.join(appDir, 'build-info.json')) && !fs.existsSync(path.join(root, '.git'))) throw new Refusal('archive');
    if (!git) throw new Refusal('no-git');
    const top = await g('rev-parse', '--show-toplevel').then((out) => out.trim(), (err) => {
      // Not changed for the user: trusting a folder is theirs to decide.
      if (/dubious ownership|safe\.directory/.test(err.message)) {
        throw new Refusal('dubious', `git config --global --add safe.directory "${root.replace(/\\/g, '/')}"`);
      }
      return null;
    });
    const real = (p) => fs.realpathSync.native(p).toLowerCase();
    if (!top || real(top) !== real(root)) throw new Refusal('no-repo');
    if (!(await quiet('remote', 'get-url', 'origin'))) throw new Refusal('no-origin');
    const branch = await quiet('symbolic-ref', '--short', '-q', 'HEAD');
    if (!branch) throw new Refusal('detached');
    if ((await g('status', '--porcelain', '--untracked-files=no')).trim() !== '') throw new Refusal('dirty');
    return branch;
  }

  async function compare(target) {
    const [ahead, behind] = (await g('rev-list', '--left-right', '--count', `HEAD...${target}`)).trim().split(/\s+/).map(Number);
    if (ahead > 0 && behind > 0) throw new Refusal('diverged');
    return { ahead, behind };
  }

  async function check() {
    const branch = await preconditions();
    try {
      await g('fetch', '--no-tags', 'origin');
    } catch (err) {
      throw new Refusal('Не вдалося отримати оновлення:', err.message);
    }
    const sha = await quiet('rev-parse', '--verify', '-q', `refs/remotes/origin/${branch}^{commit}`);
    if (!sha) throw new Refusal('no-branch');
    const { ahead, behind } = await compare(sha);
    if (behind === 0) return { upToDate: true, ahead };

    const log = await g('log', '-z', `--max-count=${SHOWN}`, '--format=%h %s', `HEAD..${sha}`);
    const names = (await g('diff', '--no-renames', '--name-only', '-z', 'HEAD', sha)).split('\0').filter(Boolean);
    const lockAt = async (rev) => electronVersion(await quiet('show', `${rev}:app/package-lock.json`));
    const [before, after] = [await lockAt('HEAD'), await lockAt(sha)];
    return {
      upToDate: false,
      sha,
      total: behind,
      commits: log.split('\0').filter(Boolean).map((line) => ({ id: line.slice(0, line.indexOf(' ')), subject: line.slice(line.indexOf(' ') + 1) })),
      files: names.map((name) => ({ name, flagged: flagged(name) })),
      packages: names.some((name) => /^app\/package(-lock)?\.json$/.test(name)),
      electron: before !== after,
      hooks: names.some((name) => name.startsWith('app/hook/')),
    };
  }

  // found: what check() returned and the user has seen. Exactly that commit is merged.
  async function apply(found) {
    const branch = await preconditions();
    const now = await quiet('rev-parse', '--verify', '-q', `refs/remotes/origin/${branch}^{commit}`);
    if (!found?.sha || now !== found.sha) throw new Refusal('stale');
    const { behind } = await compare(found.sha);
    if (behind === 0) throw new Refusal('stale');
    if (found.packages && !node) throw new Refusal('no-node');
    try {
      await g('merge', '--ff-only', '--no-overwrite-ignore', found.sha);
    } catch (err) {
      throw new Refusal('Git не зміг перемотати гілку:', err.message);
    }
    // A new Electron cannot be unpacked over the running one: that is finished after quitting.
    if (found.electron) return { finishOnRestart: true };
    // Nothing to install when, say, only the version number changed.
    if (found.packages && unfinished(appDir)) {
      try {
        await exec(node, [npmCli(node), 'install', '--no-audit', '--no-fund'], appDir, 600000);
      } catch (err) {
        const left = unfinished(appDir);
        const next = left ? 'Натисніть «Завершити оновлення» або виконайте його вручну в теці app.' : 'Натисніть «Перезапустити».';
        const failed = new Refusal(`Код оновлено, але npm install не вдався. ${next}`, err.message);
        failed.pending = { finishOnRestart: left }; // the code is new: it must still be told
        throw failed;
      }
    }
    return { finishOnRestart: false };
  }

  return { check, apply };
}

module.exports = { LOCK, MESSAGES, alive, createUpdater, electronVersion, flagged, run, unfinished, updating };
