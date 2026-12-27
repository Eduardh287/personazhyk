// The hook of the pet's cloud plugin: in a cloud session of Claude Code it tells the owner's channel
// on ntfy.sh that the session works, asks or has finished. It sends the event's name, a hash of the
// session's number and of its project: no names, prompts, commands, paths or file contents. Of a helper
// (subagent) it sends a hash of its number, never its type or task.
// It prints nothing (Claude would read it), blocks nothing and does nothing outside the cloud.
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const HOST = 'https://ntfy.sh';
const BEAT = 10 * 60 * 1000; // a long task says it is still going; the channel's daily limit is small
const BACK_OFF = 5 * 60 * 1000; // after a send that failed, tool calls do not wait for another
const ENDS = new Set(['Stop', 'StopFailure', 'Interrupt', 'SessionEnd']);
const EVENTS = ['UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'PermissionRequest', 'Stop', 'StopFailure', 'Interrupt', 'SessionEnd'];

const AGENT_EVENTS = ['SubagentStart', 'SubagentStop'];
// The channel's daily limit is small: so many helpers at once (the pet seats no more), and so many
// starts and repeats of one session in a day. Each start may be followed by one end.
const AGENTS_LIVE = 5;
const AGENT_SENDS = 40;
const DAY = 24 * 60 * 60 * 1000;

const hash = (text, length) => crypto.createHash('sha256').update(String(text)).digest('hex').slice(0, length);

// A project's threads share one files store, so it tells projects apart; else the repository's
// folder. Only a hash leaves the machine: the owner names the project in the pet's settings.
function label({ cwd = '', mounts = '', home = os.homedir(), exists = fs.existsSync }) {
  const store = /pjfs_[A-Za-z0-9]+/.exec(mounts)?.[0];
  if (store) return `Хмара ${hash(store, 4)}`;
  if (cwd && cwd !== home && exists(path.join(cwd, '.git'))) return `Хмара ${hash(path.basename(cwd), 4)}`;
  return 'Хмара';
}

// Who is asking is told apart, so that a helper's work does not answer the question put to the
// session, nor the other way round: 'main' is the session itself, else a helper's hash.
const actorOf = (input) => (typeof input.agent_id === 'string' && input.agent_id ? hash(input.agent_id, 16) : 'main');
// The events that show their actor's question has been answered.
const ANSWERS = new Set(['PreToolUse', 'PostToolUse', 'PostToolUseFailure', 'SubagentStop']);
const asksIt = (input) => input.hook_event_name === 'PermissionRequest'
  || (input.hook_event_name === 'PreToolUse' && input.tool_name === 'AskUserQuestion');
// A question nobody is heard to answer: the pet forgets it after an hour, and so does the plugin.
const ASK_TTL = 60 * 60 * 1000;

// What to send for this hook input, or null. last: { at, e, asked, over, failed } of the send before.
// over: the session had ended when the question came, from a helper that works on.
// waits: { mine: this input answers its actor's own question, others: someone else still waits }.
function message(input, last, now, where, waits) {
  const event = input?.hook_event_name;
  const tool = event === 'PostToolUse' || event === 'PostToolUseFailure';
  if (!(EVENTS.includes(event) || tool || event === 'SubagentStop') || typeof input.session_id !== 'string') return null;
  const asks = asksIt(input);
  const main = actorOf(input) === 'main';
  const { mine, others } = waits ?? { mine: Boolean(last?.asked) && main, others: Boolean(last?.asked) && !main };
  const body = (e, more) => ({ v: 1, e, s: hash(input.session_id, 16), p: label(where), ...more });
  const offline = last?.failed && now - last.at < BACK_OFF;
  if (!asks && others && ANSWERS.has(event)) {
    // Someone else's question stands. Say it again as seldom as work is told of, or the pet
    // would take a session that works on for a silent one.
    if (event !== 'PreToolUse' || offline || !last || now - last.at < BEAT) return null;
    return main || !ENDS.has(last.e) ? body('PermissionRequest') : null;
  }
  // A helper's end is told by agentMessage; here it matters only as an answer.
  if (event === 'SubagentStop' && (main || (!mine && !last?.over))) return null;
  // The answer to a question ends it; other finished tools say nothing new.
  if (tool && !mine) return null;
  if (event === 'PreToolUse' && !asks && last) {
    // A background helper that works on after the end must not bring the bug back.
    if (ENDS.has(last.e) && input.agent_id && !mine) return null;
    if (offline) return null;
    // Tool calls only keep a long task alive, or say that it goes on after all.
    if (!last.failed && !last.asked && !ENDS.has(last.e) && now - last.at < BEAT) return null;
  }
  // A pet told of a helper's answer as of work would not hear of the end again.
  // Also a question asked while the end was still being sent: the stamp then says only that it ended.
  const e = !asks && !main && (last?.over || (mine && ENDS.has(last?.e))) ? 'Stop'
    : event === 'SubagentStop' ? 'PreToolUse' : tool ? 'PostToolUse' : event;
  return body(e, event === 'PreToolUse' && asks ? { t: 'AskUserQuestion' } : {});
}

// One small file for each who waits for an answer, holding the tool asked about, so that hooks
// running side by side do not overwrite each other. Neither leaves the machine.
function noteQuestion(folder, input, now) {
  const file = path.join(folder, actorOf(input));
  try {
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(file, String(input.tool_name ?? ''));
    fs.utimesSync(file, now / 1000, now / 1000);
  } catch { /* the question is told all the same */ }
}

// Takes back the question this input answers, then looks who else waits. In that order: of two
// answered at once, at least one then sees that nobody is left.
function answered(folder, input, now) {
  const event = input.hook_event_name;
  let mine = false;
  if (ENDS.has(event) || event === 'UserPromptSubmit') forgetQuestions(folder);
  else if (ANSWERS.has(event) && !asksIt(input)) {
    const file = path.join(folder, actorOf(input));
    try {
      const tool = fs.readFileSync(file, 'utf8');
      // Another tool that finished is not the one asked about.
      if (!event.startsWith('PostToolUse') || !tool || tool === input.tool_name) {
        fs.rmSync(file);
        mine = true;
      }
    } catch { /* it did not ask */ }
  }
  let names = [];
  try { names = fs.readdirSync(folder); } catch { /* nobody asks */ }
  const others = names.some((name) => name !== actorOf(input) && fresh(path.join(folder, name), now));
  return { mine, others };
}

// One by one, and the folder stays: a helper may be writing its question this very moment, and
// nothing here may keep the end from being sent.
function forgetQuestions(folder) {
  try {
    for (const name of fs.readdirSync(folder)) fs.rmSync(path.join(folder, name), { force: true });
  } catch { /* nobody asked */ }
}

function fresh(file, now) {
  try {
    return now - fs.statSync(file).mtimeMs < ASK_TTL;
  } catch {
    return false; // answered while we were looking
  }
}

// What to send about a helper, or null. marks: the helpers the pet was told of, { id, at, unsure }.
// unsure: the send of its start failed, so the pet may or may not have it.
// sent: the starts and repeats of the last day, { at, ok }. A helper that goes on working says so
// with SubagentStart again, as seldom as the session does; one that found no place asks again.
function agentMessage(input, { marks = [], sent = [] }, last, now, where) {
  const event = input?.hook_event_name;
  if (typeof input?.agent_id !== 'string' || !input.agent_id || typeof input.session_id !== 'string') return null;
  const a = hash(input.agent_id, 16);
  const mine = marks.find((m) => m.id === a);
  const body = (e) => ({ v: 1, e, s: hash(input.session_id, 16), p: label(where), a });
  if (event === 'SubagentStop') return mine ? body(event) : null;
  if (event !== 'SubagentStart' && event !== 'PreToolUse') return null;
  if (event === 'PreToolUse' && mine && !mine.unsure && now - mine.at < BEAT) return null;
  // Only the latest send of a kind tells whether the channel answers now.
  const latest = sent.at(-1);
  if (last?.failed && now - last.at < BACK_OFF) return null;
  if (latest && !latest.ok && now - latest.at < BACK_OFF) return null;
  if (sent.filter((s) => now - s.at < DAY).length >= AGENT_SENDS) return null;
  // A mark not refreshed for two beats is of a helper whose end was never heard of.
  if (!mine && marks.filter((m) => !m.unsure && now - m.at < 2 * BEAT).length >= AGENTS_LIVE) return null;
  return body('SubagentStart');
}

// One small file for each helper told of, so that helpers running side by side do not overwrite each other.
function readMarks(folder) {
  let names = [];
  try { names = fs.readdirSync(folder); } catch { /* none yet */ }
  return names.filter((name) => name.endsWith('.on')).flatMap((name) => {
    try {
      const file = path.join(folder, name);
      return [{ id: name.slice(0, -3), at: fs.statSync(file).mtimeMs, unsure: fs.readFileSync(file, 'utf8') === 'unsure' }];
    } catch {
      return []; // it left while we were looking
    }
  });
}

function readSent(folder) {
  try {
    return fs.readFileSync(path.join(folder, 'sent'), 'utf8').split('\n').filter(Boolean)
      .map((line) => line.split(' ')).map(([at, ok]) => ({ at: Number(at), ok: ok === '1' }));
  } catch {
    return [];
  }
}

function tellOfAgent(input, folder, channel, last, now, where) {
  const marks = readMarks(folder);
  const body = agentMessage(input, { marks, sent: readSent(folder) }, last, now, where);
  if (!body) return;
  const file = path.join(folder, `${body.a}.on`);
  if (body.e === 'SubagentStop') {
    fs.rmSync(file, { force: true });
    return post(channel, body) || post(channel, body);
  }
  // Marked before the send: a helper quicker than the send must still be told to leave.
  const sure = marks.some((m) => m.id === body.a && !m.unsure);
  const mark = (text) => {
    fs.writeFileSync(file, text);
    fs.utimesSync(file, now / 1000, now / 1000);
  };
  fs.mkdirSync(folder, { recursive: true });
  mark('');
  const ok = post(channel, body);
  fs.appendFileSync(path.join(folder, 'sent'), `${now} ${ok ? 1 : 0}\n`);
  // curl may fail after the message has arrived: keep the mark, so that the end is told all the same,
  // unless the helper left in the meantime.
  if (!ok && !sure && fs.existsSync(file)) mark('unsure');
  return ok;
}

// Esc or the end: foreground helpers die without a word, and must not keep their places.
function forgetAgents(folder) {
  for (const { id } of readMarks(folder)) fs.rmSync(path.join(folder, `${id}.on`), { force: true });
}

// curl knows the cloud's proxy and certificates; Node on its own does not.
function post(channel, body) {
  const sent = spawnSync('curl', ['-fsS', '-m', '3', '-o', '/dev/null', '--data-binary', '@-', `${HOST}/${channel}`],
    { input: JSON.stringify(body), stdio: ['pipe', 'ignore', 'ignore'], timeout: 4000 });
  return sent.status === 0;
}

function run(input, { env = process.env, platform = process.platform, now = Date.now(), tmp = os.tmpdir() } = {}) {
  if (env.CLAUDE_CODE_REMOTE !== 'true' || platform === 'win32') return;
  const { channel } = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'channel.json'), 'utf8'));
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(channel)) return;
  const stamp = path.join(tmp, `zhuchok-${hash(input.session_id, 16)}.json`);
  let last = null;
  try { last = JSON.parse(fs.readFileSync(stamp, 'utf8')); } catch { /* the first one */ }
  let mounts = '';
  try { mounts = fs.readFileSync('/proc/mounts', 'utf8'); } catch { /* not Linux */ }
  const where = { cwd: env.CLAUDE_PROJECT_DIR || input.cwd, mounts };
  if (typeof input.session_id !== 'string') return;
  const own = path.join(tmp, `zhuchok-${hash(input.session_id, 16)}`);
  let told;
  if (input.hook_event_name === 'Interrupt' || input.hook_event_name === 'SessionEnd') forgetAgents(`${own}-agents`);
  else told = tellOfAgent(input, `${own}-agents`, channel, last, now, where);
  const waits = answered(`${own}-asks`, input, now);
  const body = message(input, last, now, where, waits);
  if (!body) {
    // The session is seen working, so a later answer of a helper is no end of it.
    if (last?.over && actorOf(input) === 'main') fs.writeFileSync(stamp, JSON.stringify({ ...last, over: false }));
    return;
  }
  const asked = body.e === 'PermissionRequest' || Boolean(body.t);
  // Noted before the send: an answer quicker than the send must find it.
  if (asked && asksIt(input)) noteQuestion(`${own}-asks`, input, now);
  // The end of a task is worth a second try: without it the bug works on for half an hour. Not when
  // the channel has just failed twice: the hook has only so long.
  const sent = told !== false && (post(channel, body) || (ENDS.has(body.e) && post(channel, body)));
  const over = asked && actorOf(input) !== 'main' && Boolean(ENDS.has(last?.e) || (last?.asked && last.over));
  fs.writeFileSync(stamp, JSON.stringify({ at: now, e: body.e, asked, failed: !sent, ...(over ? { over } : {}) }));
}

module.exports = {
  EVENTS, AGENT_EVENTS, BEAT, BACK_OFF, AGENTS_LIVE, AGENT_SENDS, label, message, agentMessage, run,
};

if (require.main === module) {
  let text = '';
  process.stdin.on('data', (chunk) => { text += chunk; });
  process.stdin.on('end', () => {
    try {
      run(JSON.parse(text));
    } catch {
      // the pet must never disturb a session
    }
  });
}
