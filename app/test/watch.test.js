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

test('a watcher that dies is started again, a limited number of times', async () => {
  const children = [];
  const errors = [];
  const watcher = startWatch({
    tempDir: fs.mkdtempSync(path.join(os.tmpdir(), 'pet-watch-')),
    onReport() {},
    systemRoot: 'C:\\Windows',
    onError: (message) => errors.push(message),
    spawnChild: () => children[children.push(fakeChild()) - 1],
    delays: [1, 1],
  });
  for (let i = 0; i < 3; i++) {
    children[i].emit('close', 1);
    await later();
  }
  assert.strictEqual(children.length, 3);
  assert.strictEqual(errors.length, 3);
  watcher.stop();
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
