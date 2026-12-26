const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { TAIL, PROJECT_HEAD, describe, claudeProject, titleFromTranscript } = require('../hook/hook');
const { createTracker, OPEN_TTL } = require('../src/lib/states');
const { SHOWN, shortLabel, createRoster } = require('../src/lib/roster');
const { REMEMBERED, remember, addProject, removeProject, editProject, paint } = require('../src/lib/projects');
const { CLEAR, ENTRY_GAP, stepManager, stepManagers, wrapName, spreadLabels } = require('../src/lib/manager');
const { SYMBOLS, symbolCells } = require('../src/lib/symbols');
const { rowLayout } = require('../src/lib/helpers');
const { feastMirrored } = require('../src/lib/holidays');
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
  const event = describe({ hook_event_name: 'Stop', session_id: 's', transcript_path: file, cwd: path.resolve('/work/my-app'), prompt: 'SECRET' }, {});
  assert.deepStrictEqual(event, { hook_event_name: 'Stop', session_id: 's', session_title: 'Renamed now', session_folder: 'my-app' });
  assert.strictEqual(describe({ session_title: 'From input', transcript_path: file }).session_title, 'From input');
  // nothing of a hook input's other fields, and failures are silent
  for (const bad of [undefined, 5, path.join(dir, 'none.jsonl'), dir, path.join(dir, 'x.txt')]) assert.strictEqual(titleFromTranscript(bad), undefined);
  assert.deepStrictEqual(describe({ title: 'a notification title', message: 'SECRET' }, {}), {});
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

const where = (name) => `Intro\n\n## Where you are\n\nProject: "${name}" (id: \`chan_0abc\`)\nVisibility: private`;
const snapshot = (name) => ({ type: 'attachment', attachment: { type: 'prompt_snapshot', systemPrompt: ['first', where(name)] } });

test('a thread of a claude.ai project is told by the project, not by the folder', () => {
  const file = transcript('project', [{ type: 'user', message: 'x'.repeat(400 * 1024) }, snapshot('My "best" pet')]);
  assert.strictEqual(claudeProject(file), 'My "best" pet');
  const event = describe({ hook_event_name: 'Stop', session_id: 's', transcript_path: file, cwd: 'C:\\work\\Books' }, {});
  assert.deepStrictEqual(event, { hook_event_name: 'Stop', session_id: 's', session_folder: 'My "best" pet', session_folder_source: 'project' });
  assert.strictEqual(describe({ hook_event_name: 'SessionEnd', transcript_path: file }, {}).session_folder, undefined);
});

test('the words of a project line elsewhere in a conversation name no project', () => {
  const file = transcript('quoted', [
    { type: 'user', message: where('Quoted') },
    { type: 'user', attachment: { type: 'prompt_snapshot', systemPrompt: [where('Wrong record')] } },
    { type: 'attachment', attachment: { type: 'file', systemPrompt: [where('Wrong attachment')] } },
    { type: 'attachment', attachment: { type: 'prompt_snapshot', systemPrompt: ['Project: "No heading" (id: `chan_0abc`)'] } },
    '{"type":"attachment","attachment":{"type":"prompt_snapshot","systemPrompt":["Project: \\"cut',
  ]);
  assert.strictEqual(claudeProject(file), undefined);
  assert.strictEqual(claudeProject(transcript('late', [{ type: 'user', message: 'x'.repeat(PROJECT_HEAD) }, snapshot('Too late')])), undefined);
  for (const bad of [undefined, 5, path.join(dir, 'none.jsonl'), dir]) assert.strictEqual(claudeProject(bad), undefined);
});

