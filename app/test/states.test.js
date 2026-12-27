const test = require('node:test');
const assert = require('node:assert');
const { createTracker, CLOUD_MOST, WORK_TTL, ASK_TTL } = require('../src/lib/states');

function run(...events) {
  const tracker = createTracker();
  events.forEach(([hook_event_name, extra], i) => tracker.apply({ hook_event_name, session_id: 'a', ...extra }, i));
  return tracker;
}
const state = (...events) => run(...events).state(events.length);

test('work starts with a prompt or a tool and ends with Stop or SessionEnd', () => {
  assert.strictEqual(state(), 'idle');
  for (const name of ['UserPromptSubmit', 'PreToolUse', 'PostToolUse']) assert.strictEqual(state([name]), 'work', name);
  assert.strictEqual(state(['UserPromptSubmit'], ['Stop']), 'idle');
  assert.strictEqual(state(['PreToolUse'], ['SessionEnd']), 'idle');
  assert.strictEqual(state(['SessionStart']), 'idle');
});

test('every way of asking, cleared by the next event of the session', () => {
  const asks = [
    ['PermissionRequest'],
    ['PreToolUse', { tool_name: 'AskUserQuestion' }],
    ['Notification', { notification_type: 'permission_prompt' }],
    ['Notification', { notification_type: 'elicitation_dialog' }],
  ];
  for (const ask of asks) {
    assert.strictEqual(state(ask), 'ask', JSON.stringify(ask));
    assert.strictEqual(state(ask, ['PostToolUse']), 'work');
    assert.strictEqual(state(ask, ['Stop']), 'idle');
    assert.strictEqual(state(ask, ['SessionEnd']), 'idle');
  }
});

test('an idle reminder neither asks nor answers a question', () => {
  const idle = ['Notification', { notification_type: 'idle_prompt' }];
  assert.strictEqual(state(idle), 'idle');
  assert.strictEqual(state(['PermissionRequest'], idle), 'ask');
});

test('sessions are combined: ask beats work beats idle', () => {
  const b = { session_id: 'b' };
  assert.strictEqual(state(['PermissionRequest'], ['PreToolUse', b]), 'ask');
  assert.strictEqual(state(['PreToolUse'], ['PermissionRequest', b]), 'ask');
  assert.strictEqual(state(['PreToolUse'], ['PreToolUse', b], ['Stop', b]), 'work');
});

test('a subagent does not answer the main question and ends with SubagentStop', () => {
  const sub = { agent_id: 'x' };
  assert.strictEqual(state(['PermissionRequest'], ['PostToolUse', sub]), 'ask');
  // A background subagent keeps the pet working after the main turn ended.
  assert.strictEqual(state(['SubagentStart', sub], ['Stop'], ['PostToolUse', sub]), 'work');
  assert.strictEqual(state(['SubagentStart', sub], ['Stop'], ['PostToolUse', sub], ['SubagentStop', sub]), 'idle');
  assert.strictEqual(state(['PreToolUse'], ['SubagentStop']), 'work');
});

test('an interrupt ends the turn like Stop does', () => {
  assert.strictEqual(state(['UserPromptSubmit'], ['PreToolUse'], ['PermissionRequest'], ['Interrupt']), 'idle');
  assert.strictEqual(state(['UserPromptSubmit'], ['PreToolUse'], ['Interrupt']), 'idle');
  assert.strictEqual(state(['Notification', { notification_type: 'permission_prompt' }], ['Interrupt']), 'idle');
  assert.strictEqual(state(['PermissionRequest'], ['PreToolUse', { session_id: 'b' }], ['Interrupt']), 'work');
});

test('an interrupt puts subagents aside until they are heard from again', () => {
  const sub = { agent_id: 'x' };
  const stopped = [['UserPromptSubmit'], ['SubagentStart', sub], ['PermissionRequest', sub], ['Interrupt']];
  assert.strictEqual(state(...stopped), 'idle'); // its SubagentStop may never come
  assert.deepStrictEqual(run(...stopped).helpers(stopped.length), []);
  assert.strictEqual(state(...stopped, ['UserPromptSubmit'], ['Stop']), 'idle');
  // A background subagent survives the interrupt and gets its helper back.
  const back = [...stopped, ['PostToolUse', sub]];
  assert.strictEqual(state(...back), 'work');
  assert.deepStrictEqual(run(...back).helpers(back.length), ['x']);
});

