// Claude Code hook: forwards a few harmless fields of the event to the pet.
// It must never disturb Claude: it prints nothing, always exits 0 and gives up quickly.
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

// Only these leave the hook. No prompts, commands, file paths or tool output. The four session_ ones
// are the label of the session's bug: its title ('ai' as its source: Claude Code made it up, the user
// did not), and its project: the name of the claude.ai project ('project' as its source), else the
// name (not the path) of its folder. The last two are worked out here: tests ('passed' or 'failed')
// and limit ('rate_limit': the turn stopped because of it); from ('app', 'terminal' or 'vscode': where
// the session runs) and, for the last two, pid: the number of the Claude Code process, to find its window.
const FIELDS = ['hook_event_name', 'session_id', 'agent_id', 'agent_type', 'tool_name', 'notification_type',
  'session_title', 'session_title_source', 'session_folder', 'session_folder_source', 'tests', 'limit', 'from', 'pid'];
const FROM = { 'claude-desktop': 'app', cli: 'terminal', 'claude-vscode': 'vscode' }; // CLAUDE_CODE_ENTRYPOINT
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
  return [...text].slice(0, NAME_MAX).join('').trim() || undefined; // the cut may leave a space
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

// A thread of a claude.ai project is told the project's name in its system prompt, a copy of which
// Claude Code writes into the transcript (about 300 KB in; the format is not documented). Only that
// record is parsed: the same words anywhere else in the conversation do not count.
const PROJECT_HEAD = 4 * 1024 * 1024; // a large first message comes before it
const PROJECT_LINE = /## Where you are\r?\n\r?\nProject: "(.*)" \(id: `chan_[A-Za-z0-9]+`\)/;

function claudeProject(file) {
  let fd;
  try {
    if (typeof file !== 'string' || !file.endsWith('.jsonl')) return undefined;
    const info = fs.statSync(file);
    if (!info.isFile()) return undefined;
    fd = fs.openSync(file, 'r');
    const buffer = Buffer.alloc(Math.min(info.size, PROJECT_HEAD));
    const text = buffer.toString('utf8', 0, fs.readSync(fd, buffer, 0, buffer.length, 0));
    for (const line of text.split('\n')) {
      if (!line.includes('"prompt_snapshot"') || !line.includes('Project: \\"')) continue;
      try {
        const record = JSON.parse(line);
        if (record?.type !== 'attachment' || record.attachment?.type !== 'prompt_snapshot') continue;
        for (const part of record.attachment.systemPrompt) {
          const name = typeof part === 'string' && PROJECT_LINE.exec(part)?.[1];
          if (name) return cleanName(name);
        }
      } catch {
        // a line cut at the limit, or not the shape we know
      }
    }
    return undefined;
  } catch {
    return undefined;
  } finally {
    if (fd !== undefined) try { fs.closeSync(fd); } catch { /* nothing to do */ }
  }
}

// Claude Code tells a hook no project name, only folders. Without a claude.ai project, the project is the
// git repository the folder is in (for a linked worktree, the repository it was made from), else the folder
// itself.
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

// Is this shell command a test run? The command is looked at here and nowhere else: it is not kept
// and not sent. Behind "||" or a later command the exit code says nothing about the tests, so such a
// command does not count. Behind pipes it says nothing either: then the runner's own summary in the
// output is read instead (also only here).
const COMMAND_MAX = 2000;
const TEST_RUNS = [
  /^(npm|pnpm|yarn|bun)( (--prefix|--filter) \S+| (-r|-s|-ws|--silent|--recursive|--workspaces))*( run)? (test|t)(:\S+)?( |$)/,
  /^node( -\S+)* --test( |=|$)/,
  /^((npx|bunx|pnpm exec|yarn) )?(jest|vitest|mocha|ava|playwright test|cypress run)( |$)/,
  /^((python3?|py)( -3)? -m )?(pytest|unittest)( |$)/,
  /^(tox|ctest|rspec|bundle exec rspec|(\.\/)?vendor\/bin\/phpunit|phpunit)( |$)/,
  /^(cargo( nextest)?|go|dotnet|deno|mix|swift|flutter|dart|rails|make) test( |$)/,
  /^(mvn|gradle|\.\/gradlew|\.\\gradlew(\.bat)?)( -\S+)* (test|verify)( |$)/,
];
const NOT_A_RUN = / (--help|-h|--version|--list|--listTests|--collect-only|--co|--dry-run|--no-run)( |=|$)/;

