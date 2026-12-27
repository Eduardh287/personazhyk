// The pet's page run against a made-up page, at the display scalings Windows offers.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { GRIDS, CELL, gridOf, cellScale, petRects } = require('../src/pet');

const SRC = path.join(__dirname, '..', 'src');
const SCALES = [1, 1.25, 1.5, 1.75, 2];

function openPage(dpr) {
  const host = { through: [], dragging: [] };
  const element = () => ({
    style: {}, hidden: false, textContent: '', width: 0, height: 0, listeners: {}, offsetTop: 0,
    classList: { toggle() {} },
    addEventListener(name, callback) { (this.listeners[name] ??= []).push(callback); },
    getContext: () => ({ clearRect() {}, fillRect() {} }),
    setPointerCapture() {},
    // The window as the main process makes it: see show() below.
    getBoundingClientRect() {
      const width = parseFloat(this.style.width);
      const height = parseFloat(this.style.height);
      const left = parseFloat(this.style.left) || 0;
      return { left, top: window.innerHeight - (parseFloat(this.style.bottom) || 0) - height, width, height };
    },
  });
  const ids = { pet: element(), name: element(), cloud: element() };
  let painted = [];
  // Each drawing of the cloud asks for the context anew: what is painted last is what is seen.
  ids.cloud.getContext = () => {
    painted = [];
    return { fillRect: (...rect) => painted.push(rect) };
  };
  // The name is 14 px high, as in style.css.
  Object.defineProperty(ids.name, 'offsetTop', {
    get() { return window.innerHeight - (parseFloat(this.style.bottom) || 0) - 14 - (parseFloat(this.style.marginBottom) || 0); },
  });
  let receive = null;
  let cursor = null;
  const window = {
    devicePixelRatio: dpr, innerHeight: 0, addEventListener() {},
    petHost: {
      onScene: (callback) => { receive = callback; },
      onCursor: (callback) => { cursor = callback; },
      setClickThrough: (on) => host.through.push(on),
      setDragging: (on) => host.dragging.push(on),
      openBox: () => { host.box = (host.box ?? 0) + 1; },
      battery() {},
    },
  };
  const context = vm.createContext({
    window, navigator: {}, performance: { now: () => 0 }, Date: { now: () => 0 },
    document: { getElementById: (id) => ids[id] }, setTimeout() {}, clearTimeout() {},
  });
  for (const name of ['pet.js', 'lib/cloud-art.js', 'renderer.js']) vm.runInContext(fs.readFileSync(path.join(SRC, name), 'utf8'), context);
  return {
    host,
    canvas: ids.pet,
    label: ids.name,
    cloud: ids.cloud,
    cloudPainted: () => painted,
    // side and top as main.js gives them: the window is the picture plus that room.
    show(message, { top = 0 } = {}) {
      const cell = message.small ? 2 : CELL;
      const grid = gridOf(message);
      window.innerHeight = grid.h * cell + top;
      this.width = grid.w * cell + 2 * (message.side ?? 0);
      receive({ flip: false, ...message });
    },
    // Is the window made clickable with the pointer there? The page only tells of changes.
    over: (x, y) => { cursor({ x, y }); return host.through.at(-1) === false; },
    press: (x, y) => { for (const f of ids.pet.listeners.pointerdown) f({ button: 0, clientX: x, clientY: y, pointerId: 1 }); },
  };
}

const px = (value) => parseFloat(value) || 0;
const near = (a, b, within, what) => assert.ok(Math.abs(a - b) <= within, `${what}: ${a} vs ${b}`);

test('the pet stays in the middle of its window at every scaling', () => {
  for (const dpr of SCALES) {
    for (const small of [false, true]) {
      const page = openPage(dpr);
      for (const scene of ['stand', 'work', 'walk', 'feast']) {
        for (const side of [0, 7]) {
          page.show({ scene, side, small });
          const middle = px(page.canvas.style.left) + px(page.canvas.style.width) / 2;
          // Within a device pixel.
          near(middle, page.width / 2, 1 / dpr, `${scene} ${dpr} ${side} ${small}`);
          const device = px(page.canvas.style.left) * dpr;
          near(device, Math.round(device), 0.001, `whole device pixels ${scene} ${dpr}`);
        }
      }
    }
  }
});

