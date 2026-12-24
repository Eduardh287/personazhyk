// Which window tops can the pet sit on? windows: [{ id, x, y, width, height, max }], topmost first.
const MIN_WIDTH = 70;
const ABOVE_FLOOR = 60; // a ledge must be clearly higher than the floor

// Removes [from, to] from a list of intervals.
const cut = (parts, from, to) => parts.flatMap(([a, b]) => [[a, Math.min(b, from)], [Math.max(a, to), b]]
  .filter(([x, y]) => y > x));

// The visible pieces of top edges with room above them for the pet, on screens that are not blocked.
function findLedges(windows, areas, size, blocked = new Set()) {
  const ledges = [];
  windows.forEach((w, index) => {
    if (w.max) return;
    areas.forEach((area, screen) => {
      if (blocked.has(screen)) return;
      if (w.y - size.height < area.y || w.y > area.y + area.height - ABOVE_FLOOR) return;
      let parts = [[Math.max(w.x, area.x), Math.min(w.x + w.width, area.x + area.width)]];
      for (const above of windows.slice(0, index)) {
        if (above.y <= w.y && above.y + above.height > w.y) parts = cut(parts, above.x, above.x + above.width);
      }
      for (const [x1, x2] of parts) {
        if (x2 - x1 >= Math.max(MIN_WIDTH, size.width)) ledges.push({ id: w.id, screen, y: w.y, x1, x2 });
      }
    });
  });
  return ledges;
}

// The position (top-left of the home box) of a pet standing on the ledge at x.
const onLedge = (ledge, x, size) => ({ x: Math.round(x), y: ledge.y - size.height });

// Is the ledge the pet relies on still where it was, under the whole stretch it uses?
function stillThere(ledges, ledge, x1, x2) {
  return ledges.some((l) => l.id === ledge.id && Math.abs(l.y - ledge.y) <= 2 && l.x1 <= x1 && l.x2 >= x2);
}

module.exports = { MIN_WIDTH, findLedges, onLedge, stillThere };
