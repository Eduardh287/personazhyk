const test = require('node:test');
const assert = require('node:assert');
const { GRIDS } = require('../src/pet');
const { GROUPS } = require('../src/previews');
const { PROGRAMS, REACTIONS, createReactions } = require('../src/lib/reactions');
const { createBrain } = require('../src/lib/brain');
const { floorOf } = require('../src/lib/motion');

const MIN = 60 * 1000;
const EDITOR = 'C:\\Program Files\\Editor\\Code.exe';
const see = (r, now, { exe = '', idle = () => 0, watching = false } = {}) => r.see({ now, exe, idle, watching });
const due = (r, now) => r.due(now)?.name ?? null;

test('every reaction is a scene the pet can draw and the menu shows', () => {
  const [, list] = GROUPS.find(([title]) => title === 'Реакції');
  assert.deepStrictEqual(list.map(([scene]) => scene).sort(), Object.keys(REACTIONS).sort());
  for (const name of Object.keys(REACTIONS)) assert.ok(GRIDS[name], name);
  for (const [kind, names] of Object.entries(PROGRAMS)) {
    assert.ok(REACTIONS[kind], kind);
    for (const name of names) assert.strictEqual(name, name.toLowerCase());
  }
});

test('a program is noticed after a while in front, on Windows and Linux, and only rarely again', () => {
  const r = createReactions();
  see(r, 0, { exe: EDITOR });
  assert.strictEqual(due(r, 9000), null);
  assert.strictEqual(due(r, 10000), 'coding');
  r.shown('coding', 10000);
  assert.strictEqual(due(r, 30 * MIN), null);
  assert.strictEqual(due(r, 61 * MIN), 'coding');
  see(r, 62 * MIN, { exe: '/usr/bin/telegram-desktop' });
  assert.strictEqual(due(r, 63 * MIN), 'telegram');
  see(r, 64 * MIN, { exe: 'C:\\x\\notepad.exe' });
  assert.strictEqual(due(r, 70 * MIN), null);
});

test('two reactions that can wait are kept apart', () => {
  const r = createReactions();
  r.shown('coding', 0);
  see(r, MIN, { exe: 'C:\\x\\Zoom.exe' });
  assert.strictEqual(due(r, 9 * MIN), null);
  assert.strictEqual(due(r, 10 * MIN), 'call');
});

test('a browser is no call program', () => {
  const r = createReactions();
  see(r, 0, { exe: 'C:\\x\\chrome.exe' });
  assert.strictEqual(due(r, MIN), null);
});

test('a computer without a battery stays quiet', () => {
  const r = createReactions();
  r.battery({ level: 1, charging: true }, 0);
  assert.strictEqual(due(r, MIN), null);
});

// The warning was shown to its end.
const told = (r, now) => {
  r.shown('lowbattery', now);
  r.done('lowbattery');
};

test('low charge is told once, again only after a real charge, and the charger when it goes in', () => {
  const r = createReactions();
  r.battery({ level: 0.5, charging: false }, 0);
  assert.strictEqual(due(r, 0), null);
  r.battery({ level: 0.2, charging: false }, 1000);
  assert.strictEqual(due(r, 1000), 'lowbattery');
  told(r, 1000);
  r.battery({ level: 0.1, charging: false }, 2000);
  assert.strictEqual(due(r, 2000), null);
  r.battery({ level: 0.1, charging: true }, 3000);
  assert.strictEqual(due(r, 3000), 'charging');
  r.shown('charging', 3000);
  r.battery({ level: 0.1, charging: false }, 2 * MIN);
  assert.strictEqual(due(r, 2 * MIN), null); // a loose cable
  r.battery({ level: 0.22, charging: true }, 3 * MIN);
  r.battery({ level: 0.2, charging: false }, 4 * MIN);
  assert.strictEqual(due(r, 4 * MIN), null); // hardly charged
  r.battery({ level: 0.6, charging: true }, 20 * MIN);
  r.battery({ level: 0.2, charging: false }, 60 * MIN);
  assert.strictEqual(due(r, 60 * MIN), 'lowbattery');
});

test('an interrupted warning of low charge comes back after a while', () => {
  const r = createReactions();
  r.battery({ level: 0.15, charging: false }, 0);
  r.shown('lowbattery', 0);
  assert.strictEqual(due(r, 30000), null);
  assert.strictEqual(due(r, MIN), 'lowbattery');
});

test('a clock set back keeps the waits and does not stretch them', () => {
  const r = createReactions();
  const day = 24 * 60 * MIN;
  see(r, day, { exe: EDITOR });
  r.shown('coding', day + 10000);
  see(r, MIN, { exe: EDITOR }); // set back almost a day
  assert.strictEqual(due(r, 2 * MIN), null);
  see(r, 62 * MIN, { exe: EDITOR });
  assert.strictEqual(due(r, 62 * MIN), 'coding');
});

test('no reminder to rest to an empty chair', () => {
  const r = createReactions();
  work(r, 0, 90 * MIN);
  see(r, 90.5 * MIN, { idle: () => 2 * 60 });
  assert.strictEqual(due(r, 90.5 * MIN), null);
  see(r, 91 * MIN);
  assert.strictEqual(due(r, 91 * MIN), 'breather');
});

