const { GRID, cellScale, petRects, hitTest } = window.Pet;

const canvas = document.getElementById('pet');
const ctx = canvas.getContext('2d');
const frame = { dy: 0, blink: false };
let scale = 0; // device pixels per cell

function draw() {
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

// Idle animation: a slow two-step bob and an occasional blink.
setInterval(() => {
  frame.dy = frame.dy ? 0 : -0.5;
  draw();
}, 900);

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