// { run: the test command, filters: what its output is piped through } or null.
function testCommand(command) {
  if (typeof command !== 'string' || command.length > COMMAND_MAX) return null;
  const bare = command.trim().replace(/"(\\.|[^"\\])*"|'[^']*'/g, '_') // quoted words cannot chain
    .replace(/\d?>&\d|&>>?\s*\S+|\d?>>?\s*\S+/g, '') // nor do redirections
    .replace(/\|&/g, '|');
  if (/[\r\n]/.test(bare)) return null;
  const steps = bare.split(/&&|;/).map((step) => step.trim().replace(/\s+/g, ' ')).filter(Boolean);
  const last = steps.pop() ?? '';
  if (/&|\|\|/.test(last) || !steps.every((step) => /^((cd|pushd|Set-Location|export)( |$)|\$env:\w+ ?=)/i.test(step))) return null;
  const [first, ...filters] = last.split('|').map((part) => part.trim());
  const run = first.replace(/^(\w+=\S* )+/, '').replace(/^(uv|poetry) run /, '');
  if (filters.some((f) => !f) || !TEST_RUNS.some((pattern) => pattern.test(run)) || NOT_A_RUN.test(run)) return null;
  return { run, filters };
}

// Is it a test run whose exit code is that of the tests?
const isTestRun = (command) => testCommand(command)?.filters.length === 0;

