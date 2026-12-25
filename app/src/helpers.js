const { GRIDS, PALETTES, cellScale, petRects, recolor, question } = window.Pet;
const { SEAT, DESK, BADGE, progress, gone, bubbleRects, ballAt } = window.Crew;
const { LABEL, stepManagers, wrapName, spreadLabels } = window.Manager;
const { symbolCells } = window.Symbols;

const NAME_LINE = 11; // CSS px: each further line of the name over a manager
const NAME_FONT = 10;
const ICON = 10; // CSS px: the symbol and the space after it
const HELPER_CELL = 2; // smaller than the pet and the other sessions' bugs
const BUSY_MS = 14; // while somebody walks: every screen frame, but no more than about 60 a second
const RESTING_MS = 100;
const canvas = document.getElementById('crew');
const ctx = canvas.getContext('2d');
let message = { crew: [], desks: [], seats: [], deskSeats: [], badge: 0, extra: 0, from: 0, origin: 0, managers: [], own: null };
let managers = new Map(); // project key -> its manager
const places = new Map(); // key -> screen x as drawn, so that a changed layout slides instead of jumping
let painted = '';
let timer = null;
let nextFrame = null;
let drawnAt = 0;
let ease = 0.35; // how much of the way a sliding desk covers in one draw

const dpr = () => window.devicePixelRatio;
const px = (v) => Math.round(v * dpr());

function place(key, target) {
  const x = message.origin + target;
  const was = places.get(key);
  const now = was === undefined || Math.abs(x - was) > 400 || Math.abs(x - was) < 1 ? x : was + (x - was) * ease;
  places.set(key, now);
  return now - message.origin;
}

// A scene as rectangles, with its bottom left corner at (left, bottom), in device pixels.
function addScene(ops, frame, left, bottom, cell, rects = petRects(frame)) {
  const grid = GRIDS[frame.scene];
  const scale = cellScale(dpr(), cell);
  const at = (v, origin) => Math.round((v - origin) * scale);
  const top = bottom - grid.h * scale;
  for (const [x, y, w, h, color] of rects) {
    ops.push([left + at(x, grid.x), top + at(y, grid.y),
      at(x + w, grid.x) - at(x, grid.x), at(y + h, grid.y) - at(y, grid.y), color]);
  }
}

const walking = (tick, color) => ({ scene: 'stand', step: tick % 2, dy: tick % 2 ? -0.5 : 0, color });

// A name on a light pill, centred above a desk.
function addLabel(ops, text, centre, top) {
  ops.push({ label: text, centre, top: Math.max(px(message.roof ?? 0), top) }); // never above the screen
}

const nameFont = () => `600 ${px(NAME_FONT)}px "Segoe UI", sans-serif`;

