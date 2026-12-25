// Only temporary files here: the real Claude settings are never touched.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { EVENTS, copyAside, install, remove, status } = require('../hook/install');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pet-install-'));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

let n = 0;
function file(content) {
  const folder = path.join(dir, String(n++));
  fs.mkdirSync(folder);
  const full = path.join(folder, 'settings.json');
  if (content !== undefined) fs.writeFileSync(full, content);
  return full;
}
const read = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
const backups = (f) => fs.readdirSync(path.dirname(f)).filter((name) => name.includes('.bak-'));

const other = { matcher: 'Bash', hooks: [{ type: 'command', command: 'echo other' }] };
const existing = { model: 'x', hooks: { PreToolUse: [other], SessionStart: [other] } };

test('install keeps other settings and hooks, backs up, and is idempotent', () => {
  const text = JSON.stringify(existing);
  const f = file(text);
  const first = install(f);
  assert.strictEqual(first.changed, true);
  assert.strictEqual(fs.readFileSync(first.backup, 'utf8'), text);
  const after = read(f);
  assert.strictEqual(after.model, 'x');
  assert.deepStrictEqual(after.hooks.PreToolUse[0], other);
  assert.deepStrictEqual(after.hooks.SessionStart, [other]);
  for (const event of EVENTS) {
    const ours = after.hooks[event].at(-1).hooks[0];
    assert.strictEqual(ours.command, process.execPath, event);
    assert.ok(fs.existsSync(ours.args[2]), ours.args[2]);
  }
  const written = fs.readFileSync(f, 'utf8');
  assert.deepStrictEqual(install(f), { changed: false, backup: null });
  assert.strictEqual(fs.readFileSync(f, 'utf8'), written);
  assert.strictEqual(backups(f).length, 1);
});

test('a moved project replaces the old entries instead of adding more', () => {
  const f = file('{}');
  install(f, 'node', 'C:\\old\\hook.js');
  install(f, 'node', 'C:\\new\\hook.js');
  assert.strictEqual(read(f).hooks.Stop.length, 1);
  assert.strictEqual(read(f).hooks.Stop[0].hooks[0].args[2], 'C:\\new\\hook.js');
});

test('remove takes out only our entries', () => {
  const f = file(JSON.stringify(existing));
  install(f);
  assert.strictEqual(remove(f).changed, true);
  assert.deepStrictEqual(read(f), existing);
  assert.strictEqual(remove(f).changed, false);

  const clean = file('{"model":"x"}');
  install(clean);
  remove(clean);
  assert.deepStrictEqual(read(clean), { model: 'x' });
});

test('a missing file is created on install and left alone on remove', () => {
  const f = file();
  assert.strictEqual(remove(f).changed, false);
  assert.ok(!fs.existsSync(f));
  assert.deepStrictEqual(install(f), { changed: true, backup: null });
  assert.ok(read(f).hooks.Stop);
});

test('a file that cannot be understood is refused and left as it is', () => {
  for (const text of ['{"model": ', '// comment\n{}', '[1]', '"x"', '{"hooks": []}', '{"hooks": {"Stop": {}}}']) {
    for (const action of [install, remove]) {
      const f = file(text);
      assert.throws(() => action(f), undefined, text);
      assert.strictEqual(fs.readFileSync(f, 'utf8'), text);
      assert.deepStrictEqual(fs.readdirSync(path.dirname(f)), ['settings.json']);
    }
  }
});

test('the command line works on the given file and rejects unknown options', () => {
  const f = file('\uFEFF{}');
  const cli = (...args) => spawnSync(process.execPath, [path.join(__dirname, '..', 'hook', 'install.js'), ...args], {
    env: { ...process.env, USERPROFILE: dir, HOME: dir }, // a safety net: no real home here
  });
  assert.strictEqual(cli('install', f).status, 0);
  assert.ok(read(f).hooks.Stop);
  assert.strictEqual(cli('remove', f).status, 0);
  assert.deepStrictEqual(read(f), {});
  assert.strictEqual(cli('install', '--dry-run').status, 1);
  assert.strictEqual(cli('oops', f).status, 1);
  assert.ok(!fs.existsSync(path.join(dir, '.claude')));
});

test('the status tells connected, outdated and not connected apart, without writing', () => {
  const f = file();
  assert.strictEqual(status(f), 'no');
  assert.ok(!fs.existsSync(f));
  install(f);
  assert.strictEqual(status(f), 'yes');
  install(f, 'node', 'C:\\old\\hook.js');
  assert.strictEqual(status(f), 'partial');
  install(f, path.join(dir, 'gone', 'node.exe'));
  assert.strictEqual(status(f), 'partial');
  remove(f);
  assert.strictEqual(status(f), 'no');
  assert.throws(() => status(file('{')));
});

test('two copies within one millisecond both stay', () => {
  const settings = file('one');
  const now = new Date(0);
  const first = copyAside(settings, now);
  fs.writeFileSync(settings, 'two');
  const second = copyAside(settings, now);
  assert.strictEqual(second, `${first}-2`);
  assert.deepStrictEqual([fs.readFileSync(first, 'utf8'), fs.readFileSync(second, 'utf8')], ['one', 'two']);
});
