// Movement as plans. A plan is a list of legs:
// { scene, from, to, ms, lift, flip }. Positions are the top-left corner of the pet's home box.
const SPEED = { stroll: 0.04, run: 0.22, rush: 0.5 }; // px per ms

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

module.exports = { SPEED, floorOf, flipFor, stay, move, jump, fall, at, duration, hurry, areaIndex, route };
