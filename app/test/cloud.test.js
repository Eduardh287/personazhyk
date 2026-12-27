const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { spawn, spawnSync } = require('node:child_process');
const send = require('../src/cloud-send');
const { EVERY, newChannel, isChannel, readLine, createCloud } = require('../src/lib/cloud');
const { pluginFiles, pluginZip, writePlugin } = require('../src/lib/cloud-plugin');
const { createTracker, CLOUD_MOST, CLOUD_HELPER_TTL } = require('../src/lib/states');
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

const sub = (event, id = 'agent-secret', more = {}) => input(event, { agent_id: id, agent_type: 'security-reviewer', ...more });

test('of a helper only hashes are sent, its end only if it was told of', () => {
  const body = send.agentMessage(sub('SubagentStart'), {}, null, 0, where);
  assert.deepStrictEqual(Object.keys(body), ['v', 'e', 's', 'p', 'a']);
  assert.ok(!JSON.stringify(body).match(/secret|security/));
  const told = { marks: [{ id: body.a, at: 0 }] };
  assert.strictEqual(send.agentMessage(sub('SubagentStop'), {}, null, 0, where), null);
  assert.strictEqual(send.agentMessage(sub('SubagentStop'), told, null, 0, where).e, 'SubagentStop');
  assert.strictEqual(send.agentMessage(sub('PreToolUse'), told, null, send.BEAT - 1, where), null);
  assert.strictEqual(send.agentMessage(sub('PreToolUse'), told, null, send.BEAT, where).e, 'SubagentStart');
  assert.strictEqual(send.agentMessage(input('PreToolUse'), told, null, send.BEAT, where), null);
});

test('helpers are told of sparingly', () => {
  const start = sub('SubagentStart');
  const marks = Array.from({ length: send.AGENTS_LIVE }, (_, i) => ({ id: `m${i}`, at: 0 }));
  assert.strictEqual(send.agentMessage(start, { marks }, null, 1, where), null);
  assert.strictEqual(send.agentMessage(sub('PreToolUse'), { marks: marks.slice(1) }, null, 1, where).e, 'SubagentStart', 'a place came free');
  assert.ok(send.agentMessage(start, { marks }, null, 2 * send.BEAT, where), 'lost ends free their places');
  const sent = Array.from({ length: send.AGENT_SENDS }, () => ({ at: 0, ok: true }));
  assert.strictEqual(send.agentMessage(start, { sent }, null, 1, where), null);
  assert.ok(send.agentMessage(start, { sent }, null, 25 * 60 * 60 * 1000, where));
  assert.strictEqual(send.agentMessage(start, { sent: [{ at: 0, ok: false }] }, null, send.BACK_OFF - 1, where), null);
  assert.strictEqual(send.agentMessage(start, {}, { failed: true, at: 0 }, 1, where), null);
});

test('helpers that finish together all get their end told', { skip: process.platform === 'win32' }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cloud-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const files = pluginFiles(newChannel());
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), text);
  }
  const seen = path.join(dir, 'seen');
  fs.writeFileSync(path.join(dir, 'curl'), `#!/bin/sh\nb=$(cat)\necho "$b" >> '${seen}'\n`, { mode: 0o755 });
  const run = (event, id) => new Promise((resolve) => {
    const child = spawn('node', [path.join(dir, 'hooks/send.js')], {
      stdio: ['pipe', 'ignore', 'ignore'],
      env: { PATH: `${dir}:${process.env.PATH}`, CLAUDE_CODE_REMOTE: 'true', TMPDIR: dir },
    });
    child.on('close', resolve);
    child.stdin.end(JSON.stringify(sub(event, id)));
  });
  const ids = ['a', 'b', 'c', 'd', 'e'];
  for (let round = 0; round < 4; round += 1) {
    for (const id of ids) await run('SubagentStart', `${id}${round}`);
    await Promise.all(ids.map((id) => run('SubagentStop', `${id}${round}`)));
  }
  const sent = fs.readFileSync(seen, 'utf8').trim().split('\n').map((l) => JSON.parse(l).e);
  assert.strictEqual(sent.filter((e) => e === 'SubagentStop').length, 20);
});

const agentLine = (e, at, a = 'f'.repeat(16)) => readLine(line({ ...good, e, a }), at).event;

