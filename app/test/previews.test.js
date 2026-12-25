const test = require('node:test');
const assert = require('node:assert');
const { GRIDS, petRects } = require('../src/pet');
const { GROUPS, PREVIEW_MS, isAnimation, keepPreview } = require('../src/previews');
const { createBrain } = require('../src/lib/brain');
const { floorOf } = require('../src/lib/motion');

const list = GROUPS.flatMap(([, items]) => items);
const size = { width: 54, height: 51 };
const areas = [{ x: 0, y: 0, width: 1536, height: 816 }];
const home = { x: 1400, y: floorOf(areas[0], size) };
const base = { claude: 'idle', idle: 'stand', watching: null, full: [false], ledges: [], music: false,
  areas, home, size, calm: false, hideOnFullscreen: true };

test('every animation in the list is a scene the pet can draw, listed once', () => {
  assert.strictEqual(new Set(list.map(([scene]) => scene)).size, list.length);
  const plain = JSON.stringify(petRects({ scene: 'stand' }));
  for (const [scene, title, pose] of list) {
    assert.ok(GRIDS[scene], scene);
    assert.ok(title, scene);
    assert.ok(isAnimation(scene));
    assert.notStrictEqual(JSON.stringify(petRects({ scene, ...pose })), plain, scene);
  }
  assert.ok(!isAnimation('manager') && !isAnimation('constructor') && !isAnimation(undefined));
});

test('a preview ends after its time and when Claude asks', () => {
  const preview = { scene: 'fish', until: PREVIEW_MS };
  assert.strictEqual(keepPreview(preview, 0, 'idle'), preview);
  assert.strictEqual(keepPreview(preview, 0, 'work'), preview);
  assert.strictEqual(keepPreview(preview, 0, 'ask'), null);
  assert.strictEqual(keepPreview(preview, PREVIEW_MS, 'idle'), null);
  assert.strictEqual(keepPreview(null, 0, 'idle'), null);
});

test('the picked animation is shown in place over work, then work again', () => {
  const brain = createBrain({ rng: () => 0.5 });
  const shown = brain.tick({ ...base, now: 0, claude: 'work', preview: 'walk' });
  assert.deepStrictEqual([shown.scene, shown.x, shown.y], ['walk', home.x, home.y]);
  assert.strictEqual(brain.tick({ ...base, now: 1000, claude: 'work' }).scene, 'work');
});

test('a question is shown instead of the picked animation', () => {
  const brain = createBrain({ rng: () => 0.5 });
  assert.strictEqual(brain.tick({ ...base, now: 0, claude: 'ask', preview: 'dance' }).scene, 'ask');
});

test('celebrating waits until the animation is over', () => {
  const brain = createBrain({ rng: () => 0.5 });
  brain.tick({ ...base, now: 0, claude: 'work' });
  assert.strictEqual(brain.tick({ ...base, now: 20000, preview: 'coffee' }).scene, 'coffee');
  assert.strictEqual(brain.tick({ ...base, now: 30000 }).scene, 'celebrate');
});

test('previewing fishing does not move the pet to the edge of the screen', () => {
  const brain = createBrain({ rng: () => 0.5 });
  const frame = brain.tick({ ...base, now: 0, idle: 'fish', preview: 'read' });
  assert.deepStrictEqual([frame.x, frame.scene], [home.x, 'read']);
});

test('a pet that is away from home shows the animation where it stands', () => {
  const brain = createBrain({ rng: () => 0.5 });
  let now = 0;
  let frame;
  for (; now < 20000; now += frame.wait) frame = brain.tick({ ...base, now, idle: 'fish' });
  assert.notStrictEqual(frame.x, home.x);
  const shown = brain.tick({ ...base, now, idle: 'fish', preview: 'coffee' });
  assert.deepStrictEqual([shown.scene, shown.x, shown.y], ['coffee', frame.x, frame.y]);
});

test('behind the wall the bug comes out and hides again, never left of the wall', () => {
  const widest = (tick) => petRects({ scene: 'wallpeek', tick }).filter(([, , , , c]) => c === '#7F77DD');
  for (let tick = 0; tick < 16; tick++) {
    const body = widest(tick);
    assert.ok(body.every(([x, , w]) => x >= 5 && w > 0), `tick ${tick}`);
  }
  const right = (tick) => Math.max(5, ...widest(tick).map(([x, , w]) => x + w));
  assert.ok(right(6) > right(0));
});
