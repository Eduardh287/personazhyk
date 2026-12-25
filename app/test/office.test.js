const test = require('node:test');
const assert = require('node:assert');
const { GRIDS, PALETTES, petRects } = require('../src/pet');
const { DESK, DESKS, MAX, SEAT, BADGE, rowLayout, deskSpot, helperSpot, officeRoom } = require('../src/lib/helpers');
const { SPEED, CLEAR, stepManager } = require('../src/lib/manager');
const { VISIT_EVERY, TABLE_CLEAR, stepOffice } = require('../src/lib/office');
const { GROUPS } = require('../src/previews');
const { WIDE_SCENES } = require('../src/lib/holidays');

const team = (key) => ({ key, color: 'teal', name: key, symbol: 'star' });
const desks = [{ key: 'a', project: 'one', x: 100, at: 188, ready: true }, { key: 'b', project: 'two', x: 204, at: 292, ready: true }];
const world = { from: 900, min: 21, max: 807, pet: { middle: 700, half: 36 } };
const BUBBLES = ['rage', 'dots', 'cup', 'heart', 'note', 'idea'];

// Runs the office and calls seen after every step.
function office(rng = () => 0.3) {
  let state = null;
  let now = 0;
  return (ms, input, seen = () => {}) => {
    for (const end = now + ms; now < end; now += 50) {
      state = stepOffice(state, { now, teams: [team('one'), team('two')], desks, rng, ...world, ...input });
      seen(state, now);
    }
    return state;
  };
}

test('a manager takes a break at a free table and goes back to work', () => {
  const run = office();
  const kinds = new Set();
  const after = new Set();
  run(200000, { teams: [team('one')], extras: true }, (s) => {
    const m = s.managers.get('one');
    if (m.action === 'tea' || m.action === 'phone') {
      kinds.add(m.action);
      assert.ok(desks.every((d) => Math.abs(d.at - m.x - 36) >= TABLE_CLEAR && Math.abs(d.x - m.x) >= TABLE_CLEAR), `table at ${m.x}`);
      assert.ok(Math.abs(m.x + 36 - world.pet.middle) >= world.pet.half + 30, `table by the pet ${m.x}`);
      assert.ok(m.x >= world.min && m.x <= world.max, `table off the screen ${m.x}`);
    } else if (kinds.size > 0 && m.action === 'look') after.add(m.key);
  });
  assert.ok(kinds.size > 0);
  assert.deepStrictEqual([...after], ['a']);
});

test('a newcomer takes priority over the break', () => {
  const table = () => 500;
  const own = [{ key: 'a', x: 100, ready: true }];
  let m = null;
  let now = 0;
  const step = () => (m = stepManager(m, { now: (now += 50), present: true, desks: own, from: 900, table, rng: () => 0.3 }));
  while (step().action !== 'tea') assert.ok(now < 200000);
  own.push({ key: 'b', x: 300, ready: true });
  step();
  assert.deepStrictEqual([m.goal, m.key, m.action, m.errand], ['paper', 'b', null, null]);
});

test('no breaks, talks or director while a question waits or in the calm mode', () => {
  const run = office();
  run(900000, { extras: false }, (s) => {
    assert.strictEqual(s.director, null);
    assert.ok([...s.managers.values()].every((m) => !m.errand));
  });
});

test('two managers meet and talk, apart and facing each other', () => {
  const run = office();
  let talked = 0;
  run(400000, { extras: true }, (s) => {
    const [a, b] = ['one', 'two'].map((key) => s.managers.get(key));
    if (a?.action !== 'chat' || b?.action !== 'chat') return;
    talked += 1;
    assert.strictEqual(Math.round(Math.abs(a.x - b.x)), CLEAR);
    assert.strictEqual((a.x < b.x ? a : b).flip, false);
    assert.strictEqual((a.x < b.x ? b : a).flip, true);
  });
  assert.ok(talked > 0);
});