test('a cloud helper gets a bug, leaves at its end or when nothing is heard of it', () => {
  assert.strictEqual(readLine(line({ ...good, e: 'SubagentStart' }), 0).event, null);
  assert.strictEqual(readLine(line({ ...good, e: 'SubagentStart', a: '../x' }), 0).event, null);
  const tracker = createTracker();
  tracker.apply(readLine(line(good), 1e6).event, 1000);
  tracker.apply(agentLine('SubagentStart', 1e6), 2000);
  const crew = createRoster().update(tracker.active(3000), tracker.helpers(3000), 'purple');
  assert.strictEqual(crew.helpers[0].cloud, true);
  tracker.apply(agentLine('SubagentStop', 1e6), 4000);
  tracker.apply(agentLine('SubagentStart', 1e6), 4001);
  assert.deepStrictEqual(tracker.helpers(5000), [], 'a start that overtook is ignored');
  tracker.apply(agentLine('SubagentStart', 1e6), 60000);
  assert.strictEqual(tracker.helpers(60000).length, 1);
  assert.deepStrictEqual(tracker.helpers(60000 + CLOUD_HELPER_TTL + 1), []);
});

test('a helper heard of just after its session ended brings nothing back', () => {
  const tracker = createTracker();
  tracker.apply(readLine(line({ ...good, e: 'SessionEnd' }), 1e6).event, 1000);
  tracker.apply(agentLine('SubagentStart', 1e6), 1001);
  assert.deepStrictEqual(tracker.active(2000), []);
});

test('a flood of cloud helpers is cut short', () => {
  const tracker = createTracker();
  for (let i = 0; i < 50; i += 1) tracker.apply(agentLine('SubagentStart', 1e6, i.toString(16).padStart(16, '0')), 1000);
  assert.ok(tracker.helpers(2000).length <= 12);
});

test('the unpacked hook tells of a helper coming and going', { skip: process.platform === 'win32' }, (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cloud-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const files = pluginFiles(newChannel());
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), text);
  }
  const seen = path.join(dir, 'seen');
  fs.writeFileSync(path.join(dir, 'curl'), `#!/bin/sh\ncat >> '${seen}'\necho >> '${seen}'\n`, { mode: 0o755 });
  const hooks = JSON.parse(files['hooks/hooks.json']).hooks;
  const run = (event) => spawnSync('sh', ['-c', hooks[event][0].hooks[0].command], {
    input: JSON.stringify(sub(event)), encoding: 'utf8',
    env: { PATH: `${dir}:${process.env.PATH}`, CLAUDE_PLUGIN_ROOT: dir, CLAUDE_CODE_REMOTE: 'true', TMPDIR: dir },
  });
  for (const event of ['SubagentStart', 'SubagentStop', 'SubagentStop']) assert.strictEqual(run(event).stdout, '');
  const sent = fs.readFileSync(seen, 'utf8').trim().split('\n').map((l) => JSON.parse(l).e);
  assert.deepStrictEqual(sent, ['SubagentStart', 'SubagentStop']);
});

// The unpacked hook run as Claude Code runs it, with a curl that notes what it got. fail: it got it,
// and curl reports a failure all the same.
function hook(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cloud-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const [name, text] of Object.entries(pluginFiles(newChannel()))) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), text);
  }
  const seen = path.join(dir, 'seen');
  fs.writeFileSync(seen, '');
  fs.writeFileSync(path.join(dir, 'curl'), `#!/bin/sh\nb=$(cat)\necho "$b" >> '${seen}'\n[ ! -e '${dir}/fail' ]\n`, { mode: 0o755 });
  const tracker = createTracker();
  let read = 0;
  let clock = 1000;
  const sent = () => fs.readFileSync(seen, 'utf8').split('\n').filter(Boolean);
  const env = { PATH: `${dir}:${process.env.PATH}`, CLAUDE_CODE_REMOTE: 'true', TMPDIR: dir };
  const hear = () => {
    for (const message of sent().slice(read)) {
      const got = readLine(JSON.stringify({ id: `m${read += 1}`, time: 1, event: 'message', message }), 1e6).event;
      if (got) tracker.apply(got, clock += 100);
    }
    return tracker.state(clock);
  };
  return {
    hear,
    // As run, but side by side with others; nothing is heard until hear().
    start: (event, more = {}) => new Promise((resolve) => {
      const child = spawn('node', [path.join(dir, 'hooks/send.js')], { stdio: ['pipe', 'ignore', 'ignore'], env });
      child.on('close', resolve);
      child.stdin.end(JSON.stringify(input(event, more)));
    }),
    // Makes all the plugin remembers this much older.
    age(ms) {
      for (const name of fs.readdirSync(dir).filter((n) => n.startsWith('zhuchok-'))) {
        const file = path.join(dir, name);
        if (fs.statSync(file).isDirectory()) {
          for (const inner of fs.readdirSync(file)) {
            const at = (fs.statSync(path.join(file, inner)).mtimeMs - ms) / 1000;
            fs.utimesSync(path.join(file, inner), at, at);
          }
        } else {
          const last = JSON.parse(fs.readFileSync(file, 'utf8'));
          fs.writeFileSync(file, JSON.stringify({ ...last, at: last.at - ms }));
        }
      }
    },
    // Rewrites what the session's own hooks remember of the last send.
    restamp(more) {
      const file = path.join(dir, fs.readdirSync(dir).find((n) => /^zhuchok-.*\.json$/.test(n)));
      fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, 'utf8')), ...more }));
    },
    // Something that cannot be removed lies where the questions are kept.
    blockQuestions() {
      const name = fs.readdirSync(dir).find((n) => /^zhuchok-.*\.json$/.test(n)).replace('.json', '-asks');
      fs.mkdirSync(path.join(dir, name, 'stuck'), { recursive: true });
    },
    sent: () => sent().map((l) => JSON.parse(l).e),
    fail: (on) => (on ? fs.writeFileSync(path.join(dir, 'fail'), '') : fs.rmSync(path.join(dir, 'fail'))),
    // Runs one hook and lets the pet hear what was sent. Returns the pet's state.
    run(event, more = {}) {
      const done = spawnSync('node', [path.join(dir, 'hooks/send.js')], {
        input: JSON.stringify(input(event, more)), encoding: 'utf8', env,
      });
      assert.deepStrictEqual([done.status, done.stdout], [0, '']);
      return hear();
    },
  };
}
const posix = { skip: process.platform === 'win32' };
const helper = { agent_id: 'helper', agent_type: 'general-purpose' };
const bash = { tool_name: 'Bash' };
const question = { tool_name: 'AskUserQuestion' };

