const test = require('node:test');
const assert = require('node:assert');
const { GRIDS, THINGS } = require('../src/pet');
const { GROUPS } = require('../src/previews');
const { SCENES, NEW_FAMILY, checkFamily, roomThings, createFamily } = require('../src/lib/family');

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
// June 2026: the 3rd is a Wednesday, the 5th a Friday.
const at = (day, h, m = 0, month = 6) => new Date(2026, month - 1, day, h, m).getTime();
const see = (f, now, claude = 'idle', present = true) => f.see({ now, claude, present: () => present });
const due = (f, now) => f.due(now)?.name ?? null;
const kept = (over) => ({ ...NEW_FAMILY, seen: '2026-06-03', days: 1, ill: '2026-07-01', ...over });

test('every family scene is a scene the pet can draw and the menu shows', () => {
  const [, list] = GROUPS.find(([title]) => title === 'Родина й пори року');
  assert.deepStrictEqual(list.map(([scene]) => scene).sort(), Object.keys(SCENES).sort());
  for (const name of Object.keys(SCENES)) assert.ok(GRIDS[name], name);
});

test('scenes picked by chance are hours apart, never the same twice running, and in the daytime', () => {
  const f = createFamily({ state: kept(), rng: () => 0 });
  const seen = [];
  for (let now = at(3, 0); now < at(4, 0); now += MIN) {
    see(f, now);
    const name = due(f, now);
    if (!name) continue;
    seen.push({ name, now });
    f.shown(name, now);
  }
  assert.ok(seen.length >= 5 && seen.length <= 13, String(seen.length));
  for (const [i, { name, now }] of seen.entries()) {
    assert.ok(new Date(now).getHours() >= 9 && new Date(now).getHours() < 22);
    if (i) assert.ok(now - seen[i - 1].now >= HOUR && name !== seen[i - 1].name, name);
  }
});

test('the season scene follows the month', () => {
  for (const [month, expected] of [[1, 'snowman'], [4, 'spring'], [7, 'beach'], [10, 'leaves'], [12, 'snowman']]) {
    // 0.7 of the four or five to choose from is the season.
    const f = createFamily({ state: kept({ seen: `2026-${String(month).padStart(2, '0')}-09` }), rng: () => 0.7 });
    see(f, at(9, 10, 0, month));
    see(f, at(9, 13, 0, month));
    assert.strictEqual(due(f, at(9, 13, 0, month)), expected, String(month));
  }
});

test('friends come on Friday evening, once, and again if they were cut short', () => {
  const f = createFamily({ state: kept({ seen: '2026-06-05' }) });
  see(f, at(5, 17, 59));
  assert.strictEqual(due(f, at(5, 17, 59)), null);
  assert.strictEqual(due(f, at(5, 18)), 'friends');
  f.shown('friends', at(5, 18));
  assert.strictEqual(due(f, at(5, 18, 29)), null);
  assert.strictEqual(due(f, at(5, 18, 30)), 'friends');
  f.shown('friends', at(5, 18, 30));
  f.done('friends', at(5, 18, 31));
  assert.strictEqual(f.state().friday, '2026-06-05');
  assert.notStrictEqual(due(f, at(5, 20)), 'friends');
});

test('after several days away it comes back from a trip, until that was shown', () => {
  const f = createFamily({ state: kept() });
  see(f, at(5, 10));
  assert.strictEqual(f.state().trip, false);
  see(f, at(9, 23, 30)); // after three whole days, at night
  assert.deepStrictEqual([f.state().trip, f.state().days, due(f, at(9, 23, 30))], [true, 3, 'homecoming']);
  f.shown('homecoming', at(9, 23, 30));
  const again = createFamily({ state: f.state() }); // a restart does not lose it
  see(again, at(10, 10));
  assert.strictEqual(due(again, at(10, 10)), 'homecoming');
  again.done('homecoming', at(10, 10));
  assert.strictEqual(again.state().trip, false);
});

test('two whole days away is no trip yet', () => {
  const f = createFamily({ state: kept() });
  see(f, at(6, 10)); // away on the 4th and the 5th
  assert.strictEqual(f.state().trip, false);
});

