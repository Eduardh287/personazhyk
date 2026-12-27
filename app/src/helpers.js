const { GRIDS, PALETTES, cellScale, petRects, recolor, question } = window.Pet;
const { SEAT, BADGE, BOSS, deskSpot, helperSpot, officeRoom, progress, gone, bubbleRects, ballAt } = window.Crew;
const { LABEL, wrapName, spreadLabels } = window.Manager;
const { stepOffice } = window.Office;
const { symbolCells } = window.Symbols;
const { cloudRects, STEP, HEIGHT, DEPTH } = window.CloudArt;

const NAME_LINE = 11; // CSS px: each further line of the name over a manager
const NAME_FONT = 10;
const ICON = 10; // CSS px: the symbol and the space after it
const DESK_LABEL = 78; // CSS px: the widest the label over another session's desk gets
const BOSS_GREY = '#62605B';
const TALK = ['dots', 'cup', 'heart', 'note', 'idea']; // what two managers talk about
const TALK_MS = 1400; // one of them, then the other
const HELPER_CELL = 2; // smaller than the pet and the other sessions' bugs
const BUSY_MS = 14; // while somebody walks: every screen frame, but no more than about 60 a second
const RESTING_MS = 100;
const canvas = document.getElementById('crew');
const ctx = canvas.getContext('2d');
let message = { crew: [], desks: [], seats: [], deskSeats: [], deskWidth: 0, badge: 0, extra: 0, from: 0, origin: 0, managers: [], own: null };
let office = null; // the managers and the director, as stepOffice returned them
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

