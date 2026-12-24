// The manager bug: walks along the desks, hands a task paper to every newcomer and now and then
// scolds somebody. Pure: time, desks and chance come in from outside.
(function () {
  const SPEED = 0.12; // px per ms
  const PAPER_MS = 1600;
  const SCOLD_MS = 2200;
  const LOOK_MS = [1500, 4000]; // standing at a desk
  const SCOLD_CHANCE = 0.25;

  // desks: [{ key, x, ready, quiet }] - x is where to stand, ready: somebody sits there,
  // quiet: never scold here. from: the screen edge it comes from. present: is it needed?
  // m: what the last call returned (null before it came). Returns null once it has left.
  function stepManager(m, { now, present, desks, from, rng = Math.random }) {
    if (!m && !present) return null;
    const next = m ? { ...m } : { x: from, at: now, key: null, goal: null, action: null, until: 0, served: [], flip: false };
    const dt = Math.max(0, Math.min(200, now - next.at));
    next.at = now;
    next.served = next.served.filter((key) => desks.some((d) => d.key === key));

    const newcomer = present && desks.find((d) => d.ready && !next.served.includes(d.key));
    if (!present) {
      next.action = null;
      next.goal = 'leave';
    } else {
      if (next.goal === 'leave') next.goal = null;
      if (next.action && now >= next.until) next.action = null;
      if (newcomer && next.goal !== 'paper' && next.action !== 'paper') {
        Object.assign(next, { goal: 'paper', key: newcomer.key, action: null });
      } else if (!next.action && !next.goal) {
        const others = desks.filter((d) => d.ready && d.key !== next.key);
        if (others.length > 0) Object.assign(next, { goal: 'visit', key: others[Math.floor(rng() * others.length)].key });
        else if (desks.some((d) => d.ready)) Object.assign(next, { goal: 'visit', key: desks.find((d) => d.ready).key });
      }
    }

    const desk = desks.find((d) => d.key === next.key);
    if (next.goal && next.goal !== 'leave' && !desk) next.goal = null; // it left meanwhile
    const target = next.goal === 'leave' ? from : next.goal ? desk.x : next.x;
    next.moving = !next.action && Math.abs(target - next.x) > 0.5;
    if (next.moving) {
      const step = Math.min(Math.abs(target - next.x), SPEED * dt);
      next.flip = target < next.x;
      next.x += Math.sign(target - next.x) * step;
    } else if (next.goal === 'leave') {
      return null;
    } else if (next.goal) {
      const paper = next.goal === 'paper';
      const scold = !paper && !desk.quiet && rng() < SCOLD_CHANCE;
      next.action = paper ? 'paper' : scold ? 'scold' : 'look';
      next.until = now + (paper ? PAPER_MS : scold ? SCOLD_MS : LOOK_MS[0] + rng() * (LOOK_MS[1] - LOOK_MS[0]));
      if (paper) next.served = [...next.served, desk.key];
      next.flip = false; // the desk is to its right
      next.goal = null;
    }
    // What it holds or says.
    next.paper = next.goal === 'paper' || next.action === 'paper';
    next.given = next.action === 'paper' ? 1 - Math.max(0, next.until - now) / PAPER_MS : 0;
    return next;
  }

  const api = { SPEED, PAPER_MS, SCOLD_MS, stepManager };
  if (typeof module !== 'undefined') module.exports = api;
  else window.Manager = api;
})();
