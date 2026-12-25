// Family, friends and seasons: which of these scenes is due and when. Pure: time, chance and
// whether somebody is at the computer come in from outside. What must outlive a restart is in state.
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const APART = 10 * MINUTE; // after any occasional scene, a reaction too
const GAP = [HOUR, 2.5 * HOUR]; // between two of the scenes picked by chance
const RETRY = 30 * MINUTE; // after one that must happen was cut short
const DAYTIME = [9, 22]; // hours: for visits, calls and the rest
const AWAY_DAYS = 3; // this many whole days without the user is a trip
const ILL_EVERY = [20, 40]; // days
const ILL_AGAIN = HOUR;
const VISIT_AGAIN = 3 * HOUR;
const PUPPY_AFTER = 15 * MINUTE; // of Claude working without a break
const PIES_AFTER = 45 * MINUTE;
const WORK_AGAIN = 3 * HOUR;
const LOST = 5 * MINUTE; // not heard from this long (paused): the work is counted anew

// scene of pet.js, how long, words over the pet. atWork: shown while Claude works, not while free.
const SCENES = {
  momcall: { ms: 12000, note: 'Мама дзвонить!' },
  pester: { ms: 10000, note: 'Братику, ну!' },
  pies: { ms: 12000, note: 'Пиріжки!', atWork: true },
  slippers: { ms: 10000, atWork: true },
  snowman: { ms: 12000 },
  spring: { ms: 12000 },
  beach: { ms: 12000 },
  leaves: { ms: 12000 },
  friends: { ms: 25000, note: 'П\'ятниця!' },
  ill: { ms: 12000, note: 'Апчхи…' },
  relatives: { ms: 20000, note: 'Одужуй!' },
  room: { ms: 12000 },
  homecoming: { ms: 10000, note: 'З поверненням!' },
  guest: { ms: 10000, note: 'Привіт!' },
};

const SEASONS = ['snowman', 'spring', 'beach', 'leaves']; // winter first
const seasonOf = (date) => SEASONS[Math.floor(((date.getMonth() + 1) % 12) / 3)];

const NEW_FAMILY = Object.freeze({
  seen: '', // the last day somebody was at the computer, 'YYYY-MM-DD'
  days: 0, // how many such days there have been: the room fills up with them
  ill: '', // the day it is, or will next be, ill
  friday: '', // the day the friends last came
  trip: false, // back from several days away, not shown yet
});

const two = (n) => String(n).padStart(2, '0');
const dayOf = (date) => `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;
const isDay = (value) => typeof value === 'string' && /^\d{4}-\d\d-\d\d$/.test(value);

function checkFamily(value) {
  const day = (name) => (isDay(value?.[name]) ? value[name] : '');
  return {
    seen: day('seen'),
    days: Number.isInteger(value?.days) && value.days > 0 ? Math.min(value.days, 100000) : 0,
    ill: day('ill'),
    friday: day('friday'),
    trip: value?.trip === true,
  };
}

// One thing from the first day, one more every third day of use.
const roomThings = (days) => 1 + Math.floor(Math.max(0, days - 1) / 3);

function createFamily({ state = NEW_FAMILY, rng = Math.random } = {}) {
  let kept = state;
  let claude = 'idle';
  let here = () => true; // is somebody at the computer, as last told
  let workSince = null;
  let looked = -Infinity;
  let last = -Infinity; // any occasional scene
  let next = null; // when the next one picked by chance is due
  let pick = null; // which one it is
  let previous = null;
  const shownAt = new Map();

  const between = ([low, high]) => low + rng() * (high - low);
  const ago = (name, now) => now - (shownAt.get(name) ?? -Infinity);
  const change = (fields) => { kept = { ...kept, ...fields }; };

  // present: () => is somebody at the computer; always true where that cannot be told. Asked until
  // today has been counted, and before a scene that happens only once.
  function see({ now, claude: state, present }) {
    if (now - looked >= LOST || now < looked) workSince = null;
    looked = now;
    claude = state;
    here = present;
    if (claude === 'work') workSince ??= now;
    else if (claude === 'idle') workSince = null;
    // The clock was set back: do not wait for the old time.
    if (next === null || next - now > GAP[1]) next = now + between(GAP);
    if (last > now) last = now;
    for (const [name, at] of shownAt) if (at > now) shownAt.set(name, now);

    const date = new Date(now);
    const today = dayOf(date);
    if (today === kept.seen || !present()) return;
    // Both are read as midnight UTC, so the difference is whole days.
    const away = kept.seen ? (Date.parse(today) - Date.parse(kept.seen)) / DAY : 0;
    let { ill } = kept;
    if (!ill || ill < today) {
      ill = dayOf(new Date(date.getFullYear(), date.getMonth(), date.getDate() + Math.round(between(ILL_EVERY))));
    }
    change({ seen: today, days: kept.days + 1, trip: kept.trip || away > AWAY_DAYS, ill });
  }

  function chosen(date) {
    const pool = ['momcall', 'pester', 'guest', seasonOf(date), 'room'].filter((name) => name !== previous);
    return pool[Math.floor(rng() * pool.length)];
  }

  function wanted(now) {
    if (now - last < APART) return null;
    if (claude === 'work') {
      const worked = now - workSince;
      if (worked >= PIES_AFTER && ago('pies', now) >= WORK_AGAIN) return 'pies';
      return worked >= PUPPY_AFTER && ago('slippers', now) >= WORK_AGAIN ? 'slippers' : null;
    }
    if (claude !== 'idle') return null;
    if (kept.trip && here()) return 'homecoming';
    const date = new Date(now);
    const hour = date.getHours();
    if (hour < DAYTIME[0] || hour >= DAYTIME[1]) return null;
    const today = dayOf(date);
    // Ill: nothing else but that and the family coming to see it.
    if (kept.ill === today) {
      // The family comes once they have heard: after it was seen ill on this very day.
      const heard = shownAt.has('ill') && dayOf(new Date(shownAt.get('ill'))) === today;
      if (heard && ago('relatives', now) >= VISIT_AGAIN) return 'relatives';
      return ago('ill', now) >= ILL_AGAIN ? 'ill' : null;
    }
    if (date.getDay() === 5 && hour >= 18 && kept.friday !== today && ago('friends', now) >= RETRY && here()) return 'friends';
    if (now < next) return null;
    // A season may have changed while it waited.
    if (!pick || (SEASONS.includes(pick) && pick !== seasonOf(date))) pick = chosen(date);
    return pick;
  }

  // The scene that is due, as { name, ms, note, atWork }, or null. It stays due until shown.
  function due(now) {
    const name = wanted(now);
    return name && { name, ...SCENES[name] };
  }

  // Also told of the reactions, so that the two are kept apart.
  function shown(name, now) {
    last = now;
    shownAt.set(name, now);
    if (name === pick) {
      previous = pick;
      pick = null;
      next = now + between(GAP);
    }
  }

  // Shown to the end, nothing cut it short. now: the time.
  function done(name, now) {
    if (name === 'homecoming') change({ trip: false });
    if (name === 'friends') change({ friday: dayOf(new Date(now)) });
  }

  return { see, due, shown, done, state: () => kept };
}

module.exports = { SCENES, NEW_FAMILY, checkFamily, dayOf, isDay, roomThings, createFamily };
