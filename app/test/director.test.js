const test = require('node:test');
const assert = require('node:assert');
const d = require('../src/lib/director');

const place = (over) => d.placement({ home: 0, watching: null, full: [false, false], hideOnFullscreen: true, ...over });

test('without anything going on the pet is at home', () => {
  assert.deepStrictEqual(place(), { mode: 'home', screen: 0 });
});

test('a video or game sends it to the other screen', () => {
  for (const kind of ['video', 'game']) {
    assert.deepStrictEqual(place({ watching: { kind, screen: 0 }, full: [true, false] }), { mode: 'away', screen: 1 });
    assert.deepStrictEqual(place({ home: 1, watching: { kind, screen: 0 } }), { mode: 'away', screen: 1 });
  }
});

test('with one screen: it watches from the corner, video or game', () => {
  const one = (kind) => place({ watching: { kind, screen: 0 }, full: [true] }).mode;
  assert.strictEqual(one('video'), 'corner');
  assert.strictEqual(one('game'), 'corner');
});

test('with a second screen it is never on the screen of a fullscreen game', () => {
  for (const hideOnFullscreen of [true, false]) {
    for (const full of [[true, false], [true, true]]) {
      const p = place({ watching: { kind: 'game', screen: 0 }, full, hideOnFullscreen });
      assert.ok(p.mode === 'hidden' || p.screen !== 0, `${full} ${hideOnFullscreen}`);
    }
  }
});

test('other fullscreen things follow the option', () => {
  assert.deepStrictEqual(place({ full: [true, false] }), { mode: 'corner', screen: 1 });
  assert.strictEqual(place({ full: [true, true] }).mode, 'hidden');
  assert.strictEqual(place({ full: [true] }).mode, 'hidden');
  assert.strictEqual(place({ full: [true], hideOnFullscreen: false }).mode, 'home');
});

test('the corner is on the side of the screen being watched', () => {
  const area = { x: -1366, y: 149, width: 1366, height: 720 };
  const size = { width: 54, height: 51 };
  assert.strictEqual(d.corner(area, size, { x: 0, y: 0, width: 1536, height: 816 }).x, -94);
  assert.strictEqual(d.corner(area, size).y, 818);
});

test('a game turns to suggest a break after two hours', () => {
  assert.strictEqual(d.watchScene('game', 1000), 'game');
  assert.strictEqual(d.watchScene('game', 85 * 1000), 'cheer');
  assert.strictEqual(d.watchScene('game', d.BREAK_AFTER), 'break');
  assert.notStrictEqual(d.watchScene('game', d.BREAK_AFTER + 5 * 60 * 1000), 'break');
  assert.strictEqual(d.watchScene('game', d.BREAK_AFTER + 30 * 60 * 1000), 'break');
});

test('a film has popcorn, hiding and, later, dozing', () => {
  assert.strictEqual(d.watchScene('video', 0), 'film');
  assert.strictEqual(d.watchScene('video', 155 * 1000), 'hide');
  assert.strictEqual(d.watchScene('video', 23.5 * 60 * 1000), 'doze');
});

test('a video in a window keeps the pet on its screen when the other one is taken', () => {
  assert.deepStrictEqual(place({ watching: { kind: 'video', screen: 0 }, full: [false, true] }), { mode: 'corner', screen: 0 });
});

test('the place under «Не турбувати» leaves a fullscreen screen as the pet would', () => {
  const { standing } = require('../src/lib/director');
  const areas = [{ x: 0, y: 0, width: 1000, height: 800 }, { x: 1000, y: 0, width: 1000, height: 800 }];
  const ask = (more) => standing({ home: { x: 100, y: 700 }, size: { width: 54, height: 51 }, areas, watching: null, full: [false, false], hideOnFullscreen: true, ...more });
  assert.deepStrictEqual(ask({}), { spot: { x: 100, y: 700 }, hidden: false });
  assert.ok(ask({ full: [true, false] }).spot.x >= 1000);
  const game = ask({ full: [true, false], watching: { kind: 'game', screen: 0 }, hideOnFullscreen: false });
  assert.ok(game.spot.x >= 1000 && !game.hidden);
  assert.ok(ask({ full: [true, true] }).hidden);
});

test('a game just left, something fullscreen on the other screen: it stays where nothing is fullscreen', () => {
  const p = place({ watching: { kind: 'game', screen: 0 }, full: [false, true] });
  assert.deepStrictEqual(p, { mode: 'corner', screen: 0 });
});
