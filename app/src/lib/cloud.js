// Reads what the cloud plugin reports (see ../cloud-send.js). Only asks ntfy.sh, only while switched
// on; what comes back is untrusted: anyone who knows the channel's name may write to it.
const crypto = require('node:crypto');
const { cleanName } = require('./names');

const HOST = 'https://ntfy.sh';
const EVERY = 20 * 1000;
const WAIT_MOST = 5 * 60 * 1000; // between tries while it does not answer
const FIRST = '30m'; // how far back the first look goes
const BODY_MOST = 512 * 1024;
const LINES_MOST = 200; // of one answer: the newest
const { EVENTS: SENT, AGENT_EVENTS } = require('../cloud-send');
const EVENTS = new Set([...SENT, ...AGENT_EVENTS]);

const newChannel = () => `zhuchok-${crypto.randomBytes(20).toString('hex')}`;
const isChannel = (value) => typeof value === 'string' && /^zhuchok-[0-9a-f]{40}$/.test(value);

// One line of the answer -> { id, at, event } (event null: nothing for the pet), or null.
function readLine(line, now) {
  let outer;
  let inner;
  try {
    outer = JSON.parse(line);
  } catch {
    return null;
  }
  if (outer?.event !== 'message' || !/^[A-Za-z0-9]{1,32}$/.test(outer.id)) return null;
  const at = Number.isFinite(outer.time) ? Math.min(now, outer.time * 1000) : now;
  try {
    inner = JSON.parse(outer.message);
  } catch {
    inner = null;
  }
  const project = cleanName(inner?.p, 40);
  const agent = AGENT_EVENTS.includes(inner?.e);
  if (inner?.v !== 1 || !EVENTS.has(inner.e) || !/^[0-9a-f]{16}$/.test(inner.s) || !project
    || (agent && !/^[0-9a-f]{16}$/.test(inner.a))) {
    return { id: outer.id, at, event: null };
  }
  const event = {
    hook_event_name: inner.e, session_id: `cloud:${inner.s}`, cloud: true,
    session_folder: project, session_folder_source: 'project',
    ...(inner.t === 'AskUserQuestion' ? { tool_name: inner.t } : {}),
    ...(agent ? { agent_id: `cloud:${inner.a}` } : {}),
  };
  return { id: outer.id, at, event };
}

// The answer's text, given up on when it is larger than a real channel could be.
async function bounded(answer) {
  if (!answer.body?.getReader) return (await answer.text()).slice(-BODY_MOST);
  const reader = answer.body.getReader();
  const parts = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return Buffer.concat(parts).toString('utf8');
    size += value.length;
    if (size > BODY_MOST) {
      await reader.cancel();
      throw new Error('too large an answer');
    }
    parts.push(value);
  }
}

// onEvents: a list of { at, event }, oldest first. status(): for the settings window.
function createCloud({ onEvents, onChange = () => {}, fetch = globalThis.fetch, timers = globalThis, now = Date.now }) {
  let channel = null; // null: not listening
  let followed = null; // the channel `since` belongs to
  let since = FIRST;
  let timer = null;
  let busy = null; // the running look's AbortController
  let wait = EVERY;
  let heard = null; // when the last signal came
  let problem = '';

  async function look() {
    const controller = new AbortController();
    busy = controller;
    const mine = channel;
    const limit = timers.setTimeout(() => controller.abort(), 10 * 1000);
    try {
      const answer = await fetch(`${HOST}/${mine}/json?poll=1&since=${since}`, { signal: controller.signal, redirect: 'error' });
      if (!answer.ok) throw new Error(`HTTP ${answer.status}`);
      const text = await bounded(answer);
      if (controller.signal.aborted) return;
      const lines = text.split('\n').slice(-LINES_MOST).map((line) => readLine(line, now())).filter(Boolean);
      if (lines.length > 0) since = lines.at(-1).id;
      const events = lines.filter((l) => l.event).map(({ at, event }) => ({ at, event }));
      if (events.length > 0) {
        heard = events.at(-1).at;
        onEvents(events);
      }
      if (events.length > 0 || problem) onChange();
      problem = '';
      wait = EVERY;
    } catch (err) {
      if (mine !== channel) return;
      // A channel so full that it cannot be read is left behind.
      if (err.message === 'too large an answer') since = `${Math.floor(now() / 1000)}`;
      problem = err.message;
      onChange();
      wait = Math.min(WAIT_MOST, wait * 2);
    } finally {
      timers.clearTimeout(limit);
      if (busy === controller) {
        busy = null;
        if (channel) timer = timers.setTimeout(look, wait);
      }
    }
  }

  // Called whenever a setting or the pause changes.
  function update({ enabled, channel: next, paused }) {
    const want = enabled && !paused && isChannel(next) ? next : null;
    if (want === channel) return;
    timers.clearTimeout(timer);
    busy?.abort();
    busy = null;
    channel = want;
    if (want && want !== followed) {
      followed = want;
      since = FIRST;
    }
    wait = EVERY;
    problem = '';
    if (channel) look();
  }

  const status = () => ({ listening: channel !== null, heard, problem });

  return { update, status };
}

module.exports = { EVERY, newChannel, isChannel, readLine, createCloud };
