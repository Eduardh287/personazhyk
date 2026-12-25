// What the pet remembers: experience and levels, mood, what got done today and the news worth a
// scene (tests, the rate limit, the weather). Pure: time and chance come in from outside. What must
// outlive a restart is in state, small counters only.
const { dayOf, isDay } = require('./family');

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

const TASK = 10 * 1000; // a shorter turn is a question answered, not a task
const APART = 10 * MINUTE; // after any occasional scene, a reaction too
const TEST_NEWS = 3 * MINUTE; // older than this, a test result is not news
const TEST_AGAIN = 5 * MINUTE; // the same result's scene
const LIMIT_NEWS = 30 * MINUTE;
const MOOD_AGAIN = 90 * MINUTE;
const WEATHER_AGAIN = 2 * HOUR;
const RETRY = 30 * MINUTE; // after a summary that was cut short
const SUMMARY_HOURS = [20, 23];

// Mood: 0..100. It drifts back to ORDINARY, half of the way every HALF.
const ORDINARY = 40;
const HALF = 8 * HOUR;
const GLAD = 70;
const SAD = 25;
// What the user does with it counts once in a while, not every time.
const CARE = { stroke: 3, feed: 8, play: 8 };
const CARE_AGAIN = 5 * MINUTE;

// The tasks it takes to reach level 1, 2, 3 and so on.
const LEVELS = [0, 5, 15, 30, 50, 75, 105];
// What it may wear, and from which level.
const ITEMS = [
  { id: 'bow', title: 'Бантик', level: 2 },
  { id: 'cap', title: 'Кепка', level: 3 },
  { id: 'glasses', title: 'Окуляри', level: 4 },
  { id: 'flower', title: 'Квітка', level: 5 },
  { id: 'phones', title: 'Навушники', level: 6 },
  { id: 'crown', title: 'Корона', level: 7 },
];
const levelOf = (xp) => LEVELS.filter((needed) => xp >= needed).length;
const itemOpen = (id, xp) => ITEMS.some((item) => item.id === id && item.level <= levelOf(xp));

// scene of pet.js, how long, words over the pet. wakes: worth showing to a pet that sleeps. atWork
// 'also': at its laptop while Claude works as well as when it is free.
const SCENES = {
  testpass: { ms: 7000, note: 'Тести пройшли!', atWork: 'also', wakes: true },
  testfail: { ms: 7000, note: 'Тести впали…', atWork: 'also', wakes: true },
  nobattery: { ms: 15000, note: 'Ліміт вичерпано', wakes: true },
  levelup: { ms: 8000, wakes: true },
  summary: { ms: 15000 },
  rainy: { ms: 12000 },
  sunny: { ms: 12000 },
  frosty: { ms: 12000 },
  joyful: { ms: 8000 },
  gloomy: { ms: 8000 },
};

const NEW_MEMORY = Object.freeze({
  xp: 0, // finished tasks, ever
  level: 1, // the last level that was celebrated
  mood: ORDINARY,
  moodAt: 0,
  day: '', // the day the next three count, 'YYYY-MM-DD'
  tasks: 0,
  passed: 0,
  failed: 0,
  summed: '', // the last day that was summed up
});

function checkMemory(value) {
  const count = (name, least = 0) => (Number.isInteger(value?.[name]) && value[name] > least ? Math.min(value[name], 1000000) : least);
  const day = (name) => (isDay(value?.[name]) ? value[name] : '');
  return {
    xp: count('xp'),
    level: Math.min(count('level', 1), LEVELS.length),
    mood: Number.isFinite(value?.mood) ? Math.max(0, Math.min(100, value.mood)) : ORDINARY,
    moodAt: Number.isFinite(value?.moodAt) ? value.moodAt : 0,
    day: day('day'),
    tasks: count('tasks'),
    passed: count('passed'),
    failed: count('failed'),
    summed: day('summed'),
  };
}

const plural = (n, one, few, many) => {
  const last = n % 10;
  const teen = n % 100 >= 11 && n % 100 <= 14;
  return !teen && last === 1 ? one : !teen && last >= 2 && last <= 4 ? few : many;
};

function summaryNote({ tasks, passed, failed }) {
  const done = `За день: ${tasks} ${plural(tasks, 'задача', 'задачі', 'задач')}`;
  return passed + failed > 0 ? `${done} · тести ${passed}✓ ${failed}✗` : done;
}

