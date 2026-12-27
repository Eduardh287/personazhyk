const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const { startWatch } = require('../src/watch');

const fakeChild = () => Object.assign(new EventEmitter(), {
  stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), kill() {},
});
const later = () => new Promise((resolve) => setTimeout(resolve, 30));
const until = async (check) => {
  for (let i = 0; i < 200 && !check(); i += 1) await later();
  assert.ok(check());
};

test('a watcher that dies is started again, at once a limited number of times', async (t) => {
  const children = [];
  const errors = [];
  const watcher = startWatch({
    tempDir: fs.mkdtempSync(path.join(os.tmpdir(), 'pet-watch-')),
    onReport() {},
    systemRoot: 'C:\\Windows',
    onError: (message) => errors.push(message),
    spawnChild: () => children[children.push(fakeChild()) - 1],
    delays: [1, 1], slow: 100,
  });
  t.after(() => watcher.stop());
  for (let i = 0; i < 3; i++) {
    children[i].emit('close', 1);
    await later();
  }
  assert.strictEqual(children.length, 3); // the quick tries are used up
  await until(() => children.length === 4); // and it is still tried, later
  assert.strictEqual(errors.length, 3);
});

test('stopping cancels a pending restart', async () => {
  let count = 0;
  let child;
  const watcher = startWatch({
    tempDir: fs.mkdtempSync(path.join(os.tmpdir(), 'pet-watch-')),
    onReport() {},
    systemRoot: 'C:\\Windows',
    onError() {},
    spawnChild: () => { count += 1; child = fakeChild(); return child; },
    delays: [5],
  });
  child.emit('close', 1);
  watcher.stop();
  await later();
  assert.strictEqual(count, 1);
});
test('after the quick tries it goes on slowly, saying each thing once', async (t) => {
  const children = [];
  const errors = [];
  const reports = [];
  const watcher = startWatch({
    tempDir: fs.mkdtempSync(path.join(os.tmpdir(), 'pet-watch-')),
    onReport: (report) => reports.push(report),
    systemRoot: 'C:\\Windows',
    onError: (message) => errors.push(message),
    spawnChild: () => children[children.push(fakeChild()) - 1],
    delays: [1], slow: 5,
  });
  t.after(() => watcher.stop());
  const die = async (i, code = 1) => {
    await until(() => children.length > i);
    children[i].emit('close', code);
  };
  for (let i = 0; i < 5; i += 1) await die(i);
  await until(() => children.length === 6);
  assert.strictEqual(errors.length, 2); // the quick tries; the slow ones say nothing new
  // Something else goes wrong: that is told.
  await die(5, 2);
  await until(() => children.length === 7);
  assert.strictEqual(errors.length, 3);
  // A watcher that reports once and dies is not news every time, but its report is taken back.
  for (let i = 6; i < 9; i += 1) {
    await until(() => children.length > i);
    children[i].stdout.write('{"screens":[],"fg":null,"windows":[],"media":[],"display":false}\n');
    await later();
    children[i].emit('close', 2);
    assert.strictEqual(reports.at(-1), null);
  }
  assert.strictEqual(errors.length, 3);
});