test('the friends and the homecoming wait until somebody is at the computer', () => {
  const friday = createFamily({ state: kept({ seen: '2026-06-05' }) });
  see(friday, at(5, 18), 'idle', false);
  assert.notStrictEqual(due(friday, at(5, 18)), 'friends');
  see(friday, at(5, 18, 1));
  assert.strictEqual(due(friday, at(5, 18, 1)), 'friends');
  const trip = createFamily({ state: kept({ trip: true }) });
  see(trip, at(3, 10), 'idle', false);
  assert.notStrictEqual(due(trip, at(3, 10)), 'homecoming');
  see(trip, at(3, 10, 1));
  assert.strictEqual(due(trip, at(3, 10, 1)), 'homecoming');
});

test('on a day of illness there is no Friday pizza', () => {
  const f = createFamily({ state: kept({ seen: '2026-06-05', ill: '2026-06-05' }) });
  see(f, at(5, 19));
  assert.strictEqual(due(f, at(5, 19)), 'ill');
  f.shown('ill', at(5, 19));
  for (const m of [10, 30, 59]) assert.notStrictEqual(due(f, at(5, 19, m)), 'friends', String(m));
});

test('a computer left on with nobody at it counts no days', () => {
  const state = kept();
  const f = createFamily({ state });
  see(f, at(4, 10), 'idle', false);
  see(f, at(7, 10), 'idle', false);
  assert.strictEqual(f.state(), state);
  see(f, at(7, 11));
  assert.strictEqual(f.state().trip, true);
});

test('now and then it is ill for a day, the family visits, and the next time is weeks later', () => {
  const f = createFamily({ state: kept({ ill: '2026-06-04' }), rng: () => 0.5 });
  see(f, at(4, 10));
  assert.strictEqual(due(f, at(4, 10)), 'ill');
  f.shown('ill', at(4, 10));
  assert.strictEqual(due(f, at(4, 10, 9)), null);
  assert.strictEqual(due(f, at(4, 10, 10)), 'relatives');
  f.shown('relatives', at(4, 10, 10));
  assert.strictEqual(due(f, at(4, 10, 30)), null); // nothing else on such a day
  assert.strictEqual(due(f, at(4, 11)), 'ill');
  see(f, at(5, 10));
  assert.strictEqual(f.state().ill, '2026-07-05'); // 30 days on
  see(f, at(5, 10, 0, 7));
  f.done('homecoming', at(5, 10, 0, 7)); // a month with nobody there was a trip
  assert.strictEqual(due(f, at(5, 10, 0, 7)), 'ill'); // not the visit first
});

test('a puppy and then granny come while Claude works for long, rarely', () => {
  const f = createFamily({ state: kept() });
  const work = (from, to) => {
    for (let now = from; now <= to; now += MIN) see(f, now, 'work');
  };
  work(at(3, 10), at(3, 10, 14));
  assert.strictEqual(due(f, at(3, 10, 14)), null);
  work(at(3, 10, 15), at(3, 10, 15));
  assert.deepStrictEqual([due(f, at(3, 10, 15)), f.due(at(3, 10, 15)).atWork], ['slippers', true]);
  f.shown('slippers', at(3, 10, 15));
  work(at(3, 10, 16), at(3, 10, 45));
  assert.strictEqual(due(f, at(3, 10, 45)), 'pies');
  f.shown('pies', at(3, 10, 45));
  work(at(3, 10, 46), at(3, 12, 30));
  assert.strictEqual(due(f, at(3, 12, 30)), null);
  // A question does not end the work; a pause of the pet does.
  see(f, at(3, 12, 31), 'ask');
  assert.strictEqual(due(f, at(3, 12, 31)), null);
  see(f, at(3, 14), 'work');
  assert.strictEqual(due(f, at(3, 14)), null);
});

test('a reaction holds the family back for a while', () => {
  const f = createFamily({ state: kept({ trip: true }) });
  see(f, at(3, 10));
  f.shown('coding', at(3, 10));
  assert.strictEqual(due(f, at(3, 10, 9)), null);
  assert.strictEqual(due(f, at(3, 10, 10)), 'homecoming');
});

