const test = require('node:test');
const assert = require('node:assert');
const { createTracker, WORK_TTL, ASK_TTL } = require('../src/lib/states');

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
