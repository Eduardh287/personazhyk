const { GRIDS, cellScale, petRects, recolor } = window.Pet;
const { SEAT, DESK, BADGE, progress, gone, bubbleRects, ballAt } = window.Crew;
const { stepManager } = window.Manager;

const HELPER_CELL = 2; // smaller than the pet and the other sessions' bugs
const BUSY_MS = 14; // while somebody walks: every screen frame, but no more than about 60 a second
const RESTING_MS = 100;
const canvas = document.getElementById('crew');
const ctx = canvas.getContext('2d');
let message = { crew: [], desks: [], seats: [], deskSeats: [], badge: 0, extra: 0, from: 0, origin: 0, manager: false };
let manager = null;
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
function addScene(ops, frame, left, bottom, cell) {
  const grid = GRIDS[frame.scene];
  const scale = cellScale(dpr(), cell);
  const at = (v, origin) => Math.round((v - origin) * scale);
  const top = bottom - grid.h * scale;
  for (const [x, y, w, h, color] of petRects(frame)) {
    ops.push([left + at(x, grid.x), top + at(y, grid.y),
      at(x + w, grid.x) - at(x, grid.x), at(y + h, grid.y) - at(y, grid.y), color]);
  }
}

const walking = (tick, color) => ({ scene: 'stand', step: tick % 2, dy: tick % 2 ? -0.5 : 0, color });

// A name on a light pill, centred above a desk.
function addLabel(ops, text, centre, top) {
  ops.push({ text, centre, top });
}

function build(now) {
  const ops = [];
  const bottom = canvas.height;
  const scale = cellScale(dpr(), HELPER_CELL);
  const t = Math.round(now / 100) / 3; // ticks of 300 ms with two poses in between
  const tick = Math.floor(t);
  let busy = false;
  const spots = []; // where the manager can stand

  for (const desk of message.desks) {
    if (gone(desk, now)) continue;
    const done = progress(desk, now);
    const seat = place(desk.id, message.deskSeats[desk.seat]);
    const x = px(message.from + (seat - message.from) * done);
    const seated = done === 1 && desk.left === null;
    spots.push({ key: desk.id, x: seat - 26, ready: seated, quiet: desk.asking });
    const full = cellScale(dpr(), 3);
    const inset = x + Math.round((px(DESK.width) - GRIDS.work.w * full) / 2);
    if (seated) {
      // Waiting: it turns round in two steps and holds up its question.
      const turn = desk.asking ? Math.min(2, Math.floor((now - desk.askedAt) / 250)) : 0;
      addScene(ops, { scene: desk.asking ? 'ask' : 'work', t: t + desk.seat * 3, tick: tick + desk.seat * 3, turn, blink: (tick + desk.seat * 5) % 17 === 0, color: desk.color }, inset, bottom, 3);
    } else {
      busy = true;
      addScene(ops, walking(tick, desk.color), x + Math.round((px(DESK.width) - GRIDS.stand.w * full) / 2), bottom, 3);
    }
    addLabel(ops, desk.label, x + px(DESK.width / 2), bottom - GRIDS.work.h * full - px(16));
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
    spots.push({ key: helper.id, x: seat - 36, ready: seated });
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

  // The manager walks in front of the desks. Its position is kept on the screen, not in the window.
  manager = stepManager(manager, {
    now,
    present: message.manager,
    desks: spots.map((s) => ({ ...s, x: s.x + message.origin })),
    from: message.from + message.origin,
  });
  if (manager) {
    busy ||= manager.moving || manager.paper;
    addScene(ops, {
      scene: 'manager', t: Math.round(now / 40) / 4, tick: Math.floor(now / 160), moving: manager.moving, flip: manager.flip,
      paper: manager.paper, given: manager.given, scold: manager.action === 'scold', blink: tick % 13 === 0,
    }, px(manager.x - message.origin) - (-3 - GRIDS.manager.x) * cellScale(dpr(), 3), bottom, 3); // as wide as a desk and room for its bubble
  }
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
    ctx.font = `600 ${px(11)}px "Segoe UI", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const width = Math.min(ctx.measureText(op.text).width + px(10), px(DESK.width - 2));
    ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
    ctx.beginPath();
    ctx.roundRect(op.centre - width / 2, op.top, width, px(14), px(7));
    ctx.fill();
    ctx.fillStyle = '#1B1644';
    ctx.fillText(op.text, op.centre, op.top + px(7.5), width - px(6));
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
