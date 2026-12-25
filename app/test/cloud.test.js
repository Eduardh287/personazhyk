const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { spawnSync } = require('node:child_process');
const send = require('../src/cloud-send');
const { EVERY, newChannel, isChannel, readLine, createCloud } = require('../src/lib/cloud');
const { pluginFiles, pluginZip, writePlugin } = require('../src/lib/cloud-plugin');
const { createTracker, CLOUD_MOST } = require('../src/lib/states');
const { createRoster } = require('../src/lib/roster');
const { cloudRects, HEIGHT, STEP, ARCS } = require('../src/lib/cloud-art');

const input = (event, more = {}) => ({ hook_event_name: event, session_id: 'cse_secret', prompt: 'private words', cwd: '/home/user', ...more });
const where = { cwd: '/home/user', mounts: 'rclone:pjfs_01Abc:/x /mnt fuse', home: '/home/user' };

test('the hook sends the event, hashes and a label only', () => {
  const body = send.message(input('UserPromptSubmit', { transcript_path: '/a/b', tool_input: { command: 'rm' } }), null, 0, where);
  assert.deepStrictEqual(Object.keys(body), ['v', 'e', 's', 'p']);
  assert.match(body.s, /^[0-9a-f]{16}$/);
  assert.match(body.p, /^Хмара [0-9a-f]{4}$/);
  assert.ok(!JSON.stringify(body).match(/secret|private|pjfs/));
  assert.strictEqual(send.message(input('Notification'), null, 0, where), null);
  assert.strictEqual(send.label({ cwd: '/home/user', mounts: '', home: '/home/user' }), 'Хмара');
  assert.match(send.label({ cwd: '/home/user/site', mounts: '', home: '/home/user', exists: () => true }), /^Хмара [0-9a-f]{4}$/);
});

test('tool calls are sent seldom, a question and its answer at once', () => {
  const tool = input('PreToolUse', { tool_name: 'Bash' });
  assert.ok(send.message(tool, null, 0, where));
  assert.strictEqual(send.message(tool, { at: 0, asked: false }, send.BEAT - 1, where), null);
  assert.ok(send.message(tool, { at: 0, asked: false }, send.BEAT, where));
  assert.ok(send.message(tool, { at: 0, asked: true }, 1, where));
  assert.strictEqual(send.message(input('PreToolUse', { tool_name: 'AskUserQuestion' }), { at: 0, asked: false }, 1, where).t, 'AskUserQuestion');
});

test('the channel name is long, random and checked', () => {
  assert.ok(isChannel(newChannel()));
  assert.notStrictEqual(newChannel(), newChannel());
  for (const bad of ['', 'zhuchok-1', `zhuchok-${'z'.repeat(40)}`, `${newChannel()}/x`]) assert.ok(!isChannel(bad));
});

const line = (body, more = {}) => JSON.stringify({ id: 'abc123', time: 100, event: 'message', message: JSON.stringify(body), ...more });
const good = { v: 1, e: 'UserPromptSubmit', s: '0123456789abcdef', p: 'Хмара 1a2b' };

test('a line of the channel becomes an event, anything odd does not', () => {
  assert.deepStrictEqual(readLine(line(good), 500000), {
    id: 'abc123', at: 100000,
    event: { hook_event_name: 'UserPromptSubmit', session_id: 'cloud:0123456789abcdef', cloud: true, session_folder: 'Хмара 1a2b', session_folder_source: 'project' },
  });
  assert.strictEqual(readLine(line(good), 50).at, 50, 'never in the future');
  for (const body of [{ ...good, v: 2 }, { ...good, e: 'Notification' }, { ...good, s: '../x' }, { ...good, p: '' }, 'text', null]) {
    assert.strictEqual(readLine(line(body), 0).event, null);
  }
  for (const text of ['', 'not json', JSON.stringify({ event: 'open', id: 'a' }), line(good, { id: 'a&b' })]) {
    assert.strictEqual(readLine(text, 0), null);
  }
});

function fakeTimers() {
  const waiting = [];
  return {
    waiting,
    setTimeout: (run, ms) => { const timer = { run, ms }; waiting.push(timer); return timer; },
    clearTimeout: (timer) => { const at = waiting.indexOf(timer); if (at >= 0) waiting.splice(at, 1); },
  };
}
const settle = () => new Promise((resolve) => setImmediate(resolve));