test('the director comes only now and then, to scold or with folders, and leaves', () => {
  for (const [kind, chance] of [['scold', 0.3], ['folders', 0.7]]) {
    const run = office(() => chance);
    let visits = 0;
    let there = false;
    let talked = 0;
    let came = null;
    run(20 * 60000, { extras: true }, (s, now) => {
      const d = s.director;
      if (d && !there) {
        visits += 1;
        came ??= now;
      }
      there = Boolean(d);
      if (d?.stage !== 'talk') return;
      talked += 1;
      const host = s.managers.get(d.key);
      assert.strictEqual(d.kind, kind);
      assert.strictEqual(host.action, 'meet');
      assert.strictEqual(Math.round(Math.abs(host.x - d.x)), CLEAR);
      assert.strictEqual(d.flip, host.x < d.x);
    });
    assert.ok(came >= VISIT_EVERY[0], `${came}`);
    assert.ok(visits >= 2 && visits <= 10 && talked > 0, `${visits}`);
  }
});

test('the director leaves when the managers do, and when a question comes', () => {
  for (const change of [{ teams: [] }, { extras: false }]) {
    const run = office();
    let state = run(1000, { extras: true });
    while (!state.director) state = run(1000, { extras: true });
    state = run(900 / SPEED + 1000, { extras: true, ...change });
    assert.strictEqual(state.director, null);
    assert.ok([...state.managers.values()].every((m) => !m.errand));
  }
});

test('a bubble stays beside the bug: under every name, on either side', () => {
  const grid = GRIDS.manager;
  // The names end 16.5 cells above the ground, which is at y = 14.
  const floor = 14 - 16.5;
  const plain = petRects({ scene: 'manager' }).length;
  for (const say of BUBBLES) {
    for (const flip of [false, true]) {
      for (const sayLeft of [false, true]) {
        const bubble = petRects({ scene: 'manager', say, flip, sayLeft }).slice(plain);
        assert.ok(bubble.length > 3, say);
        for (const [x, y, w, h] of bubble) {
          assert.ok(y >= floor && x >= grid.x && x + w <= grid.x + grid.w && y + h <= grid.y + grid.h, `${say} ${x} ${y}`);
          assert.ok(sayLeft ? x + w <= 9 : x >= 9, `${say} side ${x}`);
        }
      }
    }
  }
  for (const t of [0, 0.5, 1]) {
    for (const [, y] of petRects({ scene: 'manager', scold: true, t }).slice(plain)) assert.ok(y >= floor);
  }
});

test('the office scenes are in the list of animations and fit their grids all the time', () => {
  const [, list] = GROUPS.find(([title]) => title === 'Офіс');
  assert.strictEqual(list.length, 5);
  for (const [scene] of list) {
    assert.ok(WIDE_SCENES.has(scene), scene);
    const grid = GRIDS[scene];
    for (let t = 0; t < 50; t += 0.5) {
      for (const [x, y, w, h] of petRects({ scene, tick: Math.floor(t), t })) {
        assert.ok(x >= grid.x - 0.01 && x + w <= grid.x + grid.w + 0.01 && y >= grid.y && y + h <= grid.y + grid.h, `${scene} ${t} ${x} ${y}`);
      }
    }
  }
});

test('the director is grey in any colour of the pet, the other managers are not', () => {
  const colours = (tick) => petRects({ scene: 'officeScold', color: 'pink', tick }).map((r) => r[4]);
  assert.ok(colours(20).includes('#A3A19B') && colours(20).includes('#F08CBB') && !colours(20).includes('#7F77DD'));
});

