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
const RETRY = 30 * MINUTE; // after a summary or a new level that was cut short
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
// What it may wear, where and from which level. One thing per slot, all slots at once.
const SLOTS = ['head', 'eyes', 'neck'];
const ITEMS = [
  { id: 'bow', title: 'Бантик', slot: 'head', level: 2 },
  { id: 'cap', title: 'Кепка', slot: 'head', level: 3 },
  { id: 'glasses', title: 'Окуляри', slot: 'eyes', level: 4 },
  { id: 'flower', title: 'Квітка', slot: 'head', level: 5 },
  { id: 'phones', title: 'Навушники', slot: 'head', level: 6 },
  { id: 'crown', title: 'Корона', slot: 'head', level: 7 },
  { id: 'scarf', title: 'Шарфик', slot: 'neck', level: 2 },
  { id: 'bowtie', title: 'Метелик на шию', slot: 'neck', level: 4 },
  { id: 'shades', title: 'Темні окуляри', slot: 'eyes', level: 6 },
];
const NO_OUTFIT = Object.freeze({ head: '', eyes: '', neck: '' });
const levelOf = (xp) => LEVELS.filter((needed) => xp >= needed).length;
const itemOpen = (id, xp) => ITEMS.some((item) => item.id === id && item.level <= levelOf(xp));
// May this go into the slot? '': nothing, which always may.
const fits = (slot, id, xp) => SLOTS.includes(slot) && (id === '' || (itemOpen(id, xp) && ITEMS.some((item) => item.id === id && item.slot === slot)));

// { head, eyes, neck } as kept in the settings. wear: the one thing of an earlier version, which
// goes to its slot when there is no outfit yet.
function checkOutfit(value, xp, wear) {
  const old = ITEMS.find((item) => item.id === wear);
  const from = typeof value === 'object' && value !== null ? value : old ? { [old.slot]: old.id } : {};
  return Object.fromEntries(SLOTS.map((slot) => [slot, fits(slot, from[slot], xp) ? from[slot] : '']));
}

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
  projects: Object.freeze({}), // today's finished tasks per project
});

const PROJECTS_MOST = 30; // counted in one day
const PROJECTS_SHOWN = 2; // on the sign; the rest are only counted
const PROJECT_LABEL = 10;

// { project: tasks } of today; bad entries are left out.
function checkCounts(value) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value)
    .filter(([name, n]) => name.length <= 200 && Number.isInteger(n) && n > 0).slice(0, PROJECTS_MOST));
}

// «app 3, site 2 +1»: the busiest first, short enough for the sign over the pet.
function projectCounts(projects, nameOf) {
  const list = Object.entries(projects).sort(([, a], [, b]) => b - a);
  const cut = (name) => ([...name].length <= PROJECT_LABEL ? name : `${[...name].slice(0, PROJECT_LABEL - 1).join('').trimEnd()}\u2026`);
  const shown = list.slice(0, PROJECTS_SHOWN).map(([id, n]) => `${cut(nameOf(id))} ${n}`).join(', ');
  return list.length > PROJECTS_SHOWN ? `${shown} +${list.length - PROJECTS_SHOWN}` : shown;
}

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
    projects: checkCounts(value?.projects),
  };
}

const plural = (n, one, few, many) => {
  const last = n % 10;
  const teen = n % 100 >= 11 && n % 100 <= 14;
  return !teen && last === 1 ? one : !teen && last >= 2 && last <= 4 ? few : many;
};

function summaryNote({ tasks, passed, failed, projects = {} }, nameOf = (id) => id) {
  const counted = projectCounts(projects, nameOf);
  const done = `За день: ${tasks} ${plural(tasks, 'задача', 'задачі', 'задач')}${counted && ` · ${counted}`}`;
  return passed + failed > 0 ? `${done} · тести ${passed}✓ ${failed}✗` : done;
}

function createMemory({ state = NEW_MEMORY } = {}) {
  let kept = state;
  const turns = new Map(); // session id -> when its turn began; only in memory
  const folders = new Map(); // session id -> its project, as its events name it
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
    if (kept.day !== day) change({ day, tasks: 0, passed: 0, failed: 0, projects: {} });
    return kept;
  }

  // An event of a Claude session, as the hook sent it.
  function event({ hook_event_name: name, session_id: id, agent_id: agent, tests, limit, session_folder: folder, session_folder_source: source }, now) {
    if (!name || !id) return;
    // As states.js: the claude.ai project's name wins over the folder of the first events.
    if (folder && (source === 'project' || !folders.has(id))) folders.set(id, folder);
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
      const project = folders.get(id);
      const count = kept.projects ?? {};
      if (project) change({ projects: { ...count, [project]: (Object.hasOwn(count, project) ? count[project] : 0) + 1 } });
      feel(3, now);
    }
    if (['Stop', 'StopFailure', 'Interrupt', 'SessionEnd'].includes(name)) turns.delete(id);
    if (name === 'SessionEnd') folders.delete(id);
  }

  // The computer slept: that was neither part of a turn nor made a test result old.
  function slept(ms) {
    for (const [id, at] of turns) turns.set(id, at + ms);
    if (news) news = { ...news, at: news.at + ms };
  }

  // The clock was set back: the remembered times go back with it.
  function shift(by) {
    slept(by);
    if (limited !== null) limited += by;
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
    if (levelOf(kept.xp) > kept.level && ago('levelup', now) >= RETRY) return 'levelup';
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
  function due(now, { present, sky = null, working = false, nameOf }) {
    here = present;
    // The clock was set back: do not wait for the old time.
    if (last > now) last = now;
    for (const times of [shownAt, cared]) for (const [name, at] of times) if (at > now) times.set(name, now);
    const name = wanted(now, sky, working);
    if (!name) return null;
    const note = name === 'summary' ? summaryNote(kept, nameOf) : name === 'levelup' ? `Рівень ${levelOf(kept.xp)}!` : SCENES[name].note;
    return { name, ...SCENES[name], note, news: ['testpass', 'testfail', 'nobattery', 'levelup'].includes(name) };
  }

  // Told of every occasional scene, so that they are kept apart.
  function shown(name, now) {
    last = now;
    shownAt.set(name, now);
    if (name === news?.name) news = null;
    if (name === 'nobattery') limited = null;
  }

  // Shown to the end, nothing cut it short.
  function done(name, now) {
    if (name === 'summary') change({ summed: dayOf(new Date(now)) });
    if (name === 'levelup') change({ level: levelOf(kept.xp) });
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

  return { event, slept, shift, care, due, shown, done, summary, state: () => kept };
}

module.exports = { SCENES, ITEMS, SLOTS, LEVELS, NO_OUTFIT, NEW_MEMORY, checkMemory, checkOutfit, createMemory, fits, itemOpen, levelOf, summaryNote };
