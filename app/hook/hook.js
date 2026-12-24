// Claude Code hook: forwards a few harmless fields of the event to the pet.
// It must never disturb Claude: it prints nothing, always exits 0 and gives up quickly.
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

// Only these leave the hook. No prompts, commands, file paths or tool output.
const FIELDS = ['hook_event_name', 'session_id', 'agent_id', 'agent_type', 'tool_name', 'notification_type'];

function pick(input) {
  const out = {};
  for (const name of FIELDS) {
    if (typeof input?.[name] === 'string') out[name] = input[name].slice(0, 200);
  }
  return out;
}

function serverFile() {
  return process.env.PERSONAZHYK_SERVER_FILE || path.join(process.env.APPDATA, 'personazhyk', 'server.json');
}

// Resolves true if the pet accepted the event. Never rejects.
function send(event, file, timeout = 500) {
  return new Promise((resolve) => {
    try {
      const { port, token } = JSON.parse(fs.readFileSync(file, 'utf8'));
      // A quit pet leaves no port, and Node would then send the token to port 80.
      if (!Number.isInteger(port) || port < 1 || port > 65535) return resolve(false);
      const body = JSON.stringify(event);
      const req = http.request({
        host: '127.0.0.1',
        port,
        path: '/event',
        method: 'POST',
        agent: false,
        headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body), 'x-pet-token': token },
        signal: AbortSignal.timeout(timeout),
      }, (res) => {
        res.resume();
        resolve(res.statusCode === 204);
      });
      req.on('error', () => resolve(false));
      req.end(body);
    } catch {
      resolve(false); // the pet was never started, or is not running
    }
  });
}

function run() {
  const quit = () => process.exit(0);
  process.on('uncaughtException', quit);
  setTimeout(quit, 1000);
  const chunks = [];
  process.stdin.on('error', quit);
  process.stdin.on('data', (chunk) => chunks.push(chunk));
  process.stdin.on('end', () => {
    let event;
    try {
      event = pick(JSON.parse(Buffer.concat(chunks).toString('utf8')));
    } catch {
      quit();
    }
    send(event, serverFile()).then(quit, quit);
  });
}

module.exports = { FIELDS, pick, send, serverFile, run };
if (require.main === module) run();
