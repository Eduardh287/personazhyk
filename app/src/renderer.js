const { CELL, GRIDS, PET_RIGHT, cellScale, gridOf, petRects, hitTest, boxHit } = window.Pet;
const SMALL_CELL = 2; // CSS px per cell in compact mode, as the subagent helpers

const canvas = document.getElementById('pet');
const ctx = canvas.getContext('2d');
const label = document.getElementById('name');
const frame = { scene: 'stand', flip: false, peek: 0, tick: 0, turn: 0, dy: 0, blink: false };
let scale = 0; // device pixels per cell
let painted = ''; // what is on the canvas now

function draw() {
  const GRID = gridOf(frame);
  scale = cellScale(window.devicePixelRatio, frame.small ? SMALL_CELL : CELL);
  // Round both edges, not width and height, so neighbouring rectangles never leave seams.
  const px = (v, origin) => Math.round((v - origin) * scale);
  const rects = petRects(frame).map(([x, y, w, h, color]) => {
    const left = px(x, GRID.x);
    const top = px(y, GRID.y);
    return [left, top, px(x + w, GRID.x) - left, px(y + h, GRID.y) - top, color];
  });
  const width = GRID.w * scale;
  const height = GRID.h * scale;
  // Painting costs far more than working out the picture: skip it when nothing moved by a pixel.
  const next = `${width}x${height}:${rects.join()}`;
  if (next === painted) return;
  painted = next;
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
    canvas.style.width = `${width / window.devicePixelRatio}px`;
    canvas.style.height = `${height / window.devicePixelRatio}px`;
    placeCloud();
  } else ctx.clearRect(0, 0, width, height);
  for (const [x, y, w, h, color] of rects) {
    ctx.fillStyle = color;
    ctx.fillRect(x, y, w, h);
  }
}

// A cloud session: the cloud and the signal going up to it, and the name above them.
const sky = document.getElementById('cloud');
const CLOUD_WIDTH = 32;
const cloudSize = () => (frame.small ? SMALL_CELL / CELL : 1);
let clouded = false;
let skyTimer = null;
let skyShift = 0; // where a feast draws the pet off the middle of its picture

function placeCloud() {
  label.style.bottom = clouded ? `${window.CloudArt.HEIGHT * cloudSize() + 2}px` : canvas.style.height;
  sky.hidden = !clouded;
  sky.style.left = `${(parseFloat(canvas.style.left) || 0) + (parseFloat(canvas.style.width) || 0) / 2 - CLOUD_WIDTH * cloudSize() / 2 + skyShift}px`;
}

function drawCloud() {
  const { HEIGHT, STEP, cloudRects } = window.CloudArt;
  const dpr = window.devicePixelRatio * cloudSize();
  const px = (v) => Math.round(v * dpr);
  sky.width = px(CLOUD_WIDTH);
  sky.height = px(HEIGHT);
  sky.style.width = `${CLOUD_WIDTH * cloudSize()}px`;
  sky.style.height = `${HEIGHT * cloudSize()}px`;
  const g = sky.getContext('2d');
  for (const [x, y, w, h, color] of cloudRects(Date.now())) {
    const left = px(x + CLOUD_WIDTH / 2);
    const top = px(y + HEIGHT);
    g.fillStyle = color;
    g.fillRect(left, top, px(x + w + CLOUD_WIDTH / 2) - left, px(y + h + HEIGHT) - top);
  }
  skyTimer = setTimeout(drawCloud, STEP);
}

function setCloud(on) {
  if (on !== clouded) {
    clouded = on;
    clearTimeout(skyTimer);
    if (on) drawCloud();
  }
  placeCloud();
}

// frame.tick is time counted in ticks, with fractions, so that movements have in-between poses.
const QUICK = new Set(['run', 'walk', 'butterfly', 'dance', 'energy', 'umbrella', 'catch', 'plane',
  'giggle', 'fly', 'dart', 'caught', 'pack', 'unpack', 'tiptoe', 'herald', 'unbox']); // these move faster
const tickMs = () => (QUICK.has(frame.scene) ? 160 : 300);
const FRAME_MS = 40;
const RESTING_MS = 100; // slow scenes need fewer in-between poses
const STEPS = 3; // in-between poses per tick: more costs processor time and hardly shows
let clock = 0; // ticks
let last = performance.now();
function animate() {
  const now = performance.now();
  clock += Math.min(1000, now - last) / tickMs();
  frame.tick = Math.round(clock * STEPS) / STEPS;
  last = now;
  // A slow bob, up and down about once a second.
  frame.dy = -0.25 * Math.round(1 - Math.cos(Math.PI * clock / 3)); // down, half way, up
  draw();
  setTimeout(animate, QUICK.has(frame.scene) || frame.scene === 'celebrate' ? FRAME_MS : RESTING_MS);
}
setTimeout(animate, FRAME_MS);