// The names over the managers: the project's symbol and name on a light pill. Those of standing
// managers make room for one another, for the pet's desk and for the «?» of a waiting one.
function addNames(ops, list, bottom, questions) {
  ctx.font = nameFont();
  const measure = (text) => ctx.measureText(text).width;
  const room = px(LABEL - 8);
  const scale = cellScale(dpr(), 3);
  const names = list.map((m) => {
    const lines = wrapName(m.team.name, measure, room - px(ICON), room);
    const widths = lines.map((line, i) => measure(line) + (i ? 0 : px(ICON)));
    // The middle of the bug is as far right of its position as that of a desk scene.
    const centre = px(m.x - message.origin) + (9 - GRIDS.work.x) * scale;
    return { m, lines, widths, centre, width: Math.min(px(LABEL), Math.ceil(Math.max(...widths)) + px(8)) };
  });
  const standing = names.filter((n) => !n.m.moving);
  for (const n of standing) {
    for (const q of questions) {
      // The bubble's left and right edges inside the scene of its desk.
      const [from, to] = [13.5, 20.5].map((x) => q.left + (x - GRIDS.ask.x) * scale);
      if (n.centre + n.width / 2 <= from || n.centre - n.width / 2 >= to) continue;
      n.centre = n.centre < (from + to) / 2 ? from - n.width / 2 : to + n.width / 2;
    }
  }
  for (const [group, left, right] of [
    [standing.filter((n) => n.centre < px(message.pet)), 0, px(message.pet - message.petHalf)],
    [standing.filter((n) => n.centre >= px(message.pet)), px(message.pet + message.petHalf), px(message.width)],
  ]) {
    spreadLabels(group, left, right, px(2)).forEach((centre, i) => { group[i].centre = centre; });
  }
  // Walking ones too are never cut off by the edge of the window.
  for (const n of names) n.centre = Math.max(n.width / 2, Math.min(n.centre, px(message.width) - n.width / 2));
  for (const { m, lines, widths, centre, width } of names) {
    const height = px(13) + (lines.length - 1) * px(NAME_LINE);
    // Just above the antennae, never above the top of the screen.
    const top = Math.max(px(message.roof ?? 0), bottom - Math.round(16.5 * scale) - height);
    ops.push({ pill: [Math.round(centre - width / 2), top, width, height] });
    const ink = (PALETTES[m.team.color] ?? PALETTES.purple).dark;
    lines.forEach((line, i) => {
      const x = Math.round(centre - Math.min(widths[i], width - px(6)) / 2);
      const y = top + px(7) + i * px(NAME_LINE);
      const indent = i ? 0 : px(ICON);
      // Both edges of a cell are rounded, so the symbol has no seams at any scaling.
      if (i === 0) {
        for (const [cx, cy] of symbolCells(m.team.symbol)) ops.push([x + px(cx), y - px(4) + px(cy), px(cx + 1) - px(cx), px(cy + 1) - px(cy), ink]);
      }
      ops.push({ text: line, x: x + indent, y, max: width - px(6) - indent });
    });
  }
}

function build(now) {
  const ops = [];
  const bottom = canvas.height;
  const scale = cellScale(dpr(), HELPER_CELL);
  const t = Math.round(now / 100) / 3; // ticks of 300 ms with two poses in between
  const tick = Math.floor(t);
  let busy = false;
  const spots = []; // where the managers can stand
  const questions = []; // the «?» of the waiting desks, painted last: nothing may hide it
  const { own } = message;
  if (own) spots.push({ key: own.id, project: own.project, x: message.petSpot, ready: true, quiet: own.asking, flip: message.petFlip });

  for (const desk of message.desks) {
    if (gone(desk, now)) continue;
    const done = progress(desk, now);
    const seat = place(desk.id, message.deskSeats[desk.seat]);
    const x = px(message.from + (seat - message.from) * done);
    const seated = done === 1 && desk.left === null;
    // The pet's new session may still have its old bug walking away.
    if (desk.id !== own?.id) spots.push({ key: desk.id, project: desk.project, x: seat - 26, ready: seated, quiet: desk.asking });
    const full = cellScale(dpr(), 3);
    const inset = x + Math.round((px(DESK.width) - GRIDS.work.w * full) / 2);
    if (seated) {
      // Waiting: it turns round in two steps and holds up its question.
      const turn = desk.asking ? Math.min(2, Math.floor((now - desk.askedAt) / 250)) : 0;
      addScene(ops, { scene: desk.asking ? 'ask' : 'work', t: t + desk.seat * 3, tick: tick + desk.seat * 3, turn, blink: (tick + desk.seat * 5) % 17 === 0, color: desk.color }, inset, bottom, 3);
      if (turn === 2) questions.push({ left: inset, t: t + desk.seat * 3 });
    } else {
      busy = true;
      addScene(ops, walking(tick, desk.color), x + Math.round((px(DESK.width) - GRIDS.stand.w * full) / 2), bottom, 3);
    }
    addLabel(ops, desk.label, x + px(DESK.width / 2), bottom - GRIDS.work.h * full - px(22)); // clear of the managers' names
  }
  if (message.extra > 0) addLabel(ops, `+${message.extra}`, px(place('+', message.badge) + BADGE / 2), bottom - px(34));

  const helperSeats = message.seats.map((seat, i) => place(`seat${i}`, seat));
  const ball = ballAt(message.crew, helperSeats, now);
  for (const helper of message.crew) {
    if (gone(helper, now)) continue;
    const done = progress(helper, now);
    const seat = helperSeats[helper.seat];
    const x = px(message.from + (seat - message.from) * done);
    const seated = done === 1 && helper.left === null;
    spots.push({ key: helper.id, project: helper.project, x: seat - 36, ready: seated });
    if (seated) {
      addScene(ops, { scene: 'work', t: t + helper.seat * 3, tick: tick + helper.seat * 3, color: helper.color }, x, bottom, HELPER_CELL);
      for (const [bx, by, w, h, color] of ball?.players.includes(helper.seat) ? [] : bubbleRects(now, helper.seat)) {
        const top = bottom - GRIDS.work.h * scale;
        ops.push([x + px(14 + bx), top + px(by - 8), px(w), px(h), recolor(color, helper.color)]);
      }
    } else {
      busy = true;
      addScene(ops, walking(tick, helper.color), x + (px(SEAT.width) - GRIDS.stand.w * scale) / 2, bottom, HELPER_CELL);
    }
  }
  if (ball) {
    busy = true;
    ops.push([px(ball.x), bottom - px(SEAT.height) + px(ball.y), px(6), px(6), '#E24B4A']);
    ops.push([px(ball.x), bottom - px(SEAT.height) + px(ball.y + 2), px(6), px(2), '#FFFFFF']);
  }

  // The managers walk in front of the desks. Their positions are kept on the screen, not in the window.
  managers = stepManagers(managers, {
    now,
    teams: message.managers,
    desks: spots.map((s) => ({ ...s, x: s.x + message.origin })),
    from: message.from + message.origin,
  });
  const list = [...managers.values()];
  addNames(ops, list, bottom, questions); // under the bugs: a scolding bubble shows over its own name
  for (const m of list) {
    busy ||= m.moving || m.paper;
    addScene(ops, {
      scene: 'manager', t: Math.round(now / 40) / 4, tick: Math.floor(now / 160), moving: m.moving, flip: m.flip,
      paper: m.paper, given: m.given, scold: m.action === 'scold', blink: tick % 13 === 0, color: m.team.color,
    }, px(m.x - message.origin) - (-3 - GRIDS.manager.x) * cellScale(dpr(), 3), bottom, 3); // as wide as a desk and room for its bubble
  }
  for (const q of questions) addScene(ops, { scene: 'ask' }, q.left, bottom, 3, question(q.t));
  return { ops, busy };
}

