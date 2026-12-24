// Which session each bug stands for, its colour and its label. The pet itself is one session's bug;
// the others get a bug of their own beside it.
const SHOWN = 5; // bugs for sessions, the pet included; the rest are counted in a badge
const LABEL_MAX = 12;
const SESSION_COLORS = ['teal', 'orange', 'green', 'pink', 'blue', 'yellow', 'red', 'purple'];
const REMEMBERED = 50; // sessions whose colour is kept while they are idle

function shortLabel({ title, folder } = {}) {
  const chars = [...(title || folder || 'Claude')];
  return chars.length <= LABEL_MAX ? chars.join('') : `${chars.slice(0, LABEL_MAX - 1).join('').trimEnd()}\u2026`;
}

function createRoster() {
  let mainId = null;
  let shown = []; // ids of the other sessions that have a bug
  const colors = new Map(); // session id -> its colour, so it comes back the same

  function colorFor(id, taken) {
    let color = colors.get(id);
    if (!color || taken.has(color)) {
      const free = SESSION_COLORS.filter((c) => !taken.has(c));
      color = free[0] ?? SESSION_COLORS[taken.size % SESSION_COLORS.length];
    }
    colors.delete(id); // newest last
    colors.set(id, color);
    if (colors.size > REMEMBERED) colors.delete(colors.keys().next().value);
    return color;
  }

  // sessions: the busy ones, longest first. helpers: agent ids of the running subagents.
  // mainColor: the pet's own colour.
  function update(sessions, helpers, mainColor) {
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

    const colorOf = new Map();
    const taken = new Set([mainColor]);
    if (mainId !== null) colorOf.set(mainId, mainColor);
    for (const id of [...shown, ...others.map((s) => s.id).filter((id) => !shown.includes(id))]) {
      const color = colorFor(id, taken);
      colorOf.set(id, color);
      taken.add(color);
    }

    const several = sessions.length > 1;
    const main = byId.get(mainId);
    const owner = new Map(sessions.flatMap((s) => s.helpers.map((agent) => [agent, s.id])));
    return {
      state: main?.state ?? 'idle',
      label: several ? shortLabel(main) : null, // alone, the pet keeps its own name
      desks: shown.map((id) => ({ id, color: colorOf.get(id), label: shortLabel(byId.get(id)), asking: byId.get(id).state === 'ask' })),
      extra: Math.max(0, others.length - shown.length),
      helpers: helpers.map((id) => ({ id, color: colorOf.get(owner.get(id)) ?? mainColor })),
      manager: several || helpers.length > 0,
    };
  }

  return { update };
}

module.exports = { SHOWN, LABEL_MAX, SESSION_COLORS, shortLabel, createRoster };
