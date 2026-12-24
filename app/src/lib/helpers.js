// Subagent helpers: who sits where, when they walk, and where the row is.
// Loaded by the main process and by the helpers window.
(function () {
  const MAX = 5;
  const SEAT = { width: 48, height: 64 }; // CSS px: a desk at half size and room for a bubble above
  const SPEED = 0.12; // px per ms
  const STAGGER = 600; // ms between two helpers setting off, so they do not walk on top of each other

  // 0 = just outside the screen, 1 = at the desk. A helper leaving halfway turns back from there.
  function progress({ entered, left, walk }, now) {
    const clamp = (v) => Math.max(0, Math.min(1, v));
    if (left === null) return clamp((now - entered) / walk);
    return clamp(clamp((left - entered) / walk) - (now - left) / walk);
  }

  const gone = (helper, now) => helper.left !== null && progress(helper, now) === 0;

  // ids: the subagents that are running, oldest first. Those over the limit wait for a free seat.
  function updateCrew(crew, ids, now, walkFor) {
    const next = crew
      .map((h) => (h.left === null && !ids.includes(h.id) ? { ...h, left: now } : h))
      .filter((h) => !gone(h, now));
    for (const id of ids) {
      if (next.length >= MAX || next.some((h) => h.id === id)) continue;
      let seat = 0;
      while (next.some((h) => h.seat === seat)) seat += 1;
      const entered = Math.max(now, ...next.map((h) => h.entered + STAGGER));
      next.push({ id, seat, entered, left: null, walk: walkFor(seat) });
    }
    return next;
  }

  // The row goes beside the pet, and helpers walk in from the screen edge nearest to it.
  // gap: from the pet's middle to the first seat. Returns the window and positions inside it.
  function rowLayout(pet, area, gap) {
    const centre = pet.x + pet.width / 2;
    const edge = centre < area.x + area.width / 2 ? -1 : 1;
    const row = MAX * SEAT.width;
    const room = (edge < 0 ? centre - area.x : area.x + area.width - centre) - gap;
    const side = room >= row ? edge : -edge;
    const seats = Array.from({ length: MAX }, (_, i) =>
      Math.round(side > 0 ? centre + gap + i * SEAT.width : centre - gap - (i + 1) * SEAT.width));
    const from = edge < 0 ? area.x - SEAT.width : area.x + area.width;
    const left = Math.max(area.x, Math.min(...seats, from));
    const right = Math.min(area.x + area.width, Math.max(...seats.map((x) => x + SEAT.width), from));
    return {
      bounds: { x: left, y: pet.y + pet.height - SEAT.height, width: right - left, height: SEAT.height },
      seats: seats.map((x) => x - left),
      from: from - left,
    };
  }

  // Long walks are hurried so a helper never takes more than a few seconds.
  const walkTime = (layout, seat) => Math.max(800, Math.min(6000, Math.abs(layout.seats[seat] - layout.from) / SPEED));

  // Now and then a seated helper says something short. Rectangles in CSS px, or none.
  function bubbleRects(now, seat) {
    const second = Math.floor(now / 1000) + seat * 4;
    if (second % 11 > 1) return [];
    const ink = '#534AB7';
    const symbols = [
      [[4, 5, 2, 2], [8, 5, 2, 2], [12, 5, 2, 2]], // ...
      [[8, 2, 2, 5], [8, 8, 2, 2]], // !
      [[8, 2, 2, 8], [5, 5, 8, 2]], // +
    ];
    const symbol = symbols[(Math.floor(second / 11) + seat) % symbols.length];
    return [
      [0, 0, 18, 12, '#888780'], [1, 1, 16, 10, '#FFFFFF'], [4, 12, 3, 2, '#888780'],
      ...symbol.map((r) => [...r, ink]),
    ];
  }

  const api = { bubbleRects, MAX, SEAT, progress, gone, updateCrew, rowLayout, walkTime };
  if (typeof module !== 'undefined') module.exports = api;
  else window.Crew = api;
})();
