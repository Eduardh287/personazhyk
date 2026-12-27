// Runs under node.exe after the pet has quit, only when an update brought a new Electron:
//   node finish-update.js <pid of the pet> <app folder> <log file>
// Installs the packages and Electron, then starts the pet again with its settings window. The pet
// must be able to start whenever this stops, also by a power cut: the old Electron is aside only
// while npm runs, and the new one is downloaded beside it and swapped in by renaming.
const { execFileSync, spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { npmCli } = require('./lib/programs');
const { LOCK, alive, electronVersion, updating } = require('./lib/update');

const BINARIES = { win32: 'electron.exe', darwin: 'Electron.app/Contents/MacOS/Electron' };
const SPARE = '.electron-old'; // outside node_modules, where npm removes what it likes
const STAGE = '.electron-new'; // in node_modules, so that its install.js finds what it requires

const read = (file) => {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return null;
  }
};

// Windows may hold a file for a moment after the pet has quit.
const remove = (folder) => fs.rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
const copy = (from, to) => fs.cpSync(from, to, { recursive: true, force: true, verbatimSymlinks: true });
async function move(from, to) {
  for (let attempt = 1; ; attempt++) {
    try {
      return fs.renameSync(from, to);
    } catch (err) {
      if (attempt >= 5) throw err;
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
  }
}

async function finish(pid, appDir, log, { run = execFileSync, start = spawn, running = alive, node = process.execPath } = {}) {
  // Nothing may keep the pet from starting again, neither the log nor the lock.
  const note = (text) => {
    try {
      fs.appendFileSync(log, `${new Date().toISOString()} ${text}\n`);
    } catch {
      // a full disk
    }
  };
  for (let i = 0; i < 120 && running(pid); i++) await new Promise((resolve) => setTimeout(resolve, 500));
  if (running(pid)) return note('the pet did not quit, nothing was installed');
  const modules = path.join(appDir, 'node_modules');
  const electronDir = path.join(modules, 'electron');
  const stage = path.join(modules, STAGE);
  const dist = path.join(electronDir, 'dist');
  const mark = path.join(electronDir, 'path.txt');
  const spare = path.join(appDir, SPARE);
  const name = BINARIES[process.platform] ?? 'electron';
  const binary = path.join(dist, name);
  const wanted = electronVersion(read(path.join(appDir, 'package-lock.json')));
  // install.js writes path.txt last: without it an unpacking was cut short.
  const complete = (folder) => fs.existsSync(path.join(folder, 'dist', name)) && fs.existsSync(path.join(folder, 'path.txt'));
  const ready = (folder) => complete(folder)
    && read(path.join(folder, 'dist', 'version'))?.trim().replace(/^v/, '') === wanted;

  // Best effort. Renamed first: a folder half deleted must never pass for a spare.
  async function discard(folder) {
    const gone = `${folder}-gone-${Date.now()}`;
    try {
      await move(folder, gone);
      remove(gone);
    } catch (err) {
      note(`cannot delete ${folder}: ${err.message}`);
    }
  }

  // The spare gets its name only when it is whole.
  async function setAside() {
    try {
      await move(dist, spare);
    } catch {
      const half = `${spare}.tmp`;
      try {
        remove(half);
        copy(dist, half);
        await move(half, spare);
      } catch (err) {
        remove(half);
        throw err; // without a spare nothing is installed
      }
    }
  }

  async function restore(marked) {
    fs.rmSync(mark, { force: true });
    try {
      remove(dist);
    } catch (err) {
      note(`cannot clear ${dist}: ${err.message}`); // the old files are copied over what is left
    }
    fs.mkdirSync(electronDir, { recursive: true });
    try {
      await move(spare, dist);
    } catch {
      copy(spare, dist);
      await discard(spare);
    }
    if (marked) fs.writeFileSync(mark, marked);
  }

  // One run at a time: the other one starts the pet when it is done.
  const lock = path.join(appDir, LOCK);
  try {
    fs.writeFileSync(lock, String(process.pid), { flag: 'wx' });
  } catch {
    if (updating(appDir, running)) return note('another run is at work, this one stops');
    try {
      fs.writeFileSync(lock, String(process.pid)); // left by a run that is gone
    } catch (err) {
      note(`going on without a lock: ${err.message}`);
    }
  }

  let marked = null; // path.txt of the Electron set aside
  let aside = false; // this run has moved the pet's Electron away
  try {
    // What earlier runs could not finish or delete.
    for (const [folder, start] of [[appDir, `${SPARE}-gone`], [appDir, `${SPARE}.tmp`], [modules, `${STAGE}-gone`]]) {
      try {
        for (const file of fs.readdirSync(folder).filter((f) => f.startsWith(start))) remove(path.join(folder, file));
      } catch {
        // another time
      }
    }
    // Left by a run that was cut short.
    if (fs.existsSync(spare)) {
      if (complete(electronDir) || !fs.existsSync(path.join(spare, name))) await discard(spare);
      else await restore();
    }
    marked = read(mark);
    if (wanted && fs.existsSync(binary)) {
      if (fs.existsSync(spare)) throw new Error(`${spare} is in the way`);
      await setAside();
      aside = true;
    }
    const options = { cwd: appDir, windowsHide: true, stdio: 'pipe', timeout: 900000 };
    run(node, [npmCli(node), 'install', '--no-audit', '--no-fund'], options);
    if (aside) {
      await restore(marked); // the pet can start during the download
      aside = false;
    }
    if (!wanted) run(node, [path.join(electronDir, 'install.js')], options);
    else if (!ready(electronDir)) {
      if (!ready(stage)) { // else it was downloaded last time and only the swap failed
        remove(stage);
        fs.cpSync(electronDir, stage, { recursive: true, filter: (from) => from !== dist && from !== mark });
        const env = { ...process.env };
        delete env.ELECTRON_OVERRIDE_DIST_PATH; // it must unpack beside itself
        run(node, [path.join(stage, 'install.js')], { ...options, env });
        if (!ready(stage)) throw new Error(`${name} ${wanted} was not installed`);
      }
      marked = read(mark);
      // Renames only: they fail as a whole if the pet was started meanwhile.
      if (fs.existsSync(dist)) {
        await move(dist, spare);
        aside = true;
      }
      await move(path.join(stage, 'dist'), dist);
      fs.copyFileSync(path.join(stage, 'path.txt'), mark);
    }
    if (!fs.existsSync(binary)) throw new Error(`${name} was not installed`);
    note('update finished');
    if (fs.existsSync(spare)) await discard(spare);
    if (fs.existsSync(stage)) await discard(stage);
  } catch (err) {
    note(`install failed, run "npm.cmd install" in ${appDir}: ${err.message}`);
    try {
      // A spare that only could not be deleted is older than what is in place: it stays.
      if (fs.existsSync(spare) && (aside || !fs.existsSync(binary))) await restore(marked);
    } catch (failure) {
      note(`cannot put the old Electron back from ${spare}: ${failure.message}`);
    }
  }
  try {
    remove(lock); // before the start: the new pet must not find it
  } catch (err) {
    note(`cannot delete ${lock}: ${err.message}`);
  }
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  if (fs.existsSync(binary)) start(binary, [appDir, '--launcher'], { cwd: appDir, env, detached: true, stdio: 'ignore' }).unref();
  else note(`${name} is missing, see README`);
}

module.exports = { finish };
if (require.main === module) finish(Number(process.argv[2]), process.argv[3], process.argv[4]);
