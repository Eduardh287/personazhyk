// Subagent helpers: who sits where, when they walk, and where the row is.
// Loaded by the main process and by the helpers window.
(function () {
  const MAX = 5;
  const SEAT = { width: 48, height: 64 }; // CSS px: a desk at half size and room for a bubble above
  const DESKS = 4; // other sessions' bugs beside the pet
  // A full size desk and a gap a manager fits into; narrow: when the screen has no room for that.
  const DESK = { width: 104, narrow: 80 };
  const LEAD = 40; // before the first desk, so that its manager is not behind the pet
  const TABLE_ROOM = 200; // past the row, for a manager's table, a talk or a visit
  const BADGE = 30; // the «+N» after the desks
  const TALL = 126; // the window: a full size desk with the cloud of a cloud session and its label above
  const SPEED = 0.12; // px per ms
  const ASIDE = 40; // past the pet's edge: the middle of the manager that comes to the pet
  const BOSS = { left: 21, mid: 36, right: 93, room: 116 }; // the manager's picture (with its bubble) around its position, the widest name (LABEL)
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
  // right: how far right of the middle the pet is drawn (negative: left), its family being on the
  // other side. Its manager stands on the pet's side, so as not to stand by the family.
  // Returns the window and positions inside it.
  function rowLayout(pet, area, gap, { desks = 0, badge = false, boss = false, right: aside = 0 } = {}) {
    const centre = pet.x + pet.width / 2;
    const edge = centre < area.x + area.width / 2 ? -1 : 1;
    const wide = desks > 0;
    const row = MAX * SEAT.width + (wide ? DESKS * DESK.narrow + BADGE : 0); // the least it takes
    const room = (edge < 0 ? centre - area.x : area.x + area.width - centre) - gap;
    // Beside a feast the row is on the pet's side too: the family stays at the end, with nobody at it.
    const side = Math.sign(aside) || (room >= row ? edge : -edge);
    // The manager of the pet's project stands on the pet's other side. Without room there for its
    // name, between the pet and the row, which then starts further away.
    const behind = side > 0 ? centre - area.x : area.x + area.width - centre;
    const between = boss && (behind < gap + BOSS.room || aside * side > 0);
    const start = gap + (between ? BOSS.room : 0);
    const petSide = between ? side : -side;
    const petSpot = Math.round(centre + petSide * (gap + ASIDE) - BOSS.mid);
    // What the screen has past the start of the row, over the least it takes, goes to the managers:
    // room before the first desk (they stand on its left), then wider desks.
    const space = (side > 0 ? area.x + area.width - centre : centre - area.x) - start;
    const lead = boss && side > 0 && !between ? Math.max(0, Math.min(LEAD, space - row)) : 0;
    const deskWidth = Math.max(DESK.narrow, Math.min(DESK.width, Math.floor((space - lead - MAX * SEAT.width - BADGE) / DESKS)));
    const first = start + lead;
    const place = (offset, width) => Math.round(side > 0 ? centre + first + offset : centre - first - offset - width);
    const offset = desks * deskWidth + (badge ? BADGE : 0);
    const seats = Array.from({ length: MAX }, (_, i) => place(offset + i * SEAT.width, SEAT.width));
    const deskSeats = Array.from({ length: wide ? DESKS : 0 }, (_, i) => place(i * deskWidth, deskWidth));
    const badgeAt = place(desks * deskWidth, BADGE);
    const from = edge < 0 ? area.x - (wide || boss ? DESK.narrow : SEAT.width) : area.x + area.width;
    // The picture, and the whole name beside the pet's desk.
    const atPet = boss ? [petSpot - BOSS.left, petSpot + BOSS.right, Math.round(centre + petSide * (gap + BOSS.room))] : [];
    const spare = boss ? TABLE_ROOM : 0;
    const left = Math.max(area.x, Math.min(...seats, ...deskSeats, ...atPet, from) - SEAT.width - spare); // a manager stands left of a desk
    const right = Math.min(area.x + area.width,
      Math.max(...seats.map((x) => x + SEAT.width), ...deskSeats.map((x) => x + deskWidth), ...atPet, from) + spare);
    return {
      bounds: { x: left, y: pet.y + pet.height - TALL, width: right - left, height: TALL },
      seats: seats.map((x) => x - left),
      desks: deskSeats.map((x) => x - left),
      deskWidth,
      badge: badgeAt - left,
      from: from - left,
      pet: Math.round(centre) - left,
      petSpot: petSpot - left,
      petFlip: petSide > 0, // the pet is to the manager's left
    };
  }

  // Where the manager of a desk or of a helper's seat stands (x, its position), and the middle of
  // the worker there (at).
  const deskSpot = (seat, width) => ({ x: seat - 36, at: seat + width / 2 });
  const helperSpot = (seat) => ({ x: seat - 46, at: seat + SEAT.width / 2 });

  // For stepOffice, in screen coordinates: between which positions a manager fits with all it has
  // around it, and the room of the pet.
  const officeRoom = ({ origin, width, pet, petHalf }) => ({
    min: origin + BOSS.left, max: origin + width - BOSS.right, pet: { middle: origin + pet, half: petHalf },
  });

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

  const api = { deskSpot, helperSpot, officeRoom, BOSS, ballAt, bubbleRects, DESKS, DESK, BADGE, TALL, MAX, SEAT, progress, gone, updateCrew, seatInOrder, rowLayout, walkTime };
  if (typeof module !== 'undefined') module.exports = api;
  else window.Crew = api;
})();
