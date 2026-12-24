const { GRIDS, cellScale, petRects } = window.Pet;
const { SEAT, progress, gone, bubbleRects } = window.Crew;

const HELPER_CELL = 2; // half the size of the main pet
const canvas = document.getElementById('crew');
const ctx = canvas.getContext('2d');
let message = { crew: [], seats: [], from: 0 };

function fill(x, y, w, h, color) {
  ctx.fillStyle = color;
  ctx.fillRect(x, y, w, h);
}

// Draws a scene with its bottom left corner at (left, bottom), in device pixels.
function drawScene(frame, left, bottom) {
  const grid = GRIDS[frame.scene];
  const scale = cellScale(window.devicePixelRatio, HELPER_CELL);
  const px = (v, origin) => Math.round((v - origin) * scale);
  const top = bottom - grid.h * scale;
  for (const [x, y, w, h, color] of petRects(frame)) {
    fill(left + px(x, grid.x), top + px(y, grid.y),
      px(x + w, grid.x) - px(x, grid.x), px(y + h, grid.y) - px(y, grid.y), color);
  }
}

function draw() {
  const dpr = window.devicePixelRatio;
  const width = Math.round(window.innerWidth * dpr);
  const height = Math.round(window.innerHeight * dpr);
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
    canvas.style.width = `${width / dpr}px`;
    canvas.style.height = `${height / dpr}px`;
  }
  ctx.clearRect(0, 0, width, height);
  const now = Date.now();
  const scale = cellScale(dpr, HELPER_CELL);
  const tick = Math.floor(now / 300);
  for (const helper of message.crew) {
    if (gone(helper, now)) continue;
    const done = progress(helper, now);
    const seat = message.seats[helper.seat];
    const x = Math.round((message.from + (seat - message.from) * done) * dpr);
    if (done === 1 && helper.left === null) {
      drawScene({ scene: 'work', tick: tick + helper.seat * 3 }, x, canvas.height);
      for (const [bx, by, w, h, color] of bubbleRects(now, helper.seat)) {
        const top = canvas.height - GRIDS.work.h * scale;
        fill(x + Math.round((14 + bx) * dpr), top + Math.round((by - 8) * dpr), Math.round(w * dpr), Math.round(h * dpr), color);
      }
    } else {
      // Walking: the legs take turns.
      drawScene({ scene: 'stand', step: tick % 2, dy: tick % 2 ? -0.5 : 0 },
        x + (SEAT.width * dpr - GRIDS.stand.w * scale) / 2, canvas.height);
    }
  }
}

window.petHost.onCrew((next) => {
  message = next;
  draw();
});
setInterval(draw, 50);
