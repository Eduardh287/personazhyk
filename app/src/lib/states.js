// What Claude is doing, put together from hook events of all sessions: 'ask' > 'work' > 'idle'.
const ASK_NOTIFICATIONS = new Set(['permission_prompt', 'elicitation_dialog', 'elicitation_url_dialog', 'agent_needs_input']);

// Forget what we have not heard about for this long (a crashed session never says goodbye).
const WORK_TTL = 30 * 60 * 1000;
const ASK_TTL = 60 * 60 * 1000;

function createTracker() {
  // session_id -> { notice: time of a "needs you" notification or null, actors: Map }.
  // An actor is the main conversation ('') or a subagent (its agent_id): { at, ask, started, paused }.
  // started is the time of SubagentStart; only those subagents get a helper.
  // paused: interrupted, so not counted until its next event.
  const sessions = new Map();

  function apply(event, now) {
    const { hook_event_name: name, session_id: id, agent_id: agent } = event;
    if (!name || !id) return;
    if (name === 'SessionEnd') {
      sessions.delete(id);
      return;
    }
    const session = sessions.get(id) ?? { notice: null, actors: new Map() };
    sessions.set(id, session);
    if (name === 'Notification') {
      // Other notifications (idle reminder, login) say nothing about the state.
      if (ASK_NOTIFICATIONS.has(event.notification_type)) session.notice = now;
      return;
    }
    session.notice = null;
    const actor = agent ?? '';
    const set = (ask, started = session.actors.get(actor)?.started) => session.actors.set(actor, { at: now, ask, started });

    if (name === 'UserPromptSubmit') {
      for (const other of session.actors.values()) other.ask = false; // background subagents go on
      set(false);
    } else if (name === 'PreToolUse') set(event.tool_name === 'AskUserQuestion');
    else if (name === 'PermissionRequest') set(true);
    else if (name === 'PostToolUse' || name === 'PostToolUseFailure') set(false);
    else if (name === 'SubagentStart' && agent) set(false, now);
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
        if (now - actor.at > (actor.ask ? ASK_TTL : WORK_TTL)) session.actors.delete(key);
      }
      if (session.notice === null && session.actors.size === 0) sessions.delete(id);
    }
  }

  function state(now) {
    prune(now);
    const all = [...sessions.values()];
    if (all.some((s) => s.notice !== null || [...s.actors.values()].some((a) => a.ask))) return 'ask';
    return all.some((s) => [...s.actors.values()].some((a) => !a.paused)) ? 'work' : 'idle';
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

  return { apply, state, helpers };
}

module.exports = { createTracker, WORK_TTL, ASK_TTL };
