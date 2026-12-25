// Subagent helpers: who sits where, when they walk, and where the row is.
// Loaded by the main process and by the helpers window.
(function () {
  const MAX = 5;
  const SEAT = { width: 48, height: 64 }; // CSS px: a desk at half size and room for a bubble above
  const DESKS = 4; // other sessions' bugs beside the pet
  const DESK = { width: 80 }; // a full size desk and a gap
  const BADGE = 30; // the «+N» after the desks
  const TALL = 108; // the window: a full size desk with its label above
  const SPEED = 0.12; // px per ms
  const ASIDE = 30; // past the pet's edge: the middle of the manager that comes to the pet
  const BOSS = { left: 15, mid: 36, right: 87, room: 116 }; // the manager's picture around its position, the widest name (LABEL)
  const STAGGER = 600; // ms between two helpers setting off, so they do not walk on top of each other

  // 0 = just outside the screen, 1 = at the desk. A helper leaving halfway turns back from there.
  function progress({ entered, left, walk }, now) {
    const clamp = (v) => Math.max(0, Math.min(1, v));
    if (left === null) return clamp((now - entered) / walk);
    return clamp(clamp((left - entered) / walk) - (now - left) / walk);
  }

  const gone = (helper, now) => helper.left !== null && progress(helper, now) === 0;

  // ids: the subagents that are running, oldest first. Those over the limit wait for a free seat.
  function updateCrew(crew, ids, now, walkFor, max = MAX) {
    const next = crew
      .map((h) => (h.left === null && !ids.includes(h.id) ? { ...h, left: now } : h))
      .filter((h) => !gone(h, now));
    for (const id of ids) {
      if (next.length >= max || next.some((h) => h.id === id)) continue;
      let seat = 0;
      while (next.some((h) => h.seat === seat)) seat += 1;
      const entered = Math.max(now, ...next.map((h) => h.entered + STAGGER));
      next.push({ id, seat, entered, left: null, walk: walkFor(seat) });
    }
    return next;
  }

  // Seats the bugs that stay in the order of ids, around the seats of those still walking away.
  function seatInOrder(crew, ids) {
    const taken = new Set(crew.filter((h) => h.left !== null).map((h) => h.seat));
    const seats = new Map();
    let seat = 0;
    for (const id of ids) {
      if (!crew.some((h) => h.id === id && h.left === null)) continue;
      while (taken.has(seat)) seat += 1;
      seats.set(id, seat);
      seat += 1;
    }
    return crew.map((h) => (h.left === null && seats.has(h.id) ? { ...h, seat: seats.get(h.id) } : h));
  }

  // The row goes beside the pet, and helpers walk in from the screen edge nearest to it.
  // gap: from the pet's middle to the first seat. desks: how many places the other sessions' bugs
  // take next to the pet (the subagent helpers sit beyond them). boss: a manager is around.
  // right: the pet is drawn right of the middle (its family is on the left), so its manager stands
  // on the right if there is room.
  // Returns the window and positions inside it.
  function rowLayout(pet, area, gap, { desks = 0, badge = false, boss = false, right: aside = 0 } = {}) {
    const centre = pet.x + pet.width / 2;
    const edge = centre < area.x + area.width / 2 ? -1 : 1;
    const wide = desks > 0;
    const row = MAX * SEAT.width + (wide ? DESKS * DESK.width + BADGE : 0);
    const room = (edge < 0 ? centre - area.x : area.x + area.width - centre) - gap;
    const side = room >= row ? edge : -edge;
    // The manager of the pet's project stands on the pet's other side. Without room there for its
    // name, between the pet and the row, which then starts further away.
    const behind = side > 0 ? centre - area.x : area.x + area.width - centre;
    const between = boss && (behind < gap + BOSS.room || (aside > 0 && side > 0));
    const start = gap + (between ? BOSS.room : 0);
    const petSide = between ? side : -side;
    const petSpot = Math.round(centre + petSide * (gap + ASIDE) - BOSS.mid);
    const place = (offset, width) => Math.round(side > 0 ? centre + start + offset : centre - start - offset - width);
    const offset = desks * DESK.width + (badge ? BADGE : 0);
    const seats = Array.from({ length: MAX }, (_, i) => place(offset + i * SEAT.width, SEAT.width));
    const deskSeats = Array.from({ length: wide ? DESKS : 0 }, (_, i) => place(i * DESK.width, DESK.width));
    const badgeAt = place(desks * DESK.width, BADGE);
    const from = edge < 0 ? area.x - (wide || boss ? DESK.width : SEAT.width) : area.x + area.width;
    // The picture, and the whole name beside the pet's desk.
    const atPet = boss ? [petSpot - BOSS.left, petSpot + BOSS.right, Math.round(centre + petSide * (gap + BOSS.room))] : [];
    const left = Math.max(area.x, Math.min(...seats, ...deskSeats, ...atPet, from) - SEAT.width); // a manager stands left of a desk
    const right = Math.min(area.x + area.width,
      Math.max(...seats.map((x) => x + SEAT.width), ...deskSeats.map((x) => x + DESK.width), ...atPet, from));
    return {
      bounds: { x: left, y: pet.y + pet.height - TALL, width: right - left, height: TALL },
      seats: seats.map((x) => x - left),
      desks: deskSeats.map((x) => x - left),
      badge: badgeAt - left,
      from: from - left,
      pet: Math.round(centre) - left,
      petSpot: petSpot - left,
      petFlip: petSide > 0, // the pet is to the manager's left
    };
  }

  // Long walks are hurried so a helper never takes more than a few seconds.
  const walkTime = (layout, seat, row = 'seats') => Math.max(800, Math.min(6000, Math.abs(layout[row][seat] - layout.from) / SPEED));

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

  const PLAY_EVERY = 20 * 1000;
  const PLAY_FOR = 6 * 1000;
  const FLIGHT = 1000; // ms from one helper to the other

  // Now and then two neighbours who are both at their desks toss a ball.
  // Returns { x, y, players: [seat, seat] } in CSS px inside the helpers window, or null.
  function ballAt(crew, seats, now) {
    if (now % PLAY_EVERY >= PLAY_FOR) return null;
    const seated = crew.filter((h) => h.left === null && progress(h, now) === 1).sort((a, b) => a.seat - b.seat);
    if (seated.length < 2) return null;
    const first = Math.floor(now / PLAY_EVERY) % (seated.length - 1);
    const [a, b] = [seated[first].seat, seated[first + 1].seat];
    const t = (now % FLIGHT) / FLIGHT;
    const p = Math.floor(now / FLIGHT) % 2 ? 1 - t : t; // there and back
    return {
      x: Math.round(seats[a] + (seats[b] - seats[a]) * p + SEAT.width / 2 - 3),
      y: Math.round(38 - 36 * 4 * p * (1 - p)),
      players: [a, b],
    };
  }

  const api = { ballAt, bubbleRects, DESKS, DESK, BADGE, TALL, MAX, SEAT, progress, gone, updateCrew, seatInOrder, rowLayout, walkTime };
  if (typeof module !== 'undefined') module.exports = api;
  else window.Crew = api;
})();
