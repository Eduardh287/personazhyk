// Only temporary repositories: the real one is never fetched or changed.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createUpdater, run, unfinished, updating } = require('../src/lib/update');
const { findGit } = require('../src/lib/programs');
const { finish } = require('../src/finish-update');

const git = findGit();
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pet-update-'));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

const g = (cwd, ...args) => execFileSync(git, ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'core.autocrlf=false', ...args], { cwd, stdio: 'pipe' }).toString().trim();
const write = (root, name, text) => {
  fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
  fs.writeFileSync(path.join(root, name), text);
};
const commit = (root, name, text, subject = name) => {
  write(root, name, text);
  g(root, 'add', '-A');
  g(root, 'commit', '-qm', subject);
};
const lock = (version) => JSON.stringify({ packages: { 'node_modules/electron': { version } } });

let n = 0;
function pair() {
  const origin = path.join(dir, `origin${n}`);
  const clone = path.join(dir, `clone${n++}`);
  fs.mkdirSync(origin);
  g(origin, 'init', '-q', '-b', 'master');
  commit(origin, 'app/package-lock.json', lock('1.0.0'));
  g(dir, 'clone', '-q', origin, clone);
  g(clone, 'config', 'core.autocrlf', 'false');
  const calls = [];
  const exec = (file, args, cwd, timeout) => {
    if (file === 'node.exe') return Promise.resolve(void calls.push(args.slice(1)));
    return run(file, args, cwd, timeout);
  };
  const updater = createUpdater({ appDir: path.join(clone, 'app'), git, node: 'node.exe', exec });
  return { origin, clone, updater, calls };
}
const head = (root) => g(root, 'rev-parse', 'HEAD');
const refuses = (promise, code) => assert.rejects(promise, (err) => err.code === code);

test('new commits are shown with flags and applied only when asked', async () => {
  const { origin, clone, updater, calls } = pair();
  assert.deepStrictEqual(await updater.check(), { upToDate: true, ahead: 0 });
  commit(origin, 'app/hook/hook.js', 'x', '<img src=x onerror=alert(1)> Привіт');
  commit(origin, 'README.md', 'y');
  const before = head(clone);
  const found = await updater.check();
  assert.strictEqual(head(clone), before); // looking changes nothing
  assert.deepStrictEqual(found.commits.map((c) => c.subject), ['README.md', '<img src=x onerror=alert(1)> Привіт']);
  assert.deepStrictEqual(found.files, [{ name: 'README.md', flagged: false }, { name: 'app/hook/hook.js', flagged: true }]);
  assert.deepStrictEqual([found.hooks, found.packages, found.electron, found.total], [true, false, false, 2]);
  assert.deepStrictEqual(await updater.apply(found), { finishOnRestart: false });
  assert.strictEqual(head(clone), head(origin));
  assert.deepStrictEqual(calls, []);
});

test('packages are installed after the merge; a new Electron waits for the restart', async () => {
  const same = pair();
  commit(same.origin, 'app/package.json', '{}');
  await same.updater.apply(await same.updater.check());
  assert.deepStrictEqual(same.calls, [['install', '--no-audit', '--no-fund']]);

  const newer = pair();
  commit(newer.origin, 'app/package-lock.json', lock('2.0.0'));
  const found = await newer.updater.check();
  assert.strictEqual(found.electron, true);
  assert.deepStrictEqual(await newer.updater.apply(found), { finishOnRestart: true });
  assert.deepStrictEqual(newer.calls, []);
});

test('an update left unfinished is seen from the files alone', async () => {
  const appDir = path.join(dir, 'left');
  const installed = (version, built = version) => {
    write(appDir, 'node_modules/electron/package.json', JSON.stringify({ version }));
    write(appDir, 'node_modules/electron/dist/version', built);
    write(appDir, 'node_modules/electron/path.txt', 'electron');
  };
  assert.strictEqual(unfinished(appDir), false); // no lock file, nothing to compare with
  write(appDir, 'package-lock.json', lock('2.0.0'));
  assert.strictEqual(unfinished(appDir), true); // not installed at all
  installed('1.0.0');
  assert.strictEqual(unfinished(appDir), true); // npm install did not run or failed
  installed('2.0.0', '1.0.0');
  assert.strictEqual(unfinished(appDir), true); // Electron itself was not downloaded
  installed('2.0.0');
  assert.strictEqual(unfinished(appDir), false);
  fs.rmSync(path.join(appDir, 'node_modules/electron/path.txt'));
  assert.strictEqual(unfinished(appDir), true); // unpacking was cut short: install.js writes it last
  write(appDir, 'package-lock.json', JSON.stringify({
    packages: { '': {}, 'node_modules/other-system': { version: '1.0.0', optional: true } },
  }));
  assert.strictEqual(unfinished(appDir), false);
});