// When the pet asks or suggests a break, it turns round in two steps.
const TURNING = new Set(['ask', 'sofaAsk', 'break']);
let turnTimers = [];
function setScene({ scene, flip, peek = 0, festive, scarf, costume, cheer, kit, outfit, seated, color, growth, things, name = '', narrow = false, side = 0, cloud = false, small = false, mark = null, sign = false, box = false }) {
  frame.box = box;
  frame.small = small;
  frame.mark = mark;
  label.classList.toggle('sign', sign);
  frame.flip = flip;
  frame.peek = peek;
  frame.festive = festive;
  frame.scarf = scarf;
  frame.outfit = outfit;
  frame.costume = costume;
  frame.cheer = cheer;
  frame.kit = kit;
  frame.seated = seated;
  frame.color = color;
  frame.growth = growth;
  frame.things = things;
  label.textContent = name;
  label.hidden = !name;
  label.classList.toggle('narrow', narrow);
  canvas.style.left = `${side}px`; // the window is wider than the pet when the name is
  // The name is over the pet, also where it is drawn right of the middle of the scene.
  const grid = gridOf({ scene, mark, box });
  const right = PET_RIGHT[scene] && PET_RIGHT[scene] * (frame.flip ? -1 : 1);
  const offCentre = right && (9 - grid.x + right) * cellScale(window.devicePixelRatio) / window.devicePixelRatio - grid.w * CELL / 2;
  label.style.left = right ? `calc(50% + ${offCentre}px)` : '';
  skyShift = right ? offCentre : 0;
  setCloud(cloud);
  if (scene === frame.scene) {
    draw();
    placeCloud();
    return;
  }
  turnTimers.forEach(clearTimeout);
  frame.scene = scene;
  frame.turn = 0;
  frame.tick = clock = 0; // one-off animations start from the beginning
  if (TURNING.has(scene)) {
    turnTimers = [1, 2].map((turn) => setTimeout(() => {
      frame.turn = turn;
      draw();
    }, turn * 250));
  }
  draw();
}
// At the top of a screen the name comes down as far as it has to.
function placeName(roof = 0) {
  label.style.marginBottom = '0px';
  const over = roof - label.offsetTop;
  if (!label.hidden && over > 0) label.style.marginBottom = `${-over}px`;
}
window.petHost.onScene((message) => {
  setScene(message);
  placeName(message.roof);
});

// Claude is waiting: two soft notes, made on the spot.
let audio = null;
function chime() {
  audio ??= new AudioContext();
  audio.resume();
  [660, 880].forEach((pitch, i) => {
    const start = audio.currentTime + i * 0.16;
    const tone = audio.createOscillator();
    const volume = audio.createGain();
    tone.frequency.value = pitch;
    volume.gain.setValueAtTime(0.0001, start);
    volume.gain.exponentialRampToValueAtTime(0.05, start + 0.03);
    volume.gain.exponentialRampToValueAtTime(0.0001, start + 0.3);
    tone.connect(volume).connect(audio.destination);
    tone.start(start);
    tone.stop(start + 0.32);
  });
}
window.petHost.onChime?.(chime);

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

// x, y are CSS pixels from the window's top-left corner; the answer is in cells of the grid.
function cellAt({ x, y }) {
  const GRID = gridOf(frame);
  const box = canvas.getBoundingClientRect();
  return [(x - box.left) / box.width * GRID.w + GRID.x, (y - box.top) / box.height * GRID.h + GRID.y];
}
const onPet = (point) => hitTest(...cellAt(point), frame);

function endDrag() {
  if (!dragging) return;
  dragging = false;
  window.petHost.setDragging(false);
}

// A click-through window gets no mouse events, so the main process reports the cursor position.
window.petHost.onCursor((point) => { if (!dragging) setClickThrough(!onPet(point)); });
canvas.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || !onPet({ x: e.clientX, y: e.clientY })) return;
  // The box of an update is not the pet: a press shows what is new and drags nothing.
  if (boxHit(...cellAt({ x: e.clientX, y: e.clientY }), frame)) return window.petHost.openBox();
  dragging = true;
  canvas.setPointerCapture(e.pointerId);
  window.petHost.setDragging(true);
});
// The right button on the pet opens the list of its animations.
canvas.addEventListener('pointerup', (e) => {
  if (e.button === 2 && !dragging && onPet({ x: e.clientX, y: e.clientY })) window.petHost.openAnimations();
});
canvas.addEventListener('pointerup', endDrag);
canvas.addEventListener('lostpointercapture', endDrag);

// Electron tells the main process whether the computer runs on its battery, but not how much is
// left: the page asks Chromium. Without a battery it answers full and on the charger.
navigator.getBattery?.().then((battery) => {
  const tell = () => window.petHost.battery(battery.level, battery.charging);
  battery.onlevelchange = tell;
  battery.onchargingchange = tell;
  tell();
});

draw();
scheduleBlink();
