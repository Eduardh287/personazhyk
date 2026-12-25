// Decides, moment by moment, where the pet is, what it shows and whether it is visible.
// Pure: time, screens and chance come in from outside.
const motion = require('./motion');
const { placement, corner, watchScene } = require('./director');
const activities = require('./activities');
const { stillThere } = require('./ledges');
const { HOLIDAY_SCENES, AT_WORK } = require('./holidays');

// ms between steps while moving: 60 a second or a little more. Just under one Windows clock tick
// (15.6 ms): a timer of 15 or 16 ms often waits for two.
const FRAME = 14;
const IDLE_WAIT = 1000;
const PAUSE = [30 * 1000, 100 * 1000]; // between two things the pet does by itself
const DANCE_EVERY = 45 * 1000;
const WORTH_CELEBRATING = 10 * 1000;
const LETTER_AFTER = 2 * 60 * 1000; // waiting for the user's answer
const ENERGY_AFTER = 60 * 60 * 1000; // working without a break
const CATCH_EVERY = 5 * 60 * 1000;
const CATCH_REACH = 70; // px from the pet's home box

// Things done in one place for a set time: no wandering off or dancing in the middle of them.
const SETTLED = new Set(['sleep', 'breakfast', 'exercise', 'teeth', 'lunch', 'cooking', 'dinner',
  'dishes', 'telescope', 'flower', 'fish', 'paint', 'puzzle', 'plane', 'meditate', 'tree', 'photo', ...HOLIDAY_SCENES]);
// The settled things of free time: music may interrupt them for a dance.
const PASTIMES = new Set(['flower', 'fish', 'paint', 'puzzle', 'plane', 'meditate', 'tree', 'photo']);

const same = (a, b) => a.x === b.x && a.y === b.y;

// Is the cursor close to the pet?
function isNear(cursor, pos, size) {
  const dx = Math.max(pos.x - cursor.x, 0, cursor.x - pos.x - size.width);
  const dy = Math.max(pos.y - cursor.y, 0, cursor.y - pos.y - size.height);
  return Math.hypot(dx, dy) <= CATCH_REACH;
}