test('local changes, diverged history and a moved origin are refused, nothing is changed', async () => {
  const dirty = pair();
  commit(dirty.origin, 'b', 'b');
  write(dirty.clone, 'app/package-lock.json', 'mine');
  await refuses(dirty.updater.check(), 'dirty');
  assert.strictEqual(fs.readFileSync(path.join(dirty.clone, 'app/package-lock.json'), 'utf8'), 'mine');

  const split = pair();
  commit(split.origin, 'b', 'b');
  commit(split.clone, 'c', 'c');
  const mine = head(split.clone);
  await refuses(split.updater.check(), 'diverged');
  assert.strictEqual(head(split.clone), mine);

  const moved = pair();
  commit(moved.origin, 'b', 'b');
  const found = await moved.updater.check();
  commit(moved.origin, 'c', 'c');
  g(moved.clone, 'fetch', '-q');
  await refuses(moved.updater.apply(found), 'stale');
  await refuses(moved.updater.apply(undefined), 'stale');
});

test('no git, no repository, no origin: a clear refusal', async () => {
  const { clone } = pair();
  const appDir = path.join(clone, 'app');
  await refuses(createUpdater({ appDir, git: null }).check(), 'no-git');
  g(clone, 'remote', 'remove', 'origin');
  await refuses(createUpdater({ appDir, git }).check(), 'no-origin');
  const plain = path.join(dir, 'plain', 'app');
  fs.mkdirSync(plain, { recursive: true });
  await refuses(createUpdater({ appDir: plain, git }).check(), 'no-repo');
});

test('the finishing script waits for the pet, installs, and starts it again', async () => {
  const appDir = path.join(dir, 'finish');
  write(appDir, `node_modules/electron/dist/electron${process.platform === 'win32' ? '.exe' : ''}`, '');
  const steps = [];
  let alive = 2;
  await finish(1, appDir, path.join(dir, 'u.log'), {
    node: 'C:\\n\\node.exe',
    running: () => alive-- > 0,
    run: (_file, args) => steps.push(path.basename(args[0])),
    start: (_file, args) => (steps.push(args[1]), { unref() {} }),
  });
  assert.deepStrictEqual(steps, ['npm-cli.js', 'install.js', '--launcher']);
});

const BINARY = { win32: 'electron.exe', darwin: 'Electron.app/Contents/MacOS/Electron' }[process.platform] ?? 'electron';
const PACKAGE = 'node_modules/electron';
// An installed Electron 1.0.0 with the lock file asking for 2.0.0.
function oldPet(name) {
  const appDir = path.join(dir, name);
  write(appDir, 'package-lock.json', lock('2.0.0'));
  write(appDir, `${PACKAGE}/package.json`, '{"version":"1.0.0"}');
  write(appDir, `${PACKAGE}/install.js`, '');
  write(appDir, `${PACKAGE}/path.txt`, BINARY);
  write(appDir, `${PACKAGE}/dist/version`, '1.0.0');
  write(appDir, `${PACKAGE}/dist/${BINARY}`, 'old');
  return appDir;
}
// The pet's binary as it is on disk now, or null: what a start would run at this moment.
const pet = (appDir) => {
  try {
    return fs.readFileSync(path.join(appDir, PACKAGE, 'dist', BINARY), 'utf8');
  } catch {
    return null;
  }
};
// npm puts a new package in the place of the old one.
const npm = (appDir) => {
  fs.rmSync(path.join(appDir, PACKAGE), { recursive: true, force: true });
  write(appDir, `${PACKAGE}/package.json`, '{"version":"2.0.0"}');
  write(appDir, `${PACKAGE}/install.js`, '');
};
// What install.js does, in the folder it was started from.
const unpack = (folder, text = 'new') => {
  write(folder, `dist/${BINARY}`, text);
  write(folder, 'dist/version', '2.0.0');
  write(folder, 'path.txt', BINARY);
};
async function finishing(appDir, run) {
  const started = [];
  await finish(1, appDir, `${appDir}.log`, {
    node: 'C:\\n\\node.exe',
    running: () => false,
    run: (_file, args) => run(path.basename(args[0]), path.dirname(args[0])),
    start: (file) => (started.push(fs.readFileSync(file, 'utf8')), { unref() {} }),
  });
  return started;
}
const offline = () => {
  throw new Error('offline');
};
const good = (appDir) => (step, folder) => (step === 'install.js' ? unpack(folder) : npm(appDir));
const spares = (appDir) => fs.readdirSync(appDir).filter((name) => name.startsWith('.electron-old'));
// Deleting what matches fails as with a locked file, after some of it has gone.
function locked(t, part) {
  const rm = fs.rmSync;
  t.mock.method(fs, 'rmSync', (target, options) => {
    if (!String(target).includes(part) || !fs.existsSync(target)) return rm(target, options);
    rm(path.join(target, BINARY), { force: true });
    throw Object.assign(new Error('EPERM: icudtl.dat'), { code: 'EPERM' });
  });
}

