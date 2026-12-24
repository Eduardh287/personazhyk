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
    work: desk, ask: desk, sleep: desk,
    breakfast: { x: -3, y: -3, w: 24, h: 17 },
    walk: { x: -4, y: -3, w: 26, h: 17 },
    butterfly: { x: -4, y: -7, w: 26, h: 21 },
    letter: desk, energy: desk, umbrella: desk, guitar: small,
    catch: { x: -4, y: -3, w: 26, h: 17 },
    run: small, jump: small, wave: small, yawn: small, stretch: small, look: small, sneeze: small,
    dance: small, peek: small,
    celebrate: desk,
    // Sitting on a window edge: the legs hang "below" rows under the ground line.
    perch: { x: 0, y: -3, w: 18, h: 20, below: 3 },
    film: desk, doze: desk, hide: desk, game: desk, cheer: desk, sofaAsk: desk,
    break: { x: -8, y: -10, w: 34, h: 24 },
  };
  const GRID = GRIDS.stand;

  // Whole device pixels per cell. Rounded down so the canvas never outgrows the window.
  function cellScale(devicePixelRatio, cell = CELL) {
    return Math.max(1, Math.floor(cell * devicePixelRatio));
  }

  const move = (rects, dx, dy) => rects.map(([x, y, w, h, c]) => [x + dx, y + dy, w, h, c]);

  // Set by petRects for the current frame: festive dress and the step of its blinking lights.
  let festive = false;
  let beat = 0;

  const LIGHTS = ['#E24B4A', '#EF9F27', '#5DCAA5', '#85B7EB'];
  // A Santa hat and a short garland. They belong to the body, so they follow every move.
  const holiday = () => [
    [6, -1, 6, 1, '#E24B4A'], [8, -2, 3, 1, '#E24B4A'], [10.5, -2, 1.5, 1.5, '#FFFFFF'], [5, 0, 8, 1, '#FFFFFF'],
    [2, 7, 14, 0.4, '#1D6B4F'],
    ...[2.5, 5.5, 8.5, 11.5, 14.5].map((x, i) => [x, 7.3, 1, 1.2, LIGHTS[(i + beat) % LIGHTS.length]]),
  ];

  // The head and body, without legs. face: 'front', 'side' (half turned) or 'back'.
  function body({ face = 'front', blink = false, claws = [0, 0], look = 0 } = {}) {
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
      ...(festive ? holiday() : []),
    ];
  }

  // Legs stretch with dy so the feet stay on the ground while the body bobs.
  const legs = (dy, xs = [3, 6, 11, 14]) => xs.map((x) => [x, 11 + dy, 1, 3 - dy, DARK]);

  const CODE = ['#5DCAA5', '#85B7EB', '#EF9F27', '#D3D1C7'];

  const can = (x, y) => [[x, y, 2.5, 3.5, '#1D9E75'], [x, y, 2.5, 0.6, '#B4B2A9'], [x + 0.5, y + 1.5, 1.5, 0.8, '#EF9F27']];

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
    // After an hour of work: an energy drink and the shakes.
    const tired = scene === 'energy';
    const drinking = tired && tick % 14 < 5;
    const shake = tired ? (tick % 2 ? 0.4 : -0.4) : 0;
    const claws = facing ? [0, 0] : [tick % 2, drinking ? -4 : 1 - (tick % 2)];
    const bug = move(body({ face: ['back', 'side', 'front'][facing], blink: facing === 2 && blink, claws }), shake, 0);
    return [
      [-2, -10, 22, 13, '#888780'], [-1, -9, 20, 11, '#2C2C2A'], ...lines,
      [1, 3, 16, 2, '#B4B2A9'],
      [-3, 5, 24, 2, '#B9771C'], [-2, 7, 1.5, 7, '#7A4A0C'], [18.5, 7, 1.5, 7, '#7A4A0C'],
      ...(facing ? [...chair, ...bug, [6, 11, 1, 2, DARK], [11, 11, 1, 2, DARK]] : [...bug, ...chair]),
      ...(asking && facing === 2 ? question(tick) : []),
      ...(tired ? [
        ...can(-2.5, 1.5), [0, 4, 2.5, 1, '#1D9E75'], // an empty one and a crushed one
        ...(drinking ? can(15.5 + shake, -1) : can(18, 1.5)),
        ...(tick % 2 ? [[0, 0, 0.6, 2, '#FFFFFF'], [17.5, -3, 0.6, 2, '#FFFFFF']] : [[-1, 2, 0.6, 2, '#FFFFFF'], [18.5, -2, 0.6, 2, '#FFFFFF']]),
      ] : []),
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

  const WOOD = '#B9771C';
  const WOOD_DARK = '#7A4A0C';
  const WHITE = '#FFFFFF';

  // A small "z" made of three strokes.
  const zed = (x, y) => [[0, 0, 4, 1], [2, 1, 1, 1], [1, 2, 1, 1], [0, 3, 4, 1]]
    .map(([i, j, w, h]) => [x + i * 0.75, y + j * 0.75, w * 0.75, h * 0.75, '#888780']);

  // Things the pet does while Claude is idle.
  const IDLE = {
    sleep({ tick = 0 }) {
      const breath = Math.floor(tick / 6) % 2 ? 0.5 : 0;
      return [
        [-3, -1, 24, 13, WOOD_DARK], [-2, 0, 22, 12, WOOD], [-1, 0.5, 20, 6, '#F1EFE8'], // headboard, pillow
        ...body({ blink: true }),
        [-3, 8 - breath, 24, 5 + breath, '#1D9E75'], [-3, 8 - breath, 24, 1.5, '#9FE1CB'], // blanket
        [-3, 13, 24, 1, WOOD_DARK],
        ...(tick % 12 > 3 ? zed(16, -4) : []),
        ...(tick % 12 > 7 ? zed(17.5, -8.5) : []),
      ];
    },
    breakfast({ tick = 0, dy = 0, blink }) {
      const bite = tick % 12 > 7;
      const toast = bite ? [6, 7, 5, 2] : [1, 6, 5, 2];
      return [
        ...legs(dy), ...move(body({ blink }), 0, dy),
        ...(bite && tick % 2 ? [[8, 9.2 + dy, 2, 0.8, EYE]] : []), // chewing
        [-3, 9, 24, 2, WOOD], [-2, 11, 1.5, 3, WOOD_DARK], [18.5, 11, 1.5, 3, WOOD_DARK],
        [0, 8, 7, 1, WHITE], // plate
        [...toast, '#E5A653'], [toast[0] - 1, toast[1] + 0.5, 1.5, 1.5, DARK],
        [13, 6, 3, 3, WHITE], [16, 6.5, 1, 2, WHITE], [13.5, 6, 2, 0.7, WOOD_DARK], // cup
      ];
    },
    walk({ tick = 0, dy = 0, blink }) {
      const step = tick % 2;
      const lift = [3, 6, 11, 14].map((x, i) => [x - 4, 11 + dy, 1, 3 - dy - (i % 2 === step ? 1 : 0), DARK]);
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
    coffee({ tick = 0, dy = 0, blink }) {
      const sip = tick % 20 > 14;
      const x = sip ? 7 : 11;
      const y = (sip ? 6 : 7.5) + dy;
      const steam = sip ? [] : [0, 1].map((i) => [x + 1 + i * 1.5, y - 1.5 - ((tick + i * 2) % 4) * 0.5, 0.6, 1, '#B4B2A9']);
      return [
        ...legs(dy), ...move(body({ blink: blink || sip, claws: [0, sip ? 0 : 1.5] }), 0, dy),
        ...steam,
        [x, y, 4, 4, WHITE], [x + 0.5, y, 3, 0.8, WOOD_DARK], [x + 4, y + 1, 1, 2, '#B4B2A9'],
        [x + 3, y + 2, 2, 1.5, DARK], // the claw holding it
      ];
    },
    read({ tick = 0, dy = 0, blink }) {
      const turning = tick % 24 > 22;
      const text = [8.8, 10, 11.2].flatMap((y) => [[4, y, 4, 0.5, '#888780'], [10, y, 4, 0.5, '#888780']]);
      return [
        ...legs(dy), ...move(body({ blink, look: 1, claws: [2, 2] }), 0, dy),
        ...move([
          [2, 7.5, 14, 5.5, '#D4537E'], [3, 8, 5.7, 4.5, WHITE], [9.3, 8, 5.7, 4.5, WHITE], ...text,
          ...(turning ? [[8, 6.5, 2, 6, '#F1EFE8']] : []),
        ], 0, dy),
      ];
    },
  };

  // Mirrors the picture around the pet's middle (x = 9), which every grid is centred on.
  const mirror = (rects) => rects.map(([x, y, w, h, c]) => [Math.round((18 - x - w) * 100) / 100, y, w, h, c]);

  // Half turned, looking right (the 'side' face looks left).
  const profile = (options) => mirror(body({ ...options, face: 'side' }));

  const open = (x, y) => [[x, y, 3, 2, EYE], [x + 0.5, y + 1.5, 2, 0.5, '#E24B4A']]; // an open mouth

  // Small things the pet does on its own.
  const MOVES = {
    // Drawn facing right.
    run({ tick = 0, blink }) {
      const step = tick % 2;
      const feet = [3, 6, 11, 14].map((x, i) => [x + (i % 2 === step ? 1 : 0), 11, 1, i % 2 === step ? 2 : 3, DARK]);
      return [...feet, ...move(profile({ blink, claws: [step, 1 - step] }), 0, step ? -0.5 : 0)];
    },
    jump({ blink }) {
      return [
        ...[3, 6, 11, 14].map((x) => [x, 10, 1, 2, DARK]),
        ...move(body({ blink, claws: [-4, -4] }), 0, -1),
      ];
    },
    perch({ tick = 0, blink }) {
      const swing = [0, 0.5, 1, 0.5][tick % 4];
      return [...body({ blink }), ...[[4, swing], [7, 1 - swing], [10, swing], [13, 1 - swing]]
        .flatMap(([x, dx]) => [[x, 11, 1, 3, DARK], [x + dx - 0.5, 14, 1, 2.5, DARK]])];
    },
    wave({ tick = 0, dy = 0, blink }) {
      const up = tick % 2 ? -5 : -3;
      return [...legs(dy), ...move(body({ blink, claws: [0, up] }), 0, dy)];
    },
    yawn({ tick = 0, dy = 0 }) {
      const wide = tick % 10 > 1;
      return [
        ...legs(dy), ...move(body({ blink: wide, claws: wide ? [-3, 0] : [0, 0] }), 0, dy),
        ...(wide ? move(open(7.5, 7.5), 0, dy) : []),
      ];
    },
    stretch({ tick = 0, blink }) {
      const tall = Math.floor(tick / 3) % 2 === 0;
      const dy = tall ? -1 : 0.5;
      return [...legs(dy), ...move(body({ blink: tall || blink, claws: tall ? [-5, -5] : [1, 1] }), 0, dy)];
    },
    look({ tick = 0, dy = 0, blink }) {
      const phase = Math.floor(tick / 4) % 3;
      const bug = phase === 0 ? body({ blink, face: 'side' }) : phase === 1 ? profile({ blink }) : body({ blink });
      return [...legs(dy), ...move(bug, 0, dy)];
    },
    sneeze({ tick = 0, blink }) {
      const phase = tick % 8;
      const dy = phase === 4 ? 1 : 0;
      return [
        ...legs(dy), ...move(body({ blink: blink || (phase > 2 && phase < 6) }), 0, dy),
        ...(phase === 4 || phase === 5 ? [[0, 8, 1, 1, '#85B7EB'], [1.5, 9.5, 1, 1, '#85B7EB'], [17, 8, 1, 1, '#85B7EB']] : []),
      ];
    },
    dance({ tick = 0, blink }) {
      const beat = tick % 2;
      const bug = move(body({ blink, claws: beat ? [-4, 0] : [0, -4] }), 0, beat ? -0.5 : 0);
      return [
        ...[3, 6, 11, 14].map((x, i) => [x, beat ? 10.5 : 11, 1, (beat ? 3.5 : 3) - (i % 2 === beat ? 1 : 0), DARK]),
        ...bug, ...(tick % 4 < 2 ? note(0, -2.5) : note(15.5, -3)),
      ];
    },
    // Leaning in from the left edge of the window (mirrored for the right edge).
    peek({ tick = 0, blink }) {
      const out = [6, 9, 11, 11, 11, 9, 6, 4][Math.floor(tick / 2) % 8];
      return move(body({ blink }), out - 16, 0)
        .filter(([x, , w]) => x + w > 0)
        .map(([x, y, w, h, c]) => [Math.max(0, x), y, w + Math.min(0, x), h, c]);
    },
    butterfly({ tick = 0, blink }) {
      const step = tick % 2;
      const flap = step ? 1.5 : 0.5;
      const y = -5 + [0, 1, 2, 1][tick % 4];
      return [
        ...[3, 6, 11, 14].map((x, i) => [x - 4, 11, 1, 3 - (i % 2 === step ? 1 : 0), DARK]),
        ...move(profile({ blink, look: 0, claws: [0, step ? -3 : -1] }), -4, step ? -0.5 : 0),
        [18, y, 0.7, 2.5, EYE], [18 - flap * 1.5, y - 0.5, flap * 1.5, 2, '#EF9F27'],
        [18.7, y - 0.5, flap * 1.5, 2, '#EF9F27'],
      ];
    },
    celebrate({ tick = 0, blink }) {
      const hop = [0, -2, -3, -2][tick % 4];
      const colours = ['#E24B4A', '#EF9F27', '#5DCAA5', '#85B7EB', '#D4537E'];
      const confetti = Array.from({ length: 10 }, (_, i) =>
        [-2 + (i * 7) % 22, -10 + (tick + i * 5) % 20, 1, 1, colours[i % colours.length]]);
      return [...legs(hop), ...move(body({ blink, claws: [-5, -5] }), 0, hop), ...confetti];
    },
  };

  // Claude has been waiting for an answer for a while: a letter to read meanwhile.
  function letter({ tick = 0, dy = 0, blink }) {
    const line = Math.floor(tick / 4) % 3;
    return [
      ...legs(dy), ...move(body({ blink, look: 1, claws: [3, 3] }), 0, dy),
      ...move([
        [3.5, 7, 11, 6.5, '#888780'], [4, 7.5, 10, 5.5, WHITE],
        ...[0, 1, 2].map((i) => [5, 8.5 + i * 1.5, i === line ? 8 : 6, 0.5, i === line ? DARK : '#888780']),
        [2.5, 9, 2, 2, DARK], [13.5, 9, 2, 2, DARK],
      ], 0, dy),
      [-3, 11, 5, 3, '#888780'], [-2.5, 11.5, 4, 2, '#F1EFE8'], [-1, 12, 1, 1, '#E24B4A'], // its envelope
      ...question(tick),
    ];
  }

  // Under its own little rain cloud. solid: leave out the rain, which must not catch the mouse.
  function umbrella({ tick = 0, dy = 0, blink, solid }) {
    const drop = (x, y) => [x, y, 0.5, 1.2, '#85B7EB'];
    const rain = [
      [2, -9, 13, 2, '#B4B2A9'], [4, -10, 7, 1.5, '#B4B2A9'],
      ...[-2.5, -1, 18.8, 20].map((x, i) => drop(x, -7 + ((tick * 2 + i * 5) % 20))),
      ...[3, 6.5, 10, 13.5].map((x, i) => drop(x, -7.4 + ((tick + i) % 2) * 0.6)),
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

  function guitar({ tick = 0, dy = 0, blink }) {
    const strum = tick % 2;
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
  function grab({ tick = 0, blink }) {
    const beat = tick % 2;
    const hop = tick % 4 === 1 ? -1 : 0;
    const paw = (y, reach) => [
      [15.5, y + hop, reach, 1.2, DARK], [15.5 + reach, y - 0.8 + hop, 2, 2.8, DARK],
      [17 + reach, y + hop, 0.8, 1.2, BODY], // the gap between its two fingers
    ];
    return [
      ...legs(hop), ...move(profile({ blink, claws: [-1, -1] }), 0, hop),
      ...paw(2, beat ? 3.5 : 1.5), ...paw(7, beat ? 1.5 : 3.5),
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
    film({ tick = 0 }) {
      const bite = tick % 10 > 6;
      return [
        ...sitter({ claws: [0, bite ? -3 : 0] }), ...blanket(4, 4), ...sofa(), ...popcorn(),
        ...(bite ? [[16.5, 1.5, 1.2, 1.2, '#FAC775']] : []),
      ];
    },
    doze({ tick = 0 }) {
      const lean = Math.min(3, Math.floor((tick % 40) / 4));
      return [
        ...sitter({}, lean * 0.5, lean * 0.5), ...blanket(5, 3), ...sofa(), ...popcorn(),
        ...(lean === 3 && tick % 12 > 3 ? zed(16, -6) : []),
        ...(lean === 3 && tick % 12 > 7 ? zed(17.5, -10) : []),
      ];
    },
    hide({ tick = 0 }) {
      const down = tick % 16 > 3 && tick % 16 < 13;
      return [
        ...sitter({}, 0, down ? 4 : 0),
        ...(down ? [...blanket(1, 7), [3, 0, 2, 2, DARK], [13, 0, 2, 2, DARK]] : blanket(4, 4)),
        ...sofa(), ...popcorn(),
      ];
    },
    game({ tick = 0 }) {
      const press = tick % 2;
      return [
        ...sitter({ claws: [press, 1 - press] }, 0, Math.floor(tick / 2) % 2 ? 0.5 : 0), ...phones(), ...sofa(),
        [15.5, 3 + press, 5.5, 3, '#2C2C2A'], [16.5, 4 + press, 1, 1, '#E24B4A'], [19, 4 + press, 1, 1, '#5DCAA5'],
      ];
    },
    cheer({ tick = 0 }) {
      const up = tick % 2 ? -3 : 0;
      return [
        ...sitter({ claws: [-5, -5] }, 0, up), ...sofa(), ...restingPhones(),
        [18, -7 + up, 1, 11, WOOD_DARK], [19, -7 + up + (tick % 2) * 0.5, 2, 4, '#E24B4A'],
      ];
    },
    sofaAsk({ tick = 0, blink, turn = 0 }) {
      const front = turn === 2;
      return [
        ...sitter({ face: ['back', 'side', 'front'][turn], blink: front && blink }), ...sofa(),
        ...(turn ? restingPhones() : phones()),
        ...(front ? question(tick) : []),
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

  // Returns [x, y, w, h, color] rectangles. dy (<= 0) lifts the body; flip mirrors the picture.
  function petRects(frame = {}) {
    festive = Boolean(frame.festive);
    beat = Math.floor((frame.tick ?? 0) / 3);
    const rects = frame.flip ? mirror(scenery(frame)) : scenery(frame);
    if (!frame.color || frame.color === 'purple') return rects;
    const swap = swaps(frame.color);
    return rects.map(([x, y, w, h, c]) => [x, y, w, h, swap[c] ?? c]);
  }

  function scenery(frame) {
    const { scene = 'stand', dy = 0, blink = false, step } = frame;
    if (scene === 'work' || scene === 'ask' || scene === 'energy') return atDesk(frame);
    const special = IDLE[scene] ?? MOVES[scene] ?? WATCH[scene] ?? EXTRA[scene];
    if (special) return special(frame);
    const feet = legs(dy);
    if (step !== undefined) feet.forEach((leg, i) => { if (i % 2 === step) leg[3] -= 1; }); // walking
    return [...feet, ...move(body({ blink }), 0, dy)];
  }

  // Is the point (in cells) on a painted part of the pet?
  // Decorations never catch the mouse, and neither do the paws reaching for it.
  function hitTest(px, py, frame = {}) {
    const solid = frame.scene === 'catch' ? { scene: 'stand' } : { ...frame, festive: false, solid: true };
    return petRects(solid).some(([x, y, w, h]) => px >= x && px < x + w && py >= y && py < y + h);
  }

  const api = { CELL, GRID, GRIDS, PALETTES, recolor, cellScale, petRects, hitTest };
  if (typeof module !== 'undefined') module.exports = api;
  else window.Pet = api;
})();