// A screen as the helpers page sees it: a real layout with its desks and seats in screen
// coordinates.
const AREA = { x: 0, y: 0, width: 1536, height: 816 };
function screenAt(petX, { sessions = 0, helpers = 0, width = AREA.width, half = 36 } = {}) {
  const area = { ...AREA, width };
  const layout = rowLayout({ x: petX, y: 700, width: 72, height: 72 }, area, half, { desks: sessions, boss: true });
  const at = (x) => x + layout.bounds.x;
  const desks = [
    ...layout.desks.slice(0, sessions).map((seat, i) => ({ key: `s${i}`, project: i % 2 ? 'two' : 'one', ready: true, ...deskSpot(at(seat), layout.deskWidth) })),
    ...layout.seats.slice(0, helpers).map((seat, i) => ({ key: `h${i}`, project: i % 2 ? 'two' : 'one', ready: true, ...helperSpot(at(seat)) })),
  ];
  const room = officeRoom({ origin: layout.bounds.x, width: layout.bounds.width, pet: layout.pet, petHalf: half });
  return { layout, desks, from: at(layout.from), ...room };
}
const teams = [team('one'), team('two')];
function live(seed = 7) {
  let state = null;
  let now = 0;
  const rng = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  return (ms, screen, more = {}, seen = () => {}) => {
    for (const end = now + ms; now < end; now += 50) {
      state = stepOffice(state, { now, teams, rng, ...screen, ...more });
      seen(state, now);
    }
    return state;
  };
}
const SCREENS = [];
for (const width of [1280, 1366, 1536, 1920]) {
  for (const x of [0, 120, width / 2 - 36, width - 200, width - 72]) {
    for (const [sessions, helpers] of [[1, 0], [3, 0], [0, 3], [0, 5], [4, 5], [2, 2]]) SCREENS.push({ x, width, sessions, helpers });
  }
}
const resting = (m) => m.action === 'tea' || m.action === 'phone';

test('on real layouts every scene is off the pet, off the workers, on the screen', () => {
  const happened = new Set();
  for (const { x, ...options } of SCREENS) {
    const screen = screenAt(x, options);
    const run = live(x + options.width + options.sessions + 11);
    const what = `${options.width} pet ${x} ${options.sessions}+${options.helpers}`;
    const clear = (p) => {
      assert.ok(p >= screen.min && p <= screen.max, `screen ${what}`);
      assert.ok(Math.abs(p + 36 - screen.pet.middle) >= screen.pet.half + 30, `pet ${what}`);
      assert.ok(screen.desks.every((d) => Math.abs(d.at - p - 36) >= 54), `worker ${what}`);
    };
    run(15 * 60000, screen, {}, (s) => {
      for (const [key, m] of s.managers) {
        if (!resting(m) && m.action !== 'chat' && m.action !== 'meet') continue;
        happened.add(resting(m) ? 'rest' : m.action);
        clear(m.x);
        for (const [other, o] of s.managers) {
          if (other !== key && (o.action === m.action || resting(o))) assert.ok(Math.abs(o.x - m.x) >= CLEAR - 0.5, `managers ${what}`);
        }
      }
      if (s.director?.stage === 'talk') clear(s.director.x);
    });
  }
  assert.deepStrictEqual([...happened].sort(), ['chat', 'meet', 'rest']);
});

test('subagents near a screen edge still leave room for a table', () => {
  for (const x of [0, 40, AREA.width - 112, AREA.width - 72]) {
    for (const helpers of [3, 4, 5]) {
      let rested = false;
      live()(5 * 60000, screenAt(x, { helpers }), {}, (s) => { rested ||= [...s.managers.values()].some(resting); });
      assert.ok(rested, `${x} ${helpers}`);
    }
  }
});