function createMemory({ state = NEW_MEMORY } = {}) {
  let kept = state;
  const turns = new Map(); // session id -> when its turn began; only in memory
  let news = null; // { name: 'testpass' | 'testfail', at }
  let limited = null; // when the rate limit stopped a turn
  let here = () => true;
  let last = -Infinity; // any occasional scene
  const shownAt = new Map();
  const cared = new Map();

  const change = (fields) => { kept = { ...kept, ...fields }; };
  const ago = (name, now) => now - (shownAt.get(name) ?? -Infinity);

  const moodNow = (now) => ORDINARY + (kept.mood - ORDINARY) * 0.5 ** (Math.max(0, now - kept.moodAt) / HALF);
  const feel = (by, now) => change({ mood: Math.max(0, Math.min(100, Math.round(moodNow(now) + by))), moodAt: now });

  // The counts of today, started anew on a new day.
  function today(now) {
    const day = dayOf(new Date(now));
    if (kept.day !== day) change({ day, tasks: 0, passed: 0, failed: 0 });
    return kept;
  }

  // An event of a Claude session, as the hook sent it.
  function event({ hook_event_name: name, session_id: id, agent_id: agent, tests, limit }, now) {
    if (!name || !id) return;
    if (tests === 'passed' || tests === 'failed') {
      today(now);
      change({ [tests]: kept[tests] + 1 });
      feel(tests === 'passed' ? 4 : -6, now);
      news = { name: tests === 'passed' ? 'testpass' : 'testfail', at: now };
    }
    if (name === 'PostToolUse' || name === 'Stop') limited = null; // Claude answers again
    if (limit === 'rate_limit') limited = now;
    if (agent) return;
    if (name === 'UserPromptSubmit') turns.set(id, now);
    else if (name === 'Stop' && turns.has(id) && now - turns.get(id) >= TASK) {
      today(now);
      change({ xp: kept.xp + 1, tasks: kept.tasks + 1 });
      feel(3, now);
    }
    if (['Stop', 'StopFailure', 'Interrupt', 'SessionEnd'].includes(name)) turns.delete(id);
  }

  // The user stroked, fed or played with it.
  function care(what, now) {
    if (now - (cared.get(what) ?? -Infinity) < CARE_AGAIN) return;
    cared.set(what, now);
    feel(CARE[what], now);
  }

  // present: () => is somebody at the computer. sky: 'rainy', 'sunny', 'frosty' or null. working: the
  // pet's session is at work.
  function wanted(now, sky, working) {
    // While Claude works only the test results can be shown: nothing else is offered, so that it
    // does not stand in the way of the scenes that can.
    const fresh = news && now - news.at < TEST_NEWS && ago(news.name, now) >= TEST_AGAIN ? news.name : null;
    if (working) return fresh;
    if (limited !== null && now - limited < LIMIT_NEWS) return 'nobattery';
    if (fresh) return fresh;
    if (levelOf(kept.xp) > kept.level) return 'levelup';
    if (now - last < APART) return null;
    const date = new Date(now);
    const hour = date.getHours();
    const day = dayOf(date);
    if (hour >= SUMMARY_HOURS[0] && hour < SUMMARY_HOURS[1] && kept.summed !== day && kept.day === day
      && kept.tasks + kept.passed + kept.failed > 0 && ago('summary', now) >= RETRY && here()) return 'summary';
    if (sky && ago(sky, now) >= WEATHER_AGAIN) return sky;
    const mood = moodNow(now);
    const feeling = mood >= GLAD ? 'joyful' : mood <= SAD ? 'gloomy' : null;
    return feeling && ago(feeling, now) >= MOOD_AGAIN ? feeling : null;
  }

  // The scene that is due, as { name, ms, note, atWork, wakes, news }, or null. It stays due until
  // shown. news: something that has just happened, which goes before the other occasional scenes.
  function due(now, { present, sky = null, working = false }) {
    here = present;
    // The clock was set back: do not wait for the old time.
    if (last > now) last = now;
    for (const times of [shownAt, cared]) for (const [name, at] of times) if (at > now) times.set(name, now);
    const name = wanted(now, sky, working);
    if (!name) return null;
    const note = name === 'summary' ? summaryNote(kept) : name === 'levelup' ? `Рівень ${levelOf(kept.xp)}!` : SCENES[name].note;
    return { name, ...SCENES[name], note, news: ['testpass', 'testfail', 'nobattery', 'levelup'].includes(name) };
  }

  // Told of every occasional scene, so that they are kept apart.
  function shown(name, now) {
    last = now;
    shownAt.set(name, now);
    if (name === news?.name) news = null;
    if (name === 'nobattery') limited = null;
    if (name === 'levelup') change({ level: levelOf(kept.xp) });
  }

  // Shown to the end, nothing cut it short.
  function done(name, now) {
    if (name === 'summary') change({ summed: dayOf(new Date(now)) });
  }

  // For the settings window.
  function summary(now) {
    const { tasks, passed, failed } = today(now);
    const level = levelOf(kept.xp);
    const mood = moodNow(now);
    return {
      level, xp: kept.xp, next: LEVELS[level] ?? null, tasks, passed, failed,
      mood: mood >= GLAD ? 'glad' : mood <= SAD ? 'sad' : 'ordinary',
      items: ITEMS.map((item) => ({ ...item, open: item.level <= level })),
    };
  }

  return { event, care, due, shown, done, summary, state: () => kept };
}

module.exports = { SCENES, ITEMS, LEVELS, NEW_MEMORY, checkMemory, createMemory, itemOpen, levelOf, summaryNote };
