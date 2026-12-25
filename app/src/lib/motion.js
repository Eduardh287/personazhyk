// Movement as plans. A plan is a list of legs:
// { scene, from, to, ms, lift, flip }. Positions are the top-left corner of the pet's home box.
const SPEED = { stroll: 0.04, run: 0.22, rush: 0.5, dart: 0.6 }; // px per ms

const clamp = (v, min, max) => Math.max(min, Math.min(v, max));
const distance = (a, b) => Math.hypot(b.x - a.x, b.y - a.y);
const floorOf = (area, size) => area.y + area.height - size.height;

// Facing: scenes are drawn looking right.
const flipFor = (from, to, fallback = false) => (to.x === from.x ? fallback : to.x < from.x);

function stay(scene, at, ms, flip = false) {
  return { scene, from: at, to: at, ms, lift: 0, flip };
}

function move(from, to, speed = SPEED.run, scene = 'run') {
  return { scene, from, to, ms: Math.max(150, Math.round(distance(from, to) / speed)), lift: 0, flip: flipFor(from, to) };
}

function jump(from, to) {
  const rise = Math.max(0, from.y - to.y);
  return {
    scene: 'jump', from, to,
    ms: Math.round(clamp(350 + distance(from, to) * 0.8, 350, 900)),
    lift: Math.round(30 + rise * 0.15),
    flip: flipFor(from, to),
  };
}

// Straight down, faster and faster.
function fall(from, floorY) {
  const to = { x: from.x, y: floorY };
  return { scene: 'jump', from, to, ms: Math.round(Math.max(150, Math.sqrt(Math.abs(floorY - from.y) / 0.0012))), lift: 0, flip: false, gravity: true };
}

const GRAVITY = 0.003; // px per ms, per ms
const FASTEST = 3; // px per ms, each way
const FLIGHT_STEP = 16; // ms
const LONGEST_FLIGHT = 4000; // ms
const DIZZY = 3000; // ms

// Thrown: it flies, bounces off the edges of the screens and the floor, comes to rest and is dizzy.
// An edge with another screen beyond it is no edge. Returns { legs, end }, end on a floor.
// full: per screen, is something fullscreen there. It never flies onto such a screen, and from one it
// is not thrown at all (null), or it would appear on another.
function toss(from, velocity, { areas: screens, size, full = [] }) {
  if (full[areaIndex(from, size, screens)]) return null;
  const areas = screens.filter((_, i) => !full[i]);
  const screenAt = (x, y) => areas.find((a) => x >= a.x && x < a.x + a.width && y >= a.y && y < a.y + a.height);
  const legs = [];
  let here = { ...from };
  let { x, y } = from;
  let vx = clamp(velocity.x, -FASTEST, FASTEST);
  let vy = clamp(velocity.y, -FASTEST, FASTEST);
  for (let ms = 0; ms < LONGEST_FLIGHT; ms += FLIGHT_STEP) {
    vy += GRAVITY * FLIGHT_STEP;
    let nx = x + vx * FLIGHT_STEP;
    let ny = y + vy * FLIGHT_STEP;
    if (vx !== 0 && !screenAt(vx < 0 ? nx : nx + size.width - 1, y + size.height - 1)) {
      const area = areas[areaIndex({ x, y }, size, areas)];
      nx = clamp(nx, area.x, area.x + area.width - size.width);
      vx *= -0.6;
    }
    if (vy < 0 && !screenAt(nx + size.width / 2, ny)) {
      ny = Math.max(ny, areas[areaIndex({ x: nx, y }, size, areas)].y);
      vy *= -0.5;
    }
    const floor = floorOf(areas[areaIndex({ x: nx, y: ny }, size, areas)], size);
    if (ny >= floor) {
      ny = floor;
      vy = vy > 0.5 ? -vy * 0.45 : 0;
      vx *= 0.85;
    }
    x = nx;
    y = ny;
    const to = { x: Math.round(x), y: Math.round(y) };
    legs.push({ scene: 'fly', from: here, to, ms: FLIGHT_STEP, lift: 0, flip: vx < 0 });
    here = to;
    if (y === floor && vy === 0 && Math.abs(vx) < 0.05) break;
  }
  // It may rest across the border of two screens, or still be in the air when time is up.
  const area = areas[areaIndex(here, size, areas)];
  const end = { x: Math.round(clamp(here.x, area.x, area.x + area.width - size.width)), y: floorOf(area, size) };
  if (end.x !== here.x || end.y !== here.y) legs.push({ ...fall(here, end.y), to: end, scene: 'fly' });
  legs.push(stay('dizzy', end, DIZZY));
  return { legs, end };
}

