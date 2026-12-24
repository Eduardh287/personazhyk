// Pet geometry in grid cells. Shared by the renderer (drawing, hit test) and the tray icon.
(function () {
  const BODY = '#7F77DD';
  const DARK = '#534AB7';
  const EYE = '#1B1644';

  const CELL = 4; // window size in CSS pixels per grid cell

  // Visible area of the grid; the extra row on top is headroom for the bob.
  const GRID = { x: 0, y: -3, w: 18, h: 17 };

  // Whole device pixels per cell. Rounded down so the canvas never outgrows the window.
  function cellScale(devicePixelRatio) {
    return Math.max(1, Math.floor(CELL * devicePixelRatio));
  }

  // Returns [x, y, w, h, color] rectangles. dy (<= 0) lifts the body; legs stretch to stay grounded.
  function petRects({ dy = 0, blink = false } = {}) {
    const upper = [
      [3, -2, 2, 1, DARK], [4, -1, 1, 2, DARK], [13, -2, 2, 1, DARK], [13, -1, 1, 2, DARK], // antennae
      [2, 1, 14, 10, BODY],
      [8.5, 1, 1, 2, DARK], // seam
      [0, 6, 2, 2, DARK], [16, 6, 2, 2, DARK], // claws
      ...(blink
        ? [[5, 5, 2, 0.4, EYE], [11, 5, 2, 0.4, EYE]]
        : [[5, 4, 1.5, 2.5, EYE], [11.5, 4, 1.5, 2.5, EYE]]),
    ].map(([x, y, w, h, c]) => [x, y + dy, w, h, c]);
    const legs = [3, 6, 11, 14].map((x) => [x, 11 + dy, 1, 3 - dy, DARK]);
    return [...legs, ...upper];
  }

  // Is the point (in cells) on a painted part of the pet?
  function hitTest(px, py, frame) {
    return petRects(frame).some(([x, y, w, h]) => px >= x && px < x + w && py >= y && py < y + h);
  }

  const api = { CELL, GRID, cellScale, petRects, hitTest };
  if (typeof module !== 'undefined') module.exports = api;
  else window.Pet = api;
})();
