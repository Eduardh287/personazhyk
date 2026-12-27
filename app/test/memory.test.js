const test = require('node:test');
const assert = require('node:assert');
const { GRIDS } = require('../src/pet');
const { GROUPS } = require('../src/previews');
const { SCENES, NEW_MEMORY, checkMemory, createMemory, levelOf, summaryNote } = require('../src/lib/memory');

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const at = (day, h, m = 0) => new Date(2026, 5, day, h, m).getTime();
const due = (m, now, more) => m.due(now, { present: () => true, ...more })?.name ?? null;
const event = (m, name, now, extra) => m.event({ hook_event_name: name, session_id: 's', ...extra }, now);
const task = (m, now) => {
  event(m, 'UserPromptSubmit', now);
  event(m, 'Stop', now + MIN);
};

test('every memory scene is a scene the pet can draw and the menu shows', () => {
  const [, list] = GROUPS.find(([title]) => title === 'Пам\'ять');
  assert.deepStrictEqual(list.map(([scene]) => scene).sort(), Object.keys(SCENES).sort());
  for (const name of Object.keys(SCENES)) assert.ok(GRIDS[name], name);
});

test('only a finished turn that took a while is a task', () => {
  const m = createMemory();
  task(m, at(1, 10));
  event(m, 'UserPromptSubmit', at(1, 11));
  event(m, 'Stop', at(1, 11) + 2000); // a quick answer
  for (const end of ['StopFailure', 'Interrupt', 'SessionEnd']) {
    event(m, 'UserPromptSubmit', at(1, 12));
    event(m, end, at(1, 12, 5));
    event(m, 'Stop', at(1, 12, 6));
  }
  event(m, 'PreToolUse', at(1, 13), { agent_id: 'a' });
  event(m, 'Stop', at(1, 14), { agent_id: 'a' });
  assert.deepStrictEqual([m.state().xp, m.state().tasks], [1, 1]);
});

test('levels come with tasks, are celebrated once and unlock things', () => {
  assert.deepStrictEqual([0, 4, 5, 15, 105, 1000].map(levelOf), [1, 1, 2, 3, 7, 7]);
  const m = createMemory();
  for (let i = 0; i < 5; i++) task(m, at(1, 10, i * 2));
  assert.strictEqual(due(m, at(1, 11)), 'levelup');
  assert.strictEqual(m.due(at(1, 11), { present: () => true }).note, 'Рівень 2!');
  m.shown('levelup', at(1, 11));
  m.done('levelup', at(1, 11));
  assert.strictEqual(due(m, at(1, 13)), null);
  const things = m.summary(at(1, 13)).items.filter((item) => item.open).map((item) => item.id);
  assert.deepStrictEqual(things, ['bow', 'scarf']);
});

test('a test result is news for a few minutes, and not over and over', () => {
  const m = createMemory();
  event(m, 'PostToolUse', at(1, 10), { tests: 'passed' });
  assert.strictEqual(due(m, at(1, 10)), 'testpass');
  assert.strictEqual(due(m, at(1, 10, 4)), null); // stale
  m.shown('testpass', at(1, 10));
  event(m, 'PostToolUse', at(1, 10, 1), { tests: 'passed' });
  assert.strictEqual(due(m, at(1, 10, 1)), null);
  event(m, 'PostToolUseFailure', at(1, 10, 2), { tests: 'failed' });
  assert.strictEqual(due(m, at(1, 10, 2)), 'testfail');
  assert.deepStrictEqual([m.state().passed, m.state().failed], [2, 1]);
});

test('the rate limit shows until Claude answers again', () => {
  const m = createMemory();
  event(m, 'StopFailure', at(1, 10), { limit: 'rate_limit' });
  assert.strictEqual(due(m, at(1, 10, 1)), 'nobattery');
  assert.strictEqual(due(m, at(1, 11)), null);
  event(m, 'PostToolUse', at(1, 10, 2));
  assert.strictEqual(due(m, at(1, 10, 3)), null);
});

test('mood rises with care and good work, falls with failed tests and drifts back', () => {
  const m = createMemory();
  const mood = (now) => m.summary(now).mood;
  for (let i = 0; i < 12; i++) {
    m.care('feed', at(1, 10, i)); // once in five minutes counts
  }
  assert.strictEqual(m.state().mood, 64);
  m.care('play', at(1, 11));
  assert.strictEqual(mood(at(1, 11)), 'glad');
  assert.strictEqual(due(m, at(1, 11)), 'joyful');
  assert.strictEqual(mood(at(3, 11)), 'ordinary');
  for (let i = 0; i < 8; i++) event(m, 'PostToolUseFailure', at(3, 11, i), { tests: 'failed' });
  assert.strictEqual(mood(at(3, 12)), 'sad');
  assert.strictEqual(due(m, at(3, 12)), 'gloomy');
});

test('the day is summed up once, in the evening, when something was done and somebody is there', () => {
  const m = createMemory();
  assert.strictEqual(due(m, at(1, 20)), null); // nothing done
  task(m, at(1, 10));
  assert.strictEqual(due(m, at(1, 19, 59)), null);
  assert.strictEqual(due(m, at(1, 20), { present: () => false }), null);
  assert.strictEqual(m.due(at(1, 20), { present: () => true }).note, 'За день: 1 задача');
  m.shown('summary', at(1, 20));
  assert.strictEqual(due(m, at(1, 20, 10)), null); // cut short: later
  assert.strictEqual(due(m, at(1, 20, 40)), 'summary');
  m.done('summary', at(1, 20, 40));
  assert.strictEqual(due(m, at(1, 22)), null);
  assert.strictEqual(due(m, at(2, 20)), null); // a new day with nothing in it
  assert.strictEqual(summaryNote({ tasks: 12, passed: 3, failed: 1 }), 'За день: 12 задач · тести 3✓ 1✗');
  assert.strictEqual(summaryNote({ tasks: 22, passed: 0, failed: 0 }), 'За день: 22 задачі');
});

