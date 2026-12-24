// Claude Code hook: forwards a few harmless fields of the event to the pet.
// It must never disturb Claude: it prints nothing, always exits 0 and gives up quickly.
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

// Only these leave the hook. No prompts, commands, file paths or tool output. The last two are the
// label of the session's bug: its title, and the name (not the path) of the folder it works in.
const FIELDS = ['hook_event_name', 'session_id', 'agent_id', 'agent_type', 'tool_name', 'notification_type',
  'session_title', 'session_folder'];
const NAME_MAX = 60;

function pick(input) {
  const out = {};
  for (const name of FIELDS) {
    if (typeof input?.[name] === 'string') out[name] = input[name].slice(0, 200);
  }
  return out;
}

// One short line without control or text-direction characters, or undefined.
function cleanName(value) {
  if (typeof value !== 'string') return undefined;
  const text = value.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ').replace(/\s+/g, ' ').trim();
  return [...text].slice(0, NAME_MAX).join('') || undefined;
}

// Claude Code puts a custom title into the input of some events only, and a title it made up by
// itself into none. Both are also written into the transcript file as small records of their own,
// repeated as the session goes on. Only the end of the file (and, failing that, its start) is
// looked at, only lines that are such a record are parsed, and nothing else of it is kept or sent.
const TAIL = 256 * 1024;
const HEAD = 64 * 1024;
const RECORDS = [['custom-title', 'customTitle'], ['ai-title', 'aiTitle']]; // the user's name first
const RECORD_MAX = 2000; // a title record is short; longer lines are something else

function titleIn(text) {
  const found = {};
  for (const line of text.split('\n')) {
    if (line.length > RECORD_MAX || !line.includes('-title"')) continue;
    for (const [type, key] of RECORDS) {
      if (!line.includes(`"${type}"`)) continue;
      try {
        const record = JSON.parse(line);
        if (record?.type === type) found[type] = cleanName(record[key]) ?? found[type]; // the last one wins
      } catch {
        // a line cut in half
      }
    }
  }
  return found['custom-title'] ?? found['ai-title'];
}

function titleFromTranscript(file) {
  let fd;
  try {
    if (typeof file !== 'string' || !file.endsWith('.jsonl')) return undefined;
    const info = fs.statSync(file);
    if (!info.isFile()) return undefined;
    fd = fs.openSync(file, 'r');
    const read = (from, length) => {
      const buffer = Buffer.alloc(length);
      return buffer.toString('utf8', 0, fs.readSync(fd, buffer, 0, length, from));
    };
    const length = Math.min(info.size, TAIL);
    return titleIn(read(info.size - length, length))
      ?? (info.size > TAIL ? titleIn(read(0, HEAD)) : undefined);
  } catch {
    return undefined;
  } finally {
    if (fd !== undefined) try { fs.closeSync(fd); } catch { /* nothing to do */ }
  }
}

// What is sent to the pet for one hook input.
function describe(input) {
  const ending = input?.hook_event_name === 'SessionEnd';
  return pick({
    ...input,
    session_title: ending ? undefined : cleanName(input?.session_title) ?? titleFromTranscript(input?.transcript_path),
    session_folder: typeof input?.cwd === 'string' ? cleanName(path.basename(input.cwd)) : undefined,
  });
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
      event = describe(JSON.parse(Buffer.concat(chunks).toString('utf8')));
    } catch {
      quit();
    }
    send(event, serverFile()).then(quit, quit);
  });
}

module.exports = { FIELDS, TAIL, pick, describe, titleFromTranscript, send, serverFile, run };
if (require.main === module) run();
