// The manager bugs, one for each project: each walks along its project's desks, hands a task paper
// to every newcomer, now and then scolds somebody and takes a break at its own little table. Also the name over it. Pure: time, desks,
// chance and text measuring come in from outside.
(function () {
  const SPEED = 0.12; // px per ms
  const PAPER_MS = 1600;
  const SCOLD_MS = 2200;
  const LOOK_MS = [1500, 4000]; // standing at a desk
  const SCOLD_CHANCE = 0.25;
  const REST_EVERY = [40 * 1000, 100 * 1000]; // between two breaks at the table
  const REST_MS = 9000;
  const CLEAR = 68; // two managers never stop closer than this
  const LABEL = 116; // CSS px: the widest the name over a manager gets
  const ENTRY_GAP = LABEL + 4; // the next one sets off from the edge when the last one is this far in

  const isClear = (x, taken) => taken.every((other) => Math.abs(other - x) >= CLEAR);

  const between = ([low, high], rng) => low + rng() * (high - low);

  // desks: [{ key, x, ready, quiet, flip }] - x is where to stand, ready: somebody sits there,
  // quiet: never scold here, flip: the desk is to its left. taken: where the other managers stand
  // or are heading; firm: the same without those on an errand. from: the screen edge it comes from. present: is it needed?
  // table: gives the free spot for a break nearest to x, or null; without it there are no breaks.
  // extras: may it do anything besides its work (a break, a talk, a visit of the director)?
  // An errand is such a thing: { kind, x, ms or end, flip }, where kind becomes the action.
  // m: what the last call returned (null before it came). Returns null once it has left.
  function stepManager(m, { now, present, desks, from, taken = [], firm = taken, rng = Math.random, table = null, extras = true }) {
    if (!m && !present) return null;
    const next = m ? { ...m } : { x: from, at: now, key: null, goal: null, action: null, until: 0, served: [], flip: false };
    const dt = Math.max(0, Math.min(200, now - next.at));
    next.at = now;
    next.served = next.served.filter((key) => desks.some((d) => d.key === key));
    // After a time with no breaks each waits anew, so that they do not all leave at once.
    if (!extras) next.restAt = null;
    else if (table) next.restAt ??= now + between(REST_EVERY, rng);
    if (next.errand && !extras) {
      if (next.goal === 'errand') next.goal = null;
      else next.action = null;
      next.errand = null;
    }

    const open = desks.filter((d) => d.ready && isClear(d.x, taken));
    // A newcomer is not kept waiting by somebody's break, talk or visit.
    const newcomer = present && desks.find((d) => d.ready && isClear(d.x, firm) && !next.served.includes(d.key));
    if (!present) {
      next.errand = null;
      next.action = null;
      next.goal = 'leave';
    } else {
      if (next.goal === 'leave') next.goal = null;
      if (next.action && now >= next.until) {
        next.action = null;
        next.errand = null;
      }
      if (newcomer && next.goal !== 'paper' && next.action !== 'paper') {
        Object.assign(next, { goal: 'paper', key: newcomer.key, action: null, errand: null });
      } else if (!next.action && !next.goal) {
        const spot = table && extras && now >= next.restAt ? table(next.x) : null;
        const others = open.filter((d) => d.key !== next.key);
        if (spot !== null) {
          next.restAt = now + REST_MS + between(REST_EVERY, rng);
          Object.assign(next, { goal: 'errand', errand: { kind: rng() < 0.5 ? 'tea' : 'phone', x: spot, ms: REST_MS } });
        } else if (others.length > 0) Object.assign(next, { goal: 'visit', key: others[Math.floor(rng() * others.length)].key });
        else if (open.length > 0) Object.assign(next, { goal: 'visit', key: open[0].key });
      }
    }

    const desk = desks.find((d) => d.key === next.key);
    if ((next.goal === 'paper' || next.goal === 'visit') && !desk) next.goal = null; // it left meanwhile
    const target = next.goal === 'leave' ? from : next.goal === 'errand' ? next.errand.x : next.goal ? desk.x : next.x;
    next.moving = !next.action && Math.abs(target - next.x) > 0.5;
    if (next.moving) {
      const step = Math.min(Math.abs(target - next.x), SPEED * dt);
      next.flip = target < next.x;
      next.x += Math.sign(target - next.x) * step;
    } else if (next.goal === 'leave') {
      return null;
    } else if (next.goal === 'errand') {
      const { kind, ms, end, flip = false } = next.errand;
      Object.assign(next, { action: kind, until: end ?? now + ms, flip, goal: null });
    } else if (next.goal) {
      const paper = next.goal === 'paper';
      const scold = !paper && !desk.quiet && rng() < SCOLD_CHANCE;
      next.action = paper ? 'paper' : scold ? 'scold' : 'look';
      next.until = now + (paper ? PAPER_MS : scold ? SCOLD_MS : LOOK_MS[0] + rng() * (LOOK_MS[1] - LOOK_MS[0]));
      if (paper) next.served = [...next.served, desk.key];
      next.flip = Boolean(desk.flip); // turned to the desk
      next.goal = null;
    }
    // What it holds or says.
    next.paper = next.goal === 'paper' || next.action === 'paper';
    next.given = next.action === 'paper' ? 1 - Math.max(0, next.until - now) / PAPER_MS : 0;
    return next;
  }

  // Where a manager stands or is heading, or null when it is on its way out.
  function claimOf(m, desks) {
    if (m.goal === 'leave') return null;
    if (m.goal === 'errand') return m.errand.x;
    return (m.goal && desks.find((d) => d.key === m.key)?.x) ?? m.x;
  }

  // managers: Map of project key -> manager, as returned last time. teams: [{ key, color, name,
  // symbol }], the projects that need one now. desks: as for stepManager, each with its project.
  // also: other places to keep off (the director's). No more than one is on a break at a time.
  function stepManagers(managers, { now, teams, desks, from, rng = Math.random, table = null, extras = true, also = [] }) {
    const next = new Map(managers);
    for (const key of new Set([...next.keys(), ...teams.map((team) => team.key)])) {
      const team = teams.find((t) => t.key === key);
      const before = next.get(key) ?? null;
      const own = desks.filter((d) => d.project === key);
      const others = [...next].filter(([other]) => other !== key).map(([, m]) => m);
      const claims = (list) => list.map((m) => claimOf(m, desks)).filter((x) => x !== null);
      const taken = [...claims(others), ...also];
      const firm = claims(others.filter((m) => !m.errand));
      const resting = others.some((m) => m.errand?.kind === 'tea' || m.errand?.kind === 'phone');
      // It comes only when there is a desk to go to, and not on top of one that is just coming.
      if (!before && (!own.some((d) => d.ready && isClear(d.x, firm))
        || [...next.values()].some((m) => m.moving && Math.abs(m.x - from) < ENTRY_GAP))) continue;
      const m = stepManager(before, {
        now, present: Boolean(team), desks: own, from, taken, firm, rng, extras, table: table && ((x) => (resting ? null : table(x, taken))),
      });
      if (m) next.set(key, { ...m, team: team ?? before.team });
      else next.delete(key);
    }
    return next;
  }

  // A name on at most two lines, cut with an ellipsis. measure: width of a text. first: the room on
  // the first line, which the symbol shares. second: the room on the second.
  function wrapName(name, measure, first, second) {
    const chars = [...name];
    if (measure(name) <= first) return [name];
    let end = 1;
    while (end < chars.length && measure(chars.slice(0, end + 1).join('')) <= first) end += 1;
    const after = (at) => chars.slice(at).join('').trim();
    // Between words, unless only breaking inside one lets the whole name fit.
    const space = chars.lastIndexOf(' ', end);
    if (space > 0 && (measure(after(space)) <= second || measure(after(end)) > second)) end = space;
    const line = chars.slice(0, end).join('').trim();
    const rest = after(end);
    if (measure(rest) <= second) return [line, rest];
    const left = [...rest];
    const cut = () => `${left.join('').trimEnd()}\u2026`;
    while (left.length > 1 && measure(cut()) > second) left.pop();
    return [line, cut()];
  }

  // Centres for labels so that they stay between left and right and off one another.
  // labels: [{ centre, width }]. Returns the new centres in the same order.
  function spreadLabels(labels, left, right, gap = 2) {
    const centres = labels.map((l) => l.centre);
    const order = labels.map((_, i) => i).sort((a, b) => centres[a] - centres[b]);
    let edge = left;
    for (const i of order) {
      centres[i] = Math.max(centres[i], edge + labels[i].width / 2);
      edge = centres[i] + labels[i].width / 2 + gap;
    }
    edge = right;
    for (const i of order.reverse()) {
      centres[i] = Math.min(centres[i], edge - labels[i].width / 2);
      edge = centres[i] - labels[i].width / 2 - gap;
    }
    return centres;
  }

  const api = { SPEED, PAPER_MS, SCOLD_MS, CLEAR, ENTRY_GAP, LABEL, claimOf, stepManager, stepManagers, wrapName, spreadLabels };
  if (typeof module !== 'undefined') module.exports = api;
  else window.Manager = api;
})();