// These pass on everything up to the end of the output, so no later line can be missing.
const KEEPS_THE_END = /^(tail( (-n ?|--lines[= ])?-?\d+)?|tee( -a)?( \S+)?|cat|Out-Host|Out-String|(Select-Object|select) -Last \d+)$/i;
const OUTPUT_MAX = 200 * 1000;
// node --test prints «ℹ fail 0» (or «# fail 0»); a console may garble the first sign.
const node = (name, count) => new RegExp(`^\\S{1,4} ${name} ${count}\[ \t]*$`, 'm');
const FAILURES = [
  node('fail', '[1-9]\\d*'), node('cancelled', '[1-9]\\d*'),
  /^[ \t]*(Tests|Test Suites):[ \t]+[1-9]\d* failed\b/m, // jest
  /^[ \t]*(Tests|Test Files)[ \t]+[1-9]\d* failed\b/m, // vitest
  /^[ \t]*Errors[ \t]+[1-9]\d* errors?\b/m,
  /^[ \t]+[1-9]\d* failing[ \t]*$/m, // mocha
  /^(=+ )?(?=.*\b[1-9]\d* (failed|errors?)\b)\d+ [a-z]+(, \d+ [a-z]+)* in [\d.]+s\b/m, // pytest
  /^test result: FAILED\./m, /^error: (test failed|\d+ targets? failed)/m, // cargo
];
// Each entry: lines that must all be there.
const SUCCESSES = [
  [node('fail', '0'), node('cancelled', '0')],
  [/^Test Suites:[ \t]+(\d+ skipped, )?\d+ passed, /m, /^Tests:[ \t]+(\d+ (skipped|todo), )*\d+ passed, \d+ total[ \t]*$/m],
  [/^[ \t]*Test Files[ \t]+\d+ passed( \| \d+ skipped)? \(\d+\)/m, /^[ \t]*Tests[ \t]+\d+ passed( \| \d+ (skipped|todo))* \(\d+\)/m],
  [/^[ \t]+[1-9]\d* passing \(/m],
  [/^(=+ )?[1-9]\d* passed(, \d+ (skipped|deselected|xfailed|xpassed|warnings?))* in [\d.]+s\b/m],
  [/^test result: ok\. \d+ passed; 0 failed/m],
];

// Signs that the run as a whole did not succeed, whatever one summary says.
const NO_SUCCESS = [/\bnpm (error|ERR!)/, /\bELIFECYCLE\b/, /coverage threshold[^\n]*not met/i, /does not meet[^\n]*threshold/i];

// 'passed', 'failed' or undefined (cannot be told) from what the runner printed through the pipes.
function summaryResult(text, { run, filters }) {
  const output = text.slice(-OUTPUT_MAX).replace(/\x1b\[[0-9;]*m/g, '').replace(/\r/g, '');
  if (FAILURES.some((line) => line.test(output)) || (/^go /.test(run) && /^FAIL(\s|$)/m.test(output))) return 'failed';
  // Success only when nothing after the summary can have been cut away. Of several packages one
  // summary says nothing about the others.
  if (!filters.every((f) => KEEPS_THE_END.test(f)) || / (-r|-ws|--recursive|--workspaces)( |=|$)/.test(run)) return undefined;
  if (NO_SUCCESS.some((line) => line.test(output))) return undefined;
  return SUCCESSES.some((lines) => lines.every((line) => line.test(output))) ? 'passed' : undefined;
}

// 'passed', 'failed' or undefined. A run in the background or cut off has no result.
function testResult(input) {
  if (!['Bash', 'PowerShell'].includes(input?.tool_name)) return undefined;
  const event = input.hook_event_name;
  if (event !== 'PostToolUse' && event !== 'PostToolUseFailure') return undefined;
  const { tool_input: given, tool_response: answer } = input;
  if (given?.run_in_background || input.is_interrupt || answer?.interrupted || answer?.backgroundTaskId) return undefined;
  // Some failed calls arrive as PostToolUse with the error text for an answer.
  if (event === 'PostToolUse' && typeof answer === 'string') return undefined;
  const command = testCommand(given?.command);
  if (!command) return undefined;
  if (command.filters.length === 0) return event === 'PostToolUse' ? 'passed' : 'failed';
  const printed = [answer?.stdout, answer?.stderr, input.error].filter((part) => typeof part === 'string');
  return summaryResult(printed.join('\n'), command);
}

// What is sent to the pet for one hook input.
function describe(input, env = process.env) {
  const ending = input?.hook_event_name === 'SessionEnd';
  const given = cleanName(input?.session_title); // the input only ever has the user's own
  const { title, source } = (ending ? undefined : given ? { title: given } : titleFromTranscript(input?.transcript_path)) ?? {};
  // CLAUDE_PROJECT_DIR is where the session started; cwd moves when a command changes folder.
  const folder = env.CLAUDE_PROJECT_DIR || input?.cwd;
  const project = ending ? undefined : claudeProject(input?.transcript_path);
  const named = !ending && typeof folder === 'string' && folder ? cleanName(path.basename(projectRoot(folder))) : undefined;
  const entry = env.CLAUDE_CODE_ENTRYPOINT;
  const from = typeof entry === 'string' && Object.hasOwn(FROM, entry) ? FROM[entry] : undefined;
  return pick({
    ...input,
    from,
    pid: from && from !== 'app' ? String(process.ppid) : undefined,
    session_title: title,
    session_title_source: source,
    session_folder: project ?? named,
    session_folder_source: project ? 'project' : undefined,
    tests: testResult(input),
    limit: input?.hook_event_name === 'StopFailure' && input.error === 'rate_limit' ? 'rate_limit' : undefined,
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

module.exports = { FIELDS, TAIL, PROJECT_HEAD, pick, cleanName, describe, claudeProject, titleFromTranscript, isTestRun, send, serverFile, run };
if (require.main === module) run();