// The next hop of the game: a dash or a high leap along the floor, then a short stop to be caught.
function dart(from, { area, size, rng }) {
  const floor = floorOf(area, size);
  const right = area.x + area.width - size.width;
  let x = area.x + rng() * (right - area.x);
  // Not just a step aside: at least 150 px, towards the roomier side.
  if (Math.abs(x - from.x) < 150) x = from.x + (from.x - area.x > (right - area.x) / 2 ? -1 : 1) * (150 + rng() * 150);
  const to = { x: Math.round(clamp(x, area.x, right)), y: floor };
  let way;
  if (from.y < floor - 2) way = jump(from, to); // caught in mid-air: it has to come down
  else if (rng() < 0.5) way = move(from, to, SPEED.dart);
  else way = { ...jump(from, to), lift: Math.round(80 + rng() * 160) };
  return [{ ...way, scene: 'dart' }, stay('dart', to, Math.round(500 + rng() * 500), way.flip)];
}

// Where the pet is after `elapsed` ms of the plan.
function at(plan, elapsed) {
  let t = Math.max(0, elapsed);
  for (const leg of plan) {
    if (t < leg.ms) {
      const p = leg.ms === 0 ? 1 : t / leg.ms;
      const q = leg.gravity ? p * p : p;
      return {
        x: Math.round(leg.from.x + (leg.to.x - leg.from.x) * p),
        y: Math.round(leg.from.y + (leg.to.y - leg.from.y) * q - leg.lift * 4 * p * (1 - p)),
        leg, done: false, left: leg.ms - t,
      };
    }
    t -= leg.ms;
  }
  const leg = plan[plan.length - 1];
  return { x: leg.to.x, y: leg.to.y, leg, done: true, left: 0 };
}

const duration = (plan) => plan.reduce((sum, leg) => sum + leg.ms, 0);

// Squeezes a plan into maxMs, for when Claude is asking and there is no time to stroll.
function hurry(plan, maxMs) {
  const total = duration(plan);
  if (total <= maxMs) return plan;
  return plan.map((leg) => ({ ...leg, ms: Math.round(leg.ms * maxMs / total) }));
}

// The screen a position is on (or the nearest one).
function areaIndex(pos, size, areas) {
  const cx = pos.x + size.width / 2;
  const cy = pos.y + size.height / 2;
  const gap = (a) => Math.hypot(cx - clamp(cx, a.x, a.x + a.width), cy - clamp(cy, a.y, a.y + a.height));
  let best = 0;
  areas.forEach((a, i) => { if (gap(a) < gap(areas[best])) best = i; });
  return best;
}

// The way from one spot to another: along the floor, hopping down from and up to higher places,
// and jumping over the border between two screens.
function route(from, to, { areas, size, speed = SPEED.run, scene = 'run' }) {
  const plan = [];
  let here = from;
  const go = (target, make) => {
    if (target.x === here.x && target.y === here.y) return;
    plan.push(make(here, target));
    here = target;
  };
  const run = (target) => go(target, (a, b) => move(a, b, speed, scene));
  const hop = (target) => go(target, jump);

  if (Math.abs(from.y - to.y) <= 2 && areaIndex(from, size, areas) === areaIndex(to, size, areas)) {
    run(to);
    return plan;
  }
  const a = areas[areaIndex(from, size, areas)];
  const b = areas[areaIndex(to, size, areas)];
  const inside = (x, area) => clamp(x, area.x, area.x + area.width - size.width);
  if (Math.abs(here.y - floorOf(a, size)) > 2) hop({ x: here.x, y: floorOf(a, size) });
  if (a !== b) {
    run({ x: inside(to.x, a), y: here.y });
    hop({ x: inside(here.x, b), y: floorOf(b, size) });
  }
  run({ x: to.x, y: here.y });
  hop(to);
  return plan;
}

module.exports = { SPEED, floorOf, flipFor, stay, move, jump, fall, toss, dart, at, duration, hurry, areaIndex, route };
