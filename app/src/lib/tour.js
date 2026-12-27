// The newcomer tour: in half a minute the pet shows what its signs and gestures mean. Shown once to
// everybody, then only when asked for. Pure: time and what is going on come in from outside.

const START_AFTER = 15 * 1000; // after the start: by then the screens have been looked at
const AGAIN = 2 * 60 * 1000; // after an interrupted one
const LOST = 10 * 1000; // a running one is looked at every second; a longer gap means nobody saw it

// scene of pet.js, how long, words in the bubble (lines of at most 42 characters). cloud: with the
// cloud of a cloud session over it; small: as small as in compact mode.
const STEPS = [
  { scene: 'wave', ms: 5000, note: 'Привіт! За пів хвилини все покажу.\nЩоб пропустити, клацніть по мені зараз.' },
  { scene: 'ask', ms: 7000, note: '«?» означає: Claude чекає на вас.\nПісля знайомства клік відкриє сесію.' },
  { scene: 'work', cloud: true, ms: 6000, note: 'Хмаринка: сесія працює в хмарі\n(вмикається на вкладці «Claude»).' },
  { scene: 'stand', small: true, ms: 6000, note: 'Після знайомства 4 швидкі кліки по мені:\nмаленький і тихий. Ще 4: знову великий.' },
  { scene: 'sign', ms: 6000, note: 'Налаштування: правою кнопкою по значку\nбіля годинника або по мені.' },
];
const LENGTH = STEPS.reduce((sum, step) => sum + step.ms, 0);

function createTour({ seen = false } = {}) {
  let shown = seen; // finished or skipped: it does not come back by itself
  let pending = !seen;
  let asked = false; // the user has just asked for it: no waiting for a quiet moment
  let since = null; // when the running one began
  let notBefore = null;
  let looked = 0; // the latest look at a running one

  const end = () => {
    since = null;
    pending = false;
    asked = false;
    shown = true;
  };

  function interrupt(now) {
    if (since === null) return;
    since = null;
    notBefore = now + AGAIN;
  }

  function at(now) {
    let left = since - now;
    const step = STEPS.find(({ ms }) => (left += ms) > 0);
    return step && { ...step, left };
  }

  // stop: a question, the pet hidden or «Не турбувати», a video, game or something fullscreen.
  // celebrating: a celebration or holiday scene is on or due. Either interrupts a running tour and
  // keeps one from beginning. busy: Claude at work,
  // compact mode, the pet on the move and the like; present: somebody is at the computer. These two
  // only hold back a tour nobody has just asked for. Returns the step to show now, { finished: true }
  // once at the end, or null.
  function tick(now, { stop = false, celebrating = false, busy = false, present = true }) {
    // The clock was set back: do not wait for the old time.
    if (since !== null && now < since) since = now;
    notBefore = notBefore === null ? now + START_AFTER : Math.min(notBefore, now + AGAIN);
    if (since !== null) {
      const slept = now - looked > LOST;
      looked = now;
      if (stop || celebrating || slept) {
        interrupt(now);
        return null;
      }
      const step = at(now);
      if (step) return step;
      end();
      return { finished: true };
    }
    if (!pending || stop || celebrating || (!asked && (busy || !present || now < notBefore))) return null;
    since = now;
    looked = now;
    asked = false;
    return at(now);
  }

  // false: none is running.
  function skip() {
    if (since === null) return false;
    end();
    return true;
  }

  function replay() {
    pending = true;
    asked = true;
  }

  // Is the first bubble on? Only there a click on the pet skips the tour: the later ones tell of
  // clicks, and somebody trying them out must not lose it.
  const greeting = (now) => since !== null && now - since < STEPS[0].ms;

  return { tick, skip, replay, interrupt, greeting, running: () => since !== null, seen: () => shown };
}

module.exports = { STEPS, LENGTH, START_AFTER, AGAIN, createTour };