test('the charger of the start and one pulled out again are not told', () => {
  const r = createReactions();
  r.battery({ level: 0.9, charging: true }, 0);
  assert.strictEqual(due(r, 0), null);
  r.battery({ level: 0.9, charging: false }, 1000);
  r.battery({ level: 0.9, charging: true }, 2000);
  assert.strictEqual(due(r, 2000 + 3 * MIN), null); // too late by now
  r.battery({ level: 0.9, charging: false }, 4 * MIN);
  assert.strictEqual(due(r, 4 * MIN), null);
});

// Looks every half minute, as long as `idle` seconds say.
function work(r, from, to, more) {
  for (let now = from; now <= to; now += 30000) see(r, now, more);
}

test('rest is suggested after long work, and a break starts the count anew', () => {
  const r = createReactions();
  work(r, 0, 89 * MIN);
  assert.strictEqual(due(r, 89 * MIN), null);
  work(r, 89.5 * MIN, 90 * MIN);
  assert.strictEqual(due(r, 90 * MIN), 'breather');
  r.shown('breather', 90 * MIN);
  work(r, 90.5 * MIN, 150 * MIN);
  see(r, 150.5 * MIN, { idle: () => 6 * 60 });
  work(r, 151 * MIN, 200 * MIN);
  assert.strictEqual(due(r, 200 * MIN), null);
  work(r, 200.5 * MIN, 241 * MIN);
  assert.strictEqual(due(r, 241 * MIN), 'breather');
});

test('sleep of the computer is a break, watching is not, and unknown idle time gives no reminder', () => {
  const slept = createReactions();
  work(slept, 0, 60 * MIN);
  work(slept, 70 * MIN, 100 * MIN);
  assert.strictEqual(due(slept, 100 * MIN), null);
  const viewer = createReactions();
  work(viewer, 0, 90 * MIN, { idle: () => 3600, watching: true });
  assert.strictEqual(due(viewer, 90 * MIN), 'breather');
  const unknown = createReactions();
  work(unknown, 0, 120 * MIN, { idle: null });
  assert.strictEqual(due(unknown, 120 * MIN), null);
});

const size = { width: 54, height: 51 };
const areas = [{ x: 0, y: 0, width: 1536, height: 816 }];
const home = { x: 700, y: floorOf(areas[0], size) };
const base = { claude: 'idle', idle: 'stand', watching: null, full: [false], ledges: [], music: false,
  areas, home, size, calm: false, hideOnFullscreen: true };
const reaction = { name: 'coding', ...REACTIONS.coding };
// A pet that has waved hello, then what it does when the reaction comes.
function react(over) {
  const brain = createBrain({ rng: () => 0.5 });
  brain.tick({ ...base, now: 0 });
  brain.tick({ ...base, now: 3000 });
  return { brain, frame: brain.tick({ ...base, reaction, ...over, now: 4000 }) };
}

test('a free pet shows the reaction where it stands, then goes on', () => {
  const { brain, frame } = react({});
  assert.deepStrictEqual([frame.scene, frame.started, frame.x], ['coding', 'coding', home.x]);
  const next = brain.tick({ ...base, now: 6000 });
  assert.deepStrictEqual([next.scene, next.started], ['coding', undefined]);
  assert.strictEqual(brain.tick({ ...base, now: 13000 }).scene, 'stand');
});

test('the words of a reaction are over the pet while it lasts', () => {
  const { frame } = react({ reaction: { name: 'lowbattery', ...REACTIONS.lowbattery } });
  assert.strictEqual(frame.note, 'Мало заряду!');
});

test('Claude, a video or game, a feast, something fullscreen and an animation come first', () => {
  for (const over of [{ claude: 'work' }, { claude: 'ask' }, { watching: { kind: 'video', screen: 0, since: 0 } },
    { idle: 'feast' }, { idle: 'walk' }, { full: [true], hideOnFullscreen: false }, { preview: 'coffee' }]) {
    const { frame } = react(over);
    assert.notStrictEqual(frame.scene, 'coding', JSON.stringify(over));
    assert.ok(!frame.started, JSON.stringify(over));
  }
});

test('only a reaction shown to the end is done', () => {
  const whole = react({}).brain;
  assert.strictEqual(whole.tick({ ...base, now: 13000 }).done, 'coding');
  for (const cut of [(brain) => brain.tick({ ...base, now: 5000, claude: 'ask' }), (brain) => brain.stroke(5000), (brain) => brain.forget()]) {
    const { brain } = react({});
    cut(brain);
    for (const now of [5000, 9000, 14000, 20000]) assert.strictEqual(brain.tick({ ...base, now }).done, undefined);
  }
});

test('something going fullscreen on its screen cuts a reaction, also when the pet stays there', () => {
  const { brain } = react({ hideOnFullscreen: false });
  const frame = brain.tick({ ...base, now: 5000, full: [true], hideOnFullscreen: false });
  assert.deepStrictEqual([frame.scene, frame.done], ['stand', undefined]);
});

test('a question and a stroke cut a reaction short', () => {
  const asked = react({}).brain;
  assert.strictEqual(asked.tick({ ...base, now: 5000, claude: 'ask' }).scene, 'ask');
  const stroked = react({}).brain;
  assert.ok(stroked.stroke(5000));
  assert.strictEqual(stroked.tick({ ...base, now: 5000, reaction }).scene, 'happy');
});

test('a sleeping pet wakes only for the battery and the reminder to rest', () => {
  assert.strictEqual(react({ idle: 'sleep' }).frame.scene, 'sleep');
  const low = { name: 'lowbattery', ...REACTIONS.lowbattery };
  assert.strictEqual(react({ idle: 'sleep', reaction: low }).frame.scene, 'lowbattery');
});