test('silent sessions expire', () => {
  assert.strictEqual(run(['PreToolUse']).state(WORK_TTL + 1), 'idle');
  assert.strictEqual(run(['PermissionRequest']).state(WORK_TTL + 1), 'ask');
  assert.strictEqual(run(['PermissionRequest']).state(ASK_TTL + 1), 'idle');
  assert.strictEqual(run(['Notification', { notification_type: 'permission_prompt' }]).state(ASK_TTL + 1), 'idle');
});

test('a shift of time keeps what was waiting and working, and a dead session is still forgotten', () => {
  const tracker = createTracker();
  tracker.apply({ hook_event_name: 'PermissionRequest', session_id: 'a' }, 0);
  tracker.apply({ hook_event_name: 'PreToolUse', session_id: 'b' }, 0);
  const slept = 24 * 60 * 60 * 1000;
  tracker.shift(slept);
  assert.strictEqual(tracker.active(slept + 1000).length, 2);
  assert.ok(tracker.alive(slept + 1000).has('a'));
  assert.strictEqual(tracker.active(slept + WORK_TTL + 1).length, 1);
  assert.strictEqual(tracker.state(slept + ASK_TTL + 1), 'idle');
});

test('a question is answered by the result of its own tool, not of one that ran beside it', () => {
  const bash = ['PermissionRequest', { tool_name: 'Bash' }];
  const read = ['PostToolUse', { tool_name: 'Read' }];
  assert.strictEqual(state(bash, read), 'ask');
  assert.strictEqual(state(bash, ['PostToolUseFailure', { tool_name: 'Read' }]), 'ask');
  assert.strictEqual(state(bash, ['Notification', { notification_type: 'permission_prompt' }], read), 'ask');
  assert.strictEqual(state(bash, read, ['PostToolUse', { tool_name: 'Bash' }]), 'work');
  for (const next of [['PreToolUse', { tool_name: 'Read' }], ['UserPromptSubmit']]) {
    assert.strictEqual(state(bash, next), 'work', next[0]);
  }
  assert.strictEqual(state(bash, ['Stop']), 'idle');
  assert.strictEqual(run(bash, read).state(ASK_TTL + 1), 'idle');
});

test('cloud sessions that have ended do not count against the most that are followed', () => {
  const tracker = createTracker();
  const send = (id, name) => tracker.apply({ hook_event_name: name, session_id: id, cloud: true }, 0);
  for (let i = 0; i < CLOUD_MOST; i += 1) {
    send(`old${i}`, 'UserPromptSubmit');
    send(`old${i}`, 'Stop');
  }
  send('new', 'PermissionRequest');
  assert.strictEqual(tracker.state(1), 'ask');
});

test('with several permissions pending the question stays until each tool has its result', () => {
  const ask = (tool_name) => ['PermissionRequest', { tool_name }];
  const got = (tool_name) => ['PostToolUse', { tool_name }];
  const two = [ask('Bash'), ask('Edit')];
  assert.strictEqual(state(...two, got('Edit')), 'ask');
  assert.strictEqual(state(...two, got('Bash')), 'ask');
  assert.strictEqual(state(...two, got('Bash'), got('Edit')), 'work');
  assert.strictEqual(state(ask('Bash'), ask('Bash'), got('Bash')), 'ask');
  assert.strictEqual(state(ask('Bash'), ask('Bash'), got('Bash'), got('Bash')), 'work');
  assert.strictEqual(state(...two, ['Stop']), 'idle');
  assert.strictEqual(state(...two, ['PreToolUse', { tool_name: 'Read' }]), 'work');
  assert.strictEqual(run(...two, got('Bash')).state(ASK_TTL + 2), 'idle');
  // The question of Claude itself, told of by two events, is answered once.
  const own = 'AskUserQuestion';
  assert.strictEqual(state(['PreToolUse', { tool_name: own }], ask(own), got(own)), 'work');
});
