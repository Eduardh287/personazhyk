// What the cursor's movements mean, worked out from plain numbers.

// A stroke is the cursor going back and forth over the pet.
const SWING = 8; // px: a smaller wobble is not a change of direction
const TURNS = 3; // changes of direction, about two strokes there and back
const WITHIN = 1500; // ms

function createStroke() {
  let edge = null; // the furthest x in the current direction
  let way = 0;
  let turns = [];
  // over: the cursor is on the pet. True once per stroke.
  return function move(now, cursor, over) {
    if (!over) {
      edge = null;
      way = 0;
      turns = [];
      return false;
    }
    edge ??= cursor.x;
    const dx = cursor.x - edge;
    if (way !== 0 && Math.sign(dx) === way) edge = cursor.x;
    else if (Math.abs(dx) >= SWING) {
      if (way !== 0) turns.push(now);
      way = Math.sign(dx);
      edge = cursor.x;
    }
    turns = turns.filter((at) => now - at < WITHIN);
    if (turns.length < TURNS) return false;
    turns = [];
    return true;
  };
}

// Letting go of a drag faster than this throws the pet.
const THROW_SPEED = 0.9; // px per ms
const RECENT = 100; // ms: only the end of the drag counts
const SHORTEST = 30; // ms: two samples closer than this say nothing about speed

// samples: [{ t, x, y }] of the cursor, oldest first, the last one at the release.
// Returns { x, y } in px per ms, or null for a gentle drag.
function flick(samples) {
  const last = samples.at(-1);
  const first = last && samples.find((s) => last.t - s.t <= RECENT);
  if (!first || last.t - first.t < SHORTEST) return null;
  const velocity = { x: (last.x - first.x) / (last.t - first.t), y: (last.y - first.y) / (last.t - first.t) };
  return Math.hypot(velocity.x, velocity.y) >= THROW_SPEED ? velocity : null;
}

module.exports = { createStroke, flick };
