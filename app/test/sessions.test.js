const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { TAIL, describe, titleFromTranscript } = require('../hook/hook');
const { createTracker } = require('../src/lib/states');
const { SHOWN, shortLabel, createRoster } = require('../src/lib/roster');
const { stepManager } = require('../src/lib/manager');
const { PALETTES, GRIDS, petRects } = require('../src/pet');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pet-sessions-'));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
const transcript = (name, records) => {
  const file = path.join(dir, `${name}.jsonl`);
  fs.writeFileSync(file, records.map((r) => (typeof r === 'string' ? r : JSON.stringify(r))).join('\n'));
  return file;
};

test('the title comes from the input, else from the title records of the transcript', () => {
  const file = transcript('a', [
    { type: 'ai-title', aiTitle: 'Made up title' },
    { type: 'custom-title', customTitle: 'First name' },
    { type: 'user', message: 'SECRET "custom-title" words' },
    { type: 'assistant', content: [{ type: 'custom-title', customTitle: 'nested' }] },
    { type: 'custom-title', customTitle: 'Renamed\u0007 now' },
    '{"type":"custom-title","customTi',
  ]);
  assert.deepStrictEqual(titleFromTranscript(file), { title: 'Renamed now' });
  const made = transcript('b', [{ type: 'ai-title', aiTitle: 'Made up title' }]);
  assert.deepStrictEqual(titleFromTranscript(made), { title: 'Made up title', source: 'ai' });
  assert.strictEqual(describe({ transcript_path: made }).session_title_source, 'ai');
  const event = describe({ hook_event_name: 'Stop', session_id: 's', transcript_path: file, cwd: 'C:\\work\\my-app', prompt: 'SECRET' });
  assert.deepStrictEqual(event, { hook_event_name: 'Stop', session_id: 's', session_title: 'Renamed now', session_folder: 'my-app' });
  assert.strictEqual(describe({ session_title: 'From input', transcript_path: file }).session_title, 'From input');
  // nothing of a hook input's other fields, and failures are silent
  for (const bad of [undefined, 5, path.join(dir, 'none.jsonl'), dir, path.join(dir, 'x.txt')]) assert.strictEqual(titleFromTranscript(bad), undefined);
  assert.deepStrictEqual(describe({ title: 'a notification title', message: 'SECRET' }), {});
});

test('a huge transcript is read only at its ends', () => {
  const filler = Array.from({ length: 3 * TAIL / 1000 }, () => ({ type: 'user', message: 'x'.repeat(1000) }));
  const title = (t) => ({ type: 'custom-title', customTitle: t });
  assert.deepStrictEqual(titleFromTranscript(transcript('end', [title('old'), ...filler, title('new')])), { title: 'new' });
  assert.deepStrictEqual(titleFromTranscript(transcript('start', [title('at the start'), ...filler])), { title: 'at the start' });
  const later = { type: 'ai-title', aiTitle: 'Made up' };
  assert.deepStrictEqual(titleFromTranscript(transcript('both', [title('mine'), ...filler, later])), { title: 'mine' });
  assert.strictEqual(titleFromTranscript(transcript('middle', [...filler.slice(0, 100), title('lost'), ...filler])), undefined);
});

test('the tracker lists busy sessions with their names and helpers', () => {
  const tracker = createTracker();
  const event = (session_id, hook_event_name, now, extra) => tracker.apply({ session_id, hook_event_name, ...extra }, now);
  event('a', 'UserPromptSubmit', 1, { session_title: 'Alpha', session_folder: 'one' });
  event('b', 'PermissionRequest', 2, { session_folder: 'two' });
  event('a', 'SubagentStart', 3, { agent_id: 'h' });
  event('a', 'PostToolUse', 4, { session_folder: 'moved' }); // no title: kept
  assert.deepStrictEqual(tracker.active(5), [
    { id: 'a', state: 'work', since: 1, title: 'Alpha', folder: 'one', helpers: ['h'] },
    { id: 'b', state: 'ask', since: 2, title: undefined, folder: 'two', helpers: [] },
  ]);
  event('b', 'Stop', 6);
  assert.deepStrictEqual(tracker.active(7).map((s) => s.id), ['a']);
});

const session = (id, extra) => ({ id, state: 'work', since: 0, title: `name-${id}`, helpers: [], ...extra });

