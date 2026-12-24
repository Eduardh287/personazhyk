// Decides, moment by moment, where the pet is, what it shows and whether it is visible.
// Pure: time, screens and chance come in from outside.
const motion = require('./motion');
const { placement, corner, watchScene } = require('./director');
const activities = require('./activities');
const { stillThere } = require('./ledges');

const FRAME = 33; // ms between steps while moving
const IDLE_WAIT = 1000;
const PAUSE = [30 * 1000, 100 * 1000]; // between two things the pet does by itself
const DANCE_EVERY = 45 * 1000;
const WORTH_CELEBRATING = 10 * 1000;

const same = (a, b) => a.x === b.x && a.y === b.y;

function createBrain({ rng = Math.random } = {}) {
  let pos = null;
  let plan = null; // { legs, start, category, spot, ledge }
  let nextActivity = null;
  let nextDance = 0;
  let workSince = null;
  let celebrate = false;
  let greeted = false;

  const later = (now) => now + PAUSE[0] + rng() * (PAUSE[1] - PAUSE[0]);

  function start(now, legs, extra) {
    if (legs.length > 0) plan = { legs, start: now, ...extra };
  }

  // The user put the pet somewhere: that wins over anything it was doing.
  function drop(to, now) {
    pos = { ...to };
    plan = null;
    nextActivity = later(now);
  }

  // input: { now, claude, idle, watching, full, ledges, music, areas, home, size, calm, hideOnFullscreen }
  function tick(input) {
    const { now, claude, idle, watching, full, ledges = [], areas, home, size, calm } = input;
    nextActivity ??= later(now);

    if (claude === 'work') workSince ??= now;
    else if (claude === 'idle') {
      if (workSince !== null && now - workSince >= WORTH_CELEBRATING) celebrate = true;
      workSince = null;
    }

    const homeScreen = motion.areaIndex(home, size, areas);
    const place = placement({ home: homeScreen, watching, full, hideOnFullscreen: input.hideOnFullscreen });
    const spot = place.screen === homeScreen && (place.mode === 'home' || place.mode === 'away')
      ? home
      : corner(areas[place.screen], size, watching && areas[watching.screen]);

    if (place.mode === 'hidden') {
      plan = null;
      pos = null; // it comes back where it belongs by then, not across a screen it must avoid
      return { hidden: true, ...spot, scene: 'stand', flip: false, wait: IDLE_WAIT };
    }
    pos ??= { ...spot };

    let scene = 'stand';
    if (claude === 'ask') scene = watching && place.mode === 'away' ? 'sofaAsk' : 'ask';
    else if (claude === 'work') scene = 'work';
    else if (watching) scene = place.mode === 'away' ? watchScene(watching.kind, now - watching.since) : 'stand';
    else scene = idle;

    let category = 'calm';
    if (claude !== 'idle') category = 'claude';
    else if (watching) category = 'watch';
    else if (place.mode !== 'home') category = 'aside';
    else if (idle === 'walk') category = 'walk';
    else if (idle === 'sleep' || idle === 'breakfast') category = 'rest';

    // The window under the pet moved or closed: fall.
    if (plan?.ledge) {
      const { ledge, x1, x2 } = plan.ledge;
      const floor = motion.floorOf(areas[motion.areaIndex(pos, size, areas)], size);
      if (!stillThere(ledges, ledge, x1, x2)) {
        plan = null; // on the floor there is nothing to fall from: just go home
        // Something urgent, or a screen gone fullscreen: leave at once, no falling and looking about.
        const leave = category === 'claude' || category === 'watch' || category === 'aside'
          || full[motion.areaIndex(pos, size, areas)];
        if (!leave && pos.y < floor - 2) {
          const down = motion.fall(pos, floor);
          start(now, [down, motion.stay('look', down.to, 2000)], { category, spot });
        }
      }
    }
    // Something more important came up.
    if (plan && (plan.category !== category || !same(plan.spot, spot) || (calm && plan.roaming))) plan = null;

    if (!plan) {
      const walking = category === 'walk' && !calm;
      if (!walking && !same(pos, spot)) {
        if (calm) pos = { ...spot };
        else {
          const urgent = category === 'claude' || category === 'watch' || category === 'aside';
          const way = motion.route(pos, spot, { areas, size });
          start(now, motion.hurry(way, urgent ? 1800 : 6000), { category, spot, roaming: true });
        }
      } else if (!greeted && category === 'calm') {
        start(now, [motion.stay('wave', pos, 2500)], { category, spot });
      } else if (celebrate && category !== 'claude') {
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
          hidden: false, ...pos, scene: leg.scene, flip: leg.flip, moving,
          wait: moving ? FRAME : Math.max(FRAME, Math.min(IDLE_WAIT, step.left)),
        };
      }
      plan = null;
      return { hidden: false, ...pos, scene, flip: false, wait: FRAME };
    }
    return { hidden: false, ...pos, scene, flip: false, wait: IDLE_WAIT };
  }

  return { tick, drop };
}

module.exports = { createBrain };
