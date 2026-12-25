const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { describe, isTestRun } = require('../hook/hook');
const { startServer, writeServerFile, loadToken } = require('../src/lib/server');
const { WRAPPER } = require('../hook/install');

const bash = (hook_event_name, command, extra = {}) => ({
  hook_event_name, session_id: 's', tool_name: 'Bash', tool_input: { command }, ...extra,
});
const result = (...args) => describe(bash(...args), {}).tests;

test('test runs are told apart from other commands', () => {
  for (const command of ['npm test', 'npm run test:unit -- -x', 'cd app && npm test', 'cd "my app"; npm t', 'node --test',
    'node --test test/a.test.js 2>&1', 'npx vitest run', 'pytest -q -k "a|b"', 'python -m pytest tests', 'CI=1 yarn test',
    'cargo test', 'go test ./...', 'uv run pytest -q', 'poetry run pytest', 'pnpm -r test', 'npm --silent test', 'pnpm --filter app test', './gradlew test', '$env:CI="1"; npm test']) {
    assert.ok(isTestRun(command), command);
  }
  for (const command of ['ls', 'uv run python app.py', 'npm --silent install', 'npm install', 'npm run testimony', 'echo "npm test"', 'git commit -m "npm test && x"',
    'npm test | tail -5', 'npm test || true', 'npm test; echo done', 'npm test &', 'npm run build && npm test', 'cdx && npm test',
    'npm test\necho done', 'pytest --collect-only', 'jest --version', 'cat jest.config.js', 'node app.js --test',
    `npm test ${'x'.repeat(3000)}`, '', undefined, 5]) {
    assert.ok(!isTestRun(command), String(command).slice(0, 60));
  }
});

test('only passed or failed comes of a test run, and nothing of an unfinished one', () => {
  assert.strictEqual(result('PostToolUse', 'npm test', { tool_response: { stdout: 'ok', interrupted: false } }), 'passed');
  assert.strictEqual(result('PostToolUseFailure', 'npm test', { error: 'Exit code 1', is_interrupt: false }), 'failed');
  assert.strictEqual(describe({ ...bash('PostToolUse', 'pytest'), tool_name: 'PowerShell' }, {}).tests, 'passed');
  for (const [event, extra] of [['PreToolUse', {}], ['PostToolUseFailure', { is_interrupt: true }],
    ['PostToolUse', { tool_response: { interrupted: true } }], ['PostToolUse', { tool_response: { backgroundTaskId: 'b1' } }],
    ['PostToolUse', { tool_response: 'Exit code 1' }], ['PostToolUse', { tool_input: { command: 'npm test', run_in_background: true } }]]) {
    assert.strictEqual(result(event, 'npm test', extra), undefined, `${event} ${JSON.stringify(extra)}`);
  }
  assert.strictEqual(describe({ ...bash('PostToolUse', 'npm test'), tool_name: 'Read' }, {}).tests, undefined);
  // what a hook input itself claims is not believed
  assert.strictEqual(describe({ hook_event_name: 'Stop', session_id: 's', tests: 'SECRET', limit: 'SECRET' }, {}).tests, undefined);
  assert.strictEqual(describe({ hook_event_name: 'Stop', session_id: 's', limit: 'SECRET' }, {}).limit, undefined);
});

test('a turn stopped by the rate limit says so, and no other error does', () => {
  const stop = (error) => describe({ hook_event_name: 'StopFailure', session_id: 's', error, error_details: 'SECRET', last_assistant_message: 'SECRET' }, {});
  assert.deepStrictEqual(stop('rate_limit'), { hook_event_name: 'StopFailure', session_id: 's', limit: 'rate_limit' });
  assert.deepStrictEqual(stop('server_error'), { hook_event_name: 'StopFailure', session_id: 's' });
});

test('neither the command nor its output ever leaves the hook', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pet-memory-'));
  const file = path.join(dir, 'server.json');
  const token = loadToken(file);
  const events = [];
  const server = await startServer({ token, onEvent: (e) => events.push(e) });
  t.after(() => {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  writeServerFile(file, { port: server.address().port, token });
  const inputs = [
    bash('PostToolUse', 'cd SECRET && npm test -- SECRET', { tool_response: { stdout: 'SECRET', stderr: 'SECRET' } }),
    bash('PostToolUseFailure', 'pytest SECRET', { error: 'Exit code 1\nSECRET' }),
    bash('PostToolUse', 'curl SECRET', { tool_response: { stdout: 'SECRET' } }),
  ];
  for (const input of inputs) {
    await new Promise((resolve) => {
      const child = spawn(process.execPath, ['-e', WRAPPER, path.join(__dirname, '..', 'hook', 'hook.js')], {
        env: { ...process.env, PERSONAZHYK_SERVER_FILE: file, CLAUDE_PROJECT_DIR: '' },
      });
      child.on('close', resolve);
      child.stdin.end(JSON.stringify(input));
    });
  }
  assert.deepStrictEqual(events.map((e) => e.tests), ['passed', 'failed', undefined]);
  assert.ok(!JSON.stringify(events).includes('SECRET'), JSON.stringify(events));
});