test('a helper\'s work does not answer the question put to the owner', posix, (t) => {
  for (const [ask, tool] of [['PreToolUse', question], ['PermissionRequest', bash]]) {
    const cloud = hook(t);
    cloud.run('UserPromptSubmit');
    cloud.run('SubagentStart', helper);
    assert.strictEqual(cloud.run(ask, tool), 'ask');
    assert.strictEqual(cloud.run('PreToolUse', { ...bash, ...helper }), 'ask', ask);
    assert.strictEqual(cloud.run('SubagentStop', helper), 'ask', ask);
    // The owner's answer ends it as before.
    assert.strictEqual(cloud.run(ask === 'PreToolUse' ? 'PostToolUse' : 'PreToolUse', tool), 'work', ask);
  }
});

test('a helper\'s own question ends when that helper goes on or leaves', posix, (t) => {
  for (const [event, more] of [['PreToolUse', bash], ['SubagentStop', {}]]) {
    const cloud = hook(t);
    cloud.run('UserPromptSubmit');
    cloud.run('SubagentStart', helper);
    assert.strictEqual(cloud.run('PermissionRequest', { ...bash, ...helper }), 'ask');
    assert.strictEqual(cloud.run('PreToolUse', bash), 'ask', 'the session\'s own tool does not answer it');
    assert.strictEqual(cloud.run('PreToolUse', { ...bash, agent_id: 'other' }), 'ask');
    assert.strictEqual(cloud.run(event, { ...more, ...helper }), 'work', event);
  }
});

test('two questions wait for both answers', posix, (t) => {
  const cloud = hook(t);
  cloud.run('UserPromptSubmit');
  cloud.run('PermissionRequest', bash);
  cloud.run('PermissionRequest', { ...bash, ...helper });
  assert.strictEqual(cloud.run('PreToolUse', { ...bash, ...helper }), 'ask');
  assert.strictEqual(cloud.run('PreToolUse', bash), 'work');
});

test('a background helper\'s answered question after the end leaves the bug idle', posix, (t) => {
  const cloud = hook(t);
  cloud.run('UserPromptSubmit');
  cloud.run('SubagentStart', helper);
  cloud.run('Stop');
  assert.strictEqual(cloud.run('PermissionRequest', { ...bash, ...helper }), 'ask');
  cloud.run('PreToolUse', { ...bash, ...helper });
  assert.strictEqual(cloud.run('SubagentStop', helper), 'idle');
});

test('a helper whose start arrived although curl failed is still told to leave', posix, (t) => {
  const cloud = hook(t);
  cloud.run('UserPromptSubmit');
  cloud.fail(true);
  cloud.run('SubagentStart', helper);
  cloud.fail(false);
  cloud.run('SubagentStop', helper);
  assert.deepStrictEqual(cloud.sent().slice(-2), ['SubagentStart', 'SubagentStop']);
  assert.strictEqual(cloud.run('Stop'), 'idle');
});

test('an approved tool ends the question, another finished tool does not', posix, (t) => {
  const cloud = hook(t);
  cloud.run('UserPromptSubmit');
  cloud.run('PermissionRequest', bash);
  assert.strictEqual(cloud.run('PostToolUse', { tool_name: 'Read' }), 'ask');
  assert.strictEqual(cloud.run('PostToolUse', { ...bash, ...helper }), 'ask');
  assert.strictEqual(cloud.run('PostToolUseFailure', bash), 'work');
  assert.strictEqual(cloud.sent().at(-1), 'PostToolUse');
});

