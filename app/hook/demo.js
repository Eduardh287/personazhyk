// Sends made-up events to the running pet, to show its states without any hooks.
const { send, serverFile } = require('./hook');

const step = (hook_event_name, seconds, extra = {}) => ({ event: { hook_event_name, session_id: 'demo', ...extra }, seconds });

const STEPS = [
  step('UserPromptSubmit', 8),
  step('PreToolUse', 8, { tool_name: 'AskUserQuestion' }),
  step('PostToolUse', 5, { tool_name: 'AskUserQuestion' }),
  step('PermissionRequest', 8, { tool_name: 'Bash' }),
  step('PostToolUse', 5, { tool_name: 'Bash' }),
  step('Stop', 0),
  step('SessionEnd', 0),
];

async function main() {
  for (const { event, seconds } of STEPS) {
    console.log(`${event.hook_event_name} ${event.tool_name ?? ''}`);
    if (!(await send(event, serverFile(), 2000))) {
      console.error('The pet does not answer. Start it first: npm start');
      process.exitCode = 1;
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, seconds * 1000));
  }
}

main();
