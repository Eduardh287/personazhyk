// The projects the pet has seen: what the owner calls them and which colour their bugs are.
// Kept in the settings as a list of { id, name, color, picked, symbol }: id is the folder name the
// hook sends, name the owner's own word for it ('' for none), picked says the owner chose the colour,
// symbol marks the project over its manager.
const { PROJECT_NAME_MAX, cleanName } = require('./names');
const { DEFAULT_SYMBOL, isSymbol } = require('./symbols');

const SESSION_COLORS = ['teal', 'orange', 'green', 'pink', 'blue', 'yellow', 'red', 'purple'];
const REMEMBERED = 30;

const same = (a, b) => a.toLowerCase() === b.toLowerCase(); // Windows folder names
const findProject = (list, id) => list.find((p) => same(p.id, id));

// The first of the colours that weighs least; weight: what one project of that colour counts for.
function leastUsed(colors, list, weight = () => 1) {
  const used = (color) => list.filter((p) => p.color === color).reduce((sum, p) => sum + weight(p), 0);
  return [...colors].sort((a, b) => used(a) - used(b))[0];
}

// Adds the projects not seen before, each with a colour of its own for good. Returns the same
// list when there is nothing new. ids: the folders of the busy sessions.
function remember(list, ids) {
  let next = list;
  for (const id of ids) {
    if (findProject(next, id)) continue;
    // Least used, counting a busy project far more than one that is away.
    const color = leastUsed(SESSION_COLORS, next, (p) => (ids.some((other) => same(other, p.id)) ? REMEMBERED : 1));
    next = [...next, { id, name: '', color, picked: false, symbol: DEFAULT_SYMBOL }];
    while (next.length > REMEMBERED) {
      // The oldest one the owner never touched goes first, then the oldest; never a busy one.
      const idle = (p) => !ids.some((other) => same(other, p.id));
      let old = next.findIndex((p) => !p.name && !p.picked && p.symbol === DEFAULT_SYMBOL && idle(p));
      if (old < 0) old = next.findIndex(idle);
      if (old < 0) break;
      next = next.toSpliced(old, 1);
    }
  }
  return next;
}

// The owner's change from the settings window: { id, name }, { id, symbol } or { id, color };
// color '' gives the choice back to the pet. Throws on anything else.
function editProject(list, change) {
  const { id, name, color, symbol } = change ?? {};
  const old = typeof id === 'string' ? findProject(list, id) : undefined;
  if (!old) throw new Error('unknown project');
  let next;
  if (typeof name === 'string') next = { ...old, name: cleanName(name, PROJECT_NAME_MAX) };
  else if (isSymbol(symbol)) next = { ...old, symbol };
  else if (color === '') next = { ...old, picked: false };
  else if (SESSION_COLORS.includes(color)) next = { ...old, color, picked: true };
  else throw new Error('unknown project setting');
  let result = list.map((p) => (p === old ? next : p));
  if (next.picked && color) {
    // The colour is this project's now: those that only had it by chance get another for good.
    for (const other of result) {
      if (other === next || other.picked || other.color !== color) continue;
      const free = SESSION_COLORS.filter((c) => !result.some((p) => p.picked && p.color === c));
      if (free.length === 0) break;
      result = result.map((p) => (p === other ? { ...p, color: leastUsed(free, result) } : p));
    }
  }
  return result;
}

// id -> colour for the busy projects. A project alone keeps the owner's colour of the pet, unless
// the owner gave the project one. Several get their own; two that happen to share one are told
// apart, the owner's choice and then the older project keeping it.
function paint(list, ids, mainColor) {
  const busy = list.filter((p) => ids.some((id) => same(id, p.id))).sort((a, b) => b.picked - a.picked);
  const held = new Set(busy.map((p) => p.color)); // a stand-in colour is nobody else's
  const taken = new Set();
  const colors = new Map();
  for (const p of busy) {
    let color = p.color;
    if (busy.length === 1 && !p.picked) color = mainColor;
    else if (!p.picked && taken.has(color)) {
      const free = SESSION_COLORS.filter((c) => !taken.has(c));
      color = free.find((c) => !held.has(c)) ?? free[0] ?? color;
    }
    taken.add(color);
    for (const id of ids) if (same(id, p.id)) colors.set(id, color);
  }
  return colors;
}

module.exports = { SESSION_COLORS, REMEMBERED, findProject, remember, editProject, paint };