test('the clicks follow the centred picture', () => {
  for (const dpr of SCALES) {
    const page = openPage(dpr);
    page.show({ scene: 'stand', side: 20 });
    const box = page.canvas.getBoundingClientRect();
    const cell = box.width / GRIDS.stand.w;
    const at = (x, y) => [box.left + (x - GRIDS.stand.x) * cell, box.top + (y - GRIDS.stand.y) * cell];
    assert.ok(page.over(...at(2.2, 5)), `left edge of the body ${dpr}`);
    assert.ok(page.over(...at(15.8, 5)), `right edge of the body ${dpr}`);
    assert.ok(!page.over(...at(17, 2)), `beside it ${dpr}`);
  }
});

test('a sitting pet keeps its ground line on the edge it sits on', () => {
  for (const dpr of SCALES) {
    const page = openPage(dpr);
    page.show({ scene: 'perch' });
    const drawn = cellScale(dpr) / dpr;
    // main.js puts the edge `below` cells of CELL px above the bottom of the window.
    const ground = px(page.canvas.style.bottom) + GRIDS.perch.below * drawn;
    near(ground, GRIDS.perch.below * CELL, 1 / dpr, `${dpr}`);
  }
});

test('the name over a pet drawn aside keeps over it', () => {
  for (const dpr of SCALES) {
    const page = openPage(dpr);
    page.show({ scene: 'feastwork', name: 'Жук' });
    const offset = Number(/calc\(50% \+ (-?[\d.]+)px\)/.exec(page.label.style.left)[1]);
    near(offset, 23 * cellScale(dpr) / dpr, 1, `${dpr}`);
  }
});

test('the name never takes the mouse from the pet under it', () => {
  const css = fs.readFileSync(path.join(SRC, 'style.css'), 'utf8');
  assert.match(/#name \{([^}]*)\}/.exec(css)[1], /pointer-events: none/);
});

test('at the top of a screen the cloud of a cloud session stays in view, the name under it', () => {
  for (const small of [false, true]) {
    for (const name of ['Жук', '']) {
      const page = openPage(1);
      const size = small ? 2 / 3 : 1;
      const top = small ? 40 : 50; // the room main.js adds over the picture
      // The pet is high up: this much of the window is above the screen.
      for (const roof of [0, 30, 70]) {
        page.show({ scene: small ? 'stand' : 'work', small, cloud: true, name, roof }, { top: small ? 60 : 50 });
        const window = page.canvas.getBoundingClientRect().top + px(page.canvas.style.height) - px(page.canvas.style.bottom);
        const cloudTop = window - px(page.cloud.style.bottom) - px(page.cloud.style.height);
        assert.ok(cloudTop >= roof - 0.01, `cloud ${cloudTop} under the edge ${roof} ${small} ${name}`);
        if (roof === 0) assert.strictEqual(px(page.cloud.style.bottom), 0, 'untouched with room enough');
        if (name && roof === 70) assert.ok(page.label.offsetTop >= cloudTop + 12 * size - 0.01, `name under the cloud ${page.label.offsetTop} ${cloudTop}`);
      }
    }
  }
});

test('the waves are gone at once when the pet comes to the top of a screen', () => {
  const lowest = (page) => Math.max(...page.cloudPainted().map(([, top, , height]) => top + height));
  // The first drawing of a cloud session that begins up there.
  const first = openPage(1);
  first.show({ scene: 'work', cloud: true, roof: 70 }, { top: 50 });
  assert.ok(lowest(first) <= 14, `${lowest(first)}`);
  // And of one already shown, without waiting for the next step of the wave.
  const moved = openPage(1);
  moved.show({ scene: 'work', cloud: true, roof: 0 }, { top: 50 });
  assert.ok(lowest(moved) > 14);
  moved.show({ scene: 'work', cloud: true, roof: 70 }, { top: 50 });
  assert.ok(lowest(moved) <= 14, `${lowest(moved)}`);
});
