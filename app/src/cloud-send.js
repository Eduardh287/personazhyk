// The hook of the pet's cloud plugin: in a cloud session of Claude Code it tells the owner's channel
// on ntfy.sh that the session works, asks or has finished. It sends the event's name, a hash of the
// session's number and of its project: no names, prompts, commands, paths or file contents.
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

const hash = (text, length) => crypto.createHash('sha256').update(String(text)).digest('hex').slice(0, length);

// A project's threads share one files store, so it tells projects apart; else the repository's
// folder. Only a hash leaves the machine: the owner names the project in the pet's settings.
function label({ cwd = '', mounts = '', home = os.homedir(), exists = fs.existsSync }) {
  const store = /pjfs_[A-Za-z0-9]+/.exec(mounts)?.[0];
  if (store) return `Хмара ${hash(store, 4)}`;
  if (cwd && cwd !== home && exists(path.join(cwd, '.git'))) return `Хмара ${hash(path.basename(cwd), 4)}`;
  return 'Хмара';
}

// What to send for this hook input, or null. last: { at, e, asked, failed } of the send before.
function message(input, last, now, where) {
  const event = input?.hook_event_name;
  if (!EVENTS.includes(event) || typeof input.session_id !== 'string') return null;
  const asks = event === 'PermissionRequest' || (event === 'PreToolUse' && input.tool_name === 'AskUserQuestion');
  // The answer to a question ends it; other finished tools say nothing new.
  if (event === 'PostToolUse' && !last?.asked) return null;
  if (event === 'PreToolUse' && !asks && last) {
    // A background helper that works on after the end must not bring the bug back.
    if (ENDS.has(last.e) && input.agent_id) return null;
    if (last.failed && now - last.at < BACK_OFF) return null;
    // Tool calls only keep a long task alive, or say that it goes on after all.
    if (!last.failed && !last.asked && !ENDS.has(last.e) && now - last.at < BEAT) return null;
  }
  return {
    v: 1, e: event, s: hash(input.session_id, 16), p: label(where),
    ...(event === 'PreToolUse' && asks ? { t: 'AskUserQuestion' } : {}),
  };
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
  const body = message(input, last, now, { cwd: env.CLAUDE_PROJECT_DIR || input.cwd, mounts });
  if (!body) return;
  // The end of a task is worth a second try: without it the bug works on for half an hour.
  const sent = post(channel, body) || (ENDS.has(body.e) && post(channel, body));
  const asked = body.e === 'PermissionRequest' || Boolean(body.t);
  fs.writeFileSync(stamp, JSON.stringify({ at: now, e: body.e, asked, failed: !sent }));
}

module.exports = { EVENTS, BEAT, BACK_OFF, label, message, run };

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