test('a failed npm install leaves the old Electron, so the pet starts and offers to finish', async () => {
  const appDir = oldPet('npm-fails');
  const started = await finishing(appDir, () => {
    fs.rmSync(path.join(appDir, PACKAGE), { recursive: true, force: true }); // npm removes before it fails
    offline();
  });
  assert.deepStrictEqual(started, ['old']);
  assert.strictEqual(unfinished(appDir), true);
  assert.deepStrictEqual(spares(appDir), []);
});

test('the old Electron is in its place while the new one is downloaded', async () => {
  const appDir = oldPet('works');
  let during;
  const started = await finishing(appDir, (step, folder) => {
    if (step !== 'install.js') return npm(appDir);
    during = [pet(appDir), unfinished(appDir)]; // a power cut here must leave a pet that starts
    unpack(folder);
  });
  assert.deepStrictEqual(during, ['old', true]);
  assert.deepStrictEqual(started, ['new']);
  assert.strictEqual(unfinished(appDir), false);
  assert.deepStrictEqual(spares(appDir), []);
  assert.ok(!fs.existsSync(path.join(appDir, 'node_modules/.electron-new')));
});

test('a half unpacked Electron never reaches the pet', async () => {
  const appDir = oldPet('unpack-fails');
  const started = await finishing(appDir, (step, folder) => {
    if (step !== 'install.js') return npm(appDir);
    write(folder, `dist/${BINARY}`, 'half');
    write(folder, 'dist/version', '2.0.0');
    offline();
  });
  assert.deepStrictEqual(started, ['old']);
  assert.strictEqual(unfinished(appDir), true);
});

test('without path.txt the new Electron is not finished', async () => {
  const appDir = oldPet('no-mark');
  const started = await finishing(appDir, (step, folder) => {
    if (step !== 'install.js') return npm(appDir);
    write(folder, `dist/${BINARY}`, 'half');
    write(folder, 'dist/version', '2.0.0');
  });
  assert.deepStrictEqual(started, ['old']);
});

test('a spare that cannot be deleted never takes the new Electron away', async (t) => {
  const appDir = oldPet('locked');
  locked(t, '.electron-old');
  assert.deepStrictEqual(await finishing(appDir, good(appDir)), ['new']);
  assert.deepStrictEqual(await finishing(appDir, good(appDir)), ['new']); // nor in the next run
  assert.strictEqual(unfinished(appDir), false);
});

test('a leftover spare that cannot be deleted stays unused', async (t) => {
  const appDir = oldPet('leftover');
  fs.cpSync(path.join(appDir, PACKAGE, 'dist'), path.join(appDir, '.electron-old'), { recursive: true });
  npm(appDir);
  unpack(path.join(appDir, PACKAGE));
  locked(t, '.electron-old');
  assert.deepStrictEqual(await finishing(appDir, () => {}), ['new']);
});

test('a spare is copied whole or not at all, when it cannot be renamed', async (t) => {
  const appDir = oldPet('no-rename');
  t.mock.method(fs, 'renameSync', () => {
    throw Object.assign(new Error('EPERM'), { code: 'EPERM' });
  });
  const cp = fs.cpSync;
  t.mock.method(fs, 'cpSync', (from, to, options) => {
    cp(from, to, options);
    if (String(to).includes('.electron-old')) {
      assert.match(String(to), /\.tmp$/); // never under its own name until it is whole
      offline(); // stopped in the middle
    }
  });
  assert.deepStrictEqual(await finishing(appDir, offline), ['old']);
  assert.ok(!fs.existsSync(path.join(appDir, '.electron-old')));
});

test('what a run that was cut short left aside is used again', async () => {
  const appDir = oldPet('cut');
  fs.renameSync(path.join(appDir, PACKAGE, 'dist'), path.join(appDir, '.electron-old'));
  assert.deepStrictEqual(await finishing(appDir, offline), ['old']);
});

test('after a merge a failed npm install still says what is left to do', async () => {
  const { origin, clone } = pair();
  commit(origin, 'app/package.json', '{}');
  const exec = (file, args, cwd, timeout) => (file === 'node.exe' ? Promise.reject(new Error('offline')) : run(file, args, cwd, timeout));
  const updater = createUpdater({ appDir: path.join(clone, 'app'), git, node: 'node.exe', exec });
  await assert.rejects(updater.apply(await updater.check()), (err) => {
    assert.match(err.message, /Завершити оновлення/);
    assert.deepStrictEqual(err.pending, { finishOnRestart: true });
    return true;
  });
});