test('the room gets a thing every third day and there are enough days for all', () => {
  assert.deepStrictEqual([0, 1, 3, 4, 7].map(roomThings), [1, 1, 1, 2, 3]);
  assert.ok(roomThings(3 * THINGS) >= THINGS);
});

test('damaged counters and dates are dropped', () => {
  assert.deepStrictEqual(checkFamily(null), NEW_FAMILY);
  assert.deepStrictEqual(checkFamily({ seen: 'вчора', days: -3, ill: 5, friday: '2026-6-5', trip: 'yes' }), NEW_FAMILY);
  const good = kept({ friday: '2026-05-29', trip: true });
  assert.deepStrictEqual(checkFamily({ ...good, more: 1 }), good);
});

const { createBrain } = require('../src/lib/brain');
const { floorOf } = require('../src/lib/motion');
const { WIDE_SCENES, roomScene } = require('../src/lib/holidays');

const size = { width: 54, height: 51 };
const areas = [{ x: 0, y: 0, width: 1536, height: 816 }];
const home = { x: 700, y: floorOf(areas[0], size) };
const base = { claude: 'idle', idle: 'stand', watching: null, full: [false], ledges: [], music: false,
  areas, home, size, calm: false, hideOnFullscreen: true };
const scene = (name) => ({ name, ...SCENES[name] });
const video = { kind: 'video', screen: 0, since: 0 };
// A pet in that state that has settled, then what it does when the scene comes.
function play(name, over) {
  const brain = createBrain({ rng: () => 0.5 });
  brain.tick({ ...base, ...over, now: 0 });
  brain.tick({ ...base, ...over, now: 3000 });
  return { brain, frame: brain.tick({ ...base, ...over, reaction: scene(name), now: 4000 }) };
}

test('granny and the puppy show only at work, the others only to a free pet', () => {
  for (const name of ['pies', 'slippers']) {
    assert.strictEqual(play(name, { claude: 'work' }).frame.started, name);
    for (const over of [{}, { claude: 'ask' }, { claude: 'work', idle: 'feast' }, { claude: 'work', watching: video },
      { claude: 'work', full: [true], hideOnFullscreen: false }, { claude: 'work', preview: 'coffee' }]) {
      assert.ok(!play(name, over).frame.started, `${name} ${JSON.stringify(over)}`);
    }
  }
  assert.strictEqual(play('friends', {}).frame.started, 'friends');
  for (const over of [{ claude: 'work' }, { claude: 'ask' }, { idle: 'feast' }, { idle: 'fireworks' }, { idle: 'sleep' },
    { watching: video }, { preview: 'coffee' }]) {
    assert.ok(!play('friends', over).frame.started, JSON.stringify(over));
  }
});

test('a question, the end of the work, a video or a feast cut a scene short', () => {
  for (const [name, over, then] of [
    ['pies', { claude: 'work' }, { claude: 'ask' }], ['pies', { claude: 'work' }, { claude: 'idle' }],
    ['slippers', { claude: 'work' }, { claude: 'work', watching: video }], ['friends', {}, { claude: 'ask' }],
    ['friends', {}, { claude: 'work' }], ['friends', { idle: 'coffee' }, { idle: 'feast' }],
  ]) {
    const { brain } = play(name, over);
    const frame = brain.tick({ ...base, ...over, ...then, now: 5000 });
    assert.notStrictEqual(frame.scene, name, JSON.stringify(then));
    assert.strictEqual(brain.tick({ ...base, ...over, ...then, now: 40000 }).done, undefined);
  }
});

test('the desks make room for a wide family scene while it plays', () => {
  for (const name of Object.keys(SCENES)) {
    assert.strictEqual(WIDE_SCENES.has(name), GRIDS[name].w > GRIDS.work.w, name);
    assert.ok(!SCENES[name].atWork || !WIDE_SCENES.has(name), name);
  }
  const widthOf = (name) => GRIDS[name].w;
  assert.strictEqual(roomScene('stand', null, undefined, widthOf, 'friends'), 'friends');
  assert.strictEqual(roomScene('stand', null, undefined, widthOf, null), 'work');
});