test('the row takes no more of a narrow screen than before, and the first manager clears the pet', () => {
  const before = MAX * SEAT.width + DESKS * DESK.narrow + BADGE; // past the gap
  for (const width of [1280, 1366, 1536, 1920]) {
    for (const half of [36, 105]) {
      for (let x = 0; x <= width - 72; x += 8) {
        const { bounds, desks, seats, deskWidth, pet } = rowLayout({ x, y: 700, width: 72, height: 72 }, { ...AREA, width }, half, { desks: DESKS, boss: true });
        const centre = x + 36;
        const fitted = Math.max(centre, width - centre) - half >= before;
        const ends = [...desks.map((d) => [d, d + deskWidth]), ...seats.map((s) => [s, s + SEAT.width])];
        if (fitted) assert.ok(ends.every(([a, b]) => a >= 0 && b <= bounds.width), `cut at ${width} ${x} ${half}`);
        assert.ok(deskWidth >= DESK.narrow && deskWidth <= DESK.width);
        const side = desks[0] > pet ? 1 : -1;
        // With room to spare, the manager of the first desk is beside the pet, not behind it.
        const spare = (side > 0 ? width - centre : centre) - half - before;
        if (side > 0 && spare >= 40) assert.ok(deskSpot(desks[0], deskWidth).x + 36 - 27 >= pet + half, `behind at ${width} ${x}`);
      }
    }
  }
});

// Runs until the wanted scene is on, on a screen with room for all of them.
function until(run, screen, wanted) {
  let state = run(50, screen);
  for (let i = 0; !wanted(state); i++) {
    assert.ok(i < 40000, 'never came');
    state = run(50, screen);
  }
  return state;
}
const talking = (s) => [...s.managers.values()].filter((m) => m.action === 'chat').length === 2;

test('a newcomer interrupts a talk', () => {
  const screen = screenAt(0, { sessions: 2 });
  const run = live();
  const state = until(run, screen, talking);
  const [key, m] = [...state.managers].find(([k]) => k === 'one');
  const x = m.x + 40; // right by the talk
  const desks = [...screen.desks, { key: 'new', project: key, ready: true, x, at: x + 88 }];
  const after = run(100, { ...screen, desks });
  assert.deepStrictEqual([after.managers.get('one').key, after.managers.get('one').goal ?? after.managers.get('one').action], ['new', 'paper']);
  assert.ok([...after.managers.values()].every((o) => o.errand?.kind !== 'chat'));
});

test('a scene ends when the pet is dragged onto it or a desk appears there', () => {
  const screen = screenAt(0, { sessions: 2 });
  for (const wanted of [talking, (s) => [...s.managers.values()].some(resting), (s) => s.director?.stage === 'talk']) {
    for (const change of ['pet', 'desk']) {
      const run = live();
      const state = until(run, screen, wanted);
      const spot = state.director?.stage === 'talk' ? state.director.x
        : [...state.managers.values()].find((m) => resting(m) || m.action === 'chat').x;
      const moved = change === 'pet' ? { ...screen, pet: { middle: spot + 36, half: 36 } }
        : { ...screen, desks: [...screen.desks, { key: 'new', project: 'three', ready: false, x: spot - 52, at: spot + 36 }] };
      const after = run(50, moved);
      for (const m of after.managers.values()) assert.ok(!m.errand || Math.abs(m.errand.x - spot) > 1, change);
      assert.ok(!after.director || Math.abs(after.director.stand - spot) > 1 || after.director.stage === 'go', change);
    }
  }
});

test('after a long question the managers do not all go on a break together', () => {
  const screen = screenAt(0, { sessions: 2 });
  const run = live();
  run(60000, screen);
  run(10 * 60000, screen, { extras: false });
  let first = null;
  let back = null;
  run(5 * 60000, screen, {}, (s, now) => {
    back ??= now;
    const out = [...s.managers.values()].filter(resting).length;
    assert.ok(out <= 1, `${out}`);
    if (out) first ??= now;
  });
  assert.ok(first - back >= 40000, `${first - back}`);
});

test('the two talking in the preview differ in colour, whatever the pet\'s', () => {
  for (const color of ['purple', 'teal', 'blue', 'pink']) {
    const bodies = petRects({ scene: 'officeChat', color }).filter(([, , w, h]) => w === 14 && h === 10).map((r) => r[4]);
    assert.deepStrictEqual(bodies, [PALETTES[color].body, PALETTES.orange.body], color);
  }
});