test('it asks only while switched on, goes on from the last message and backs off', async () => {
  const urls = [];
  let fail = false;
  const got = [];
  const timers = fakeTimers();
  const cloud = createCloud({
    timers, now: () => 1e6, onEvents: (events) => got.push(...events),
    fetch: async (url) => { urls.push(url); if (fail) throw new Error('offline'); return { ok: true, text: async () => `${line(good)}\n` }; },
  });
  const channel = newChannel();
  cloud.update({ enabled: false, channel, paused: false });
  cloud.update({ enabled: true, channel, paused: true });
  assert.strictEqual(urls.length, 0);
  cloud.update({ enabled: true, channel, paused: false });
  await settle();
  assert.strictEqual(urls[0], `https://ntfy.sh/${channel}/json?poll=1&since=30m`);
  assert.strictEqual(got.length, 1);
  assert.strictEqual(timers.waiting[0].ms, EVERY);
  fail = true;
  timers.waiting.shift().run();
  await settle();
  assert.ok(urls[1].endsWith('since=abc123'));
  assert.strictEqual(timers.waiting[0].ms, 2 * EVERY);
  assert.strictEqual(cloud.status().problem, 'offline');
  cloud.update({ enabled: false, channel, paused: false });
  assert.strictEqual(timers.waiting.length, 0);
  assert.strictEqual(cloud.status().listening, false);
});

test('a cloud session gets a bug marked as such, and Stop frees it', () => {
  const tracker = createTracker();
  tracker.apply(readLine(line(good), 1e6).event, 1000);
  tracker.apply({ hook_event_name: 'UserPromptSubmit', session_id: 'local', session_folder: 'x' }, 2000);
  const sessions = tracker.active(3000);
  assert.strictEqual(sessions[0].cloud, true);
  assert.strictEqual(sessions[1].cloud, undefined);
  const roster = createRoster();
  let crew = roster.update(sessions, [], 'purple');
  assert.strictEqual(crew.cloud, true);
  assert.strictEqual(crew.desks[0].cloud, undefined);
  crew = createRoster().update([sessions[1], sessions[0]], [], 'purple');
  assert.strictEqual(crew.cloud, false);
  assert.strictEqual(crew.desks[0].cloud, true);
  tracker.apply({ ...readLine(line({ ...good, e: 'Stop' }), 1e6).event }, 4000);
  assert.deepStrictEqual(tracker.active(5000).map((s) => s.id), ['local']);
});

test('the wave climbs to the cloud and rests a beat', () => {
  const waves = Array.from({ length: ARCS + 1 }, (_, i) => cloudRects(i * STEP).filter((r) => r[4] === '#4C8FE0'));
  assert.strictEqual(waves[ARCS].length, 0);
  for (let i = 1; i < ARCS; i += 1) assert.ok(waves[i][0][1] < waves[i - 1][0][1]);
  for (const [, y, , h] of cloudRects(0)) assert.ok(y >= -HEIGHT && y + h <= 0);
});

test('the plugin is a zip that unpacks to what the cloud needs', () => {
  const channel = newChannel();
  const files = pluginFiles(channel);
  const data = pluginZip(channel);
  const names = [];
  for (let at = 0; data.readUInt32LE(at) === 0x04034b50;) {
    const size = data.readUInt32LE(at + 18);
    const length = data.readUInt16LE(at + 26);
    const name = data.toString('utf8', at + 30, at + 30 + length);
    const body = data.subarray(at + 30 + length, at + 30 + length + size);
    assert.strictEqual(body.toString(), files[name]);
    assert.strictEqual(data.readUInt32LE(at + 14), zlib.crc32(body));
    names.push(name);
    at += 30 + length + size;
  }
  assert.deepStrictEqual(names, ['.claude-plugin/plugin.json', 'hooks/hooks.json', 'hooks/send.js', 'channel.json']);
});