test("the project's name takes the place of the folder, and the session is numbered in it", () => {
  const tracker = createTracker();
  const roster = createRoster();
  const event = (session_id, now, extra) => tracker.apply({ session_id, hook_event_name: 'PreToolUse', ...extra }, now);
  const look = (now) => roster.update(tracker.active(now), [], 'purple', [], tracker.alive(now));
  event('a', 1, { session_folder: 'Books' });
  event('b', 2, { session_folder: 'Books' });
  look(2);
  event('b', 3, { session_folder: 'Garden', session_folder_source: 'project' });
  event('b', 4, { session_folder: 'Books' }); // a folder never replaces a project
  const crew = look(4);
  assert.deepStrictEqual(crew.managers.map((m) => m.name), ['Books', 'Garden']);
  assert.deepStrictEqual([crew.label, crew.desks[0].label], ['гілка 1', 'гілка 1']);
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

const session = (id, extra) => ({ id, state: 'work', since: 0, title: `name-${id}`, folder: `p-${id}`, helpers: [], ...extra });
test('one session keeps the pet as it was; more get bugs, colours and names of their own', () => {
  const roster = createRoster();
  let view = roster.update([session('a')], [], 'purple');
  assert.deepStrictEqual([view.state, view.label, view.desks], ['work', 'name-a', []]);
  assert.deepStrictEqual(view.managers.map((m) => [m.key, m.name, m.color, m.symbol]), [['p-a', 'p-a', 'purple', 'star']]);
  assert.deepStrictEqual(view.own, { id: 'a', project: 'p-a', asking: false });
  view = roster.update([session('a'), session('b', { state: 'ask' }), session('c', { helpers: ['h'] })], ['h'], 'purple');
  assert.deepStrictEqual([view.state, view.label], ['work', 'name-a']);
  assert.deepStrictEqual(view.managers.map((m) => m.key), ['p-a', 'p-b', 'p-c']);
  assert.deepStrictEqual(view.managers.map((m) => m.color), [view.color, view.desks[0].color, view.desks[1].color]);
  assert.deepStrictEqual(view.desks.map((d) => [d.id, d.asking]), [['b', true], ['c', false]]);
  const colors = view.desks.map((d) => d.color);
  assert.strictEqual(new Set([view.color, ...colors]).size, 3);
  const { projects } = view;
  assert.deepStrictEqual(view.helpers, [{ id: 'h', project: 'p-c', color: colors[1] }]);
  // the pet's session ends: it takes over the next; the others keep their colours
  view = roster.update([session('b'), session('c')], [], 'purple', projects);
  assert.deepStrictEqual([view.label, view.desks.map((d) => [d.id, d.color])], ['name-b', [['c', colors[1]]]]);
  assert.strictEqual(view.projects, projects); // nothing new to save
  // one project alone has the owner's colour; with company it gets its own back, also after a restart
  assert.strictEqual(roster.update([session('c')], [], 'purple', projects).color, 'purple');
  view = createRoster().update([session('c'), session('b')], [], 'purple', JSON.parse(JSON.stringify(projects)));
  assert.deepStrictEqual([view.color, view.desks[0].color], [colors[1], colors[0]]);
});

test('at most five bugs and a count; a waiting session is always among them', () => {
  const roster = createRoster();
  const many = 'abcdefgh'.split('').map((id) => session(id));
  let view = roster.update(many, [], 'teal');
  assert.strictEqual(view.desks.length, SHOWN - 1);
  assert.strictEqual(view.extra, many.length - SHOWN);
  assert.ok(view.desks.every((d) => d.color !== view.color && PALETTES[d.color]));
  many[7] = session('h', { state: 'ask' });
  view = roster.update(many, [], 'teal');
  assert.ok(view.desks.some((d) => d.id === 'h' && d.asking));
});

test('a label is the title, else the number of the session in its project', () => {
  assert.strictEqual(shortLabel(undefined), 'Claude');
  assert.strictEqual(shortLabel('A very long session name'), 'A very long\u2026');
  const roster = createRoster();
  const bare = (id, folder = 'app') => session(id, { title: undefined, folder });
  const open = new Set(['a', 'b', 'c', 'd']);
  const labels = (list) => {
    const view = roster.update(list, [], 'purple', [], open);
    return [view.label, ...view.desks.map((d) => d.label)];
  };
  assert.deepStrictEqual(labels([bare('a')]), [null]); // alone and untitled: the pet's own name
  assert.deepStrictEqual(labels([bare('a'), bare('b'), bare('c', 'App')]), ['гілка 1', 'гілка 2', 'гілка 3']);
  assert.deepStrictEqual(labels([bare('b'), bare('c')]), ['гілка 2', 'гілка 3']); // a is idle, still open
  assert.deepStrictEqual(labels([bare('b'), bare('c'), bare('a')]), ['гілка 2', 'гілка 3', 'гілка 1']);
  open.delete('a'); // closed: its number is free
  assert.deepStrictEqual(labels([bare('b'), bare('d')]), ['гілка 2', 'гілка 1']);
  // the project's own name as a title says nothing; another project counts from one
  assert.deepStrictEqual(labels([session('b', { title: 'app', folder: 'app' }), bare('e', 'other')]), ['гілка 2', 'гілка 1']);
  // without a folder, as before
  assert.deepStrictEqual(labels([session('x', { folder: undefined })]), [null]);
  assert.deepStrictEqual(labels([bare('x', null), session('y', { folder: undefined })]), ['Claude', 'name-y']);
});

test('a project has one manager while it has a bug; hidden and folderless sessions have none', () => {
  const roster = createRoster();
  const many = 'abcdefg'.split('').map((id) => session(id));
  let view = roster.update(many, [], 'teal');
  assert.deepStrictEqual(view.managers.map((m) => m.key), ['p-a', 'p-b', 'p-c', 'p-d', 'p-e']);
  many[6] = session('g', { helpers: ['h'] }); // counted in the badge, but its helper is shown
  view = roster.update(many, ['h'], 'teal', view.projects);
  assert.ok(view.managers.some((m) => m.key === 'p-g'));
  view = createRoster().update([session('a', { folder: undefined, helpers: ['h'] })], ['h'], 'teal');
  assert.deepStrictEqual([view.managers, view.own], [[], null]);
});

test('the tracker knows which sessions are still open', () => {
  const tracker = createTracker();
  const event = (session_id, hook_event_name, now) => tracker.apply({ session_id, hook_event_name }, now);
  event('a', 'UserPromptSubmit', 1);
  event('b', 'UserPromptSubmit', 2);
  event('a', 'Stop', 3);
  assert.deepStrictEqual([tracker.active(4).map((s) => s.id), [...tracker.alive(4)]], [['b'], ['a', 'b']]);
  event('a', 'SessionEnd', 5);
  assert.deepStrictEqual([...tracker.alive(6)], ['b']);
  assert.deepStrictEqual([...tracker.alive(OPEN_TTL + 10)], []);
});

test('the owner picks a symbol from our own set', () => {
  assert.strictEqual(Object.keys(SYMBOLS).length, 8);
  for (const [id, { title, rows }] of Object.entries(SYMBOLS)) {
    assert.ok(title && rows.length === 7 && rows.every((row) => /^[.#]{7}$/.test(row)), id);
  }
  assert.deepStrictEqual(symbolCells('nonsense'), symbolCells('star'));
  let list = editProject(remember([], ['one']), { id: 'one', symbol: 'heart' });
  list = editProject(list, { id: 'one', name: 'Квітникарство та городництво' });
  assert.deepStrictEqual([list[0].symbol, list[0].name], ['heart', 'Квітникарство та городництво']);
  assert.strictEqual(editProject(list, { id: 'one', name: 'x'.repeat(40) })[0].name, 'x'.repeat(30));
  const [manager] = createRoster().update([session('a', { folder: 'One' })], [], 'pink', list).managers;
  assert.deepStrictEqual([manager.name, manager.symbol], [list[0].name, 'heart']);
  for (const symbol of ['none', 'constructor', 5]) assert.throws(() => editProject(list, { id: 'one', symbol }));
});

test('a name takes two lines at most', () => {
  const wrap = (name) => wrapName(name, (text) => [...text].length, 13, 14);
  assert.deepStrictEqual(wrap('app'), ['app']);
  assert.deepStrictEqual(wrap('Квітникарство та городництво'), ['Квітникарство', 'та городництво']);
  assert.deepStrictEqual(wrap('a'.repeat(40)), ['a'.repeat(13), `${'a'.repeat(13)}\u2026`]);
  assert.deepStrictEqual(wrap('one two three four five six seven'), ['one two three', 'four five six\u2026']);
  assert.deepStrictEqual(wrap('ab cdefghijklmnopqrstuvw'), ['ab cdefghijkl', 'mnopqrstuvw']); // only so it all fits
});

test('a full list of projects never forgets a busy one', () => {
  const full = Array.from({ length: REMEMBERED }, (_, i) => ({ id: `p${i}`, name: 'mine', color: 'red', picked: true, symbol: 'moon' }));
  const list = remember(full, ['new']); // every old one was touched by the owner: the oldest goes
  assert.deepStrictEqual([list.length, list[0].id, list.at(-1).id], [REMEMBERED, 'p1', 'new']);
  const ids = Array.from({ length: REMEMBERED + 2 }, (_, i) => `b${i}`);
  assert.deepStrictEqual(remember(full, ids).map((p) => p.id), ids); // more busy ones than fit: all kept
  const view = createRoster().update(ids.map((id) => session(id, { folder: id })), [], 'pink', full);
  assert.deepStrictEqual(view.managers.map((m) => [m.name, m.symbol]), ids.slice(0, SHOWN).map((id) => [id, 'star']));
});

test('a project added by hand is the one that reports itself later, whatever the case', () => {
  const { list, note } = addProject([], '  Garden\n ');
  assert.match(note, /додано/);
  assert.deepStrictEqual(list, [{ id: 'Garden', name: '', color: list[0].color, picked: false, symbol: 'star', added: true }]);
  assert.strictEqual(remember(list, ['GARDEN']), list);
  const again = addProject(list, 'garden');
  assert.ok(again.list === list && /уже є/.test(again.note));
  for (const bad of ['', ' \n ', null, 5, {}]) assert.throws(() => addProject(list, bad), /назву/);
  // cut at 60 characters, not UTF-16 units, and no space left at the end: as the hook does
  for (const long of ['x'.repeat(80), `${'x'.repeat(59)} tail`, '\u{1F33F}'.repeat(80)]) {
    const sent = describe({ cwd: path.join(dir, long) }, {}).session_folder;
    assert.strictEqual(addProject([], long).list[0].id, sent);
    assert.strictEqual(addProject([], sent).list[0].id, sent);
    assert.ok([...sent].length <= 60 && sent === sent.trim());
  }
  assert.strictEqual(editProject(list, { id: 'garden', color: 'red' })[0].added, true);
  assert.deepStrictEqual(createRoster().update([], [], 'pink', list).managers, []);
});

test('a project is removed by its id and comes back when Claude works there', () => {
  const list = remember(addProject([], 'Garden').list, ['Books']);
  const left = removeProject(list, 'garden');
  assert.deepStrictEqual(left.map((p) => p.id), ['Books']);
  assert.deepStrictEqual(remember(left, ['Garden']).map((p) => p.id), ['Books', 'Garden']);
  for (const bad of ['none', null, 5]) assert.throws(() => removeProject(list, bad));
});

test('a project added by hand is never pushed out, and a full list says so', () => {
  let { list } = addProject([], 'Garden');
  for (let i = 0; i < REMEMBERED + 5; i += 1) list = remember(list, [`p${i}`]);
  assert.deepStrictEqual([list.length, list[0].id], [REMEMBERED, 'Garden']);
  list = addProject(list, 'Books').list; // an automatic one makes room
  assert.deepStrictEqual([list.length, list.at(-1).id], [REMEMBERED, 'Books']);
  let full = [];
  for (let i = 0; i < REMEMBERED; i += 1) full = addProject(full, `a${i}`).list;
  assert.throws(() => addProject(full, 'more'), /повний/);
  const busy = remember(full, ['work']); // a busy one still gets in, and pushes nothing out
  assert.deepStrictEqual(busy.map((p) => p.id), [...full.map((p) => p.id), 'work']);
  const half = remember(full.slice(1), ['work']);
  assert.throws(() => addProject(half, 'more', ['work']), /повний/);
  // no error names a project: errors go to the log
  assert.throws(() => addProject(busy, 'work'), (err) => /повний/.test(err.message) && !err.message.includes('work'));
  assert.throws(() => removeProject(busy, 'Garden'), (err) => !err.message.includes('Garden'));
});

test('a project seen already and then added by hand is kept from then on', () => {
  const seen = editProject(remember([], ['Garden']), { id: 'Garden', name: 'mine' });
  const { list, note } = addProject(seen, 'garden');
  assert.deepStrictEqual(list, [{ ...seen[0], added: true }]);
  assert.match(note, /уже був у списку/);
});

test('labels move apart and stay inside their room', () => {
  const at = (...centres) => centres.map((centre) => ({ centre, width: 90 }));
  assert.deepStrictEqual(spreadLabels(at(100, 180), 0, 500), [100, 192]);
  assert.deepStrictEqual(spreadLabels(at(480, 10), 0, 500), [455, 45]);
  assert.deepStrictEqual(spreadLabels(at(440, 450), 0, 500), [363, 455]);
});

test('managers keep to their own desks and never stop on top of each other', () => {
  const desk = (key, project, x) => ({ key, project, x, ready: true });
  const desks = [desk('a', 'one', 100), desk('b', 'two', 180), desk('c', 'two', 260), desk('d', 'one', 340)];
  const team = (key) => ({ key, color: 'teal', name: key, symbol: 'star' });
  let managers = new Map();
  let now = 0;
  let seed = 1;
  const rng = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const visited = { one: new Set(), two: new Set() };
  const run = (ms, teams) => {
    for (const end = now + ms; now < end; now += 50) {
      managers = stepManagers(managers, { now, teams, desks, from: 900, rng });
      for (const [key, m] of managers) if (m.action) visited[key].add(m.key);
      const [first, second] = [...managers.values()];
      if (first?.action && second?.action) assert.ok(Math.abs(first.x - second.x) >= CLEAR, `${first.x} ${second.x}`);
    }
  };
  run(50, [team('one'), team('two')]);
  assert.deepStrictEqual([...managers.keys()], ['one']); // the second waits for the first to get going
  run(ENTRY_GAP / 0.12 + 200, [team('one'), team('two')]);
  assert.strictEqual(managers.size, 2);
  run(90000, [team('one'), team('two')]);
  assert.deepStrictEqual([[...visited.one].sort(), [...visited.two].sort()], [['a', 'd'], ['b', 'c']]);
  run(10000, [team('two')]); // the first project is done
  assert.deepStrictEqual([...managers.keys()], ['two']);
  run(10000, []);
  assert.strictEqual(managers.size, 0);
});

test('a manager turns to the desk on its left', () => {
  const desks = [{ key: 'a', x: 100, ready: true, flip: true }];
  let m = null;
  for (let now = 0; now <= 2400; now += 50) m = stepManager(m, { now, present: true, desks, from: 300 });
  assert.deepStrictEqual([m.action, m.flip], ['paper', true]);
});

test('the manager of the pet\'s project has a place beside the pet, on the screen', () => {
  const area = { x: 0, y: 0, width: 1920, height: 1040 };
  for (const x of [0, 30, 600, 1300, 1830, 1866]) {
    const pet = { x, y: 944, width: 54, height: 51 };
    const { bounds, desks, deskWidth, petSpot, petFlip } = rowLayout(pet, area, 36, { desks: 2, boss: true });
    const middle = bounds.x + petSpot + 36;
    assert.ok(middle - 27 >= 0 && middle + 27 <= 1920, `on screen at ${x}`);
    assert.strictEqual(Math.abs(middle - (x + 27)), 76, `beside the pet at ${x}`);
    assert.strictEqual(petFlip, middle > x + 27);
    const room = petFlip ? 1920 - (x + 27) : x + 27; // on its side of the pet, for its whole name
    assert.ok(room >= 36 + 116, `name at ${x}`);
    const far = x + 27 + (petFlip ? 1 : -1) * (36 + 116); // the far end of that name
    assert.ok(far >= bounds.x && far <= bounds.x + bounds.width, `window at ${x}`);
    for (const left of desks) assert.ok(Math.abs(left - 36 - petSpot) >= deskWidth / 2, `desk at ${x}`);
  }
});

test('in a feast at work the manager stands by the pet, which is right of the middle', () => {
  const area = { x: 0, y: 0, width: 1920, height: 1040 };
  for (const x of [0, 600, 1300]) {
    const feast = { x, y: 968, width: 210, height: 72 };
    const { bounds, petSpot, petFlip } = rowLayout(feast, area, 105, { desks: 2, boss: true, right: 69 });
    const pet = x + 105 + 69;
    assert.strictEqual(bounds.x + petSpot + 36 - pet, 76, `at ${x}`);
    assert.strictEqual(petFlip, true);
  }
});

test('the manager stands by the working pet, not by the feast, on either side of the screen', () => {
  const area = { x: 0, y: 0, width: 1920, height: 1040 };
  for (const x of [0, 300, 700, 900, 1300, 1710]) {
    const feast = { x, y: 968, width: 210, height: 72 };
    const side = feastMirrored(feast, area) ? -1 : 1;
    for (const desks of [0, 2]) {
      const { bounds, petSpot, desks: seats, seats: helpers } = rowLayout(feast, area, 105, { desks, boss: true, right: 69 * side });
      // No desk and no helper on the family's side of the table.
      for (const left of [...seats, ...helpers]) assert.ok((bounds.x + left + 24 - (x + 105)) * side > 105, `seat at ${x}`);
      const manager = bounds.x + petSpot + 36 - (x + 105); // its middle, from the middle of the scene
      assert.strictEqual(manager, 145 * side, `at ${x}, ${desks} desks`); // past the pet at 69, away from the table
    }
  }
});

test('sessions of one project share its colour and sit together', () => {
  const roster = createRoster();
  const at = (id, folder, extra) => session(id, { folder, ...extra });
  let view = roster.update([at('a', 'one', { helpers: ['h'] }), at('b', 'one')], ['h'], 'pink');
  assert.deepStrictEqual([view.color, view.desks[0].color, view.helpers[0].color], ['pink', 'pink', 'pink']);
  view = roster.update([at('a', 'one', { helpers: ['h'] }), at('b', 'two'), at('c', 'one'), at('d', 'Two')], ['h'], 'pink', view.projects);
  assert.deepStrictEqual(view.desks.map((d) => d.id), ['c', 'b', 'd']); // the pet's project is next to the pet
  const [c, b, d] = view.desks.map((desk) => desk.color);
  assert.deepStrictEqual([c, d, view.helpers[0].color], [view.color, b, view.color]);
  assert.notStrictEqual(b, c);
  assert.deepStrictEqual(view.projects.map((p) => p.id), ['one', 'two']);
});

test('the owner renames a project and picks its colour', () => {
  let list = remember([], ['one', 'two']);
  list = editProject(list, { id: 'one', name: '  Город\n ' });
  list = editProject(list, { id: 'two', color: 'red' });
  assert.deepStrictEqual(list.map((p) => [p.name, p.color, p.picked]), [['Город', 'teal', false], ['', 'red', true]]);
  assert.strictEqual(paint(list, ['two'], 'pink').get('two'), 'red'); // also when it is the only one
  list = editProject(list, { id: 'one', color: 'red' });
  assert.deepStrictEqual([...paint(list, ['one', 'two'], 'pink').values()], ['red', 'red']); // the owner's word
  assert.strictEqual(editProject(list, { id: 'two', color: '' })[1].picked, false);
  const view = createRoster().update([session('a', { folder: 'one' }), session('b', { folder: 'two' })], [], 'pink', list);
  assert.deepStrictEqual([view.label, view.managers.map((m) => m.name)], ['name-a', ['Город', 'two']]);
  for (const bad of [null, { id: 'none', name: 'x' }, { id: 'one', color: 'black' }, { id: 'one' }]) assert.throws(() => editProject(list, bad));
});

test('a picked colour moves only the project that had it, for good', () => {
  const ids = ['one', 'two', 'three'];
  const list = editProject(remember([], ids), { id: 'three', color: 'teal' });
  assert.deepStrictEqual(list.map((p) => p.color), ['green', 'orange', 'teal']);
  const all = paint(list, ids, 'purple');
  for (const id of ['one', 'two']) assert.strictEqual(paint(list, ['one', 'two'], 'purple').get(id), all.get(id));
});

test('a stand-in colour does not push a third project off its own', () => {
  const of = (id, color) => ({ id, name: '', color, picked: false });
  const colors = paint([of('a', 'teal'), of('b', 'teal'), of('c', 'orange')], ['a', 'b', 'c'], 'purple');
  assert.deepStrictEqual([...colors.values()], ['teal', 'green', 'orange']);
});

test('many projects: distinct colours while they can be, and the list stays short', () => {
  const ids = Array.from({ length: REMEMBERED + 5 }, (_, i) => `p${i}`);
  let list = editProject(remember([], ['keep']), { id: 'keep', name: 'mine' });
  for (const id of ids) list = remember(list, [id]);
  assert.strictEqual(list.length, REMEMBERED);
  assert.ok(list.some((p) => p.id === 'keep') && list.some((p) => p.id === ids.at(-1)));
  const busy = list.slice(0, 8).map((p) => p.id);
  assert.strictEqual(new Set(paint(list, busy, 'purple').values()).size, 8);
});

test('the project is the repository, else the folder; a worktree belongs to its repository', () => {
  const root = path.join(dir, 'repo');
  const deep = path.join(root, 'src', 'deep');
  fs.mkdirSync(path.join(root, '.git', 'worktrees', 'w'), { recursive: true });
  fs.mkdirSync(deep, { recursive: true });
  const tree = path.join(dir, 'elsewhere', 'brave-name');
  fs.mkdirSync(tree, { recursive: true });
  fs.writeFileSync(path.join(tree, '.git'), `gitdir: ${path.join(root, '.git', 'worktrees', 'w').replace(/\\/g, '/')}\n`);
  const plain = path.join(dir, 'plain');
  fs.mkdirSync(plain);
  const project = (cwd, env = {}) => describe({ cwd }, env).session_folder;
  assert.deepStrictEqual([project(root), project(deep), project(tree), project(plain)], ['repo', 'repo', 'repo', 'plain']);
  assert.strictEqual(project(plain, { CLAUDE_PROJECT_DIR: deep }), 'repo'); // where the session started
  assert.strictEqual(describe({ hook_event_name: 'SessionEnd', cwd: root }, {}).session_folder, undefined);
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

test('a manager has its project\'s colour, a blue jacket and a red tie, inside its window', () => {
  const colours = petRects({ scene: 'manager', color: 'teal' }).map((r) => r[4]);
  for (const c of [PALETTES.teal.body, PALETTES.teal.dark, '#23315E', '#D62B2B']) assert.ok(colours.includes(c), c);
  assert.ok(!colours.includes('#7F77DD'));
  const grey = petRects({ scene: 'manager', grey: true, color: 'teal' }).map((r) => r[4]);
  assert.ok(grey.includes('#A3A19B') && grey.includes('#23315E') && !grey.includes(PALETTES.teal.body));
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
