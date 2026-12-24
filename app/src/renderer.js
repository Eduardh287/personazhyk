const { GRIDS, cellScale, petRects, hitTest } = window.Pet;

const canvas = document.getElementById('pet');
const ctx = canvas.getContext('2d');
const frame = { scene: 'stand', flip: false, tick: 0, turn: 0, dy: 0, blink: false };
let scale = 0; // device pixels per cell

function draw() {
  const GRID = GRIDS[frame.scene];
  scale = cellScale(window.devicePixelRatio);
  canvas.width = GRID.w * scale;
  canvas.height = GRID.h * scale;
  canvas.style.width = `${canvas.width / window.devicePixelRatio}px`;
  canvas.style.height = `${canvas.height / window.devicePixelRatio}px`;
  // Round both edges, not width and height, so neighbouring rectangles never leave seams.
  const px = (v, origin) => Math.round((v - origin) * scale);
  for (const [x, y, w, h, color] of petRects(frame)) {
    ctx.fillStyle = color;
    ctx.fillRect(px(x, GRID.x), px(y, GRID.y), px(x + w, GRID.x) - px(x, GRID.x), px(y + h, GRID.y) - px(y, GRID.y));
  }
}

// A slow two-step bob; the faster tick drives typing and other small movements.
const QUICK = new Set(['run', 'walk', 'butterfly', 'dance', 'energy', 'umbrella', 'catch']); // these move faster
function animate() {
  frame.tick += 1;
  frame.dy = Math.floor(frame.tick / 3) % 2 ? -0.5 : 0;
  draw();
  setTimeout(animate, QUICK.has(frame.scene) ? 160 : 300);
}
setTimeout(animate, 300);

// When the pet asks or suggests a break, it turns round in two steps.
const TURNING = new Set(['ask', 'sofaAsk', 'break']);
let turnTimers = [];
function setScene({ scene, flip, festive }) {
  frame.flip = flip;
  frame.festive = festive;
  if (scene === frame.scene) {
    draw();
    return;
  }
  turnTimers.forEach(clearTimeout);
  frame.scene = scene;
  frame.turn = 0;
  frame.tick = 0; // one-off animations start from the beginning
  if (TURNING.has(scene)) {
    turnTimers = [1, 2].map((turn) => setTimeout(() => {
      frame.turn = turn;
      draw();
    }, turn * 250));
  }
  draw();
}
window.petHost.onScene(setScene);

function scheduleBlink() {
  setTimeout(() => {
    frame.blink = true;
    draw();
    setTimeout(() => {
      frame.blink = false;
      draw();
      scheduleBlink();
    }, 160);
  }, 2500 + Math.random() * 4000);
}

// Only the painted pet catches the mouse; everything else passes clicks through.
let dragging = false;
let clickThrough = true;

function setClickThrough(on) {
  if (on === clickThrough) return;
  clickThrough = on;
  window.petHost.setClickThrough(on);
}

// x, y are CSS pixels from the window's top-left corner.
function onPet({ x, y }) {
  const GRID = GRIDS[frame.scene];
  const box = canvas.getBoundingClientRect();
  return hitTest((x - box.left) / box.width * GRID.w + GRID.x, (y - box.top) / box.height * GRID.h + GRID.y, frame);
}

function endDrag() {
  if (!dragging) return;
  dragging = false;
  window.petHost.setDragging(false);
}

// A click-through window gets no mouse events, so the main process reports the cursor position.
window.petHost.onCursor((point) => { if (!dragging) setClickThrough(!onPet(point)); });
canvas.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || !onPet({ x: e.clientX, y: e.clientY })) return;
  dragging = true;
  canvas.setPointerCapture(e.pointerId);
  window.petHost.setDragging(true);
});
canvas.addEventListener('pointerup', endDrag);
canvas.addEventListener('lostpointercapture', endDrag);

draw();
scheduleBlink();
