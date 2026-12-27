const test = require('node:test');
const assert = require('node:assert');
const { plan, openSession, askTarget, createOpener } = require('../src/lib/opensession');
const { createTracker } = require('../src/lib/states');
const { describe } = require('../hook/hook');

const ID = '0f8fad5b-d9cb-469f-a165-70867728950e';

test('a link is built only from a plain id; terminals are windows, not links', () => {
  assert.deepStrictEqual(plan({ id: ID, from: 'app' }), { links: [`claude://code/continue?session=${ID}`, 'claude://'] });
  for (const id of ['cloud:0123456789abcdef', `${ID}&x=1`, '../x', 'abc']) {
    assert.deepStrictEqual(plan({ id }), { links: ['claude://'] }, id);
  }
  assert.deepStrictEqual(plan({ id: ID, cloud: true, from: 'terminal' }), { links: ['claude://'] });
  assert.deepStrictEqual(plan({ id: ID, from: 'terminal', pid: 42 }, 'win32'), { focus: 42 });
  assert.ok(plan({ id: ID, from: 'vscode', pid: 42 }, 'linux').say);
  assert.ok(plan({ id: ID, from: 'terminal' }, 'win32').say);
});

test('the plain app is the fallback, and what cannot be done is said', async () => {
  const opened = [];
  const open = async (link) => {
    opened.push(link);
    if (link.includes('continue')) throw new Error('no');
  };
  assert.strictEqual(await openSession({ id: ID }, { open }), '');
  assert.strictEqual(opened.at(-1), 'claude://');
  assert.ok(await openSession({ id: ID }, { open: async () => { throw new Error('no handler'); } }));
  const terminal = { id: ID, from: 'terminal', pid: 1 };
  assert.strictEqual(await openSession(terminal, { focus: async () => 'ok', platform: 'win32' }), '');
  assert.match(await openSession(terminal, { focus: async () => 'many', platform: 'win32' }), /Кілька/);
});

test('the hook says where a session runs, with a process number only for a window', () => {
  const input = { hook_event_name: 'PermissionRequest', session_id: ID };
  const sent = (entry) => describe(input, { CLAUDE_CODE_ENTRYPOINT: entry });
  assert.deepStrictEqual([sent('claude-desktop').from, sent('claude-desktop').pid], ['app', undefined]);
  assert.deepStrictEqual([sent('cli').from, sent('cli').pid], ['terminal', String(process.ppid)]);
  assert.strictEqual(sent('claude-vscode').from, 'vscode');
  assert.deepStrictEqual([sent('sdk-py').from, sent(undefined).from, sent('constructor').from], [undefined, undefined, undefined]);

  const tracker = createTracker();
  tracker.apply(sent('cli'), 0);
  assert.deepStrictEqual(tracker.origin(ID), { id: ID, from: 'terminal', pid: process.ppid, cloud: false });
});

test('the colour of the «?» is that of the session it opens', () => {
  const crew = { color: 'purple', desks: [{ id: 'b', color: 'teal' }, { id: 'c', color: 'red' }] };
  const asks = [{ id: 'c' }, { id: 'a' }, { id: 'b' }];
  assert.deepStrictEqual(askTarget(asks, crew, true), { id: 'a', color: 'purple' });
  assert.deepStrictEqual(askTarget(asks, crew, false), { id: 'c', color: 'red' });
  assert.deepStrictEqual(askTarget([], crew, false), { id: null, color: 'purple' });
});

test('every click starts the wait anew, and only one opening runs at a time', async () => {
  let waiting = [];
  const timers = {
    setTimeout: (run) => waiting.push(run),
    clearTimeout: () => { waiting = []; },
  };
  let opened = 0;
  let finish;
  const opener = createOpener({ open: () => new Promise((resolve) => { opened += 1; finish = resolve; }), delay: 2500, timers });
  opener.later();
  opener.later();
  assert.strictEqual(waiting.length, 1);
  opener.cancel();
  assert.strictEqual(waiting.length, 0);
  const first = opener.now();
  await opener.now();
  assert.strictEqual(opened, 1);
  finish();
  await first;
  opener.now();
  assert.strictEqual(opened, 2);
});

test('a later opening is of what was clicked', async () => {
  let fire;
  const opened = [];
  const opener = createOpener({ open: async (id) => opened.push(id), delay: 2500, timers: { setTimeout: (fn) => { fire = fn; }, clearTimeout() {} } });
  let asking = 'a';
  opener.later(asking);
  asking = 'b';
  await fire();
  assert.deepStrictEqual(opened, ['a']);
});