function paint(ops) {
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  for (const op of ops) {
    if (Array.isArray(op)) {
      const [x, y, w, h, color] = op;
      ctx.fillStyle = color;
      ctx.fillRect(x, y, w, h);
      continue;
    }
    if (op.pill) {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
      ctx.beginPath();
      ctx.roundRect(...op.pill, px(6));
      ctx.fill();
      continue;
    }
    if (op.text !== undefined) {
      ctx.font = nameFont();
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#1B1644';
      ctx.fillText(op.text, op.x, op.y, op.max);
      continue;
    }
    ctx.font = `600 ${px(11)}px "Segoe UI", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const width = Math.min(ctx.measureText(op.label).width + px(10), px(DESK.width - 2));
    ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
    ctx.beginPath();
    ctx.roundRect(op.centre - width / 2, op.top, width, px(14), px(7));
    ctx.fill();
    ctx.fillStyle = '#1B1644';
    ctx.fillText(op.label, op.centre, op.top + px(7.5), width - px(6));
  }
}

function draw() {
  clearTimeout(timer);
  cancelAnimationFrame(nextFrame);
  const at = performance.now();
  ease = 1 - 0.65 ** (Math.min(100, at - drawnAt) / 33); // the same speed at any frame rate
  drawnAt = at;
  const width = px(window.innerWidth);
  const height = px(window.innerHeight);
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
    canvas.style.width = `${width / dpr()}px`;
    canvas.style.height = `${height / dpr()}px`;
    painted = '';
  }
  const { ops, busy } = build(Date.now());
  const next = JSON.stringify(ops);
  if (next !== painted) {
    painted = next;
    paint(ops);
  }
  if (busy) nextFrame = requestAnimationFrame(whenDue);
  else timer = setTimeout(draw, RESTING_MS);
}

// A screen may refresh faster than the walk needs.
function whenDue() {
  if (performance.now() - drawnAt < BUSY_MS) nextFrame = requestAnimationFrame(whenDue);
  else draw();
}

window.petHost.onCrew((next) => {
  message = next;
  draw();
});
