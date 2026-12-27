// The helpers window's page, run against a canvas that only notes what is painted.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SCRIPTS = ['pet.js', 'lib/helpers.js', 'lib/manager.js', 'lib/office.js', 'lib/symbols.js', 'lib/cloud-art.js', 'helpers.js'];
const ORANGE = '#E8890C';

function openPage(dpr) {
  let painted = [];
  let receive = null;
  let clock = 0;
  let box = null;
  const ctx = {
    clearRect: () => { painted = []; },
    fillRect: (x, y, w, h) => painted.push({ rect: [x, y, w, h], color: ctx.fillStyle }),
    fillText: (text) => painted.push({ text }),
    measureText: (text) => ({ width: text.length * 6 * dpr }),
    beginPath() {}, roundRect: (...args) => { box = args; }, fill: () => painted.push({ pill: true, box }),
  };
  const page = {
    devicePixelRatio: dpr, innerWidth: 700, innerHeight: 126,
    petHost: { onCrew: (callback) => { receive = callback; } },
  };
  const context = vm.createContext({
    window: page,
    document: { getElementById: () => ({ getContext: () => ctx, style: {} }) },
    Date: { now: () => clock },
    performance: { now: () => clock },
    setTimeout() {}, clearTimeout() {}, requestAnimationFrame() {}, cancelAnimationFrame() {},
  });
  for (const name of SCRIPTS) vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'src', name), 'utf8'), context);
  return {
    show(message, at) {
      clock = at;
      receive(message);
      return painted;
    },
  };
}

test('a «?» is painted over every name, and the symbol has no seams', () => {
  const desk = { id: 'b', project: 'p', color: 'orange', label: 'гілка 1', asking: true, askedAt: 0, seat: 0, entered: 0, left: null, walk: 800 };
  const message = {
    crew: [], desks: [desk], seats: [], deskSeats: [300], deskWidth: 104, badge: 0, extra: 0, from: 700, origin: 0, pet: 420, petHalf: 36,
    petSpot: 450, petFlip: true, width: 700, own: null,
    managers: [{ key: 'p', color: 'teal', name: 'Садівнича книга про троянди', symbol: 'star' }],
  };
  const page = openPage(1.25);
  let frame;
  for (let at = 1000; at <= 9000; at += 100) {
    frame = page.show(message, at);
    const lastName = frame.findLastIndex((op) => op.text || op.pill);
    const question = frame.slice(-4);
    assert.ok(question.every((op) => op.color === ORANGE) && lastName < frame.length - 7, `at ${at}`);
  }
  // Standing at the waiting desk, its name has stepped aside: left of the bubble.
  const bubble = Math.min(...frame.slice(-7).map((op) => op.rect[0]));
  const pillBox = frame.findLast((op) => op.pill).box;
  assert.ok(pillBox[0] + pillBox[2] <= bubble, `${pillBox} ${bubble}`);
  // The manager has come: its symbol is between its pill and the first line of its name.
  const first = frame.findIndex((op) => op.text?.startsWith('Садівнича'));
  const pill = frame.slice(0, first).findLastIndex((op) => op.pill);
  const cells = frame.slice(pill + 1, first).map((op) => op.rect);
  const [x, y] = [Math.min(...cells.map((c) => c[0])), Math.min(...cells.map((c) => c[1]))];
  const row = cells.filter((c) => c[1] === cells.find((o) => o[1] > y + 1 && o[0] === x)[1]); // the full row of the star
  assert.strictEqual(row.length, 7);
  for (let i = 1; i < row.length; i++) assert.strictEqual(row[i][0], row[i - 1][0] + row[i - 1][2]);
});

test('names are painted over every bug and bubble, and a manager keeps clear of the worker', () => {
  const desk = { id: 'b', project: 'p', color: 'orange', label: 'гілка 1', asking: false, seat: 0, entered: 0, left: null, walk: 800 };
  const message = {
    crew: [], desks: [desk], seats: [], deskSeats: [300], deskWidth: 104, badge: 450, extra: 2, from: 700, origin: 0, pet: 620, petHalf: 36,
    petSpot: 500, petFlip: true, width: 700, own: null, calm: true,
    managers: [{ key: 'p', color: 'teal', name: 'Сад', symbol: 'star' }],
  };
  const page = openPage(1);
  let frame;
  for (let at = 1000; at <= 20000; at += 100) {
    frame = page.show(message, at);
    const label = frame.findIndex((op) => op.pill);
    // After the first pill there are only pills, texts and the cells of the symbols.
    assert.ok(label > 0 && frame.slice(label).every((op) => op.pill || op.text || op.rect[2] < 3), `at ${at}`);
  }
  // At the desk: its jacket ends before the worker's body begins, in the desk scene.
  const jacket = frame.filter((op) => op.color === '#23315E' && op.rect?.[2] === 14 * 3); // not the "!" of a bubble
  const worker = Math.min(...frame.filter((op) => op.color === '#EC8B3C').map((op) => op.rect[0]));
  assert.ok(Math.max(...jacket.map((op) => op.rect[0] + op.rect[2])) <= worker, 'too close');
});

test('at the top of a screen the cloud over another session stays in view, its name under it', () => {
  const desk = { id: 'b', project: 'p', color: 'orange', label: 'гілка 1', asking: false, cloud: true, seat: 0, entered: 0, left: null, walk: 800 };
  const message = {
    crew: [], desks: [desk], seats: [], deskSeats: [300], deskWidth: 104, badge: 0, extra: 0, from: 700, origin: 0, pet: 420, petHalf: 36,
    petSpot: 450, petFlip: true, width: 700, own: null, managers: [],
  };
  const CLOUD = ['#5B87C4', '#FFFFFF']; // its edge and inside
  const WAVES = ['#4C8FE0', '#9CC4F2'];
  for (const roof of [0, 40, 70]) {
    const page = openPage(1);
    let frame;
    let waves = 0;
    let cloudTop;
    for (let at = 1000; at <= 3000; at += 250) {
      frame = page.show({ ...message, roof }, at);
      // The cloud is above the desk: nothing of the desk itself is this white and this high.
      const cloud = frame.filter((op) => op.color === CLOUD[0] && op.rect);
      cloudTop = Math.min(...cloud.map((op) => op.rect[1]));
      waves += frame.filter((op) => WAVES.includes(op.color) && op.rect && op.rect[1] > cloudTop + 12 && op.rect[1] < cloudTop + 45).length;
      assert.ok(cloudTop >= roof, `cloud at ${cloudTop}, edge at ${roof}`);
    }
    const name = frame.findIndex((op) => op.text === 'гілка 1');
    const top = frame.slice(0, name).findLast((op) => op.pill).box[1];
    if (roof === 0) assert.ok(waves > 0 && top + 14 <= cloudTop, 'as before with room enough');
    else assert.ok(waves === 0 && top >= cloudTop + 12, `${roof}: ${waves} waves, name ${top}, cloud ${cloudTop}`);
  }
});
