// Pet geometry in grid cells. Shared by the renderer (drawing, hit test) and the tray icon.
(function () {
  const BODY = '#7F77DD';
  const DARK = '#534AB7';
  const EYE = '#1B1644';
  const ASK = '#E8890C';

  // The bug's colours. Purple is what everything is drawn with; the others swap these three.
  const PALETTES = {
    purple: { body: BODY, dark: DARK, eye: EYE },
    teal: { body: '#2FA89A', dark: '#1C7469', eye: '#0B2F2B' },
    blue: { body: '#4C8FE0', dark: '#2F5FA8', eye: '#10223F' },
    pink: { body: '#F08CBB', dark: '#B14C7E', eye: '#3F1226' },
    // Only for the bugs of other sessions.
    orange: { body: '#EC8B3C', dark: '#AD5A17', eye: '#3F1F06' },
    green: { body: '#6FAE45', dark: '#447528', eye: '#132A08' },
    yellow: { body: '#E0BB38', dark: '#9C7D14', eye: '#382C04' },
    red: { body: '#DE625B', dark: '#9E3833', eye: '#380C0A' },
  };
  const swaps = (name) => {
    const to = Object.hasOwn(PALETTES, name) ? PALETTES[name] : PALETTES.purple;
    return { [BODY]: to.body, [DARK]: to.dark, [EYE]: to.eye };
  };
  const recolor = (color, name) => swaps(name)[color] ?? color;

  const CELL = 3; // window size in CSS pixels per grid cell

  // Visible area of the grid per scene. The ground is always at y = 14 and the middle at x = 9,
  // so the window can be anchored there whatever the scene. The stand grid is the pet's "home" box.
  const desk = { x: -3, y: -10, w: 24, h: 24 };
  const small = { x: 0, y: -3, w: 18, h: 17 };
  const GRIDS = {
    stand: small, coffee: small, read: small,
    work: desk, ask: desk, sleep: desk, manager: { x: -8, y: -10, w: 34, h: 24 },
    breakfast: { x: -3, y: -3, w: 24, h: 17 },
    walk: { x: -4, y: -3, w: 26, h: 17 },
    butterfly: { x: -4, y: -7, w: 26, h: 21 },
    letter: desk, energy: desk, umbrella: desk, guitar: small,
    catch: { x: -4, y: -3, w: 26, h: 17 },
    run: small, jump: small, wave: small, yawn: small, stretch: small, look: small, sneeze: small,
    dance: small, peek: small, wallpeek: small,
    celebrate: desk,
    // Sitting on a window edge: the legs hang "below" rows under the ground line.
    perch: { x: 0, y: -3, w: 18, h: 20, below: 3 },
    film: desk, doze: desk, hide: desk, game: desk, cheer: desk, sofaAsk: desk,
    break: { x: -8, y: -10, w: 34, h: 24 },
    exercise: desk, teeth: desk, meditate: desk,
    cooking: { x: -8, y: -10, w: 34, h: 24 },
    lunch: { x: -3, y: -3, w: 24, h: 17 }, dinner: { x: -3, y: -3, w: 24, h: 17 },
    puzzle: { x: -3, y: -3, w: 24, h: 17 },
    feast: { x: -26, y: -10, w: 70, h: 24 }, birthday: { x: -26, y: -10, w: 70, h: 24 },
    feastwork: { x: -26, y: -10, w: 70, h: 24 }, birthdaywork: { x: -26, y: -10, w: 70, h: 24 },
    tree: { x: -15, y: -10, w: 48, h: 24 }, photo: { x: -17, y: -10, w: 52, h: 24 },
    fireworks: { x: -15, y: -20, w: 48, h: 34 }, gift: { x: -8, y: -10, w: 34, h: 24 },
    flower: { x: -8, y: -10, w: 34, h: 24 }, fish: { x: -8, y: -10, w: 34, h: 24 },
    dishes: desk, paint: { x: -8, y: -10, w: 34, h: 24 }, telescope: { x: -8, y: -10, w: 34, h: 24 },
    plane: { x: -15, y: -10, w: 48, h: 24 },
  };
  const GRID = GRIDS.stand;

  // Whole device pixels per cell. Rounded down so the canvas never outgrows the window.
  function cellScale(devicePixelRatio, cell = CELL) {
    return Math.max(1, Math.floor(cell * devicePixelRatio));
  }

  const move = (rects, dx, dy) => rects.map(([x, y, w, h, c]) => [x + dx, y + dy, w, h, c]);

  // Set by petRects for the current frame: festive dress, the scarf from a present and the step of
  // the blinking lights.
  let festive = false;
  let scarfOn = false;
  let beat = 0;

  // In-between poses. t is the time in ticks, with fractions: at whole ticks these give the poses
  // the scenes switch between, and ease in and out on the way.
  const clamp = (v) => Math.max(0, Math.min(1, v));
  const ease = (p) => p * p * (3 - 2 * p);
  const lerp = (a, b, p) => a + (b - a) * p;
  const swing = (t) => (1 - Math.cos(Math.PI * t)) / 2; // 0, 1, 0, 1 ... one tick each way
  // Keyframes, one every `every` ticks, round and round.
  function keys(list, t, every = 1) {
    const p = (t / every) % list.length;
    const i = Math.floor(p);
    return lerp(list[i], list[(i + 1) % list.length], ease(p - i));
  }
  // 1 while the time within the period is between from and to, easing over `ramp` ticks.
  const gate = (t, period, from, to, ramp = 0.8) => {
    const p = t % period;
    return ease(clamp((p - from) / ramp)) * (1 - ease(clamp((p - to) / ramp)));
  };

  const LIGHTS = ['#E24B4A', '#EF9F27', '#5DCAA5', '#85B7EB'];
  // A Santa hat and a short garland. They belong to the body, so they follow every move.
  const holiday = () => [
    [6, -1, 6, 1, '#E24B4A'], [8, -2, 3, 1, '#E24B4A'], [10.5, -2, 1.5, 1.5, '#FFFFFF'], [5, 0, 8, 1, '#FFFFFF'],
    [2, 7, 14, 0.4, '#1D6B4F'],
    ...[2.5, 5.5, 8.5, 11.5, 14.5].map((x, i) => [x, 7.3, 1, 1.2, LIGHTS[(i + beat) % LIGHTS.length]]),
  ];

  // The scarf that was in the present, with one end hanging.
  const scarf = () => [
    [2, 8.6, 14, 1.6, '#E24B4A'], [12.5, 10.2, 2.2, 1.2, '#E24B4A'], [12.5, 11.4, 0.8, 0.6, '#E24B4A'], [13.9, 11.4, 0.8, 0.6, '#E24B4A'],
    ...[4, 7.5, 11].map((x) => [x, 8.6, 1.2, 1.6, '#FAC775']), [12.5, 10.6, 2.2, 0.7, '#FAC775'],
  ];

  // The head and body, without legs. face: 'front', 'side' (half turned) or 'back'.
  // plain: no festive dress and no scarf, whatever the frame says.
  function body({ face = 'front', blink = false, claws = [0, 0], look = 0, plain = false, wear = scarfOn && !plain } = {}) {
    const eye = (x) => (blink ? [x, 5 + look, 2, 0.4, EYE] : [x, 4 + look, 1.5, 2.5 - look, EYE]);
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
      ...(festive && !plain ? holiday() : []),
      ...(wear ? scarf() : []),
    ];
  }

  // Legs stretch with dy so the feet stay on the ground while the body bobs.
  const legs = (dy, xs = [3, 6, 11, 14]) => xs.map((x) => [x, 11 + dy, 1, 3 - dy, DARK]);

  const CODE = ['#5DCAA5', '#85B7EB', '#EF9F27', '#D3D1C7'];

  const can = (x, y) => [[x, y, 2.5, 3.5, '#1D9E75'], [x, y, 2.5, 0.6, '#B4B2A9'], [x + 0.5, y + 1.5, 1.5, 0.8, '#EF9F27']];

  // The manager: a bug of its project's colour in a dark blue jacket and a red tie. grey: the grey
  // one, kept for a director to come; nothing shows it now.
  const SUIT = { [BODY]: '#A3A19B', [DARK]: '#62605B', [EYE]: '#1E1D1B' };
  const JACKET = '#23315E';
  const TIE = '#D62B2B';

  // moving: walking (drawn facing right, mirrored by flip). paper: holds a task sheet; given: 0..1 of
  // handing it over. scold: waves a claw over a bubble of symbols.
  function manager({ tick = 0, t = tick, moving, paper, given = 0, scold, blink, grey }) {
    const suit = (c) => (grey ? SUIT[c] ?? c : c);
    const step = moving ? swing(t) : 0;
    const shake = scold ? swing(t) : 0;
    const claws = [moving ? step : 0, paper ? -1 : scold ? -4 - shake : 0];
    const front = moving ? 11 : 9; // where the chest is: further right when half turned
    const bug = (moving ? profile({ blink, claws }) : body({ blink, claws }))
      .map(([x, y, w, h, c]) => [x, y, w, h, suit(c)]);
    const coat = [
      [2, 7, 14, 4, JACKET], [front - 2.5, 7, 5, 1, '#FFFFFF'], [front - 1.5, 8, 3, 1, '#FFFFFF'], [front - 0.5, 9, 1, 0.5, '#FFFFFF'],
      [front - 0.5, 7, 1, 0.8, TIE], [front - 0.8, 7.8, 1.6, 2.4, TIE], [front - 0.4, 10.2, 0.8, 0.6, TIE],
    ];
    const sheet = (x, y) => [[x, y, 5, 6, '#888780'], [x + 0.5, y + 0.5, 4, 5, '#FFFFFF'],
      ...[1.5, 3, 4.5].map((dy) => [x + 1, y + dy, 3, 0.5, '#888780'])];
    const bubble = [
      [8, -10, 13, 7, '#888780'], [8.5, -9.5, 12, 6, '#FFFFFF'], [10, -3, 1.5, 1.5, '#888780'],
      // # ! *
      [10, -8, 0.6, 3.5, TIE], [11.6, -8, 0.6, 3.5, TIE], [9.4, -7.2, 3.4, 0.6, TIE], [9.4, -5.8, 3.4, 0.6, TIE],
      [14.2, -8.5, 0.9, 2.8, JACKET], [14.2, -5, 0.9, 0.9, JACKET],
      [17.6, -8, 0.6, 3, ASK], [16.4, -6.8, 3, 0.6, ASK], [17, -7.4, 1.8, 1.8, ASK],
    ];
    return [
      ...legs(0).map(([x, y, w, h], i) => [x, y, w, h - (moving ? (i % 2 ? step : 1 - step) : 0), suit(DARK)]),
      ...move([...bug, ...coat], 0, -0.5 * step),
      ...(paper ? sheet(15.5 + ease(given) * 5, 3.5 - Math.sin(given * Math.PI) * 3 + given * 1.5) : []),
      ...(scold ? move(bubble, 0, 0.5 - 0.5 * shake) : []),
    ];
  }

  // Third-person view: the laptop and desk are farthest, then the bug, then its chair.
  // turn: 0 = back to the user (working), 1 = half turned, 2 = facing the user (asking).
  // empty: the pet is not there yet.
  function atDesk({ scene, tick = 0, t = tick, blink = false, turn = 0, peek = 0, empty = false }) {
    const asking = scene === 'ask';
    const facing = asking ? turn : 0;
    const scroll = facing ? 0 : Math.floor(tick / 2);
    const lines = [0, 1, 2, 3, 4].map((row) => {
      const k = row + scroll;
      return [1 + (k * 3) % 4, -8 + row * 2, 5 + (k * 7) % 10, 1, CODE[k % CODE.length]];
    });
    const chair = [[4, 8.5, 10, 3.5, '#55544F'], [8, 12, 2, 1, '#2C2C2A'], [5, 13, 8, 1, '#2C2C2A']];
    // After an hour of work: an energy drink and the shakes.
    const tired = scene === 'energy';
    const drinking = tired && tick % 14 < 5;
    const sip = tired ? gate(t, 14, 0, 4.2) : 0;
    const shake = tired ? swing(t) * 0.8 - 0.4 : 0;
    // A video plays while Claude works: now and then it turns its head to look, hands still.
    const glance = peek && !facing && scene !== 'ask' && tick % 20 >= 13 && tick % 20 < 18;
    const claws = facing || glance ? [0, 0] : [swing(t), lerp(1 - swing(t), -4, sip)];
    const turned = glance ? (peek < 0 ? body({ face: 'side', claws }) : profile({ claws }))
      : body({ face: ['back', 'side', 'front'][facing], blink: facing === 2 && blink, claws });
    const bug = empty ? [] : move(turned, shake, 0);
    return [
      [-2, -10, 22, 13, '#888780'], [-1, -9, 20, 11, '#2C2C2A'], ...lines,
      [1, 3, 16, 2, '#B4B2A9'],
      [-3, 5, 24, 2, '#B9771C'], [-2, 7, 1.5, 7, '#7A4A0C'], [18.5, 7, 1.5, 7, '#7A4A0C'],
      ...(facing ? [...chair, ...bug, [6, 11, 1, 2, DARK], [11, 11, 1, 2, DARK]] : [...bug, ...chair]),
      ...(asking && facing === 2 ? question(t) : []),
      ...(tired ? [
        ...can(-2.5, 1.5), [0, 4, 2.5, 1, '#1D9E75'], // an empty one and a crushed one
        ...(drinking ? can(15.5 + shake, -1) : can(18, 1.5)),
        ...(tick % 2 ? [[0, 0, 0.6, 2, '#FFFFFF'], [17.5, -3, 0.6, 2, '#FFFFFF']] : [[-1, 2, 0.6, 2, '#FFFFFF'], [18.5, -2, 0.6, 2, '#FFFFFF']]),
      ] : []),
    ];
  }

  // A speech bubble with a "?" in the top right corner.
  function question(t) {
    const up = -0.5 * swing(t / 2);
    return move([
      [13.5, -10, 7, 8, '#888780'], [14, -9.5, 6, 7, '#FFFFFF'], [14.5, -2, 1.5, 1.5, '#888780'],
      [15.5, -8.5, 3, 1, ASK], [17.5, -7.5, 1, 1, ASK], [16.5, -6.5, 1, 1.5, ASK], [16.5, -4, 1, 1, ASK],
    ], 0, up + 0.5);
  }

  const WOOD = '#B9771C';
  const WOOD_DARK = '#7A4A0C';
  const WHITE = '#FFFFFF';

  // A small "z" made of three strokes.
  const zed = (x, y) => [[0, 0, 4, 1], [2, 1, 1, 1], [1, 2, 1, 1], [0, 3, 4, 1]]
    .map(([i, j, w, h]) => [x + i * 0.75, y + j * 0.75, w * 0.75, h * 0.75, '#888780']);

  // Things the pet does while Claude is idle.
  const IDLE = {
    sleep({ tick = 0, t = tick }) {
      const breath = 0.5 * swing(t / 6);
      return [
        [-3, -1, 24, 13, WOOD_DARK], [-2, 0, 22, 12, WOOD], [-1, 0.5, 20, 6, '#F1EFE8'], // headboard, pillow
        ...body({ blink: true }),
        [-3, 8 - breath, 24, 5 + breath, '#1D9E75'], [-3, 8 - breath, 24, 1.5, '#9FE1CB'], // blanket
        [-3, 13, 24, 1, WOOD_DARK],
        ...(tick % 12 > 3 ? zed(16, -4) : []),
        ...(tick % 12 > 7 ? zed(17.5, -8.5) : []),
      ];
    },
    breakfast({ tick = 0, t = tick, dy = 0, blink }) {
      const bite = tick % 12 > 7;
      const up = gate(t, 12, 7, 11.2);
      const toast = [lerp(1, 6, up), lerp(6, 7, up), 5, 2];
      return [
        ...legs(dy), ...move(body({ blink }), 0, dy),
        ...(bite && tick % 2 ? [[8, 9.2 + dy, 2, 0.8, EYE]] : []), // chewing
        [-3, 9, 24, 2, WOOD], [-2, 11, 1.5, 3, WOOD_DARK], [18.5, 11, 1.5, 3, WOOD_DARK],
        [0, 8, 7, 1, WHITE], // plate
        [...toast, '#E5A653'], [toast[0] - 1, toast[1] + 0.5, 1.5, 1.5, DARK],
        [13, 6, 3, 3, WHITE], [16, 6.5, 1, 2, WHITE], [13.5, 6, 2, 0.7, WOOD_DARK], // cup
      ];
    },
    walk({ tick = 0, t = tick, dy = 0, blink }) {
      const step = swing(t);
      const lift = [3, 6, 11, 14].map((x, i) => [x - 4, 11 + dy, 1, 3 - dy - (i % 2 ? step : 1 - step), DARK]);
      const dog = '#C98B4B';
      const ear = '#8A5A2B';
      return [
        ...lift, ...move(profile({ blink }), -4, dy),
        ...[0, 1, 2, 3, 4].map((i) => [13.5 + i, 7.5 + i * 0.5, 1.2, 0.6, '#E24B4A']), // leash
        [14.5, 9 + step * 0.5, 1, 2, ear], // wagging tail
        [15, 10, 5, 2.5, dog], [15.5 + step, 12.5, 1, 1.5, ear], [18.5 - step, 12.5, 1, 1.5, ear],
        [18, 8, 4, 3.5, dog], [18, 7, 1.5, 2.5, ear], [20.5, 9, 0.8, 0.8, EYE], [21.3, 10.2, 0.7, 0.7, EYE],
      ];
    },
    coffee({ tick = 0, t = tick, dy = 0, blink }) {
      const sip = tick % 20 > 14;
      const up = gate(t, 20, 14, 19);
      const x = lerp(11, 7, up);
      const y = lerp(7.5, 6, up) + dy;
      const steam = up > 0 ? [] : [0, 1].map((i) => [x + 1 + i * 1.5, y - 1.5 - ((t + i * 2) % 4) * 0.5, 0.6, 1, '#B4B2A9']);
      return [
        ...legs(dy), ...move(body({ blink: blink || sip, claws: [0, lerp(1.5, 0, up)] }), 0, dy),
        ...steam,
        [x, y, 4, 4, WHITE], [x + 0.5, y, 3, 0.8, WOOD_DARK], [x + 4, y + 1, 1, 2, '#B4B2A9'],
        [x + 3, y + 2, 2, 1.5, DARK], // the claw holding it
      ];
    },
    read({ tick = 0, t = tick, dy = 0, blink }) {
      const turning = tick % 24 > 22;
      const text = [8.8, 10, 11.2].flatMap((y) => [[4, y, 4, 0.5, '#888780'], [10, y, 4, 0.5, '#888780']]);
      return [
        ...legs(dy), ...move(body({ blink, look: 1, claws: [2, 2] }), 0, dy),
        ...move([
          [2, 7.5, 14, 5.5, '#D4537E'], [3, 8, 5.7, 4.5, WHITE], [9.3, 8, 5.7, 4.5, WHITE], ...text,
          ...(turning ? [[lerp(10.5, 5.5, clamp((t % 24) - 23)), 6.5, 2, 6, '#F1EFE8']] : []),
        ], 0, dy),
      ];
    },
  };

  // Mirrors the picture around the pet's middle (x = 9), which every grid is centred on.
  const mirror = (rects) => rects.map(([x, y, w, h, c]) => [Math.round((18 - x - w) * 100) / 100, y, w, h, c]);

  // Half turned, looking right (the 'side' face looks left).
  const profile = (options) => mirror(body({ ...options, face: 'side' }));

  const open = (x, y) => [[x, y, 3, 2, EYE], [x + 0.5, y + 1.5, 2, 0.5, '#E24B4A']]; // an open mouth

  const WALL = 5; // cells: how wide the brick wall is
  // Small things the pet does on its own.
  const MOVES = {
    // Drawn facing right.
    run({ tick = 0, t = tick, blink }) {
      const step = swing(t);
      const feet = [3, 6, 11, 14].map((x, i) => {
        const up = i % 2 ? step : 1 - step;
        return [x + up, 11, 1, 3 - up, DARK];
      });
      return [...feet, ...move(profile({ blink, claws: [step, 1 - step] }), 0, -0.5 * step)];
    },
    jump({ blink }) {
      return [
        ...[3, 6, 11, 14].map((x) => [x, 10, 1, 2, DARK]),
        ...move(body({ blink, claws: [-4, -4] }), 0, -1),
      ];
    },
    perch({ tick = 0, t = tick, blink }) {
      const sway = keys([0, 0.5, 1, 0.5], t);
      return [...body({ blink }), ...[[4, sway], [7, 1 - sway], [10, sway], [13, 1 - sway]]
        .flatMap(([x, dx]) => [[x, 11, 1, 3, DARK], [x + dx - 0.5, 14, 1, 2.5, DARK]])];
    },
    wave({ tick = 0, t = tick, dy = 0, blink }) {
      const up = -3 - 2 * swing(t);
      return [...legs(dy), ...move(body({ blink, claws: [0, up] }), 0, dy)];
    },
    yawn({ tick = 0, t = tick, dy = 0 }) {
      const wide = tick % 10 > 1;
      return [
        ...legs(dy), ...move(body({ blink: wide, claws: [-3 * gate(t, 10, 1.5, 9.2), 0] }), 0, dy),
        ...(wide ? move(open(7.5, 7.5), 0, dy) : []),
      ];
    },
    stretch({ tick = 0, t = tick, blink }) {
      const tall = Math.floor(tick / 3) % 2 === 0;
      const up = gate(t, 6, 0, 2.6);
      const dy = lerp(0.5, -1, up);
      const claw = lerp(1, -5, up);
      return [...legs(dy), ...move(body({ blink: tall || blink, claws: [claw, claw] }), 0, dy)];
    },
    look({ tick = 0, dy = 0, blink }) {
      const phase = Math.floor(tick / 4) % 3;
      const bug = phase === 0 ? body({ blink, face: 'side' }) : phase === 1 ? profile({ blink }) : body({ blink });
      return [...legs(dy), ...move(bug, 0, dy)];
    },
    sneeze({ tick = 0, t = tick, blink }) {
      const phase = tick % 8;
      const dy = gate(t, 8, 3.5, 4.6, 0.5);
      return [
        ...legs(dy), ...move(body({ blink: blink || (phase > 2 && phase < 6) }), 0, dy),
        ...(phase === 4 || phase === 5 ? [[0, 8, 1, 1, '#85B7EB'], [1.5, 9.5, 1, 1, '#85B7EB'], [17, 8, 1, 1, '#85B7EB']] : []),
      ];
    },
    dance({ tick = 0, t = tick, blink }) {
      const beat = swing(t);
      const bug = move(body({ blink, claws: [-4 * beat, -4 * (1 - beat)] }), 0, -0.5 * beat);
      return [
        ...[3, 6, 11, 14].map((x, i) => [x, 11 - 0.5 * beat, 1, 3 + 0.5 * beat - (i % 2 ? beat : 1 - beat), DARK]),
        ...bug, ...(tick % 4 < 2 ? note(0, -2.5 - 0.5 * swing(t / 2)) : note(15.5, -3 + 0.5 * swing(t / 2))),
      ];
    },
    // Leaning in from the left edge of the window (mirrored for the right edge).
    peek({ tick = 0, t = tick, blink }) {
      const out = keys([6, 9, 11, 11, 11, 9, 6, 4], t, 2);
      return move(body({ blink }), out - 16, 0)
        .filter(([x, , w]) => x + w > 0)
        .map(([x, y, w, h, c]) => [Math.max(0, x), y, w + Math.min(0, x), h, c]);
    },
    // Peeking from behind a brick wall: for the middle of the screen, where there is no edge to hide behind.
    wallpeek({ tick = 0, t = tick, blink }) {
      const out = keys([2, 6, 11, 11, 11, 9, 5, 2], t, 2); // how much of the bug shows past the wall
      const bug = [...legs(0), ...body({ blink })];
      const bricks = Array.from({ length: 8 }, (_, row) => (row % 2 ? [[0, 1.5], [1.9, 3.1]] : [[0, 3.1], [3.5, 1.5]])
        .map(([x, w]) => [x, -2.7 + row * 2.1, w, 1.7, '#B9542B'])).flat();
      return [
        ...move(bug, WALL + out - 18, 0)
          .filter(([x, , w]) => x + w > WALL)
          .map(([x, y, w, h, c]) => [Math.max(WALL, x), y, w - Math.max(0, WALL - x), h, c]),
        [0, -3, WALL, 17, '#D3D1C7'], ...bricks,
      ];
    },
    butterfly({ tick = 0, t = tick, blink }) {
      const step = swing(t);
      const flap = 0.5 + step;
      const y = -5 + keys([0, 1, 2, 1], t);
      return [
        ...[3, 6, 11, 14].map((x, i) => [x - 4, 11, 1, 3 - (i % 2 ? step : 1 - step), DARK]),
        ...move(profile({ blink, look: 0, claws: [0, lerp(-1, -3, step)] }), -4, -0.5 * step),
        [18, y, 0.7, 2.5, EYE], [18 - flap * 1.5, y - 0.5, flap * 1.5, 2, '#EF9F27'],
        [18.7, y - 0.5, flap * 1.5, 2, '#EF9F27'],
      ];
    },
    celebrate({ tick = 0, t = tick, blink }) {
      const hop = keys([0, -2, -3, -2], t);
      const colours = ['#E24B4A', '#EF9F27', '#5DCAA5', '#85B7EB', '#D4537E'];
      const confetti = Array.from({ length: 10 }, (_, i) =>
        [-2 + (i * 7) % 22, -10 + (t + i * 5) % 20, 1, 1, colours[i % colours.length]]);
      return [...legs(hop), ...move(body({ blink, claws: [-5, -5] }), 0, hop), ...confetti];
    },
  };

  // Claude has been waiting for an answer for a while: a letter to read meanwhile.
  function letter({ tick = 0, t = tick, dy = 0, blink }) {
    const line = Math.floor(tick / 4) % 3;
    return [
      ...legs(dy), ...move(body({ blink, look: 1, claws: [3, 3] }), 0, dy),
      ...move([
        [3.5, 7, 11, 6.5, '#888780'], [4, 7.5, 10, 5.5, WHITE],
        ...[0, 1, 2].map((i) => [5, 8.5 + i * 1.5, i === line ? 8 : 6, 0.5, i === line ? DARK : '#888780']),
        [2.5, 9, 2, 2, DARK], [13.5, 9, 2, 2, DARK],
      ], 0, dy),
      [-3, 11, 5, 3, '#888780'], [-2.5, 11.5, 4, 2, '#F1EFE8'], [-1, 12, 1, 1, '#E24B4A'], // its envelope
      ...question(t),
    ];
  }

  // Under its own little rain cloud. solid: leave out the rain, which must not catch the mouse.
  function umbrella({ tick = 0, t = tick, dy = 0, blink, solid }) {
    const drop = (x, y) => [x, y, 0.5, 1.2, '#85B7EB'];
    const rain = [
      [2, -9, 13, 2, '#B4B2A9'], [4, -10, 7, 1.5, '#B4B2A9'],
      ...[-2.5, -1, 18.8, 20].map((x, i) => drop(x, -7 + ((t * 2 + i * 5) % 20))),
      ...[3, 6.5, 10, 13.5].map((x, i) => drop(x, -7.4 + swing(t + i) * 0.6)),
    ];
    return [
      ...legs(dy), ...move(body({ blink, claws: [0, -3] }), 0, dy),
      [16.7, -3, 0.6, 7, WOOD_DARK],
      [4, -6, 10, 1.2, '#E24B4A'], [1.5, -4.8, 15, 1.3, '#E24B4A'], [0, -3.5, 18, 1.2, '#E24B4A'],
      [8, -6, 2, 3.7, '#EF9F27'],
      ...(solid ? [] : rain),
    ];
  }

  // A small note: head, stem and flag.
  const note = (x, y) => [[x, y + 2, 1.5, 1, DARK], [x + 1, y, 0.5, 2.5, DARK], [x + 1.5, y, 1, 0.5, DARK]];

  function guitar({ tick = 0, t = tick, dy = 0, blink }) {
    const strum = swing(t);
    return [
      ...legs(dy), ...move(body({ blink, claws: [2, 0] }), 0, dy),
      ...move([
        [3, 6.5, 4, 1, WOOD], [2, 7.5, 6, 4.5, WOOD], [3, 12, 4, 0.5, WOOD], [4, 8.5, 2, 2, EYE],
        [7.5, 8.5, 3.5, 1.2, WOOD_DARK], [10.5, 7.5, 3, 1.2, WOOD_DARK], [13, 6.5, 3, 1.2, WOOD_DARK],
        [15.5, 5.5, 2.5, 2, WOOD],
        [3.5, 7.5 + strum * 2, 2, 1.5, DARK], [13, 7, 1.5, 1.5, DARK], // strumming and fretting claws
      ], 0, dy),
      ...(tick % 4 < 2 ? note(0, -2.5) : note(15.5, -3)),
    ];
  }

  // Swiping at the mouse cursor with its two front paws in turn. Drawn with the cursor on the right.
  function grab({ tick = 0, t = tick, blink }) {
    const beat = swing(t);
    const hop = -gate(t, 4, 0.6, 1.4, 0.5);
    const paw = (y, reach) => [
      [15.5, y + hop, reach, 1.2, DARK], [15.5 + reach, y - 0.8 + hop, 2, 2.8, DARK],
      [17 + reach, y + hop, 0.8, 1.2, BODY], // the gap between its two fingers
    ];
    return [
      ...legs(hop), ...move(profile({ blink, claws: [-1, -1] }), 0, hop),
      ...paw(2, lerp(1.5, 3.5, beat)), ...paw(7, lerp(3.5, 1.5, beat)),
    ];
  }

  const EXTRA = { letter, umbrella, guitar, catch: grab };

  const SOFA = '#D4537E';
  const SOFA_DARK = '#8C2F55';
  const sofa = () => [
    [-3, 5, 3.5, 8, SOFA_DARK], [17.5, 5, 3.5, 8, SOFA_DARK],
    [0, 7, 18, 6, SOFA], [0.5, 7.5, 17, 1, '#E2739A'],
    [-1, 13, 2, 1, EYE], [17, 13, 2, 1, EYE],
  ];
  const restingPhones = () => [[-2.5, 2, 3, 0.8, '#B4B2A9'], [-3, 2.5, 1.5, 2.5, '#2C2C2A'], [-0.5, 2.5, 1.5, 2.5, '#2C2C2A']];
  const phones = () => [[3, -1, 12, 1, '#B4B2A9'], [1, 0, 2, 3, '#B4B2A9'], [15, 0, 2, 3, '#B4B2A9'],
    [0, 2, 3, 4, '#2C2C2A'], [15, 2, 3, 4, '#2C2C2A']];
  const blanket = (y, h) => [[2, y, 14, h, '#1D9E75'], [4.5, y, 1.5, h, '#9FE1CB'], [12, y, 1.5, h, '#9FE1CB']];
  const popcorn = () => [
    [17.5, 1, 1.5, 1.5, '#FAC775'], [18.8, 0.3, 1.5, 1.5, '#FAC775'], [19.8, 1.2, 1.2, 1.2, '#FAC775'],
    [17.5, 2, 3.5, 3, '#E24B4A'], [18.7, 2, 1, 3, WHITE],
  ];
  // The bug sitting on the sofa, seen from behind, a little higher than usual.
  const sitter = (options = {}, dx = 0, dy = 0) => move(body({ face: 'back', ...options }), dx, dy - 2);

  // A 3 x 5 pixel font, only for the sign.
  const LETTERS = {
    п: '111101101101101', е: '111100111100111', р: '111101111100100',
    в: '110101110101110', а: '010101111101101', '?': '110001010000010',
  };
  const write = (text, x, y, color) => [...text].flatMap((letter, n) => [...LETTERS[letter]]
    .flatMap((bit, i) => (bit === '1' ? [[x + n * 4 + (i % 3), y + Math.floor(i / 3), 1, 1, color]] : [])));

  // On the sofa while the user watches a video or plays.
  const WATCH = {
    film({ tick = 0, t = tick }) {
      const bite = tick % 10 > 6;
      return [
        ...sitter({ claws: [0, -3 * gate(t, 10, 6.5, 9.2)] }), ...blanket(4, 4), ...sofa(), ...popcorn(),
        ...(bite ? [[16.5, 1.5, 1.2, 1.2, '#FAC775']] : []),
      ];
    },
    doze({ tick = 0, t = tick }) {
      const lean = Math.min(3, (t % 40) / 4);
      return [
        ...sitter({}, lean * 0.5, lean * 0.5), ...blanket(5, 3), ...sofa(), ...popcorn(),
        ...(lean === 3 && tick % 12 > 3 ? zed(16, -6) : []),
        ...(lean === 3 && tick % 12 > 7 ? zed(17.5, -10) : []),
      ];
    },
    hide({ tick = 0, t = tick }) {
      const down = gate(t, 16, 3.5, 12.5);
      return [
        ...sitter({}, 0, 4 * down),
        ...blanket(lerp(4, 1, down), lerp(4, 7, down)),
        ...(down === 1 ? [[3, 0, 2, 2, DARK], [13, 0, 2, 2, DARK]] : []),
        ...sofa(), ...popcorn(),
      ];
    },
    game({ tick = 0, t = tick }) {
      const press = swing(t);
      return [
        ...sitter({ claws: [press, 1 - press] }, 0, 0.5 * swing(t / 2)), ...phones(), ...sofa(),
        [15.5, 3 + press, 5.5, 3, '#2C2C2A'], [16.5, 4 + press, 1, 1, '#E24B4A'], [19, 4 + press, 1, 1, '#5DCAA5'],
      ];
    },
    cheer({ tick = 0, t = tick }) {
      const up = -3 * swing(t);
      return [
        ...sitter({ claws: [-5, -5] }, 0, up), ...sofa(), ...restingPhones(),
        [18, -7 + up, 1, 11, WOOD_DARK], [19, -7 + up + swing(t) * 0.5, 2, 4, '#E24B4A'],
      ];
    },
    sofaAsk({ tick = 0, t = tick, blink, turn = 0 }) {
      const front = turn === 2;
      return [
        ...sitter({ face: ['back', 'side', 'front'][turn], blink: front && blink }), ...sofa(),
        ...(turn ? restingPhones() : phones()),
        ...(front ? question(t) : []),
      ];
    },
    break({ tick = 0, blink, turn = 0 }) {
      const front = turn === 2;
      return [
        ...sitter({ face: ['back', 'side', 'front'][turn], blink: front && blink }), ...sofa(),
        ...(turn ? restingPhones() : phones()),
        ...(front ? [[-8, 4, 34, 9, WOOD_DARK], [-7.5, 4.5, 33, 8, '#FAEEDA'], ...write('перерва?', -6.5, 6, '#412402'),
          [-4, 3, 2, 2, DARK], [20, 3, 2, 2, DARK]] : []),
      ];
    },
  };

  // The activities of the day. Props that are only air or water are left out of the hit test (solid).
  const RED = '#E24B4A';
  const GREY = '#888780';
  const PALE = '#B4B2A9';
  const COAL = '#2C2C2A';
  const METAL = '#55544F';
  const GOLD = '#EF9F27';
  const WATER = '#85B7EB';
  const GREEN = '#1D9E75';

  const table = (cloth, y = 9) => [[-3, y, 24, 2, cloth], [-2, y + 2, 1.5, 12 - y, WOOD_DARK], [18.5, y + 2, 1.5, 12 - y, WOOD_DARK]];
  const steam = (x, y, t) => [0, 1].map((i) => [x + i * 2, y - ((t + i * 2) % 4) * 0.6, 0.6, 1.2, PALE]);

  const ACTIVITY = {
    // Jumping jacks, squats, then little dumbbells, on a mat.
    exercise({ tick = 0, t = tick, blink }) {
      const part = Math.floor(tick / 8) % 3;
      const up = Math.floor(tick / 2) % 2 === 0;
      const high = keys([1, 1, 0, 0], t);
      const dy = [-2 * high, 2 * (1 - high), 0][part];
      const claws = [[-6 * high, -6 * high], [-2, -2], [-5 * high, -5 * (1 - high)]][part];
      const feet = part === 0 && up ? [1.5, 5, 12, 15.5] : [3, 6, 11, 14];
      const bell = (x, y) => [[x, y, 1, 3, METAL], [x + 1, y + 1, 2, 1, GREY], [x + 3, y, 1, 3, METAL]];
      return [
        [-3, 13.5, 24, 0.5, '#5DCAA5'],
        ...legs(dy, feet), ...move(body({ blink, claws }), 0, dy), [2, 2 + dy, 14, 1, RED], // headband
        ...(part === 2 ? [...bell(-1, 5.5 + claws[0] + dy), ...bell(15, 5.5 + claws[1] + dy)] : []),
      ];
    },
    // Brushing teeth over the basin, then washing its face.
    teeth({ tick = 0, t = tick, solid }) {
      const brushing = tick % 32 < 18;
      const s = swing(t);
      const tool = brushing
        ? [[7 + s, 7.5, 2.5, 1, WHITE], [7 + s, 8.5, 2.5, 0.5, WATER], [9.5 + s, 8, 7, 1, '#5DCAA5'],
          [6.5, 9, 1.5, 1.5, WHITE], [9, 9.5 - s * 0.5, 1, 1, WHITE], [5.5 + s, 8, 1, 1, WHITE]]
        : [[3 + s, 3, 3, 2, DARK], [12 - s, 3, 3, 2, DARK], ...[[1, 2], [4, 7.5], [13, 7], [15.5, 1.5]].map(([x, y]) => [x, y + s, 1.2, 1.2, WATER])];
      const water = solid || brushing ? [] : [0, 1, 2].map((i) => [-0.5, 6.5 + ((t + i * 1.4) % 4), 0.6, 0.9, WATER]);
      return [
        ...legs(0), ...body({ blink: !brushing, claws: brushing ? [2, 1] : [-2, -2] }), ...tool,
        [-2.5, 4.5, 1.2, 6.5, GREY], [-2.5, 4.5, 3, 1.2, GREY], ...water, // tap
        [-3, 10.5, 22, 1.5, PALE], [-1, 12, 18, 2, GREY], // basin
        [17.5, 1.5, 3.5, 0.8, METAL], [18, 2, 3, 6, '#5DCAA5'], [18, 5.5, 3, 0.8, WHITE], [18, 7, 3, 0.8, WHITE], // towel
      ];
    },
    // Borscht at a little table with a checked cloth.
    lunch({ tick = 0, t = tick, dy = 0, blink }) {
      const eating = tick % 8 > 4;
      const bite = gate(t, 8, 4.2, 7.2);
      const spoon = [[lerp(11, 9, bite), lerp(6.5, 7.5, bite), 2, 1.1, PALE], [lerp(13, 11, bite), lerp(5.5, 7.5, bite), lerp(3.5, 5.5, bite), lerp(1, 0.6, bite), PALE]];
      return [
        ...legs(dy), ...move(body({ blink: blink || eating, claws: [2, bite] }), 0, dy), ...spoon,
        ...table(WHITE), ...[-3, 1, 5, 9, 13, 17].map((x) => [x, 9, 2, 1, RED]), ...[-1, 3, 7, 11, 15, 19].map((x) => [x, 10, 2, 1, RED]),
        [4, 8, 10, 1.5, '#4C8FE0'], [5, 9.5, 8, 0.8, '#4C8FE0'], [4.5, 7.8, 9, 0.8, '#A3213A'], [8, 7.8, 2, 0.6, WHITE], // bowl
        [16, 7.5, 4, 1.5, '#E5A653'], [16, 7.5, 4, 0.5, WOOD], // bread
        ...steam(5, 6, t),
      ];
    },
    // Dinner by candlelight.
    dinner({ tick = 0, t = tick, dy = 0, blink, solid }) {
      const bite = tick % 12 > 8;
      const up = gate(t, 12, 8.2, 11.2);
      const flame = 0.3 * swing(t);
      const fork = [[lerp(12.5, 9, up), lerp(6, 7.5, up), 1.5, 1.5, up > 0.5 ? '#C98B4B' : PALE], [lerp(14, 10.5, up), lerp(7, 8, up), lerp(3, 4, up), 0.6, PALE]];
      return [
        ...legs(dy), ...move(body({ blink: blink || bite, claws: [1.5, lerp(0.5, 1, up)] }), 0, dy), ...fork,
        ...table('#2F3B66'),
        [3, 8.3, 11, 0.9, WHITE], [6, 6.8, 4, 1.8, '#C98B4B'], [10, 7.3, 2, 0.8, WHITE], [11.5, 7, 1, 1.4, WHITE], // drumstick
        [4, 7.5, 1, 1, GREEN], [5, 7.8, 1, 0.8, GREEN],
        [-1.5, 6.5, 2.5, 2, '#A3213A'], [-0.7, 8.5, 0.8, 0.5, PALE], // glass
        [18, 4, 1.5, 5, '#F1EFE8'], [17.2, 8.5, 3, 0.7, GOLD], [18.4, 3.2, 0.6, 1, COAL],
        [18, 0.8 + flame, 1.5, 2.4 - flame, GOLD], [18.4, 1.8, 0.7, 1.2, '#FAC775'],
        ...(solid ? [] : [[16.8, 1.5, 0.5, 0.5, '#FAC775'], [20, 0.8, 0.5, 0.5, '#FAC775']].slice(tick % 2)),
      ];
    },
    // Washing up after a meal: a plate under the tap, a sponge going round, clean ones piling up.
    dishes({ tick = 0, t = tick, dy = 0, blink, solid }) {
      const turn = (t % 16) / 16; // one plate
      const done = Math.floor(t / 16) % 4;
      const around = t * Math.PI / 2;
      const rinsing = turn > 0.65;
      const sx = rinsing ? 3 : 7 + Math.cos(around) * 2.5;
      const sy = rinsing ? 7.5 : 7.3 + Math.sin(around) * 1;
      const bubbles = [0, 1, 2, 3, 4].map((i) => {
        const rise = (t * 0.5 + i * 1.7) % 6;
        return [i % 2 ? 1 + i : 12 + i, 8 - rise, 1.2 - rise * 0.1, 1.2 - rise * 0.1, '#D6ECFA'];
      });
      return [
        ...legs(dy), ...move(body({ blink, claws: [2, 2] }), 0, dy),
        [4, 6.5, 10, 4, WHITE], [5, 7.3, 8, 2.4, '#D3D1C7'], // the plate
        [sx, sy, 3.5, 2, GOLD], [sx, sy, 3.5, 0.6, GREEN], [sx + 1, sy - 0.8, 2, 1.5, DARK], // sponge and claw
        [2.5, 7.5, 2, 2, DARK], // the claw holding the plate
        [-2.5, 2.5, 1.2, 8, GREY], [-2.5, 2.5, 5, 1.2, GREY], [1.5, 3.7, 1, 0.8, METAL], // tap
        ...(solid || !rinsing ? [] : [0, 1, 2, 3].map((i) => [1.7, 4.6 + ((t * 1.6 + i) % 4), 0.6, 0.9, WATER])),
        [-3, 10, 24, 1.5, PALE], [-2, 11.5, 22, 2.5, GREY], [-1, 10, 16, 0.6, WATER], // sink
        ...Array.from({ length: done }, (_, i) => [16, 9 - i * 1.1, 5, 0.8, WHITE]), // clean ones
        ...(solid ? [] : bubbles),
      ];
    },
    // At the stove with a spoon. Now and then the pot smokes.
    cooking({ tick = 0, t = tick, dy = 0, blink, solid }) {
      const burning = tick % 40 >= 26;
      const stir = keys([0, 1, 2, 1], t);
      const hat = festive ? [] : [[5, -3, 8, 4, WHITE], [4, -5, 4, 2.5, WHITE], [7, -6, 4, 3, WHITE], [10, -5, 4, 2.5, WHITE], [5, 0, 8, 0.5, PALE]];
      const smoke = [0, 1, 2, 3, 4].map((i) => {
        const rise = (t * 1.5 + i * 2.6) % 10.5;
        return [13 + (i % 3) * 2 - 1, 1 - rise, 3, 2.5, i % 2 ? GREY : METAL];
      });
      return [
        ...legs(dy), ...move(body({ blink: blink || (burning && tick % 2 === 0), claws: [burning ? -4 + swing(t) * 2 : 0, -2] }), 0, dy), ...hat,
        [14.5 + stir, -0.5, 1, 5, WOOD], // spoon
        [13, 4, 8, 4, METAL], [12.5, 4, 9, 0.8, PALE], [21, 5, 0.6, 1.5, COAL],
        [12, 8, 9, 6, '#D3D1C7'], [12, 8, 9, 1, COAL], [13.5, 10.5, 6, 2.5, COAL], [14.5, 9.3, 1, 0.7, RED], [17.5, 9.3, 1, 0.7, METAL],
        ...[13.5, 16, 18.5].map((x, i) => [x, 8 - swing(t + i) * 0.4, 1.5, 0.8, GOLD]), // flame
        ...(solid ? [] : burning ? smoke : steam(15, 1.5, t)),
      ];
    },
    // Watering its flower, which is a bit taller every day it gets water.
    flower({ tick = 0, t = tick, dy = 0, blink, growth = 0, solid }) {
      const stage = Math.max(0, Math.min(5, growth));
      const pouring = tick % 24 < 16;
      const top = 10 - [1.5, 3, 4.5, 6, 7, 7.5][stage];
      const leaf = (y, side) => [side < 0 ? 20.5 : 23, y, 2, 1, GREEN];
      const head = stage === 5
        ? [[21.5, top - 2, 2, 2, '#F08CBB'], [21.5, top + 1, 2, 2, '#F08CBB'], [20, top - 0.5, 2, 2, '#F08CBB'], [23, top - 0.5, 2, 2, '#F08CBB'], [21.5, top - 0.3, 2, 1.6, GOLD]]
        : stage === 4 ? [[21.6, top - 1.5, 1.8, 2, '#F08CBB'], [21.6, top, 1.8, 0.8, GREEN]]
          : [[21.3, top - 0.5, 1, 1, '#5DCAA5'], [22.7, top - 0.5, 1, 1, '#5DCAA5']];
      return [
        ...legs(dy), ...move(body({ blink: blink || !pouring, claws: [0, pouring ? -4 : 1] }), 0, dy),
        [22.2, top, 0.7, 10 - top, GREEN], ...(stage >= 1 ? [leaf(8, -1)] : []), ...(stage >= 2 ? [leaf(7, 1)] : []), ...(stage >= 3 ? [leaf(5, -1)] : []),
        ...head,
        [19.5, 10, 6, 1.2, '#D9713F'], [20.3, 11.2, 4.4, 2.8, '#B9542B'],
        // the can, tipped while pouring
        ...(pouring
          ? [[15.5, -1, 4, 3.5, '#2F8F86'], [19.5, -0.5, 2.5, 1, '#2F8F86'], [21.5, 0, 1.5, 1.2, PALE], [15.5, -2, 3, 1, COAL]]
          : [[15.5, 6, 4, 3.5, '#2F8F86'], [19.5, 6, 2, 1, '#2F8F86'], [21, 5.5, 1.2, 1.2, PALE], [15.5, 5, 3, 1, COAL]]),
        ...(solid || !pouring ? [] : [0, 1, 2].map((i) => [21.3 + (i % 2) * 1.2, 1.5 + ((t * 1.3 + i * 2) % 6), 0.6, 1, WATER])),
      ];
    },
    // On the edge of the screen with a rod; the water is at the edge. Now and then a fish.
    fish({ tick = 0, t = tick, dy = 0, blink, solid }) {
      const caught = tick % 40 >= 30;
      const bob = 0.5 * swing(t / 2);
      const rod = Array.from({ length: 8 }, (_, i) => [16.5 + i * 0.9, 5.5 - i * 0.9, 1.2, 1.2, i < 2 ? COAL : WOOD]);
      const end = lerp(11.5 + bob, 4, gate(t, 40, 30, 39.2));
      const hat = festive ? [] : [[5, -2, 8, 3, '#E5C06A'], [1, 0.5, 16, 1, '#E5C06A'], [5, -0.3, 8, 0.8, RED]];
      return [
        ...legs(dy), ...move(body({ blink, claws: [0, caught ? -2 : 0] }), 0, dy), ...hat, ...rod,
        [23.5, -1, 0.4, end + 1, PALE],
        ...(caught
          ? [[22, 4, 3, 4.5, GOLD], [22.5, 8.5, 2, 1, GOLD], [21.5, 9.5, 4, 1, '#D9713F'], [22.5, 5, 0.8, 0.8, COAL]]
          : [[22.7, end, 2, 1, RED], [22.7, end + 1, 2, 0.8, WHITE]]),
        [-7, 10, 5, 4, GREY], [-7.5, 9.5, 6, 0.8, PALE], [-5.5, 7.5, 1, 2, GOLD], [-6.2, 7, 2.4, 0.8, GOLD], // bucket
        ...(solid ? [] : [[19, 12.5, 7, 1.5, '#4C8FE0'], [19.5 + bob * 2, 12.5, 2, 0.5, WATER], [23 - bob * 2, 13.2, 2, 0.5, WATER]]),
      ];
    },
    // A picture that fills in stroke by stroke.
    paint({ tick = 0, t = tick, dy = 0, blink }) {
      const picture = [
        [19, 0, 6, 4, WATER], [19, 4, 6, 2, WATER], [23, 0.5, 1.5, 1.5, GOLD], [19, 6, 6, 2, '#5DCAA5'],
        [20.5, 4, 3, 2.5, RED], [21, 3, 2, 1, RED], [21.5, 5, 1, 1.5, WOOD_DARK], [20, 6.8, 1, 0.8, '#F08CBB'],
      ];
      const done = Math.floor(tick / 4) % (picture.length + 3);
      const dab = swing(t);
      const next = picture[Math.min(done, picture.length - 1)];
      const beret = festive ? [] : [[4, -1, 10, 2, RED], [3, 0, 3, 1, RED], [8.5, -2, 1, 1, RED]];
      return [
        ...legs(dy), ...move(body({ blink, claws: [1, -1] }), 0, dy), ...beret,
        [19, 8, 0.8, 6, WOOD_DARK], [24.2, 8, 0.8, 6, WOOD_DARK],
        [18, -1, 8, 10, WOOD], [18.5, -0.5, 7, 9, WHITE], ...picture.slice(0, done),
        [16.5 + dab, 5, 3, 0.7, WOOD_DARK], [19.5 + dab, 4.8, 1.2, 1.2, next[4]], // brush
        [-5, 6.5, 6, 4, '#E5A653'], [-4, 7.3, 1, 1, RED], [-2.3, 7.3, 1, 1, '#4C8FE0'], [-4, 9, 1, 1, GREEN], [-2.3, 9, 1, 1, GOLD],
      ];
    },
    // Putting a jigsaw together.
    puzzle({ tick = 0, t = tick, dy = 0, blink }) {
      const colours = [WATER, GOLD, WATER, '#5DCAA5', RED, '#5DCAA5'];
      const slot = (i) => [3 + (i % 6) * 2, 8 + Math.floor(i / 6) * 2];
      const placed = Math.floor(tick / 4) % 12;
      const step = Math.min(3, t % 4);
      const [sx, sy] = slot(placed);
      const at = [17 + (sx - 17) * step / 3, 6 + (sy - 6) * step / 3];
      return [
        ...legs(dy), ...move(body({ blink, look: 1, claws: [3, 0] }), 0, dy),
        [2.5, 7.5, 13, 5, '#F1EFE8'],
        ...Array.from({ length: placed }, (_, i) => [...slot(i), 1.8, 1.8, colours[(i * 5 + Math.floor(i / 6)) % colours.length]]),
        [...at, 1.8, 1.8, colours[placed % colours.length]], [at[0] + 1.8, at[1] + 0.5, 0.7, 0.7, colours[placed % colours.length]],
        [at[0] + 0.8, at[1] - 0.8, 2, 1.2, DARK], // the claw holding it
        [-3, 12.5, 24, 1.5, WOOD], [-2, 10, 1.8, 1.8, GOLD], [-0.8, 11, 1.8, 1.5, RED], [17.5, 11, 1.8, 1.5, WATER], [19, 10, 1.8, 1.8, '#5DCAA5'],
      ];
    },
    // Throwing a paper plane: it glides down and lies on the ground until the next throw.
    plane({ tick = 0, t = tick, dy = 0, blink, solid }) {
      const phase = t % 24;
      const flying = phase >= 8;
      const p = clamp((phase - 8) / 12);
      const paper = (x, y) => [[x, y - 1.5, 1, 1, GREY], [x, y - 0.5, 2.5, 1, '#D3D1C7'], [x, y + 0.5, 4.5, 1, '#D3D1C7'], [x, y + 1.5, 6, 0.6, GREY], [x + 1, y + 2.1, 2, 0.8, PALE]];
      const lower = paper(0, 0).reduce((low, [, y, , h]) => Math.max(low, y + h), 0); // under its anchor
      const claw = flying ? -2 : lerp(-4, -5, clamp((phase - 3) / 2));
      const at = flying ? [17 + p * 10, lerp(-1, 14 - lower, p) - Math.sin(p * Math.PI) * 4] : [lerp(16, 14.5, clamp((phase - 3) / 2)), 6 + claw - 2];
      return [
        ...legs(dy), ...move(flying ? profile({ blink, claws: [0, claw] }) : body({ blink, claws: [0, claw] }), 0, dy),
        ...(solid && flying ? [] : paper(...at)),
        ...(solid || !flying || p === 1 ? [] : [1, 2].map((i) => [at[0] - i * 2, at[1] + 1 + i * 0.5, 0.8, 0.5, PALE])),
      ];
    },
    // Eyes closed, floating a little above its cushion.
    meditate({ tick = 0, t = tick, solid }) {
      const lift = keys([-1.5, -2, -2.5, -2], t, 3);
      const glow = [[-2, -4], [18.5, -3], [8.5, -8], [-2.5, 4], [19, 5]]
        .filter((_, i) => (i + Math.floor(tick / 3)) % 2 === 0).flatMap(([x, y]) => [[x, y + 0.7, 2, 0.6, GOLD], [x + 0.7, y, 0.6, 2, GOLD]]);
      return [
        [1, 12, 16, 2, '#D4537E'], [2, 11.5, 14, 0.8, '#E2739A'],
        ...move(body({ blink: true, claws: [2, 2] }), 0, lift),
        [2, 11 + lift, 6, 1, DARK], [10, 11 + lift, 6, 1, DARK], [5, 12 + lift, 8, 0.8, DARK], // folded legs
        ...(solid ? [] : glow),
      ];
    },
    // Looking at the moon and stars through a telescope.
    telescope({ tick = 0, dy = 0, blink, solid }) {
      const stars = [[-1, -8], [6, -9], [13, -7], [-6, -1], [19, -9]]
        .flatMap(([x, y], i) => ((i + Math.floor(tick / 3)) % 3 ? [[x, y + 0.5, 1.5, 0.5, GOLD], [x + 0.5, y, 0.5, 1.5, GOLD]] : [[x + 0.5, y + 0.5, 0.5, 0.5, GOLD]]));
      const moon = [[-6, -9, 2.5, 1, '#FAC775'], [-7, -8, 2, 3, '#FAC775'], [-6, -5, 2.5, 1, '#FAC775']];
      const tube = Array.from({ length: 6 }, (_, i) => [15 + i * 1.5, 4.5 - i * 1.3, 2.5, 2.2 + i * 0.15, i % 3 === 2 ? GOLD : METAL]);
      return [
        ...legs(dy), ...move(profile({ blink, claws: [0, 0] }), 0, dy),
        [19.5, 5, 0.8, 9, WOOD_DARK], [17.5, 9, 0.8, 5, WOOD_DARK], [21.5, 9, 0.8, 5, WOOD_DARK],
        ...tube, [14, 5, 1.5, 1.5, COAL], [23.5, -3, 2, 3, WATER],
        ...(solid ? [] : [...stars, ...moon]),
      ];
    },
  };

  const DESK_AT = 23; // cells: how far right of the middle the laptop is, to leave the feast room
  // Scenes where the pet is not in the middle: cells to the right of it.
  const PET_RIGHT = { feastwork: DESK_AT, birthdaywork: DESK_AT };

  // The holidays. The family: bugs of other colours, smaller than the pet, each with its own details
  // in the body's own cells.
  const RELATIVES = {
    dad: { color: 'orange', size: 0.8, extra: [ // glasses and a moustache
      [4.2, 3.4, 3.2, 0.5, COAL], [10.6, 3.4, 3.2, 0.5, COAL], [7.4, 4.4, 3.2, 0.5, COAL], [4.2, 3.9, 0.5, 3, COAL], [13.3, 3.9, 0.5, 3, COAL],
      [6, 7.4, 6, 1.2, '#5A3210'], [5, 8, 1.5, 1, '#5A3210'], [11.5, 8, 1.5, 1, '#5A3210'],
    ] },
    mum: { color: 'red', size: 0.8, extra: [ // a bow and eyelashes
      [10.5, -1, 2.5, 2.5, GOLD], [14, -1, 2.5, 2.5, GOLD], [12.8, -0.3, 1.4, 1.4, '#FAC775'],
      [4, 3, 1, 1, COAL], [13, 3, 1, 1, COAL], [7.5, 7.5, 3, 0.8, '#8C2F55'],
    ] },
    brother: { color: 'green', size: 0.6, extra: [ // a cap
      [4, -1, 10, 2.5, '#4C8FE0'], [12, 0.5, 6, 1.2, '#2F5FA8'], [8.5, -2, 1.5, 1, WHITE],
    ] },
    sister: { color: 'yellow', size: 0.6, extra: [ // ribbons on the antennae
      [1.5, -3.5, 4, 2.5, '#F08CBB'], [12.5, -3.5, 4, 2.5, '#F08CBB'], [2.8, -3, 1.4, 1.5, '#B14C7E'], [13.8, -3, 1.4, 1.5, '#B14C7E'],
    ] },
  };
  const round = (v) => Math.round(v * 100) / 100;
  // One of the family, its left side at x and its feet on the ground. raised: cells above it (a
  // child on a high chair).
  function relative(name, x, { raised = 0, size, ground = 14, blink, claws, dy = 0 } = {}) {
    const who = RELATIVES[name];
    const s = size ?? who.size;
    const swap = swaps(who.color);
    return [...legs(dy), ...move([...body({ blink, claws, plain: true }), ...who.extra], 0, dy)]
      .map(([i, j, w, h, c]) => [round(x + i * s), round(ground - raised - (14 - j - h) * s - h * s), round(w * s), round(h * s), swap[c] ?? c]);
  }

  // Everybody bobs in its own time and now and then raises its claws.
  function cheerful(name, x, i, { tick, t, blink }, options = {}) {
    const up = gate(t + i * 5, 20, 2, 7);
    return relative(name, x, {
      blink: blink !== ((tick + i * 7) % 23 === 0), dy: -0.6 * swing((t + i) / 2),
      claws: [i % 2 ? 0 : -4 * up, i % 2 ? -4 * up : 0], ...options,
    });
  }

  const feastTable = (x, w) => [
    [x, 9, w, 2, WHITE], [x, 10.5, w, 0.7, RED],
    ...Array.from({ length: Math.floor(w / 4) }, (_, i) => [x + 1 + i * 4, 11.2, 2, 0.8, RED]),
    [x + 2, 11.2, 1.5, 2.8, WOOD_DARK], [x + w - 3.5, 11.2, 1.5, 2.8, WOOD_DARK],
  ];
  const cup = (x) => [[x, 7, 2, 2, '#4C8FE0'], [x, 7, 2, 0.5, WATER]];
  const dish = (x, color) => [[x, 8.2, 4, 0.8, PALE], [x + 0.5, 7.2, 3, 1, color]];
  // With candles between the pet's eyes and below them.
  const cake = (x, t) => [
    [x, 7.2, 6, 1.8, '#F08CBB'], [x, 7.2, 6, 0.6, WHITE], [x + 1, 7.8, 0.6, 0.8, WHITE], [x + 4, 7.8, 0.6, 0.8, WHITE],
    ...[0.6, 2.7, 4.8].flatMap((dx, i) => [[x + dx, 5.8, 0.6, 1.4, '#4C8FE0'], [x + dx - 0.1, 4.7 + 0.3 * swing(t + i), 0.8, 1.1, GOLD]]),
  ];
  const turkey = (x) => [[x, 7.4, 6, 1.6, '#C98B4B'], [x + 1, 6.8, 4, 1, '#C98B4B'], [x + 5.5, 7, 1.5, 1, WHITE], [x - 0.5, 8.6, 7, 0.6, PALE]];

  // The pet at the table, between its parents, with a brother and a sister at the ends.
  function feast(frame, withCake) {
    const { tick = 0, t = tick, dy = 0, blink } = frame;
    const who = { tick, t, blink };
    const bite = tick % 14 > 10;
    return [
      ...cheerful('brother', -25, 1, who, { raised: 2 }), ...cheerful('dad', -14, 2, who),
      ...legs(dy), ...move(body({ blink: blink || bite, claws: [-4 * gate(t, 20, 9, 14), 0] }), 0, dy),
      ...cheerful('mum', 17.6, 3, who), ...cheerful('sister', 32.4, 4, who, { raised: 2 }),
      ...feastTable(-25, 68),
      ...(withCake ? cake(6, t) : turkey(6)),
      ...cup(-12), ...cup(16), ...cup(30), ...dish(-23, GOLD), ...dish(-6, GREEN), ...dish(21, RED), ...dish(36, '#E5A653'),
      ...(withCake ? [] : steam(8, 5.5, t)),
    ];
  }

  const WALK_AWAY = 7; // ticks from the table to the laptop

  // Claude works during the feast: the pet goes to its laptop with a sad walk and now and then
  // looks back at the family, who go on celebrating.
  function feastWork(frame, withCake) {
    const { tick = 0, t = tick, blink } = frame;
    const who = { tick, t, blink };
    const walking = !frame.seated && t < WALK_AWAY; // seated: back from a question
    const sad = !walking && tick % 20 >= 13 && tick % 20 < 18; // the same ticks as the glance at a video
    const desk = atDesk({ scene: 'work', tick, t, blink, peek: -1, empty: walking });
    const step = swing(t);
    const walker = [
      ...[3, 6, 11, 14].map((x, i) => [x, 11.6, 1, 2.4 - (i % 2 ? step : 1 - step), DARK]),
      ...move(profile({ blink, look: 1, claws: [2, 2] }), 0, 0.6),
    ];
    return [
      ...cheerful('dad', -21, 2, who), ...cheerful('mum', -6, 3, who),
      ...cheerful('brother', -26, 1, who, { raised: 2 }), ...cheerful('sister', 7, 4, who, { raised: 2 }),
      ...feastTable(-26, 44),
      ...(withCake ? cake(-7, t) : turkey(-7)), ...cup(-17), ...cup(5), ...dish(-24, GOLD), ...dish(11, RED),
      ...move(desk, DESK_AT, 0),
      ...(walking ? move(walker, ease(t / WALK_AWAY) * DESK_AT, 0) : []),
      // a downturned mouth and a tear while it looks back
      ...(sad ? move([[4, 7.3, 2.5, 0.6, EYE], [3.4, 7.8, 0.6, 0.6, EYE], [6.5, 7.8, 0.6, 0.6, EYE],
        [2.2, 6.5 + (t % 2), 0.8, 1.2, WATER]], DESK_AT, 0) : []),
    ];
  }

  const NEEDLES = ['#1F7A4D', '#2A8F5B'];
  // A decorated Christmas tree, its trunk at x + 7: star, three tiers, lights that change colour.
  function fir(x, tick, small) {
    const rows = small ? [[5, 4], [3, 8], [1, 12]] : [[5.5, 3], [4, 6], [2.5, 9], [4, 6], [2, 10], [0, 14], [2.5, 9], [0.5, 13], [-1, 16]];
    const high = small ? 3 : 2;
    const top = 12 - rows.length * high;
    return [
      [x + 6, 12, 2, 2, WOOD_DARK],
      ...rows.map(([dx, w], i) => [x + dx, top + i * high, w, high, NEEDLES[i % 2]]),
      [x + 6, top - 1.5, 2, 2, GOLD], [x + 5, top - 1, 4, 1, '#FAC775'],
      ...rows.flatMap(([dx, w], i) => [0.2, 0.7].filter((_, side) => (i + side) % 2 === 0).map((at) => (
        [x + dx + w * at, top + i * high + 0.5, 1.2, 1.2, LIGHTS[(i + Math.floor(tick / 3)) % LIGHTS.length]]))),
    ];
  }
  const present = (x, y, w, color, ribbon) => [[x, y, w, 14 - y, color], [x + w / 2 - 0.5, y, 1, 14 - y, ribbon], [x, y - 0.8, w, 0.8, ribbon]];

  const SPARKS = [[-1, 0], [-0.7, -0.7], [0, -1], [0.7, -0.7], [1, 0], [0.7, 0.7], [0, 1], [-0.7, 0.7]];
  const BURSTS = [[-6, -9, '#E24B4A'], [10, -13, GOLD], [24, -9, '#5DCAA5']];
  // A rocket goes up, bursts into a ring that grows and falls a little.
  const fireworksAt = (t) => BURSTS.flatMap(([x, y, color], n) => {
    const p = (t + n * 5) % 15;
    if (p < 4) return [[x, lerp(2, y, p / 4), 0.7, 2, '#FAC775']];
    const r = 1 + 5 * ease(clamp((p - 4) / 6));
    const fall = clamp((p - 9) / 6) * 2;
    const size = p > 11 ? 0.6 : 1.1;
    return SPARKS.flatMap(([i, j], k) => [
      [x + i * r, y + j * r + fall, size, size, color],
      ...(k % 2 ? [[x + i * r * 0.5, y + j * r * 0.5 + fall, 0.7, 0.7, WHITE]] : []),
    ]);
  });

  // A small framed picture of the whole family on a stand.
  const familyPhoto = (color) => [
    [21, 9, 1.2, 5, WOOD_DARK], [29.8, 9, 1.2, 5, WOOD_DARK],
    [17.5, -5, 17, 15, WOOD], [18.5, -4, 15, 13, '#F1EFE8'], [18.5, 5.5, 15, 3.5, '#9FE1CB'],
    ...relative('dad', 19, { size: 0.36, ground: 5.5 }), ...relative('mum', 26.5, { size: 0.36, ground: 5.5 }),
    ...relative('brother', 18.8, { size: 0.28, ground: 8.5 }), ...relative('sister', 28.2, { size: 0.28, ground: 8.5 }),
    ...[...legs(0), ...body({ plain: true })].map(([x, y, w, h, c]) => [23.3 + x * 0.3, 8.5 - (14 - y) * 0.3, w * 0.3, h * 0.3, color[c] ?? c]),
  ];
  const heart = (x, y) => [[x, y, 1.4, 1.4, RED], [x + 2, y, 1.4, 1.4, RED], [x, y + 1, 3.4, 1, RED], [x + 0.7, y + 2, 2, 0.8, RED], [x + 1.3, y + 2.8, 0.8, 0.6, RED]];
  const sparkle = (x, y) => [[x, y + 0.7, 2, 0.6, GOLD], [x + 0.7, y, 0.6, 2, GOLD]];

  const UNWRAP = { lid: 9, out: 13, on: 18 }; // ticks: the lid flies, the scarf rises, the pet wears it

  const HOLIDAY = {
    feast: (frame) => feast(frame, false),
    birthday: (frame) => feast(frame, true),
    feastwork: (frame) => feastWork(frame, false),
    birthdaywork: (frame) => feastWork(frame, true),
    // Admiring the tree, a bauble in its claw.
    tree({ tick = 0, t = tick, dy = 0, blink }) {
      const hang = gate(t, 24, 10, 18);
      return [
        ...fir(18, tick),
        ...present(-12, 9, 6, RED, GOLD), ...present(-5, 10.5, 5, '#4C8FE0', WHITE), ...present(29, 11, 4, GOLD, RED),
        ...legs(dy), ...move(profile({ blink, claws: [0, -3 * hang] }), 0, dy),
        [16.5, 7.5 - 3 * hang + dy, 2, 2, LIGHTS[Math.floor(t / 24) % LIGHTS.length]], [17.2, 6.8 - 3 * hang + dy, 0.6, 0.8, PALE],
      ];
    },
    fireworks({ tick = 0, t = tick, blink, solid }) {
      const hop = -gate(t, 15, 4, 7);
      return [
        ...fir(19, tick, true), ...legs(hop),
        ...move(body({ blink, look: -0.5, claws: [-5 * swing(t / 2), -5 * (1 - swing(t / 2))] }), 0, hop),
        ...(solid ? [] : fireworksAt(t)),
      ];
    },
    photo({ tick = 0, t = tick, dy = 0, blink, color, solid }) {
      const rise = (t % 12) / 2;
      return [
        ...familyPhoto(swaps(color)),
        ...legs(dy), ...move(profile({ blink: blink || tick % 24 > 18, claws: [0, -1] }), -3, dy),
        ...(tick % 24 > 8 && !solid ? heart(12, -3 - rise) : []),
      ];
    },
    // The present: it shakes the box, the lid flies off, a scarf comes out and goes on.
    gift({ tick = 0, t = tick, dy = 0, blink, solid }) {
      const worn = tick >= UNWRAP.on;
      const opened = tick >= UNWRAP.lid;
      const shake = opened ? 0 : swing(t * 2) * 0.8 - 0.4;
      const fly = clamp((t - UNWRAP.lid) / 4);
      const rise = clamp((t - UNWRAP.out) / 5);
      const x = worn ? 18 : 5; // the box goes aside
      const hop = worn ? -gate(t, 8, 1, 4) : dy;
      return [
        ...legs(hop),
        ...move(body({ blink: blink || (worn && tick % 16 > 11), claws: worn ? [-4, -4] : [2, 2], wear: worn }), 0, hop),
        ...move([[x, 9, 8, 5, RED], [x + 3.3, 9, 1.4, 5, GOLD],
          ...(opened ? [[x + 0.5, 9, 7, 0.8, '#A3213A']] : [[x - 0.5, 8, 9, 1.5, RED], [x + 3.3, 8, 1.4, 1.5, GOLD],
            [x + 1.5, 6.5, 2, 1.5, GOLD], [x + 4.5, 6.5, 2, 1.5, GOLD]])], shake, 0),
        ...(opened && !worn ? [[lerp(4.5, 12, fly), lerp(8, -4, Math.sin(fly * Math.PI / 1.5)) + fly * 3, 9, 1.5, RED]] : []),
        ...(tick >= UNWRAP.out && !worn ? move(scarf(), 0, lerp(0, -9, ease(rise))) : []),
        ...(opened && !solid ? [[-2, -3], [18, -5], [8, -8]].filter((_, i) => (tick + i) % 3).flatMap(([i, j]) => sparkle(i, j)) : []),
      ];
    },
  };

  // Returns [x, y, w, h, color] rectangles. dy (<= 0) lifts the body; flip mirrors the picture.
  function petRects(frame = {}) {
    festive = Boolean(frame.festive);
    scarfOn = Boolean(frame.scarf);
    // tick may have a fraction: what switches goes by whole ticks, what moves goes by t.
    const t = frame.t ?? frame.tick ?? 0;
    const whole = { ...frame, t, tick: Math.floor(t) };
    beat = Math.floor(whole.tick / 3);
    const rects = frame.flip ? mirror(scenery(whole)) : scenery(whole);
    if (!frame.color || frame.color === 'purple') return rects;
    const swap = swaps(frame.color);
    return rects.map(([x, y, w, h, c]) => [x, y, w, h, swap[c] ?? c]);
  }

  function scenery(frame) {
    const { scene = 'stand', dy = 0, blink = false, step } = frame;
    if (scene === 'work' || scene === 'ask' || scene === 'energy') return atDesk(frame);
    if (scene === 'manager') return manager(frame);
    const special = IDLE[scene] ?? MOVES[scene] ?? WATCH[scene] ?? EXTRA[scene] ?? ACTIVITY[scene] ?? HOLIDAY[scene];
    if (special) return special(frame);
    const feet = legs(dy);
    if (step !== undefined) feet.forEach((leg, i) => { if (i % 2 === step) leg[3] -= 1; }); // walking
    return [...feet, ...move(body({ blink }), 0, dy)];
  }

  // Is the point (in cells) on a painted part of the pet?
  // Decorations never catch the mouse, and neither do the paws reaching for it.
  function hitTest(px, py, frame = {}) {
    const solid = frame.scene === 'catch' ? { scene: 'stand' } : { ...frame, festive: false, scarf: false, solid: true };
    return petRects(solid).some(([x, y, w, h]) => px >= x && px < x + w && py >= y && py < y + h);
  }

  const api = { CELL, GRID, GRIDS, PET_RIGHT, PALETTES, recolor, cellScale, petRects, hitTest, question };
  if (typeof module !== 'undefined') module.exports = api;
  else window.Pet = api;
})();
