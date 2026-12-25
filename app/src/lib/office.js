// Office life around the managers: their breaks need a free spot, two of them now and then meet and
// talk, and the director now and then comes to one. Pure: time, places and chance come in from
// outside.
(function () {
  const Manager = typeof module !== 'undefined' ? require('./manager') : window.Manager;
  const { SPEED, CLEAR, claimOf, stepManagers } = Manager;

  const CHAT_EVERY = [30 * 1000, 90 * 1000];
  const CHAT_MS = 7000;
  const VISIT_EVERY = [2 * 60 * 1000, 5 * 60 * 1000]; // of managers being around
  const VISIT_MS = 6000;
  // A manager at its table is this far from a desk (middle to middle) and from where others stand.
  const TABLE_CLEAR = 90;
  const WORKER_CLEAR = 54; // from a worker's middle to that of somebody standing by
  const PET_CLEAR = 30; // past half of the pet's room, from a manager's middle
  const MIDDLE = 36; // from a manager's position to its middle

  const between = ([low, high], rng) => low + rng() * (high - low);

  // The position nearest to x, between min and max, that passes; null when there is none.
  function nearest(x, min, max, passes) {
    const start = Math.max(min, Math.min(max, x));
    for (let d = 0; d <= max - min; d += 8) {
      for (const p of [start - d, start + d]) if (p >= min && p <= max && passes(p)) return p;
    }
    return null;
  }

  const offPet = (x, pet) => !pet || Math.abs(x + MIDDLE - pet.middle) >= pet.half + PET_CLEAR;
  // Is it standing about or strolling, so that it may be asked for something else?
  const free = (m) => !m.paper && !m.errand && (!m.goal || m.goal === 'visit') && (!m.action || m.action === 'look');
  const send = (m, errand) => ({ ...m, goal: 'errand', action: null, errand });
  const release = (m) => ({ ...m, goal: null, action: null, errand: null });

  // Two places CLEAR apart, near to x, that both pass and are away from the others; or null.
  function pairAt(x, { min, max, passes, others }) {
    const fits = (p) => passes(p) && others.every((other) => Math.abs(other - p) >= CLEAR);
    const left = nearest(x - CLEAR / 2, min, max - CLEAR, (p) => fits(p) && fits(p + CLEAR));
    return left === null ? null : [left, left + CLEAR];
  }

  // Where the managers other than these stand or are heading.
  const claims = (managers, desks, but) => [...managers].filter(([key]) => !but.includes(key))
    .map(([, m]) => claimOf(m, desks)).filter((x) => x !== null);

  // Two free managers walk to one place and talk, facing each other.
  function meet(managers, { now, desks, min, max, stands, rng }) {
    const ready = [...managers].filter(([, m]) => free(m));
    if (ready.length < 2) return;
    const first = Math.floor(rng() * ready.length);
    const pair = [ready[first], ready[(first + 1) % ready.length]].sort(([, a], [, b]) => a.x - b.x);
    const others = claims(managers, desks, pair.map(([key]) => key));
    const spots = pairAt((pair[0][1].x + pair[1][1].x) / 2, { min, max, passes: stands, others });
    if (!spots) return;
    const walk = Math.max(...pair.map(([, m], i) => Math.abs(m.x - spots[i]))) / SPEED;
    pair.forEach(([key, m], i) => managers.set(key, send(m, {
      kind: 'chat', x: spots[i], end: now + walk + CHAT_MS, flip: i === 1, with: pair[1 - i][0],
    })));
  }

  // The director's walk to his place, what he does there and his way back. Returns him or null.
  function direct(director, managers, { now, from, stands, extras }) {
    const d = { ...director, at: now };
    const dt = Math.max(0, Math.min(200, now - director.at));
    const host = managers.get(d.key);
    const waiting = host?.errand?.kind === 'meet';
    // Called to a newcomer, gone, no time for visits or his place is taken: he leaves.
    if (d.stage !== 'go' && (!extras || !waiting || !stands(d.stand))) {
      d.stage = 'go';
      if (waiting) managers.set(d.key, release(host));
    }
    if (d.stage === 'talk' && now >= d.until) d.stage = 'go';
    const target = d.stage === 'come' ? d.stand : d.stage === 'go' ? from : d.x;
    d.moving = Math.abs(target - d.x) > 0.5;
    if (d.moving) {
      d.flip = target < d.x;
      d.x += Math.sign(target - d.x) * Math.min(Math.abs(target - d.x), SPEED * dt);
    } else if (d.stage === 'go') {
      return null;
    } else if (d.stage === 'come') {
      d.flip = host.errand.x < d.x;
      if (host.action === 'meet') Object.assign(d, { stage: 'talk', until: now + VISIT_MS }); // else he waits
    }
    // What he does: hands the folders over in the first half.
    d.given = d.stage === 'talk' ? Math.min(1, 2 * (1 - Math.max(0, d.until - now) / VISIT_MS)) : d.stage === 'go' ? d.given ?? 0 : 0;
    return d;
  }

  // Sends for the director: a free manager goes where both have room. Returns him, or null when
  // there is no such place.
  function arrive(managers, { now, desks, from, min, max, stands, rng }) {
    const ready = [...managers].filter(([, m]) => free(m));
    if (ready.length === 0) return null;
    const [key, host] = ready[Math.floor(rng() * ready.length)];
    const spots = pairAt(host.x, { min, max, passes: stands, others: claims(managers, desks, [key]) });
    if (!spots) return null;
    // He takes the place on the side he comes from.
    const [hostSpot, stand] = from < spots[0] ? [spots[1], spots[0]] : spots;
    const walk = Math.max(Math.abs(stand - from), Math.abs(hostSpot - host.x)) / SPEED;
    managers.set(key, send(host, { kind: 'meet', x: hostSpot, end: now + walk + VISIT_MS + 1000, flip: stand < hostSpot }));
    return { x: from, at: now, key, stand, stage: 'come', kind: rng() < 0.5 ? 'scold' : 'folders', moving: true, flip: stand < from, given: 0 };
  }

  // office: what the last call returned (null at first). teams, desks, from, rng: as for
  // stepManagers, each desk with at, its worker's middle. min, max: where a manager may stand with
  // all it has around it. pet: { middle, half }, the room the pet takes. extras: false while a
  // question waits or in the calm mode.
  function stepOffice(office, { now, teams, desks, from, rng = Math.random, min, max, pet, extras = true }) {
    const fits = (p, clear) => p >= min && p <= max && offPet(p, pet)
      && desks.every((d) => Math.abs(d.at - p - MIDDLE) >= clear);
    const stands = (p) => fits(p, WORKER_CLEAR); // may somebody stand and talk there?
    const tableFits = (p) => fits(p, TABLE_CLEAR) && desks.every((d) => Math.abs(d.x - p) >= TABLE_CLEAR);
    const table = (x, taken) => nearest(x, min, max,
      (p) => tableFits(p) && taken.every((other) => Math.abs(other - p) >= TABLE_CLEAR));
    let { chatAt = null, visitAt = null, director = null } = office ?? {};
    const managers = stepManagers(office?.managers ?? new Map(), {
      now, teams, desks, from, rng, table, extras, also: director && director.stage !== 'go' ? [director.stand] : [],
    });

    // A scene ends when its place is no longer free: the pet was moved, a desk appeared there or a
    // manager is taking a paper to it.
    const papers = [...managers.values()].filter((m) => m.goal === 'paper').map((m) => claimOf(m, desks));
    for (const [key, m] of managers) {
      if (!m.errand) continue;
      const rest = m.errand.kind === 'tea' || m.errand.kind === 'phone';
      if (!(rest ? tableFits : stands)(m.errand.x) || papers.some((x) => Math.abs(x - m.errand.x) < CLEAR)) {
        managers.set(key, release(m));
      }
    }
    // A talk takes two.
    for (const [key, m] of managers) {
      if (m.errand?.kind === 'chat' && managers.get(m.errand.with)?.errand?.with !== key) managers.set(key, release(m));
    }
    if (director) {
      director = direct(director, managers, { now, from, stands, extras });
      if (!director) visitAt = null;
    }
    if (!extras || managers.size === 0) return { managers, director, chatAt: null, visitAt: null };

    if (managers.size < 2) chatAt = null;
    else {
      chatAt ??= now + between(CHAT_EVERY, rng);
      if (now >= chatAt && !director) {
        meet(managers, { now, desks, min, max, stands, rng });
        chatAt = now + between(CHAT_EVERY, rng); // with no free place, not this time
      }
    }
    if (!director) {
      visitAt ??= now + between(VISIT_EVERY, rng);
      if (now >= visitAt) {
        director = arrive(managers, { now, desks, from, min, max, stands, rng });
        visitAt = director ? visitAt : now + between(VISIT_EVERY, rng);
      }
    }
    return { managers, director, chatAt, visitAt };
  }

  const api = { CHAT_EVERY, CHAT_MS, VISIT_EVERY, VISIT_MS, TABLE_CLEAR, WORKER_CLEAR, stepOffice };
  if (typeof module !== 'undefined') module.exports = api;
  else window.Office = api;
})();