// The names over the managers: the project's symbol and name (the director's title) on a light pill. Those of standing
// managers make room for one another, for the pet's desk and for the «?» of a waiting one.
function addNames(ops, list, bottom, questions) {
  ctx.font = nameFont();
  const measure = (text) => ctx.measureText(text).width;
  const room = px(LABEL - 8);
  const scale = cellScale(dpr(), 3);
  const names = list.map((m) => {
    const icon = m.team.symbol ? px(ICON) : 0;
    const lines = wrapName(m.team.name, measure, room - icon, room);
    const widths = lines.map((line, i) => measure(line) + (i ? 0 : icon));
    // The middle of the bug is as far right of its position as that of a desk scene.
    const centre = px(m.x - message.origin) + (9 - GRIDS.work.x) * scale;
    return { m, icon, lines, widths, centre, width: Math.min(px(LABEL), Math.ceil(Math.max(...widths)) + px(8)) };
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
  for (const { m, icon, lines, widths, centre, width } of names) {
    const height = px(13) + (lines.length - 1) * px(NAME_LINE);
    // Just above the antennae, never above the top of the screen.
    const top = Math.max(px(message.roof ?? 0), bottom - Math.round(16.5 * scale) - height);
    ops.push({ pill: [Math.round(centre - width / 2), top, width, height] });
    const ink = m.team.symbol ? (PALETTES[m.team.color] ?? PALETTES.purple).dark : BOSS_GREY;
    lines.forEach((line, i) => {
      const x = Math.round(centre - Math.min(widths[i], width - px(6)) / 2);
      const y = top + px(7) + i * px(NAME_LINE);
      const indent = i ? 0 : icon;
      // Both edges of a cell are rounded, so the symbol has no seams at any scaling.
      if (i === 0 && icon) {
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
  const labels = []; // painted after all the bugs and bubbles: nothing may cover a name
  const questions = []; // the «?» of the waiting desks, painted last: nothing may hide it
  const { own, deskWidth } = message;
  if (own) spots.push({ key: own.id, project: own.project, x: message.petSpot, at: message.pet, ready: true, quiet: own.asking, flip: message.petFlip });

  for (const desk of message.desks) {
    if (gone(desk, now)) continue;
    const done = progress(desk, now);
    const seat = place(desk.id, message.deskSeats[desk.seat]);
    const x = px(message.from + (seat - message.from) * done);
    const seated = done === 1 && desk.left === null;
    // The pet's new session may still have its old bug walking away.
    if (desk.id !== own?.id) spots.push({ key: desk.id, project: desk.project, ...deskSpot(seat, deskWidth), ready: seated, quiet: desk.asking });
    const full = cellScale(dpr(), 3);
    const inset = x + Math.round((px(deskWidth) - GRIDS.work.w * full) / 2);
    // At the top of a screen the cloud comes to the edge and the name goes under it, as over the pet.
    const roof = px(message.roof ?? 0);
    const cramped = Boolean(desk.cloud) && bottom - px(HEIGHT + 16) < roof;
    if (seated) {
      // Waiting: it turns round in two steps and holds up its question.
      const turn = desk.asking ? Math.min(2, Math.floor((now - desk.askedAt) / 250)) : 0;
      addScene(ops, { scene: desk.asking ? 'ask' : 'work', t: t + desk.seat * 3, tick: tick + desk.seat * 3, turn, blink: (tick + desk.seat * 5) % 17 === 0, color: desk.color }, inset, bottom, 3);
      if (turn === 2) questions.push({ left: inset, t: t + desk.seat * 3 });
      if (desk.cloud) {
        const middle = inset + (9 - GRIDS.work.x) * full;
        const shift = cramped ? roof - (bottom - px(HEIGHT)) : 0;
        for (const [cx, cy, w, cellsHigh, color] of cloudRects(now + desk.seat * 3 * STEP)) {
          if (cramped && cy >= DEPTH - HEIGHT) continue; // the waves would lie over the bug
          ops.push([middle + px(cx), bottom + px(cy) + shift, px(cx + w) - px(cx), px(cy + cellsHigh) - px(cy), color]);
        }
      }
    } else {
      busy = true;
      addScene(ops, walking(tick, desk.color), x + Math.round((px(deskWidth) - GRIDS.stand.w * full) / 2), bottom, 3);
    }
    const above = desk.cloud ? bottom - px(HEIGHT + 16) : bottom - GRIDS.work.h * full - px(30); // clear of the managers' names
    addLabel(labels, desk.label, x + px(deskWidth / 2), cramped ? roof + px(DEPTH) : above);
  }
  if (message.extra > 0) addLabel(labels, `+${message.extra}`, px(place('+', message.badge) + BADGE / 2), bottom - px(34));

  const helperSeats = message.seats.map((seat, i) => place(`seat${i}`, seat));
  const ball = ballAt(message.crew, helperSeats, now);
  for (const helper of message.crew) {
    if (gone(helper, now)) continue;
    const done = progress(helper, now);
    const seat = helperSeats[helper.seat];
    const x = px(message.from + (seat - message.from) * done);
    const seated = done === 1 && helper.left === null;
    spots.push({ key: helper.id, project: helper.project, ...helperSpot(seat), ready: seated });
    if (seated) {
      addScene(ops, { scene: 'work', t: t + helper.seat * 3, tick: tick + helper.seat * 3, color: helper.color }, x, bottom, HELPER_CELL);
      if (helper.cloud) {
        // The same cloud as over a cloud session's desk, at the helper's size.
        const middle = x + Math.round((9 - GRIDS.work.x) * scale);
        const small = (v) => px((v * HELPER_CELL) / 3);
        // At the top of a screen the cloud comes to the edge, as over a desk.
        const shift = Math.max(0, px(message.roof ?? 0) - (bottom - small(HEIGHT)));
        for (const [cx, cy, w, cellsHigh, color] of cloudRects(now + helper.seat * 3 * STEP)) {
          if (shift && cy >= DEPTH - HEIGHT) continue; // the waves would lie over the bug
          ops.push([middle + small(cx), bottom + small(cy) + shift, small(cx + w) - small(cx), small(cy + cellsHigh) - small(cy), color]);
        }
      }
      // No speech bubble under a cloud: they would cover each other.
      for (const [bx, by, w, h, color] of helper.cloud || ball?.players.includes(helper.seat) ? [] : bubbleRects(now, helper.seat)) {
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
  office = stepOffice(office, {
    now,
    teams: message.managers,
    desks: spots.map((s) => ({ ...s, x: s.x + message.origin, at: s.at + message.origin })),
    from: message.from + message.origin,
    ...officeRoom(message),
    extras: !message.calm && !message.asking && !message.desks.some((d) => d.asking),
  });
  const { managers, director } = office;
  const list = [...managers.values()];
  const boss = director && { ...director, team: { name: 'Директор' } };
  addNames(labels, boss ? [...list, boss] : list, bottom, questions);
  const full = cellScale(dpr(), 3);
  const drawBoss = (m, frame) => {
    busy ||= m.moving;
    const at = m.x - message.origin;
    // The bubble goes to the side asked for, unless it would leave the window there.
    const sayLeft = frame.sayLeft ? at >= BOSS.left : at > message.width - BOSS.right;
    // As wide as a desk and room for its bubble.
    addScene(ops, {
      scene: 'manager', t: Math.round(now / 40) / 4, tick: Math.floor(now / 160), moving: m.moving, flip: m.flip,
      blink: tick % 13 === 0, ...frame, sayLeft,
    }, px(at) - (-3 - GRIDS.manager.x) * full, bottom, 3);
  };
  const visit = director?.stage === 'talk' ? director : null;
  for (const [key, m] of managers) {
    busy ||= m.paper;
    const partner = m.action === 'chat' && managers.get(m.errand.with);
    const turn = Math.floor(now / TALK_MS);
    const left = partner && m.x < partner.x;
    const talks = partner?.action === 'chat' && (turn % 2 === 0) === left;
    const visited = visit?.key === key ? visit : null;
    drawBoss(m, {
      paper: m.paper, given: m.given, scold: m.action === 'scold', color: m.team.color,
      rest: m.action === 'tea' || m.action === 'phone' ? m.action : undefined,
      say: talks ? TALK[turn % TALK.length] : m.action === 'phone' && turn % 3 === 0 ? 'dots' : undefined,
      // Talking, the bubbles are on the outer sides; otherwise in front of it.
      sayLeft: partner ? left : m.flip,
      sorry: visited?.kind === 'scold',
      file: visited?.kind === 'folders' && visited.given === 1,
    });
  }
  if (director) {
    const talking = director.stage === 'talk';
    drawBoss(director, {
      grey: true, scold: talking && director.kind === 'scold', sayLeft: !director.flip,
      file: director.kind === 'folders' && director.stage !== 'go' && director.given < 1, given: director.given,
    });
  }
  ops.push(...labels);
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
    const width = Math.min(ctx.measureText(op.label).width + px(10), px(DESK_LABEL));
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
