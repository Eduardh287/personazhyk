// Only temporary repositories: the real one is never fetched or changed.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createUpdater, run, unfinished } = require('../src/lib/update');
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
