// What Claude is doing, put together from hook events of all sessions: 'ask' > 'work' > 'idle'.
const ASK_NOTIFICATIONS = new Set(['permission_prompt', 'elicitation_dialog', 'elicitation_url_dialog', 'agent_needs_input']);

// Forget what we have not heard about for this long (a crashed session never says goodbye).
const WORK_TTL = 30 * 60 * 1000;
const ASK_TTL = 60 * 60 * 1000;
// An open session that says nothing for this long is taken as closed.
const OPEN_TTL = 12 * 60 * 60 * 1000;
// Cloud signals come over a public service: only so many sessions of theirs are followed at once.
const CLOUD_MOST = 8;
const CLOUD_HELPERS_MOST = 10; // of one cloud session
// A helper in the cloud says it goes on every 10 minutes of work: silent for longer, its end got lost.
const CLOUD_HELPER_TTL = 25 * 60 * 1000;
// A start heard this soon after the same helper's end is the two signals arriving in the wrong order.
const LATE_START = 10 * 1000;

function createTracker() {
  // session_id -> { notice: time of a "needs you" notification or null, actors: Map,
  //   since: when it got busy, title, named (the title is the user's own), folder: for the label
  //   of its bug }.
  // An actor is the main conversation ('') or a subagent (its agent_id): { at, ask, started, paused }.
  // started is the time of SubagentStart; only those subagents get a helper.
  // tools: what the pending questions are about, one name each; their own results answer them.
  // paused: interrupted, so not counted until its next event.
  const sessions = new Map();
  const heard = new Map(); // session_id -> time of its last event, until it ends; idle ones too
  const left = new Map(); // agent_id of a cloud helper, or a cloud session -> when it ended

  function apply(event, now) {
    const { hook_event_name: name, session_id: id, agent_id: agent } = event;
    if (!name || !id) return;
    if (name === 'SessionEnd') {
      if (event.cloud === true) {
        for (const [key, at] of left) if (now - at > LATE_START) left.delete(key);
        left.set(id, now);
      }
      sessions.delete(id);
      heard.delete(id);
      return;
    }
    // Ended sessions stay in the list until the next look: only busy ones take a place.
    const taken = () => [...sessions.values()].filter((s) => s.cloud && stateOf(s) !== 'idle').length;
    if (event.cloud === true && !sessions.has(id) && taken() >= CLOUD_MOST) return;
    if (event.cloud === true && agent) {
      for (const [key, at] of left) if (now - at > LATE_START) left.delete(key);
      if (name === 'SubagentStop') left.set(agent, now);
      else if (left.has(agent) || left.has(id)) return;
      const actors = sessions.get(id)?.actors;
      if (name === 'SubagentStart' && actors && !actors.has(agent) && actors.size > CLOUD_HELPERS_MOST) return;
    }
    heard.set(id, now);
    const session = sessions.get(id) ?? { notice: null, actors: new Map(), since: now };
    sessions.set(id, session);
    if (event.cloud === true) session.cloud = true;
    if (['app', 'terminal', 'vscode'].includes(event.from)) session.from = event.from;
    if (/^[1-9]\d{0,9}$/.test(event.pid)) session.pid = Number(event.pid);
    // An event without a title (an older hook) keeps the one already known.
    // A title Claude Code made up never replaces the user's own.
    const made = event.session_title_source === 'ai';
    if (event.session_title && !(made && session.named)) {
      session.title = event.session_title;
      session.named = !made;
    }
    // The first events of a session come before its project's name is written, with the folder only.
    if (event.session_folder) {
      if (event.session_folder_source === 'project') session.folder = event.session_folder;
      else session.folder ??= event.session_folder;
    }
    if (name === 'Notification') {
      // Other notifications (idle reminder, login) say nothing about the state.
      if (ASK_NOTIFICATIONS.has(event.notification_type)) session.notice = now;
      return;
    }
    const actor = agent ?? '';
    const before = session.actors.get(actor);
    const result = name === 'PostToolUse' || name === 'PostToolUseFailure';
    const pending = (before?.ask && before.tools) || [];
    if (result && pending.length && event.tool_name) {
      // Tools run side by side: the question waits until each one asked about has its result.
      const at = pending.indexOf(event.tool_name);
      if (at < 0) return;
      if (pending.length > 1) {
        before.tools = pending.toSpliced(at, 1);
        return;
      }
    }
    session.notice = null;
    const set = (ask, started = before?.started, tools = []) => session.actors.set(actor, { at: now, ask, started, tools });
    const named = event.tool_name ? [event.tool_name] : [];

    if (name === 'UserPromptSubmit') {
      for (const other of session.actors.values()) other.ask = false; // background subagents go on
      set(false);
    } else if (name === 'PreToolUse') set(event.tool_name === 'AskUserQuestion', before?.started, named);
    else if (name === 'PermissionRequest') {
      // Claude Code's own question may be told of twice, but only one can be open.
      const again = event.tool_name === 'AskUserQuestion' && pending.includes(event.tool_name);
      set(true, before?.started, again ? pending : [...pending, ...named]);
    }
    else if (result) set(false);
    // In the cloud a start is repeated while the helper works: it keeps its place in the row.
    else if (name === 'SubagentStart' && agent) set(false, (event.cloud && before?.started) || now);
    else if (name === 'SubagentStop' && agent) session.actors.delete(agent);
    else if (name === 'Stop' || name === 'StopFailure') {
      session.actors.delete(actor);
      for (const other of session.actors.values()) other.ask = false;
    } else if (name === 'Interrupt') {
      // Esc: no Stop follows. Foreground subagents die without SubagentStop, background ones
      // go on, and we cannot tell which is which.
      session.actors.delete(actor);
      for (const other of session.actors.values()) Object.assign(other, { ask: false, paused: true });
    }
  }

  function prune(now) {
    for (const [id, session] of sessions) {
      if (session.notice !== null && now - session.notice > ASK_TTL) session.notice = null;
      for (const [key, actor] of session.actors) {
        const work = session.cloud && key !== '' ? CLOUD_HELPER_TTL : WORK_TTL;
        if (now - actor.at > (actor.ask ? ASK_TTL : work)) session.actors.delete(key);
      }
      if (session.notice === null && session.actors.size === 0) sessions.delete(id);
    }
  }

  const stateOf = (s) => {
    if (s.notice !== null || [...s.actors.values()].some((a) => a.ask)) return 'ask';
    return [...s.actors.values()].some((a) => !a.paused) ? 'work' : 'idle';
  };

  function state(now) {
    prune(now);
    const all = [...sessions.values()].map(stateOf);
    return all.includes('ask') ? 'ask' : all.includes('work') ? 'work' : 'idle';
  }

  // The sessions that work or wait, the one busy for longest first.
  function active(now) {
    prune(now);
    return [...sessions]
      .map(([id, s]) => ({
        id, state: stateOf(s), since: s.since, title: s.title, folder: s.folder, ...(s.cloud ? { cloud: true } : {}),
        helpers: [...s.actors].filter(([, a]) => a.started !== undefined && !a.paused).map(([key]) => key),
      }))
      .filter((s) => s.state !== 'idle')
      .sort((a, b) => a.since - b.since);
  }

  // agent_id of the running subagents, oldest first.
  function helpers(now) {
    prune(now);
    return [...sessions.values()]
      .flatMap((s) => [...s.actors])
      .filter(([, actor]) => actor.started !== undefined && !actor.paused)
      .sort(([, a], [, b]) => a.started - b.started)
      .map(([id]) => id);
  }

  // Ids of the sessions that are still open, busy or not.
  function alive(now) {
    for (const [id, at] of heard) if (now - at > OPEN_TTL) heard.delete(id);
    return new Set(heard.keys());
  }

  // The cloud was switched off: nothing more will be heard of its sessions.
  function dropCloud() {
    for (const [id, session] of sessions) {
      if (!session.cloud) continue;
      sessions.delete(id);
      heard.delete(id);
    }
  }

  // Moves every remembered time by `by` ms: the computer slept, or its clock was set back. Silence
  // is counted only in the time that somebody could have been heard.
  function shift(by) {
    for (const session of sessions.values()) {
      session.since += by;
      if (session.notice !== null) session.notice += by;
      for (const actor of session.actors.values()) {
        actor.at += by;
        if (actor.started !== undefined) actor.started += by;
      }
    }
    for (const [id, at] of heard) heard.set(id, at + by);
    for (const [key, at] of left) left.set(key, at + by);
  }

  // Where a session runs, for a click on its «?».
  function origin(id) {
    const s = sessions.get(id);
    return { id, from: s?.from, pid: s?.pid, cloud: Boolean(s?.cloud) };
  }

  return { apply, state, active, helpers, alive, dropCloud, shift, origin };
}

module.exports = { createTracker, CLOUD_MOST, CLOUD_HELPER_TTL, WORK_TTL, ASK_TTL, OPEN_TTL };
