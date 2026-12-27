// Which session each bug stands for, its colour and its label. The pet itself is one session's bug;
// the others get a bug of their own beside it. Sessions of one project share a colour, a place and
// a manager.
const { SESSION_COLORS, findProject, remember, paint } = require('./projects');
const { DEFAULT_SYMBOL } = require('./symbols');

const SHOWN = 5; // bugs for sessions, the pet included; the rest are counted in a badge
const LABEL_MAX = 12; // characters of a session's label

function cut(text, max) {
  const chars = [...text];
  return chars.length <= max ? text : `${chars.slice(0, max - 1).join('').trimEnd()}\u2026`;
}

const shortLabel = (title) => cut(title || 'Claude', LABEL_MAX);
const keyOf = (folder) => folder?.toLowerCase() ?? null; // Windows folder names

function createRoster() {
  let mainId = null;
  let shown = []; // ids of the other sessions that have a bug
  const numbers = new Map(); // id -> { project, n }: the N of «гілка N», for as long as it is open

  // sessions: the busy ones, longest first. helpers: agent ids of the running subagents.
  // mainColor: the pet's own colour. known: the projects from the settings. open: ids of the
  // sessions that are not closed, busy or not.
  function update(sessions, helpers, mainColor, known = [], open = new Set()) {
    const byId = new Map(sessions.map((s) => [s.id, s]));
    // The pet stays with its session; when that one is done it takes over the next.
    if (!byId.has(mainId)) mainId = shown.find((id) => byId.has(id)) ?? sessions[0]?.id ?? null;
    const others = sessions.filter((s) => s.id !== mainId);

    shown = shown.filter((id) => id !== mainId && byId.has(id));
    for (const s of others) if (shown.length < SHOWN - 1 && !shown.includes(s.id)) shown.push(s.id);
    // A waiting session must be seen: it takes the place of one that is only working.
    for (const s of others) {
      if (s.state !== 'ask' || shown.includes(s.id)) continue;
      const at = shown.map((id) => byId.get(id).state).lastIndexOf('work');
      if (at >= 0) shown[at] = s.id;
    }

    const folders = [...new Set(sessions.map((s) => s.folder).filter(Boolean))];
    const projects = remember(known, folders);
    const colors = paint(projects, folders, mainColor);
    const colorOf = (id) => colors.get(byId.get(id)?.folder) ?? mainColor;
    // Side by side by project, the pet's own project next to the pet.
    const projectOf = (id) => keyOf(byId.get(id)?.folder);
    const order = [...new Set([mainId, ...shown].map(projectOf))];
    const placed = [...shown].sort((a, b) => order.indexOf(projectOf(a)) - order.indexOf(projectOf(b)));

    const several = sessions.length > 1;

    for (const id of numbers.keys()) if (!byId.has(id) && !open.has(id)) numbers.delete(id);
    for (const s of sessions) {
      const project = keyOf(s.folder);
      if (!s.folder || numbers.get(s.id)?.project === project) continue;
      const used = new Set([...numbers.values()].filter((v) => v.project === project).map((v) => v.n));
      let n = 1;
      while (used.has(n)) n += 1;
      numbers.set(s.id, { project, n });
    }
    // The project is on its manager: a session is told by its title, else by its number.
    // null: nothing to tell it apart from, so the pet keeps its own name.
    function labelOf(s) {
      if (!s.folder) return several ? shortLabel(s.title) : null;
      const named = findProject(projects, s.folder)?.name;
      if (s.title && s.title !== s.folder && s.title !== named) return shortLabel(s.title);
      return several ? `гілка ${numbers.get(s.id).n}` : null;
    }

    const main = byId.get(mainId);
    const owner = new Map(sessions.flatMap((s) => s.helpers.map((agent) => [agent, s.id])));
    // A manager for every project that has a bug: the pet's session, another session or a helper.
    const managers = new Map();
    for (const id of [mainId, ...placed, ...helpers.map((agent) => owner.get(agent))]) {
      const key = projectOf(id);
      if (!key || managers.has(key)) continue;
      const { folder } = byId.get(id);
      const project = findProject(projects, folder);
      managers.set(key, { key, color: colorOf(id), name: project?.name || folder, symbol: project?.symbol ?? DEFAULT_SYMBOL });
    }
    return {
      state: main?.state ?? 'idle',
      color: colorOf(mainId),
      label: main ? labelOf(main) : null,
      desks: placed.map((id) => ({
        id, project: projectOf(id), color: colorOf(id), label: labelOf(byId.get(id)), asking: byId.get(id).state === 'ask',
        ...(byId.get(id).cloud ? { cloud: true } : {}),
      })),
      extra: Math.max(0, others.length - shown.length),
      helpers: helpers.map((id) => ({
        id, project: projectOf(owner.get(id)), color: colorOf(owner.get(id)),
        ...(byId.get(owner.get(id))?.cloud ? { cloud: true } : {}),
      })),
      managers: [...managers.values()],
      // The pet's own session, when its project's manager may come to it.
      own: main?.folder ? { id: mainId, project: projectOf(mainId), asking: main.state === 'ask' } : null,
      cloud: Boolean(main?.cloud), // the pet's own session runs in the cloud
      projects, // the same list as known when no project is new
    };
  }

  return { update };
}

module.exports = { SHOWN, LABEL_MAX, SESSION_COLORS, shortLabel, createRoster };
