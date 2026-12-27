// The little cloud over the bug of a cloud session and the signal that goes up to it in waves.
// Loaded by both windows. Rectangles [x, y, w, h, colour] in CSS px: x from the middle of the bug,
// y from the ground it sits on (negative: up).
(function () {
  const EDGE = '#5B87C4';
  const FILL = '#FFFFFF';
  const WAVE = '#4C8FE0';
  const TRAIL = '#9CC4F2';
  const HEIGHT = 104; // from the ground to the top of the cloud: a name goes above this
  const DEPTH = 12; // of the cloud itself, without the waves under it
  const CLOUD = [
    [-6, -104, 10, 2], [-10, -102, 4, 2], [4, -102, 4, 2], [-12, -100, 2, 2], [8, -100, 4, 2], [-14, -98, 2, 4],
    [12, -98, 2, 4], [-12, -94, 24, 2],
  ];
  const INSIDE = [[-6, -102, 10, 2], [-10, -100, 18, 2], [-12, -98, 24, 4]];
  const ARCS = 3; // the lowest just over the desk's screen, the highest just under the cloud
  const STEP = 250; // ms for the wave to move one arc up

  // An arc bent upwards, wider the higher it is.
  const arc = (y, half) => [[-half + 2, y, 2 * half - 4, 2], [-half, y + 2, 2, 2], [half - 2, y + 2, 2, 2]];

  function cloudRects(now) {
    const lit = Math.floor(now / STEP) % (ARCS + 1); // one beat of rest between two waves
    const rects = [...INSIDE.map((r) => [...r, FILL]), ...CLOUD.map((r) => [...r, EDGE])];
    if (lit < ARCS) rects.push(...arc(-76 - lit * 5, 5 + lit * 2).map((r) => [...r, WAVE]));
    if (lit > 0 && lit < ARCS) rects.push(...arc(-76 - (lit - 1) * 5, 3 + lit * 2).map((r) => [...r, TRAIL]));
    return rects;
  }

  const api = { HEIGHT, DEPTH, STEP, ARCS, cloudRects };
  if (typeof module !== 'undefined') module.exports = api;
  else window.CloudArt = api;
})();
