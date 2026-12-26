// The little things the pet does by itself. Each one is a plan that starts and ends at home.
const { SPEED, floorOf, stay, move, jump, route, areaIndex } = require('./motion');
const { onLedge } = require('./ledges');

// moving: not allowed in calm mode. weight: how often it is picked.
const ACTIVITIES = {
  look: { weight: 3, moving: false },
  yawn: { weight: 2, moving: false },
  stretch: { weight: 2, moving: false },
  sneeze: { weight: 1, moving: false },
  rain: { weight: 1, moving: false }, // opens an umbrella under a little cloud
  legs: { weight: 3, moving: true }, // a short stroll to stretch its legs
  bustle: { weight: 2, moving: true },
  butterfly: { weight: 2, moving: true },
  peek: { weight: 1, moving: true },
  window: { weight: 4, moving: true },
  nap: { weight: 0, moving: false }, // a doze in bed: only for the sleepyhead
};

// The character chosen in the settings: how often the idle things happen, nothing else. pause and
// dance, catch: times the usual wait; weights: instead of the ones above; doze: ms of a video before it dozes.
const CHARACTERS = {
  normal: { pause: 1, dance: 1, catch: 1, weights: {}, doze: 20 * 60 * 1000 },
  joker: { pause: 0.5, dance: 0.6, catch: 0.4, weights: { peek: 5, butterfly: 5, bustle: 5, legs: 4, window: 6 }, doze: 20 * 60 * 1000 },
  sleepy: { pause: 1, dance: 2, catch: 2, weights: { yawn: 6, nap: 7, legs: 1, bustle: 0.5, butterfly: 0.5 }, doze: 8 * 60 * 1000 },
};
const characterOf = (name) => (Object.hasOwn(CHARACTERS, name) ? CHARACTERS[name] : CHARACTERS.normal);

function pick(rng, { calm, hasLedge, character }) {
  const { weights } = characterOf(character);
  const weight = (name) => weights[name] ?? ACTIVITIES[name].weight;
  const names = Object.keys(ACTIVITIES)
    .filter((name) => weight(name) > 0 && !(calm && ACTIVITIES[name].moving) && (name !== 'window' || hasLedge));
  let roll = rng() * names.reduce((sum, name) => sum + weight(name), 0);
  return names.find((name) => (roll -= weight(name)) < 0) ?? names[names.length - 1];
}

const between = (rng, min, max) => min + rng() * (max - min);

// A floor position up to `reach` px to either side, inside the screen.
function nearby(rng, from, area, size, reach) {
  const side = rng() < 0.5 ? -1 : 1;
  const step = side * between(rng, reach / 3, reach);
  const min = area.x;
  const max = area.x + area.width - size.width;
  let x = from.x + step;
  if (x < min || x > max) x = from.x - step;
  return { x: Math.round(Math.max(min, Math.min(x, max))), y: floorOf(area, size) };
}

// ctx: { home, areas, size, rng, ledges }. Returns { legs, ledge? } where ledge = { ledge, x1, x2 }.
function plan(name, { home, areas, size, rng, ledges = [] }) {
  const screen = areaIndex(home, size, areas);
  const area = areas[screen];
  const to = (from, target, speed = SPEED.run, scene = 'run') => route(from, target, { areas, size, speed, scene });
  // Go through the floor points, then come back home.
  const tour = (points, speed, scene, pause) => {
    const legs = [];
    let here = home;
    for (const point of points) {
      legs.push(...to(here, point, speed, scene));
      if (pause) legs.push(stay(pause[0], point, pause[1], point.x < here.x));
      here = point;
    }
    legs.push(...to(here, home, speed, scene));
    return { legs };
  };

  if (name === 'look') return { legs: [stay('look', home, 4000)] };
  if (name === 'yawn') return { legs: [stay('yawn', home, 3000)] };
  if (name === 'stretch') return { legs: [stay('stretch', home, 3600)] };
  if (name === 'sneeze') return { legs: [stay('sneeze', home, 2400)] };
  if (name === 'nap') return { legs: [stay('sleep', home, 25000)] };
  if (name === 'rain') return { legs: [stay('umbrella', home, 12000)] };
  if (name === 'dance') return { legs: [stay('dance', home, 8000)] };
  if (name === 'legs') return tour([nearby(rng, home, area, size, 300)], SPEED.stroll * 1.5, 'run', ['look', 2500]);
  if (name === 'bustle') {
    const points = [nearby(rng, home, area, size, 260)];
    for (let i = 0; i < 3; i++) points.push(nearby(rng, points[i], area, size, 200));
    return tour(points, SPEED.run, 'run');
  }
  if (name === 'butterfly') {
    const points = [nearby(rng, home, area, size, 220)];
    points.push(nearby(rng, points[0], area, size, 180));
    return tour(points, SPEED.stroll * 2, 'butterfly');
  }
  if (name === 'peek') {
    const left = home.x + size.width / 2 < area.x + area.width / 2;
    const edge = { x: left ? area.x : area.x + area.width - size.width, y: floorOf(area, size) };
    return { legs: [...to(home, edge), stay('peek', edge, 6000, !left), ...to(edge, home)] };
  }

  // window: run below the ledge, jump up, walk a little, sit with the legs dangling, hop down.
  const here = ledges.filter((l) => l.screen === screen);
  if (here.length === 0) return { legs: [] };
  const ledge = here[Math.floor(rng() * here.length)];
  const room = ledge.x2 - ledge.x1 - size.width;
  const first = onLedge(ledge, ledge.x1 + rng() * room, size);
  const second = onLedge(ledge, ledge.x1 + rng() * room, size);
  const below = { x: first.x, y: floorOf(area, size) };
  const down = { x: second.x, y: floorOf(area, size) };
  return {
    ledge: { ledge, x1: Math.min(first.x, second.x), x2: Math.max(first.x, second.x) + size.width },
    legs: [
      ...to(home, below), jump(below, first),
      stay('look', first, 2500), move(first, second, SPEED.stroll), stay('perch', second, Math.round(between(rng, 10000, 30000))),
      jump(second, down), ...to(down, home),
    ],
  };
}

// Walking the dog: a slow walk somewhere on the floor and a pause. Repeats while it is walk time.
function stroll({ from, areas, size, rng }) {
  const area = areas[areaIndex(from, size, areas)];
  const target = nearby(rng, from, area, size, 500);
  const legs = route(from, target, { areas, size, speed: SPEED.stroll, scene: 'walk' });
  return { legs: [...legs, stay('walk', target, Math.round(between(rng, 3000, 8000)), target.x < from.x)] };
}

module.exports = { ACTIVITIES, CHARACTERS, characterOf, pick, plan, stroll };