test('the unpacked hook posts to the channel in the cloud, silently, and nowhere else', { skip: process.platform === 'win32' }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cloud-'));
  const channel = newChannel();
  for (const [name, text] of Object.entries(pluginFiles(channel))) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), text);
  }
  const seen = path.join(dir, 'seen');
  fs.writeFileSync(path.join(dir, 'curl'), `#!/bin/sh\necho "$@" >> '${seen}'\ncat >> '${seen}'\necho >> '${seen}'\n`, { mode: 0o755 });
  const command = JSON.parse(pluginFiles(channel)['hooks/hooks.json']).hooks.Stop[0].hooks[0].command;
  const run = (remote) => spawnSync('sh', ['-c', command], {
    input: JSON.stringify(input('Stop')), encoding: 'utf8',
    env: { PATH: `${dir}:${process.env.PATH}`, CLAUDE_PLUGIN_ROOT: dir, CLAUDE_CODE_REMOTE: remote, TMPDIR: dir },
  });
  assert.deepStrictEqual([run('').status, fs.existsSync(seen)], [0, false]);
  const done = run('true');
  assert.deepStrictEqual([done.status, done.stdout, done.stderr], [0, '', '']);
  const [args, body] = fs.readFileSync(seen, 'utf8').split('\n');
  assert.ok(args.endsWith(`https://ntfy.sh/${channel}`));
  assert.strictEqual(JSON.parse(body).e, 'Stop');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('ends, questions, failures and helpers', () => {
  const tool = input('PreToolUse', { tool_name: 'Bash' });
  const ended = { at: 0, e: 'Stop' };
  assert.ok(send.message(tool, ended, 1, where), 'work goes on after the end');
  assert.strictEqual(send.message(input('PreToolUse', { tool_name: 'Bash', agent_id: 'a' }), ended, send.BEAT, where), null);
  assert.strictEqual(send.message(tool, { at: 0, e: 'PreToolUse', failed: true }, send.BACK_OFF - 1, where), null);
  assert.ok(send.message(tool, { at: 0, e: 'PreToolUse', failed: true }, send.BACK_OFF, where));
  assert.ok(send.message(input('Stop'), { at: 0, e: 'PreToolUse', failed: true }, 1, where));
  assert.strictEqual(send.message(input('PostToolUse'), { at: 0, e: 'PreToolUse' }, 1, where), null);
  assert.ok(send.message(input('PostToolUse'), { at: 0, e: 'PreToolUse', asked: true }, 1, where));
});

test('a flood of sessions is cut short and switching off forgets them', () => {
  const tracker = createTracker();
  for (let i = 0; i < 50; i += 1) {
    tracker.apply(readLine(line({ ...good, s: i.toString(16).padStart(16, '0'), p: `p${i}` }), 1e6).event, 1000);
  }
  tracker.apply({ hook_event_name: 'UserPromptSubmit', session_id: 'local' }, 1000);
  assert.strictEqual(tracker.active(2000).length, CLOUD_MOST + 1);
  tracker.dropCloud();
  assert.deepStrictEqual(tracker.active(3000).map((s) => s.id), ['local']);
});

test('a new channel is read from its start, a huge answer is given up', async () => {
  const urls = [];
  const timers = fakeTimers();
  let body = `${line(good)}\n`;
  const cloud = createCloud({
    timers, now: () => 1e6, onEvents: () => {},
    fetch: async (url) => { urls.push(url); return new Response(body); },
  });
  const settle2 = () => new Promise((resolve) => setTimeout(resolve, 20));
  cloud.update({ enabled: true, channel: newChannel(), paused: false });
  await settle2();
  cloud.update({ enabled: true, channel: newChannel(), paused: false });
  await settle2();
  assert.ok(urls[1].endsWith('since=30m'));
  body = 'x'.repeat(600 * 1024);
  timers.waiting.shift().run();
  await settle2();
  assert.strictEqual(cloud.status().problem, 'too large an answer');
  timers.waiting.shift().run();
  await settle2();
  assert.ok(urls[3].endsWith('since=1000'));
});

test('an installing agent gets the plugin as a folder and a zip, on an absolute path only', (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'zhuchok agent '));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const channel = newChannel();
  writePlugin(folder, channel);
  for (const [name, text] of Object.entries(pluginFiles(channel))) {
    assert.strictEqual(fs.readFileSync(path.join(folder, 'plugin', name), 'utf8'), text);
  }
  assert.ok(fs.readFileSync(path.join(folder, 'zhuchok-hmara.zip')).equals(pluginZip(channel)));
  assert.throws(() => writePlugin('relative', channel), /absolute/);
  assert.strictEqual(fs.existsSync('relative'), false);
});
