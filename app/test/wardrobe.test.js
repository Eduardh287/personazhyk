const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ITEMS, SLOTS, LEVELS, checkOutfit, createMemory, fits } = require('../src/lib/memory');
const { loadSettings, saveSettings } = require('../src/lib/settings');
const { GRIDS, petRects, hitTest } = require('../src/pet');

const all = { head: 'crown', eyes: 'shades', neck: 'scarf' };
const rects = (frame) => petRects(frame).map(String);
const added = (frame) => rects(frame).filter((r) => !rects({ ...frame, outfit: null }).includes(r));

test('every thing has its slot and level, and the old ones keep theirs', () => {
  assert.deepStrictEqual(SLOTS, ['head', 'eyes', 'neck']);
  assert.ok(ITEMS.every(({ slot, level }) => SLOTS.includes(slot) && level >= 2 && level <= LEVELS.length));
  const levels = Object.fromEntries(ITEMS.map(({ id, level }) => [id, level]));
  assert.deepStrictEqual(levels, { bow: 2, cap: 3, glasses: 4, flower: 5, phones: 6, crown: 7, scarf: 2, bowtie: 4, shades: 6 });
  assert.deepStrictEqual(createMemory().summary(0).items.map((i) => i.open), ITEMS.map(() => false));
});

test('a thing goes only into its own slot, and only when unlocked', () => {
  assert.ok(fits('head', 'bow', 5) && fits('neck', 'scarf', 5) && fits('eyes', '', 0));
  for (const [slot, id, xp] of [['neck', 'bow', 5], ['head', 'crown', 5], ['feet', '', 5], ['head', undefined, 5], [undefined, 'bow', 5]]) {
    assert.ok(!fits(slot, id, xp), `${slot} ${id}`);
  }
});

test('the one thing worn before moves to its slot; an outfit, once there, rules', (t) => {
  assert.deepStrictEqual(checkOutfit(undefined, 1000, 'glasses'), { head: '', eyes: 'glasses', neck: '' });
  assert.deepStrictEqual(checkOutfit(undefined, 1000, 'phones'), { head: 'phones', eyes: '', neck: '' });
  assert.deepStrictEqual(checkOutfit(undefined, 0, 'crown'), { head: '', eyes: '', neck: '' });
  assert.deepStrictEqual(checkOutfit({ neck: 'scarf', head: 'scarf', eyes: 5 }, 1000, 'cap'), { head: '', eyes: '', neck: 'scarf' });
  assert.deepStrictEqual(checkOutfit('crown', 1000), { head: '', eyes: '', neck: '' });

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pet-wardrobe-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 's.json');
  fs.writeFileSync(file, JSON.stringify({ wear: 'cap', memory: { xp: 15 }, color: 'teal' }));
  const settings = loadSettings(file);
  assert.deepStrictEqual(settings.outfit, { head: 'cap', eyes: '', neck: '' });
  assert.strictEqual(settings.color, 'teal');
  // Taken off and saved, the old thing does not come back.
  saveSettings(file, { ...settings, outfit: { head: '', eyes: '', neck: '' } });
  assert.deepStrictEqual(loadSettings(file).outfit, { head: '', eyes: '', neck: '' });
});

test('all three are worn together', () => {
  const together = added({ outfit: all }).length;
  const apart = SLOTS.reduce((sum, slot) => sum + added({ outfit: { [slot]: all[slot] } }).length, 0);
  assert.strictEqual(together, apart);
  assert.ok(together > 10);
});

test('the santa hat takes the head, the present scarf and the frost take the neck', () => {
  const only = (slot) => added({ outfit: { [slot]: all[slot] } });
  assert.deepStrictEqual(added({ outfit: all, festive: true }).sort(), [...only('eyes'), ...only('neck')].sort());
  assert.deepStrictEqual(added({ outfit: all, scarf: true }).sort(), [...only('head'), ...only('eyes')].sort());
  assert.deepStrictEqual(added({ outfit: { neck: 'scarf' }, scene: 'frosty' }), []);
  assert.deepStrictEqual(added({ outfit: { neck: 'scarf' }, scene: 'gift', tick: 20 }), []);
  assert.ok(added({ outfit: { neck: 'scarf' }, scene: 'gift', tick: 0 }).length > 0);
});

test('glasses and the bow tie are seen from the front only, and dizzy eyes stay seen', () => {
  assert.deepStrictEqual(added({ outfit: { eyes: 'shades', neck: 'bowtie' }, scene: 'work' }), []);
  assert.ok(added({ outfit: { neck: 'scarf' }, scene: 'work' }).length > 0);
  assert.deepStrictEqual(added({ outfit: { eyes: 'shades' }, scene: 'dizzy' }), []);
});

test('managers and the family wear nothing of the pet, compact mode included', () => {
  for (const scene of ['manager', 'officeTea', 'officeChat', 'officeScold']) {
    assert.deepStrictEqual(rects({ scene, outfit: all, scarf: true }), rects({ scene }), scene);
  }
  // In the folding the pet alone is dressed: its things appear once.
  for (const scene of ['pack', 'unpack', 'feast', 'friends']) {
    assert.strictEqual(added({ scene, tick: 3, outfit: all }).length, added({ outfit: all }).length, scene);
  }
});

test('the whole outfit stays inside every scene, in every colour, and never catches the mouse', () => {
  for (const [scene, grid] of Object.entries(GRIDS)) {
    for (const item of ITEMS) {
      for (let tick = 0; tick < 24; tick += 1) {
        for (const [x, y, w, h] of petRects({ scene, tick, turn: 2, outfit: { ...all, [item.slot]: item.id }, color: 'blue' })) {
          assert.ok(x >= grid.x && y >= grid.y && x + w <= grid.x + grid.w && y + h <= grid.y + grid.h, `${scene} ${item.id}`);
        }
      }
    }
  }
  // A colour repaints the pet, never its things.
  const colours = (color) => added({ outfit: all, color }).map((r) => r.split(',')[4]);
  assert.deepStrictEqual(colours('pink'), colours('purple'));
  assert.ok(!hitTest(8.8, -1.7, { outfit: all }));
});