function createBrain({ rng = Math.random } = {}) {
  let pos = null;
  let plan = null; // { legs, start, category, spot, ledge }
  let nextActivity = null;
  let nextDance = 0;
  let workSince = null;
  let celebrate = false;
  let greeted = false;
  let askSince = null;
  let wasNear = false;
  let nextCatch = 0;
  let noFishing = false; // the user pulled it away from the water
  let fishingNow = false;
  let asked = false; // a question since Claude last was free

  const later = (now) => now + PAUSE[0] + rng() * (PAUSE[1] - PAUSE[0]);

  function start(now, legs, extra) {
    if (legs.length > 0) plan = { legs, start: now, ...extra };
  }

  // The user put the pet somewhere: that wins over anything it was doing.
  function drop(to, now) {
    pos = { ...to };
    plan = null;
    nextActivity = later(now);
    wasNear = true; // the cursor that dragged it is still there
    noFishing ||= fishingNow;
  }

  // input: { now, claude, idle, watching, full, ledges, music, areas, home, size, calm, hideOnFullscreen,
  // preview }, where preview is the scene the user asked to see, or null.
  function tick(input) {
    const { now, claude, idle, watching, full, ledges = [], areas, home, size, calm, cursor } = input;
    // Claude's question comes first; everything else waits for the animation the user picked.
    const preview = claude === 'ask' ? null : input.preview ?? null;
    nextActivity ??= later(now);

    if (claude === 'work') workSince ??= now;
    else if (claude === 'idle') {
      if (workSince !== null && now - workSince >= WORTH_CELEBRATING) celebrate = true;
      workSince = null;
    }
    if (claude === 'ask') askSince ??= now;
    else askSince = null;
    if (claude === 'ask') asked = true;
    else if (claude === 'idle') asked = false;

    const homeScreen = motion.areaIndex(home, size, areas);
    const place = placement({ home: homeScreen, watching, full, hideOnFullscreen: input.hideOnFullscreen });
    let spot = place.screen === homeScreen && (place.mode === 'home' || place.mode === 'away')
      ? home
      : corner(areas[place.screen], size, watching && areas[watching.screen]);

    // Fishing is done from the nearer side edge of the screen. It moves the window, so not in calm mode.
    if (idle !== 'fish') noFishing = false;
    const pastime = idle === 'fish' && (calm || noFishing || place.mode !== 'home') ? 'read' : idle;
    fishingNow = pastime === 'fish' && claude === 'idle' && !watching && !input.music && !preview;
    const area = areas[homeScreen];
    const leftEdge = home.x + size.width / 2 < area.x + area.width / 2;
    if (fishingNow) spot = { x: leftEdge ? area.x : area.x + area.width - size.width, y: motion.floorOf(area, size) };

    if (place.mode === 'hidden') {
      plan = null;
      pos = null; // it comes back where it belongs by then, not across a screen it must avoid
      return { hidden: true, ...spot, scene: 'stand', flip: false, peek: 0, seated: false, wait: IDLE_WAIT };
    }
    pos ??= { ...spot };
    // An animation the user picked is shown where the pet stands, if it stands on the floor of the
    // screen it may be on. From a window ledge or mid-jump it goes to its place first.
    if (preview) {
      const screen = motion.areaIndex(pos, size, areas);
      if (screen === place.screen && pos.y >= motion.floorOf(areas[screen], size)) spot = { ...pos };
    }

    let scene = 'stand';
    if (preview) scene = preview;
    else if (claude === 'ask' && now - askSince >= LETTER_AFTER) scene = 'letter';
    else if (claude === 'ask') scene = watching && place.mode !== 'home' ? 'sofaAsk' : 'ask';
    // During a feast it works with the family still beside it, unless it has a video or game to watch.
    else if (claude === 'work' && !watching && AT_WORK[pastime]) scene = AT_WORK[pastime];
    else if (claude === 'work') scene = now - workSince >= ENERGY_AFTER ? 'energy' : 'work';
    else if (watching) scene = watchScene(watching.kind, now - watching.since);
    // Music wakes it up too.
    else scene = input.music && pastime !== 'walk' && !HOLIDAY_SCENES.has(pastime) ? 'guitar' : pastime;

    let category = 'calm';
    if (preview) category = 'preview'; // shown in place: no walking, waving or dancing meanwhile
    else if (claude !== 'idle') category = 'claude';
    else if (watching) category = 'watch';
    else if (place.mode !== 'home') category = 'aside';
    else if (pastime === 'walk') category = 'walk';
    else if (fishingNow) category = 'fish';
    else if (SETTLED.has(pastime) && !(input.music && PASTIMES.has(pastime))) category = 'rest';
    const flip = scene === 'fish' && leftEdge; // the water is on the outer side
    // Back from a question in a feast: already at the laptop, so no walk to it again.
    const seated = asked && Object.values(AT_WORK).includes(scene);
    // Working while a video plays: which way is the video, for a look now and then.
    let peek = 0;
    if (watching?.kind === 'video' && (scene === 'work' || scene === 'energy')) {
      const video = areas[watching.screen];
      peek = video.x + video.width / 2 < spot.x + size.width / 2 ? -1 : 1;
    }

    // The window under the pet moved or closed: fall.
    if (plan?.ledge) {
      const { ledge, x1, x2 } = plan.ledge;
      const floor = motion.floorOf(areas[motion.areaIndex(pos, size, areas)], size);
      if (!stillThere(ledges, ledge, x1, x2)) {
        plan = null; // on the floor there is nothing to fall from: just go home
        // Something urgent, or a screen gone fullscreen: leave at once, no falling and looking about.
        const leave = category === 'claude' || category === 'watch' || category === 'aside' || category === 'preview'
          || full[motion.areaIndex(pos, size, areas)];
        if (!leave && pos.y < floor - 2) {
          const down = motion.fall(pos, floor);
          start(now, [down, motion.stay('look', down.to, 2000)], { category, spot });
        }
      }
    }
    // Something more important came up.
    if (plan && (plan.category !== category || !same(plan.spot, spot) || (calm && plan.roaming))) plan = null;

    // The cursor came close while there is nothing to do: swipe at it, now and then.
    const near = Boolean(cursor) && isNear(cursor, pos, size);
    if (!plan && greeted && near && !wasNear && category === 'calm' && same(pos, spot) && now >= nextCatch) {
      nextCatch = now + CATCH_EVERY;
      start(now, [motion.stay('catch', pos, 3500, cursor.x < pos.x + size.width / 2)], { category, spot });
    }
    wasNear = near;

    if (!plan) {
      const walking = category === 'walk' && !calm;
      if (!walking && !same(pos, spot)) {
        if (calm) pos = { ...spot };
        else {
          const way = motion.route(pos, spot, { areas, size });
          // To the video or game at once: the user should see it react within a couple of seconds.
          const limit = category === 'watch' ? 1000 : ['claude', 'aside', 'preview'].includes(category) ? 1800 : 6000;
          start(now, motion.hurry(way, limit), { category, spot, roaming: true });
        }
      } else if (!greeted && category === 'calm') {
        start(now, [motion.stay('wave', pos, 2500)], { category, spot });
      } else if (celebrate && category !== 'claude' && category !== 'preview') {
        celebrate = false;
        start(now, [motion.stay('celebrate', pos, 3000)], { category, spot });
      } else if (walking) {
        start(now, activities.stroll({ from: pos, areas, size, rng }).legs, { category, spot, roaming: true });
      } else if (category === 'calm' && input.music && now >= nextDance) {
        nextDance = now + DANCE_EVERY;
        start(now, activities.plan('dance', { home: pos, areas, size, rng }).legs, { category, spot });
      } else if (category === 'calm' && now >= nextActivity) {
        const here = ledges.filter((l) => l.screen === homeScreen);
        const name = activities.pick(rng, { calm, hasLedge: here.length > 0 });
        const made = activities.plan(name, { home: pos, areas, size, rng, ledges: here });
        nextActivity = later(now + motion.duration(made.legs));
        start(now, made.legs, { category, spot, ledge: made.ledge, roaming: activities.ACTIVITIES[name].moving });
      }
      greeted = true;
    }

    if (plan) {
      const step = motion.at(plan.legs, now - plan.start);
      pos = { x: step.x, y: step.y };
      if (!step.done) {
        const { leg } = step;
        const moving = !same(leg.from, leg.to);
        return {
          hidden: false, ...pos, scene: leg.scene, flip: leg.flip, peek: leg.scene === scene ? peek : 0, seated, moving,
          wait: moving ? FRAME : Math.max(FRAME, Math.min(IDLE_WAIT, step.left)),
        };
      }
      plan = null;
      return { hidden: false, ...pos, scene, flip, peek, seated, wait: FRAME };
    }
    return { hidden: false, ...pos, scene, flip, peek, seated, wait: IDLE_WAIT };
  }

  return { tick, drop };
}

module.exports = { createBrain, isNear };