test('a helper never heard of again does not silence the session', posix, (t) => {
  const cloud = hook(t);
  cloud.run('UserPromptSubmit');
  cloud.run('PermissionRequest', { ...bash, ...helper });
  const before = cloud.sent().length;
  cloud.run('PreToolUse', bash);
  assert.strictEqual(cloud.sent().length, before);
  cloud.age(send.BEAT);
  assert.strictEqual(cloud.run('PreToolUse', bash), 'ask');
  assert.strictEqual(cloud.sent().at(-1), 'PermissionRequest', 'said again, so that the pet keeps it');
  cloud.age(60 * 60 * 1000);
  assert.strictEqual(cloud.run('PreToolUse', bash), 'work');
});

test('two helpers answered at once leave no question behind', posix, async (t) => {
  for (let round = 0; round < 8; round += 1) {
    const cloud = hook(t);
    cloud.run('UserPromptSubmit');
    for (const id of ['a', 'b']) cloud.run('PermissionRequest', { ...bash, agent_id: id });
    await Promise.all(['a', 'b'].map((id) => cloud.start('SubagentStop', { agent_id: id })));
    assert.strictEqual(cloud.hear(), 'work');
  }
});

test('a dead channel does not hold a helper\'s end past the hook\'s time', posix, (t) => {
  const cloud = hook(t);
  cloud.run('UserPromptSubmit');
  cloud.run('SubagentStart', helper);
  cloud.run('Stop');
  cloud.run('PermissionRequest', { ...bash, ...helper });
  cloud.fail(true);
  const before = cloud.sent().length;
  cloud.run('SubagentStop', helper);
  assert.strictEqual(cloud.sent().length, before + 2);
});

test('a helper\'s end without its number answers nothing', posix, (t) => {
  const cloud = hook(t);
  cloud.run('UserPromptSubmit');
  cloud.run('PermissionRequest', bash);
  assert.strictEqual(cloud.run('SubagentStop'), 'ask');
});

// A helper asks after the session has ended.
function ended(t) {
  const cloud = hook(t);
  cloud.run('UserPromptSubmit');
  cloud.run('SubagentStart', helper);
  cloud.run('Stop');
  return cloud;
}
const other = { ...bash, agent_id: 'other' };

test('after the end a helper\'s answer brings no work back, even when a send failed', posix, (t) => {
  const cloud = ended(t);
  cloud.fail(true);
  cloud.run('PermissionRequest', { ...bash, ...helper });
  cloud.fail(false);
  cloud.run('PreToolUse', { ...bash, ...helper }); // too soon after the failure to be told
  cloud.age(send.BACK_OFF);
  // Helpers still shown work on; with them gone nothing may be left working.
  cloud.run('PreToolUse', other);
  cloud.run('SubagentStop', other);
  assert.strictEqual(cloud.run('SubagentStop', helper), 'idle');
});

test('after the end a helper that leaves takes a question never cleared with it', posix, (t) => {
  const cloud = ended(t);
  cloud.run('PermissionRequest', { ...bash, ...helper });
  cloud.fail(true);
  cloud.run('PreToolUse', { ...bash, ...helper });
  cloud.fail(false);
  cloud.age(send.BACK_OFF);
  assert.strictEqual(cloud.run('SubagentStop', helper), 'idle');
});

test('after the end a lost helper\'s question leaves no work behind', posix, (t) => {
  const cloud = ended(t);
  cloud.run('PermissionRequest', { ...bash, ...helper });
  cloud.age(60 * 60 * 1000);
  // Helpers still shown work on; with them gone nothing may be left working.
  cloud.run('PreToolUse', other);
  cloud.run('SubagentStop', other);
  assert.strictEqual(cloud.run('SubagentStop', helper), 'idle');
});

test('a question asked while the end was being sent ends with the end', posix, (t) => {
  for (const answer of ['PreToolUse', 'PostToolUse']) {
    const cloud = ended(t);
    cloud.run('PermissionRequest', { ...bash, ...helper });
    cloud.restamp({ e: 'Stop', asked: false, over: undefined });
    cloud.run(answer, { ...bash, ...helper });
    assert.strictEqual(cloud.run('SubagentStop', helper), 'idle', answer);
  }
});

test('the end is sent also when the questions cannot be cleared', posix, (t) => {
  const cloud = hook(t);
  cloud.run('UserPromptSubmit');
  cloud.blockQuestions();
  assert.strictEqual(cloud.run('Stop'), 'idle');
});
