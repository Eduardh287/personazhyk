const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { MAX_BODY, loadToken, writeServerFile, startServer } = require('../src/lib/server');
const { WRAPPER } = require('../hook/install');
const { send } = require('../hook/hook');

const hook = path.join(__dirname, '..', 'hook', 'hook.js');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pet-server-'));
const file = path.join(dir, 'server.json');
const token = loadToken(file);
const events = [];
let server;

test.before(async () => {
  server = await startServer({ token, onEvent: (e) => events.push(e) });
  writeServerFile(file, { port: server.address().port, token });
});
test.after(() => {
  server.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

function post({ headers = {}, body = '{}', method = 'POST', url = '/event' } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1', port: server.address().port, path: url, method, agent: false,
      headers: { 'x-pet-token': token, ...headers },
    }, (res) => resolve(res.resume().statusCode));
    req.on('error', reject);
    req.end(body);
  });
}

test('the token is random, kept between starts and listens only on loopback', () => {
  assert.match(token, /^[0-9a-f]{64}$/);
  assert.strictEqual(loadToken(file), token);
  assert.notStrictEqual(loadToken(path.join(dir, 'other.json')), token);
  assert.strictEqual(server.address().address, '127.0.0.1');
});

test('bad requests are refused and nothing gets through', async () => {
  events.length = 0;
  assert.strictEqual(await post({ headers: { 'x-pet-token': '' } }), 401);
  assert.strictEqual(await post({ headers: { 'x-pet-token': 'f'.repeat(64) } }), 401);
  assert.strictEqual(await post({ headers: { host: `localhost:${server.address().port}` } }), 403);
  assert.strictEqual(await post({ headers: { host: 'evil.example' } }), 403);
  assert.strictEqual(await post({ headers: { origin: 'http://evil.example' } }), 403);
  assert.strictEqual(await post({ headers: { origin: 'null' } }), 403);
  assert.strictEqual(await post({ method: 'GET' }), 404);
  assert.strictEqual(await post({ url: '/other' }), 404);
  assert.strictEqual(await post({ body: 'x'.repeat(MAX_BODY + 1) }), 413);
  assert.strictEqual(await post({ body: 'x'.repeat(MAX_BODY + 1), headers: { 'transfer-encoding': 'chunked' } }), 413);
  assert.strictEqual(await post({ body: '{oops' }), 400);
  assert.deepStrictEqual(events, []);
});

test('only the known fields are accepted', async () => {
  events.length = 0;
  assert.strictEqual(await post({ body: '{"hook_event_name":"Stop","session_id":"s","prompt":"secret","agent_id":5}' }), 204);
  assert.deepStrictEqual(events, [{ hook_event_name: 'Stop', session_id: 's' }]);
});

// Runs the hook exactly as the installed settings would (no shell).
function runHook(script, serverFile, input) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ['-e', WRAPPER, script], {
      env: { ...process.env, PERSONAZHYK_SERVER_FILE: serverFile, CLAUDE_PROJECT_DIR: '', CLAUDE_CODE_ENTRYPOINT: '' },
    });
    let output = '';
    child.stdout.on('data', (d) => { output += d; });
    child.stderr.on('data', (d) => { output += d; });
    const started = Date.now();
    child.on('close', (code) => resolve({ code, output, ms: Date.now() - started }));
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}

const input = JSON.stringify({
  hook_event_name: 'PreToolUse', session_id: 's', tool_name: 'Bash',
  tool_input: { command: 'secret' }, cwd: path.resolve('/secret/my-app'), transcript_path: 'secret',
});

test('the hook forwards only the allowed fields, silently', async () => {
  events.length = 0;
  const result = await runHook(hook, file, input);
  assert.deepStrictEqual([result.code, result.output], [0, '']);
  assert.deepStrictEqual(events, [{ hook_event_name: 'PreToolUse', session_id: 's', tool_name: 'Bash', session_folder: 'my-app' }]); // the folder's name, not its path
});

test('the hook exits 0 and stays silent when anything is wrong', async () => {
  const closed = path.join(dir, 'closed.json');
  writeServerFile(closed, { port: 1, token });
  const broken = path.join(dir, 'broken.js');
  fs.writeFileSync(broken, 'this is not javascript (');
  const cases = [
    [hook, path.join(dir, 'missing.json'), input],
    [hook, closed, input],
    [hook, file, 'not json'],
    [hook, file, ''],
    [path.join(dir, 'moved.js'), file, input],
    [broken, file, input],
  ];
  for (const [script, serverFile, stdin] of cases) {
    const result = await runHook(script, serverFile, stdin);
    assert.deepStrictEqual([result.code, result.output], [0, ''], `${script} ${serverFile} ${stdin}`);
  }
});

test('without a valid port nothing is sent, not even to port 80', async (t) => {
  const request = t.mock.method(http, 'request');
  for (const port of [undefined, null, 0, -1, 1.5, 65536, '80']) {
    const bad = path.join(dir, 'no-port.json');
    writeServerFile(bad, { port, token });
    assert.strictEqual(await send({}, bad), false, String(port));
  }
  assert.strictEqual(request.mock.callCount(), 0);
});

test('the hook gives up quickly on a server that never answers', async () => {
  const silent = http.createServer(() => {});
  await new Promise((resolve) => silent.listen(0, '127.0.0.1', resolve));
  const slow = path.join(dir, 'slow.json');
  writeServerFile(slow, { port: silent.address().port, token });
  const result = await runHook(hook, slow, input);
  silent.closeAllConnections();
  silent.close();
  assert.strictEqual(result.code, 0);
  assert.ok(result.ms < 3000, `${result.ms} ms`);
});
