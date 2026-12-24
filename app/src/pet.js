// Pet geometry in grid cells. Shared by the renderer (drawing, hit test) and the tray icon.
(function () {
  const BODY = '#7F77DD';
  const DARK = '#534AB7';
  const EYE = '#1B1644';
  const ASK = '#E8890C';

  const CELL = 4; // window size in CSS pixels per grid cell

  // Visible area of the grid per scene. The ground is always at y = 14 and the middle at x = 9,
  // so the window can be anchored there whatever the scene. The stand grid is the pet's "home" box.
  const desk = { x: -3, y: -10, w: 24, h: 24 };
  const GRIDS = { stand: { x: 0, y: -3, w: 18, h: 17 }, work: desk, ask: desk };
  const GRID = GRIDS.stand;

  // Whole device pixels per cell. Rounded down so the canvas never outgrows the window.
  function cellScale(devicePixelRatio, cell = CELL) {
    return Math.max(1, Math.floor(cell * devicePixelRatio));
  }

  const move = (rects, dx, dy) => rects.map(([x, y, w, h, c]) => [x + dx, y + dy, w, h, c]);

  // The head and body, without legs. face: 'front', 'side' (half turned) or 'back'.
  function body({ face = 'front', blink = false, claws = [0, 0] } = {}) {
    const eye = (x) => (blink ? [x, 5, 2, 0.4, EYE] : [x, 4, 1.5, 2.5, EYE]);
    const marks = {
      front: [[8.5, 1, 1, 2, DARK], eye(5), eye(11)],
      side: [[12.5, 1, 1, 10, DARK], eye(2.5), eye(7.5)],
      back: [[8.5, 1, 1, 10, DARK], [4.5, 3, 2, 2, DARK], [11.5, 3, 2, 2, DARK]],
    };
    return [
      [3, -2, 2, 1, DARK], [4, -1, 1, 2, DARK], [13, -2, 2, 1, DARK], [13, -1, 1, 2, DARK], // antennae
      [2, 1, 14, 10, BODY],
      [0, 6 + claws[0], 2, 2, DARK], [16, 6 + claws[1], 2, 2, DARK],
      ...marks[face],
    ];
  }

  // Legs stretch with dy so the feet stay on the ground while the body bobs.
  const legs = (dy, xs = [3, 6, 11, 14]) => xs.map((x) => [x, 11 + dy, 1, 3 - dy, DARK]);

  const CODE = ['#5DCAA5', '#85B7EB', '#EF9F27', '#D3D1C7'];

  // Third-person view: the laptop and desk are farthest, then the bug, then its chair.
  // turn: 0 = back to the user (working), 1 = half turned, 2 = facing the user (asking).
  function atDesk({ scene, tick = 0, blink = false, turn = 0 }) {
    const asking = scene === 'ask';
    const facing = asking ? turn : 0;
    const scroll = facing ? 0 : Math.floor(tick / 2);
    const lines = [0, 1, 2, 3, 4].map((row) => {
      const k = row + scroll;
      return [1 + (k * 3) % 4, -8 + row * 2, 5 + (k * 7) % 10, 1, CODE[k % CODE.length]];
    });
    const chair = [[4, 8.5, 10, 3.5, '#55544F'], [8, 12, 2, 1, '#2C2C2A'], [5, 13, 8, 1, '#2C2C2A']];
    const claws = facing ? [0, 0] : [tick % 2, 1 - (tick % 2)];
    const bug = body({ face: ['back', 'side', 'front'][facing], blink: facing === 2 && blink, claws });
    return [
      [-2, -10, 22, 13, '#888780'], [-1, -9, 20, 11, '#2C2C2A'], ...lines,
      [1, 3, 16, 2, '#B4B2A9'],
      [-3, 5, 24, 2, '#B9771C'], [-2, 7, 1.5, 7, '#7A4A0C'], [18.5, 7, 1.5, 7, '#7A4A0C'],
      ...(facing ? [...chair, ...bug, [6, 11, 1, 2, DARK], [11, 11, 1, 2, DARK]] : [...bug, ...chair]),
      ...(asking && facing === 2 ? question(tick) : []),
    ];
  }

  // A speech bubble with a "?" in the top right corner.
  function question(tick) {
    const up = tick % 4 < 2 ? 0 : -0.5;
    return move([
      [13.5, -10, 7, 8, '#888780'], [14, -9.5, 6, 7, '#FFFFFF'], [14.5, -2, 1.5, 1.5, '#888780'],
      [15.5, -8.5, 3, 1, ASK], [17.5, -7.5, 1, 1, ASK], [16.5, -6.5, 1, 1.5, ASK], [16.5, -4, 1, 1, ASK],
    ], 0, up + 0.5);
  }

  // Returns [x, y, w, h, color] rectangles. dy (<= 0) lifts the body.
  function petRects(frame = {}) {
    const { scene = 'stand', dy = 0, blink = false } = frame;
    if (scene === 'work' || scene === 'ask') return atDesk(frame);
    return [...legs(dy), ...move(body({ blink }), 0, dy)];
  }

  // Is the point (in cells) on a painted part of the pet?
  function hitTest(px, py, frame) {
    return petRects(frame).some(([x, y, w, h]) => px >= x && px < x + w && py >= y && py < y + h);
  }

  const api = { CELL, GRID, GRIDS, cellScale, petRects, hitTest };
  if (typeof module !== 'undefined') module.exports = api;
  else window.Pet = api;
})();