test('the weather is shown rarely, and other scenes are kept apart from it', () => {
  const m = createMemory();
  assert.strictEqual(due(m, at(1, 10), { sky: 'rainy' }), 'rainy');
  m.shown('rainy', at(1, 10));
  assert.strictEqual(due(m, at(1, 11), { sky: 'rainy' }), null);
  assert.strictEqual(due(m, at(1, 12, 1), { sky: 'rainy' }), 'rainy');
  m.shown('pies', at(1, 13));
  assert.strictEqual(due(m, at(1, 13, 5), { sky: 'sunny' }), null);
});

test('only small counters are kept, and damaged ones start anew', () => {
  const m = createMemory();
  task(m, at(1, 10));
  event(m, 'PostToolUse', at(1, 10), { tests: 'passed', session_title: 'SECRET', session_folder: 'SECRET' });
  assert.deepStrictEqual(Object.keys(m.state()).sort(), Object.keys(NEW_MEMORY).sort());
  assert.ok(!JSON.stringify(m.state()).includes('SECRET'));
  assert.deepStrictEqual(checkMemory(m.state()), m.state());
  assert.deepStrictEqual(checkMemory({ xp: 1.5, level: 99, mood: 900, day: 7 }), { ...NEW_MEMORY, level: 7, mood: 100 });
});

test('while Claude works, news that cannot be shown does not stand in the way', () => {
  const m = createMemory({ state: { ...NEW_MEMORY, xp: 5 } });
  event(m, 'StopFailure', at(1, 10), { limit: 'rate_limit' });
  assert.strictEqual(due(m, at(1, 10, 1), { working: true }), null); // neither the battery nor the level
  event(m, 'PostToolUseFailure', at(1, 10, 2), { tests: 'failed', session_id: 'other' });
  assert.strictEqual(due(m, at(1, 10, 2), { working: true }), 'testfail');
  assert.strictEqual(due(m, at(1, 10, 2)), 'nobattery');
});

test('one turn is one task, also when Claude goes on after it has stopped', () => {
  const m = createMemory();
  task(m, at(1, 10));
  event(m, 'PreToolUse', at(1, 10, 2)); // a stop hook or a subagent sent it on
  event(m, 'Stop', at(1, 10, 4));
  assert.strictEqual(m.state().tasks, 1);
});

test('the evening summary counts finished tasks per project, shortly', () => {
  const m = createMemory();
  const start = new Date(2026, 4, 4, 12).getTime();
  const turn = (id, folder, at) => {
    const event = (name, more) => ({ hook_event_name: name, session_id: id, session_folder: folder, ...more });
    m.event(event('UserPromptSubmit'), at);
    m.event(event('Stop'), at + 20000);
  };
  ['a', 'a', 'a', 'b', 'b', 'довгий-проєкт-з-назвою', 'd'].forEach((folder, i) => turn(`s${i}`, folder, start + i * 60000));
  m.event({ hook_event_name: 'UserPromptSubmit', session_id: 'p', session_folder: 'dir' }, start + 500000);
  m.event({ hook_event_name: 'Stop', session_id: 'p', session_folder: 'Дисертація', session_folder_source: 'project' }, start + 600000);
  assert.deepStrictEqual(m.state().projects, { a: 3, b: 2, 'довгий-проєкт-з-назвою': 1, d: 1, 'Дисертація': 1 });
  assert.strictEqual(summaryNote(m.state(), (id) => (id === 'a' ? 'Сад' : id)), 'За день: 8 задач · Сад 3, b 2 +3');
  assert.strictEqual(summaryNote({ tasks: 1, passed: 1, failed: 0, projects: { 'довгий-проєкт': 1 } }), 'За день: 1 задача · довгий-пр… 1 · тести 1✓ 0✗');
  assert.deepStrictEqual(checkMemory({ projects: { x: 1, y: 'a', z: -1 } }).projects, { x: 1 });
  m.event({ hook_event_name: 'UserPromptSubmit', session_id: 'n' }, start + 24 * 3600000);
  m.event({ hook_event_name: 'Stop', session_id: 'n' }, start + 24 * 3600000 + 20000);
  assert.deepStrictEqual(m.state().projects, {}); // a new day
});

test('a new level cut short is shown again later, not at once', () => {
  const m = createMemory();
  for (let i = 0; i < 5; i++) task(m, at(1, 10, i * 2));
  m.shown('levelup', at(1, 11));
  assert.notStrictEqual(due(m, at(1, 11, 1)), 'levelup');
  assert.strictEqual(due(m, at(1, 11, 31)), 'levelup');
});

test('a turn does not grow by the sleep of the computer, nor does its test result grow old', () => {
  const m = createMemory();
  const hours = 3 * 60 * 60 * 1000;
  event(m, 'UserPromptSubmit', at(1, 10));
  event(m, 'PostToolUse', at(1, 10), { tests: 'passed' });
  m.slept(hours);
  assert.strictEqual(due(m, at(1, 10) + hours + 1000), 'testpass');
  event(m, 'Stop', at(1, 10) + hours + 1000);
  assert.strictEqual(m.state().tasks, 0);
});
