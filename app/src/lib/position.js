// Keeps the pet window fully inside one of the screens' work areas.
function overlap(a, b) {
  const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}

function distance(a, b) {
  return Math.hypot(
    a.x + a.width / 2 - (b.x + b.width / 2),
    a.y + a.height / 2 - (b.y + b.height / 2),
  );
}

const limit = (v, min, max) => Math.round(Math.max(min, Math.min(v, max)));

// workAreas[0] is the primary screen. Without a saved position: its bottom-right corner.
function clampPosition(pos, size, workAreas) {
  const primary = workAreas[0];
  const rect = {
    x: Number.isFinite(pos?.x) ? pos.x : primary.x + primary.width - size.width - 40,
    y: Number.isFinite(pos?.y) ? pos.y : primary.y + primary.height - size.height,
    ...size,
  };
  // The screen with the largest overlap, or the nearest one if the pet is off all of them.
  const [area] = [...workAreas].sort(
    (a, b) => overlap(rect, b) - overlap(rect, a) || distance(rect, a) - distance(rect, b),
  );
  return {
    x: limit(rect.x, area.x, area.x + area.width - size.width),
    y: limit(rect.y, area.y, area.y + area.height - size.height),
  };
}

// The window of a scene, centred on the pet's home box with the same ground line, kept on screen.
function sceneBounds(home, base, size, workAreas) {
  const pos = { x: home.x + (base.width - size.width) / 2, y: home.y + base.height - size.height };
  return { ...clampPosition(pos, size, workAreas), ...size };
}

// The other way round: where the home box is, given a scene window.
function homeOf(bounds, base) {
  return { x: Math.round(bounds.x + (bounds.width - base.width) / 2), y: bounds.y + bounds.height - base.height };
}

module.exports = { clampPosition, sceneBounds, homeOf };