test('npm is not run when the installed packages are already what is asked for', async () => {
  const { origin, clone, updater, calls } = pair();
  write(clone, 'app/node_modules/electron/package.json', '{"version":"1.0.0"}');
  write(clone, 'app/node_modules/electron/dist/version', '1.0.0');
  write(clone, 'app/node_modules/electron/path.txt', 'electron');
  commit(origin, 'app/package.json', '{"version":"9.9.9"}');
  assert.deepStrictEqual(await updater.apply(await updater.check()), { finishOnRestart: false });
  assert.deepStrictEqual(calls, []);
});

test('a folder git does not trust is not called "not a clone"', async () => {
  const { clone } = pair();
  const exec = () => Promise.reject(new Error("fatal: detected dubious ownership in repository at 'x'"));
  await assert.rejects(createUpdater({ appDir: path.join(clone, 'app'), git, exec }).check(), (err) => {
    assert.strictEqual(err.code, 'dubious');
    assert.match(err.message, /safe\.directory/);
    return true;
  });
});

test('a leftover spare that cannot even be renamed is never put over a newer Electron', async (t) => {
  const appDir = oldPet('stuck');
  fs.cpSync(path.join(appDir, PACKAGE, 'dist'), path.join(appDir, '.electron-old'), { recursive: true });
  npm(appDir);
  unpack(path.join(appDir, PACKAGE));
  const rename = fs.renameSync;
  t.mock.method(fs, 'renameSync', (from, to) => {
    if (from.endsWith('.electron-old')) throw Object.assign(new Error('EPERM'), { code: 'EPERM' });
    rename(from, to);
  });
  assert.deepStrictEqual(await finishing(appDir, good(appDir)), ['new']);
});

test('a second finishing run does nothing while the first one works', async () => {
  const appDir = oldPet('twice');
  write(appDir, '.electron-update.lock', '4242');
  const steps = [];
  await finish(1, appDir, `${appDir}.log`, { running: (pid) => pid === 4242, run: () => steps.push('run'), start: () => steps.push('start') });
  assert.deepStrictEqual(steps, []);
  assert.strictEqual(updating(appDir, (pid) => pid === 4242), true);
  assert.strictEqual(updating(appDir, () => false), false); // left by a run that is gone
  const old = new Date(Date.now() - 2 * 60 * 60 * 1000);
  fs.utimesSync(path.join(appDir, '.electron-update.lock'), old, old);
  assert.strictEqual(updating(appDir, () => true), false); // its number is another program's by now
});

test('the lock is there while a run works and gone when the pet starts', async () => {
  const appDir = oldPet('lock');
  const file = path.join(appDir, '.electron-update.lock');
  const seen = [];
  await finish(1, appDir, `${appDir}.log`, {
    node: 'C:\\n\\node.exe',
    running: () => false,
    run: (_file, args) => (seen.push(fs.existsSync(file)), path.basename(args[0]) === 'install.js' ? unpack(path.dirname(args[0])) : npm(appDir)),
    start: () => (seen.push(fs.existsSync(file)), { unref() {} }),
  });
  assert.deepStrictEqual(seen, [true, true, false]);
});

test('what earlier runs could not delete is cleared at the start of one', async () => {
  const appDir = oldPet('leftovers');
  const left = ['.electron-old.tmp/x', '.electron-old-gone-1/x', 'node_modules/.electron-new-gone-1/x'];
  for (const name of left) write(appDir, name, '');
  await finishing(appDir, offline);
  for (const name of left) assert.ok(!fs.existsSync(path.join(appDir, path.dirname(name))), name);
});

test('a folder that is busy for a moment is still deleted', async (t) => {
  const appDir = oldPet('moment');
  const rename = fs.renameSync;
  let busy = 2;
  t.mock.method(fs, 'renameSync', (from, to) => {
    if (to.includes('-gone-') && busy-- > 0) throw Object.assign(new Error('EPERM'), { code: 'EPERM' });
    rename(from, to);
  });
  await finishing(appDir, good(appDir));
  assert.deepStrictEqual(spares(appDir), []);
});

for (const [what, method] of [['written', 'writeFileSync'], ['deleted', 'rmSync'], ['written, nor the log', 'appendFileSync']]) {
  test(`the pet starts although the lock cannot be ${what}`, async (t) => {
    const appDir = oldPet(`no-lock-${method}`);
    const real = fs[method];
    t.mock.method(fs, method, (target, ...rest) => {
      const lockToo = method === 'appendFileSync';
      if (String(target).endsWith(lockToo ? '.log' : '.electron-update.lock')) throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' });
      return real(target, ...rest);
    });
    assert.deepStrictEqual(await finishing(appDir, good(appDir)), ['new']);
  });
}
