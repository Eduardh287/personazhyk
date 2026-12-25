// Claude Code hook: forwards a few harmless fields of the event to the pet.
// It must never disturb Claude: it prints nothing, always exits 0 and gives up quickly.
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

// Only these leave the hook. No prompts, commands, file paths or tool output. The last three are the
// label of the session's bug: its title ('ai' as its source: Claude Code made it up, the user did
// not), and the name (not the path) of its project's folder.
const FIELDS = ['hook_event_name', 'session_id', 'agent_id', 'agent_type', 'tool_name', 'notification_type',
  'session_title', 'session_title_source', 'session_folder'];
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
  return found;
}

// { title, source }: source is 'ai' for a made-up title and absent for the user's own. Or undefined.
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
    const end = titleIn(read(info.size - length, length));
    // The user's name may be at the start only, with nothing but made-up titles after it.
    const start = !end['custom-title'] && info.size > TAIL ? titleIn(read(0, HEAD)) : {};
    const own = end['custom-title'] ?? start['custom-title'];
    if (own) return { title: own };
    const made = end['ai-title'] ?? start['ai-title'];
    return made ? { title: made, source: 'ai' } : undefined;
  } catch {
    return undefined;
  } finally {
    if (fd !== undefined) try { fs.closeSync(fd); } catch { /* nothing to do */ }
  }
}

// Claude Code tells a hook no project name, only folders. The project is the git repository the
// folder is in (for a linked worktree, the repository it was made from), else the folder itself.
function projectRoot(folder) {
  for (let at = path.resolve(folder); at !== path.dirname(at); at = path.dirname(at)) {
    try {
      const git = path.join(at, '.git');
      if (fs.statSync(git).isDirectory()) return at;
      const link = /^gitdir: (.+?)\s*$/m.exec(fs.readFileSync(git, 'utf8'))?.[1];
      const main = link && /^(.+)[\\/]\.git[\\/]worktrees[\\/][^\\/]+[\\/]?$/.exec(path.resolve(at, link));
      return main ? main[1] : at;
    } catch {
      // no .git here: look further up
    }
  }
  return folder;
}

// What is sent to the pet for one hook input.
function describe(input, env = process.env) {
  const ending = input?.hook_event_name === 'SessionEnd';
  const given = cleanName(input?.session_title); // the input only ever has the user's own
  const { title, source } = (ending ? undefined : given ? { title: given } : titleFromTranscript(input?.transcript_path)) ?? {};
  // CLAUDE_PROJECT_DIR is where the session started; cwd moves when a command changes folder.
  const folder = env.CLAUDE_PROJECT_DIR || input?.cwd;
  return pick({
    ...input,
    session_title: title,
    session_title_source: source,
    session_folder: !ending && typeof folder === 'string' && folder ? cleanName(path.basename(projectRoot(folder))) : undefined,
  });
}

// Where the pet keeps server.json: Electron's userData folder, which is named after the "name" in
// package.json.
function serverFile(env = process.env, platform = process.platform, home = os.homedir()) {
  if (env.PERSONAZHYK_SERVER_FILE) return env.PERSONAZHYK_SERVER_FILE;
  if (platform === 'win32') return path.win32.join(env.APPDATA, 'personazhyk', 'server.json');
  const config = platform === 'darwin'
    ? path.posix.join(home, 'Library', 'Application Support')
    : env.XDG_CONFIG_HOME || path.posix.join(home, '.config');
  return path.posix.join(config, 'personazhyk', 'server.json');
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