test('one session keeps the pet as it was; more get bugs, colours and names of their own', () => {
  const roster = createRoster();
  let view = roster.update([session('a')], [], 'purple');
  assert.deepStrictEqual([view.state, view.label, view.desks, view.manager], ['work', null, [], false]);
  view = roster.update([session('a'), session('b', { state: 'ask' }), session('c', { helpers: ['h'] })], ['h'], 'purple');
  assert.deepStrictEqual([view.state, view.label, view.manager], ['work', 'name-a', true]);
  assert.deepStrictEqual(view.desks.map((d) => [d.id, d.asking]), [['b', true], ['c', false]]);
  const colors = view.desks.map((d) => d.color);
  assert.strictEqual(new Set([...colors, 'purple']).size, 3);
  assert.deepStrictEqual(view.helpers, [{ id: 'h', color: colors[1] }]);
  // the pet's session ends: it takes over the next; the others keep their colours
  view = roster.update([session('b'), session('c')], [], 'purple');
  assert.deepStrictEqual([view.label, view.desks.map((d) => [d.id, d.color])], ['name-b', [['c', colors[1]]]]);
  // a session that pauses comes back in its colour
  roster.update([session('b')], [], 'purple');
  assert.strictEqual(roster.update([session('b'), session('c')], [], 'purple').desks[0].color, colors[1]);
});

test('at most five bugs and a count; a waiting session is always among them', () => {
  const roster = createRoster();
  const many = 'abcdefgh'.split('').map((id) => session(id));
  let view = roster.update(many, [], 'teal');
  assert.strictEqual(view.desks.length, SHOWN - 1);
  assert.strictEqual(view.extra, many.length - SHOWN);
  assert.ok(view.desks.every((d) => d.color !== 'teal' && PALETTES[d.color]));
  many[7] = session('h', { state: 'ask' });
  view = roster.update(many, [], 'teal');
  assert.ok(view.desks.some((d) => d.id === 'h' && d.asking));
});

test('labels fall back to the folder and are cut short', () => {
  assert.strictEqual(shortLabel({ folder: 'app' }), 'app');
  assert.strictEqual(shortLabel({}), 'Claude');
  assert.strictEqual(shortLabel({ title: 'A very long session name' }), 'A very long\u2026');
});

test('the manager comes, gives each newcomer a paper, sometimes scolds, and leaves', () => {
  let m = null;
  let now = 0;
  const desks = [{ key: 'a', x: 100, ready: true }, { key: 'b', x: 200, ready: true }];
  const seen = new Set();
  const given = [];
  const run = (ms, present, rng) => {
    for (const end = now + ms; now < end; now += 50) {
      m = stepManager(m, { now, present, desks, from: 400, rng });
      if (!m) continue;
      if (m.action) seen.add(m.action);
      if (m.action === 'paper' && given.at(-1) !== m.key) given.push(m.key);
    }
  };
  assert.strictEqual(stepManager(null, { now: 0, present: false, desks, from: 400 }), null);
  run(10000, true, () => 0.9);
  assert.deepStrictEqual(given, ['a', 'b']);
  assert.ok(!seen.has('scold'));
  run(20000, true, () => 0.1);
  assert.ok(seen.has('scold'));
  assert.deepStrictEqual(given, ['a', 'b']); // one paper each
  desks.push({ key: 'c', x: 300, ready: true });
  run(6000, true, () => 0.9);
  assert.deepStrictEqual(given, ['a', 'b', 'c']);
  run(8000, false, () => 0.9);
  assert.strictEqual(m, null);
});

test('the manager is grey in a blue jacket and a red tie, inside its window', () => {
  const colours = petRects({ scene: 'manager' }).map((r) => r[4]);
  for (const c of ['#A3A19B', '#23315E', '#D62B2B']) assert.ok(colours.includes(c), c);
  assert.ok(!colours.includes('#7F77DD'));
  const grid = GRIDS.manager;
  for (const frame of [{ moving: true, t: 0.5, paper: true }, { paper: true, given: 1 }, { scold: true, t: 1 }]) {
    for (const [x, y, w, h] of petRects({ scene: 'manager', ...frame })) {
      assert.ok(x >= grid.x && x + w <= grid.x + grid.w && y >= grid.y && y + h <= grid.y + grid.h, `${x} ${y}`);
    }
  }
});

test('a made-up title never replaces the user\'s own', () => {
  const tracker = createTracker();
  const event = (now, title, source) => tracker.apply({ session_id: 'a', hook_event_name: 'PreToolUse', session_title: title, session_title_source: source }, now);
  const label = () => tracker.active(10)[0].title;
  event(1, 'Made up', 'ai');
  assert.strictEqual(label(), 'Made up');
  event(2, 'Mine');
  event(3, 'Made up again', 'ai');
  assert.strictEqual(label(), 'Mine');
  event(4, 'Renamed');
  assert.strictEqual(label(), 'Renamed');
});
