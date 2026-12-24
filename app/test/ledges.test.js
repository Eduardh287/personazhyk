const test = require('node:test');
const assert = require('node:assert');
const { findLedges, stillThere } = require('../src/lib/ledges');

const size = { width: 54, height: 51 };
const areas = [{ x: 0, y: 0, width: 1536, height: 816 }];
const win = (id, x, y, width, height, max = false) => ({ id, x, y, width, height, max });

test('a normal window offers its top edge', () => {
  assert.deepStrictEqual(findLedges([win(1, 100, 300, 600, 400)], areas, size), [{ id: 1, screen: 0, y: 300, x1: 100, x2: 700 }]);
});

test('no ledge without headroom, near the floor, when maximised or on a blocked screen', () => {
  assert.deepStrictEqual(findLedges([win(1, 0, 10, 600, 400)], areas, size), []);
  assert.deepStrictEqual(findLedges([win(1, 0, 790, 600, 400)], areas, size), []);
  assert.deepStrictEqual(findLedges([win(1, 0, 300, 600, 400, true)], areas, size), []);
  assert.deepStrictEqual(findLedges([win(1, 0, 300, 600, 400)], areas, size, new Set([0])), []);
});

test('a window in front hides part of the edge behind it', () => {
  const ledges = findLedges([win(1, 300, 200, 200, 300), win(2, 100, 300, 600, 400)], areas, size);
  assert.deepStrictEqual(ledges.filter((l) => l.id === 2).map((l) => [l.x1, l.x2]), [[100, 300], [500, 700]]);
});

test('the pet notices when its window moves or closes', () => {
  const ledge = { id: 1, screen: 0, y: 300, x1: 100, x2: 700 };
  assert.ok(stillThere([ledge], ledge, 150, 300));
  assert.ok(!stillThere([], ledge, 150, 300));
  assert.ok(!stillThere([{ ...ledge, y: 340 }], ledge, 150, 300));
  assert.ok(!stillThere([{ ...ledge, x1: 200 }], ledge, 150, 300));
});
