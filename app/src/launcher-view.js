// The settings page. All text from outside (names, commit subjects, paths) goes in as textContent.
const { GRIDS, PALETTES, petRects } = window.Pet;
const { SYMBOLS, symbolCells } = window.Symbols;
const { GROUPS, PREVIEW_MS } = window.Previews;
const host = window.launcher;
const $ = (id) => document.getElementById(id);
const all = (selector) => [...document.querySelectorAll(selector)];

let state = null;
let tick = 0;

function drawPets() {
  if (!state) return;
  const scale = 6;
  const grid = GRIDS.stand;
  for (const canvas of all('canvas.pet')) {
    canvas.width = grid.w * scale;
    canvas.height = grid.h * scale;
    const ctx = canvas.getContext('2d');
    const frame = { color: state.settings.color, outfit: state.settings.outfit, costume: state.costume, festive: state.festive, tick, dy: Math.floor(tick / 3) % 2 ? -0.5 : 0, blink: tick % 12 === 11 };
    for (const [x, y, w, h, color] of petRects(frame)) {
      ctx.fillStyle = color;
      ctx.fillRect((x - grid.x) * scale, (y - grid.y) * scale, w * scale, h * scale);
    }
  }
}
setInterval(() => {
  tick += 1;
  drawPets();
}, 300);

function say(text, error = false) {
  $('message').textContent = text;
  $('message').className = error ? 'error' : '';
}

// Runs a request and shows what came of it. Returns the value, or undefined on failure.
async function call(promise) {
  const answer = await promise;
  if (!answer.ok) return say(answer.error, true);
  if (typeof answer.value === 'string') say(answer.value);
  return answer.value;
}

const PET = {
  shown: 'Жучок на робочому столі.',
  stopped: 'Жучка зупинено: він схований і нічого не відстежує.',
  faceit: 'Пауза: запущено FACEIT. Жучок схований і нічого не відстежує.',
  fullscreen: 'Жучок сховався: зараз щось на весь екран.',
  dnd: '«Не турбувати»: жучок схований і мовчить, лише «?», коли Claude чекає.',
};
const CLAUDE = { ask: 'Claude чекає на вас.', work: 'Claude працює.', idle: 'Claude вільний.' };
const HOOKS = {
  yes: 'Підключено.',
  partial: 'Підключено неповністю або зі старим шляхом. Натисніть «Підключити», щоб оновити.',
  no: 'Не підключено.',
  error: 'Не вдалося прочитати файл налаштувань Claude Code: перевірте, чи це правильний JSON.',
};

// In the order of the day.
const HOURS = {
  sleep: 'Сон', exercise: 'Зарядка', teeth: 'Зуби й умивання', breakfast: 'Сніданок', lunch: 'Обід',
  walk: 'Прогулянка', cooking: 'Готування', dinner: 'Вечеря', telescope: 'Телескоп',
};
let shownHours = '';

// The colours a project can have, as pet.js names them.
const PROJECT_COLORS = {
  '': 'Авто', teal: 'Бірюзовий', orange: 'Помаранчевий', green: 'Зелений', pink: 'Рожевий',
  blue: 'Синій', yellow: 'Жовтий', red: 'Червоний', purple: 'Фіолетовий',
};
const projectRows = new Map(); // id -> its row

async function editProject(change) {
  await call(host.set('project', change));
  const fresh = await call(host.get());
  if (fresh) render(fresh);
}

function projectRow(id) {
  const row = { dot: element('i') };
  row.name = element('input', {
    type: 'text', maxLength: 30, placeholder: 'своя назва', ariaLabel: `${id}: своя назва`,
    onchange: async () => {
      await editProject({ id, name: row.name.value });
      row.name.value = row.name.defaultValue; // the cleaned name, also after Enter
    },
  });
  row.color = element('select', { ariaLabel: `${id}: колір`, onchange: () => editProject({ id, color: row.color.value }) },
    ...Object.entries(PROJECT_COLORS).map(([value, title]) => element('option', { value, textContent: title })));
  row.symbols = Object.entries(SYMBOLS).map(([symbol, { title }]) => {
    const canvas = element('canvas', { width: 14, height: 14, ariaHidden: 'true' });
    const button = element('button', {
      title, ariaLabel: `${id}: позначка «${title}»`, onclick: () => editProject({ id, symbol }),
    }, canvas);
    return { symbol, canvas, button };
  });
  const remove = element('button', {
    className: 'remove', textContent: 'Видалити', ariaLabel: `${id}: видалити`,
    onclick: () => { say(''); call(host.removeProject(id)); },
  });
  row.node = element('div', { className: 'project' }, row.dot, element('b', { textContent: id, title: id }), row.name, row.color,
    element('div', { className: 'symbols' }, ...row.symbols.map((s) => s.button), remove));
  return row;
}

// Rows are changed in place: rebuilding one would take the focus and the click from the owner.
function renderProjects(projects) {
  for (const [id, row] of projectRows) {
    if (projects.some((p) => p.id === id)) continue;
    row.node.remove();
    projectRows.delete(id);
  }
  $('no-projects').hidden = projects.length > 0;
  for (const { id, name, color, picked, symbol: chosen } of projects) {
    let row = projectRows.get(id);
    if (!row) {
      row = projectRow(id);
      projectRows.set(id, row);
      $('projects').append(row.node); // new projects are last in the list too
    }
    row.dot.className = `dot ${picked ? color : 'auto'}`;
    row.color.value = picked ? color : '';
    row.name.defaultValue = name; // what is stored
    if (document.activeElement !== row.name) row.name.value = name;
    for (const { symbol, canvas, button } of row.symbols) {
      button.ariaPressed = String(symbol === chosen);
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = PALETTES[picked ? color : 'purple'].body;
      for (const [x, y] of symbolCells(symbol)) ctx.fillRect(x * 2, y * 2, 2, 2);
    }
  }
}

$('project-add').addEventListener('click', () => {
  const open = $('project-form').hidden;
  $('project-form').hidden = !open;
  $('project-add').ariaExpanded = String(open);
});

async function addByName() {
  say('');
  const answer = await host.set('addProject', $('project-new').value);
  if (!answer.ok) return say(answer.error, true);
  $('project-new').value = '';
  say(answer.value);
}
$('project-save').addEventListener('click', addByName);
$('project-new').addEventListener('keydown', (e) => e.key === 'Enter' && addByName());

const SLOT_TITLES = { head: 'Голова', eyes: 'Очі', neck: 'Шия' };
const MOODS = { glad: 'радісний', ordinary: 'звичайний', sad: 'сумний' };
// A film costume takes the place of the things: say why they are not to be seen.
function renderCostume(until) {
  $('costume-note').hidden = !until;
  if (!until) return;
  const day = new Date(`${until}T00:00`).toLocaleDateString('uk-UA', { day: 'numeric', month: 'long' });
  $('costume-note').textContent = `Зараз жучок у костюмі під прем'єру фільму (до ${day} включно), тому вибраних речей під ним не видно. `
    + 'Вимкнути костюм: «Поведінка» → «Тематичні образи: ігри та кіно».';
}

const itemButtons = new Map(); // 'slot/id' -> its button

function renderMemory({ level, xp, next, tasks, passed, failed, mood, items }) {
  $('level').textContent = `Рівень ${level}. Задач виконано: ${xp}${next === null ? '' : `, до наступного рівня ще ${next - xp}`}.`;
  $('mood').textContent = `Настрій: ${MOODS[mood]}. Сьогодні задач: ${tasks}, тести пройшли ${passed}, впали ${failed}.`;
  const { outfit = {} } = state.settings;
  const slots = Object.entries(SLOT_TITLES).map(([slot, title]) =>
    [slot, title, [{ id: '', title: 'Нічого', open: true }, ...items.filter((item) => item.slot === slot)]]);
  // Built once, then changed in place: rebuilding would take the focus from the owner.
  if (slots.some(([slot, , list]) => list.some((item) => !itemButtons.has(`${slot}/${item.id}`)))) {
    $('items').replaceChildren(...slots.flatMap(([slot, title, list]) => [
      element('h3', { textContent: title }),
      element('div', { className: 'buttons' }, ...list.map((item) => {
        const button = element('button', {
          onclick: async () => {
            await call(host.set('wear', { slot, id: item.id }));
            const fresh = await call(host.get());
            if (fresh) render(fresh);
          },
        });
        itemButtons.set(`${slot}/${item.id}`, button);
        return button;
      })),
    ]));
  }
  for (const [slot, , list] of slots) {
    for (const item of list) {
      const button = itemButtons.get(`${slot}/${item.id}`);
      button.textContent = item.open ? item.title : `${item.title} (з рівня ${item.level})`;
      button.disabled = !item.open;
      button.ariaPressed = String(item.id === (outfit[slot] ?? ''));
    }
  }
}

function cloudText({ listening, heard, problem } = {}) {
  if (!state.settings.cloud) return '';
  if (problem) return `ntfy.sh не відповідає: ${problem}`;
  if (!listening) return 'Жучок зупинений, тому не слухає.';
  return heard ? `Останній сигнал о ${new Date(heard).toLocaleTimeString('uk-UA', { hour: '2-digit', minute: '2-digit' })}.` : 'Слухаю, сигналів ще не було.';
}

function weatherText({ problem, place, temperature }) {
  const { weather, city } = state.settings;
  if (!weather) return '';
  if (!city) return 'Впишіть місто.';
  if (state.pet === 'stopped' || state.pet === 'faceit') return 'На паузі: поки жучок зупинений, погода не запитується.';
  if (problem === 'notfound') return 'Такого міста служба не знайшла.';
  if (problem === 'offline') return 'Немає відповіді від служби: спробую пізніше.';
  return temperature === null ? 'Чекаю на відповідь…' : `${place}: ${temperature} °C.`;
}

function element(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

// One button with a small still picture for every animation.
const tiles = GROUPS.flatMap(([title, list]) => {
  const grid = element('div', { className: 'tiles' });
  $('animations').append(element('h2', { textContent: title }), grid);
  return list.map(([scene, name, pose]) => {
    const canvas = element('canvas', { ariaHidden: 'true' });
    const button = element('button', { className: 'tile', onclick: () => { say(''); call(host.preview(scene)); } },
      canvas, element('span', { textContent: name }));
    grid.append(button);
    return { scene, pose, canvas, button };
  });
});
let paintedTiles = '';

function renderAnimations() {
  const { color } = state.settings;
  const look = `${color} ${state.festive}`;
  if (look !== paintedTiles) {
    paintedTiles = look;
    for (const { scene, pose, canvas } of tiles) {
      const grid = GRIDS[scene];
      const scale = Math.max(2, Math.floor(Math.min(96 / grid.w, 72 / grid.h)));
      canvas.width = grid.w * scale;
      canvas.height = grid.h * scale;
      const ctx = canvas.getContext('2d');
      for (const [x, y, w, h, fill] of petRects({ scene, color, festive: state.festive, ...pose })) {
        ctx.fillStyle = fill;
        ctx.fillRect((x - grid.x) * scale, (y - grid.y) * scale, w * scale, h * scale);
      }
    }
  }
  const hidden = state.pet !== 'shown';
  for (const { scene, button } of tiles) {
    button.disabled = hidden || state.asking;
    button.ariaPressed = String(scene === state.preview);
  }
  $('anim-stop').disabled = !state.preview;
  $('feed').disabled = hidden || state.asking || state.playing;
  $('play').textContent = state.playing ? 'Зупинити гру' : 'Гра «Спіймай»';
  $('play').disabled = !state.playing && (hidden || state.asking || state.settings.calm);
  $('anim-hint').textContent = hidden ? 'Жучок зараз схований, тому показати анімацію не може.'
    : state.asking ? 'Claude чекає на вас: анімацію можна буде показати після відповіді.'
    : `Натисніть на сценку: жучок покаже її ${PREVIEW_MS / 1000} секунд і повернеться до своїх справ. Запитання Claude в сесії цього жучка перериває показ.`;
}

async function saveHours(schedule) {
  await call(host.schedule(schedule));
}

function renderHours(schedule) {
  const next = JSON.stringify(schedule);
  if (next === shownHours || $('hours').contains(document.activeElement) && document.activeElement.type === 'time') return;
  shownHours = next;
  // The rows are built anew: the focus goes back to the same control.
  const focused = $('hours').contains(document.activeElement) ? document.activeElement.dataset.at : null;
  $('hours').replaceChildren(...Object.entries(HOURS).map(([name, title]) => {
    const edit = (change) => {
      const copy = structuredClone(state.schedule);
      change(copy[name]);
      saveHours(copy);
    };
    const ranges = schedule[name].map((range, i) => element('span', { className: 'range' },
      ...[0, 1].map((end) => element('input', {
        type: 'time',
        value: range[end].padStart(5, '0'),
        ariaLabel: `${title}: ${end ? 'до' : 'з'}`,
        onchange: (e) => e.target.value && edit((list) => { list[i][end] = e.target.value; }),
      })),
      at(`${name}/x${i}`, element('button', { textContent: '×', title: 'Прибрати проміжок', onclick: () => edit((list) => list.splice(i, 1)) }))));
    const add = element('button', {
      textContent: '+', title: 'Додати проміжок', disabled: schedule[name].length >= 4,
      onclick: () => edit((list) => list.push(['12:00', '13:00'])),
    });
    at(`${name}/+`, add);
    return element('div', { className: 'hours' }, element('b', { textContent: title }), ...ranges, add);
  }));
  if (!focused) return;
  const [name, what] = focused.split('/');
  const count = schedule[name].length;
  const places = new Map([...$('hours').querySelectorAll('button')].map((button) => [button.dataset.at, button]));
  // Gone or switched off: the nearest «×», then the row's «+».
  const same = places.get(focused);
  const cross = places.get(`${name}/x${Math.min(count - 1, what === '+' ? count - 1 : Number(what.slice(1)))}`);
  (same && !same.disabled ? same : cross ?? places.get(`${name}/+`))?.focus();
}

// Remembers which control of the schedule this is.
function at(where, node) {
  node.dataset.at = where;
  return node;
}

// Built once, then only ticked: rebuilding would take the focus from the owner.
const workBoxes = new Map(); // id -> its checkbox
function renderWork(programs = [], enabled) {
  for (const { id, label, on } of programs) {
    let box = workBoxes.get(id);
    if (!box) {
      box = element('input', { type: 'checkbox', onchange: () => call(host.set('workProgram', { id, on: box.checked })) });
      workBoxes.set(id, box);
      $('work-programs').append(element('label', {}, box, label));
    }
    box.checked = on;
    box.disabled = !enabled;
  }
}

// Wording that names Windows, for other systems.
let adapted = false;
function adapt(platform) {
  if (adapted || !platform || platform === 'win32') return;
  adapted = true;
  const autostart = document.querySelector('input[data-key="autostart"]');
  autostart.parentElement.lastChild.textContent = 'Запускати разом із системою';
  document.querySelector('input[data-key="faceit"]').disabled = true;
}

async function showAbout() {
  if ($('about').hidden) return;
  const info = await host.about();
  if (!info) return;
  $('about-rows').replaceChildren(...info.rows.map(([label, value]) =>
    element('tr', {}, element('td', { textContent: label }), element('td', { textContent: value }))));
  $('about-errors').textContent = info.errors.join('\n') || 'немає';
}
setInterval(showAbout, 3000); // only while its tab is open

$('report').addEventListener('click', async () => {
  say('');
  const made = await call(host.report());
  if (!made) return;
  $('report-text').value = made.text;
  $('report-box').hidden = false;
});
$('copy-report').addEventListener('click', () => call(host.action('copyReport')));

function render(next) {
  state = next;
  adapt(state.platform);
  const { settings, hooks } = state;
  $('status').textContent = `${PET[state.pet]} ${CLAUDE[state.claude]}`;
  $('toggle').textContent = state.pet === 'stopped' ? 'Показати жучка' : 'Зупинити жучка';
  // An alert written again is read out again, also with the same words.
  if ($('warning').textContent !== (state.warning ?? '')) $('warning').textContent = state.warning ?? '';
  $('warning').hidden = !state.warning;
  $('notice').textContent = state.notice?.text ?? '';
  $('notice').hidden = !state.notice?.text;
  $('recover').hidden = !state.notice?.recover;
  $('preview-name').textContent = settings.name;
  $('preview-name').hidden = !settings.name;
  for (const button of all('#colors button')) button.ariaPressed = String(button.dataset.color === settings.color);
  for (const button of all('#dnd button')) button.ariaPressed = String(button.dataset.dnd === state.dnd);
  for (const button of all('#character button')) button.ariaPressed = String(button.dataset.character === settings.character);
  for (const button of all('#browser button')) button.ariaPressed = String(button.dataset.browser === settings.browserMedia);
  if (document.activeElement !== $('name')) $('name').value = settings.name;
  // A date that was refused stays as typed, to be corrected.
  if (document.activeElement !== $('birthday') && !$('birthday').dataset.refused) $('birthday').value = settings.birthday;
  if (document.activeElement !== $('city')) $('city').value = settings.city;
  $('weather-status').textContent = weatherText(state.weather);
  $('cloud-status').textContent = cloudText(state.cloud);
  $('cloudPlugin').disabled = !settings.cloud;
  $('newChannel').disabled = !settings.cloud;
  renderCostume(state.costumeUntil);
  renderMemory(state.memory);
  for (const box of all('input[data-key]')) box.checked = settings[box.dataset.key];
  $('faceit-hint').textContent = state.platform && state.platform !== 'win32' ? 'Клієнт FACEIT є лише для Windows, тому тут ця галочка нічого не робить.'
    : `Поки запущено ${state.faceitProcesses.join(', ')}, жучок схований і не стежить за вікнами та курсором. Якщо FACEIT лишається в треї після закриття, вийдіть із нього повністю.`;
  $('newer').hidden = !state.newVersion;
  $('newer').textContent = state.newVersion === 'archive' ? 'Є нова версія. Ця копія з архіву: зберіть чи завантажте новий архів і замініть теку.'
    : 'Є нова версія. Натисніть «Перевірити оновлення», щоб побачити, що змінилось.';
  renderWork(state.work, settings.compact);
  renderHours(state.schedule);
  renderProjects(settings.projects ?? []); // right after an update the old app sends none
  renderAnimations();
  const { update } = state;
  $('restart').hidden = !update;
  $('restart').textContent = update?.finishOnRestart ? 'Завершити оновлення' : 'Перезапустити';
  $('pending').textContent = !update ? '' : update.finishOnRestart
    ? 'Оновлення не завершене: пакети чи Electron ще не встановлені. Натисніть «Завершити оновлення»: жучок закриється, встановить їх і відкриється знову (це може тривати кілька хвилин).'
    : 'Оновлено. Перезапустіть жучка, щоб зміни запрацювали. Якщо hooks підключені, перевірте вкладку Claude після перезапуску.';
  $('hooks-status').textContent = HOOKS[hooks.state];
  $('hooks-file').textContent = `Файл: ${hooks.file}`;
  $('connect').disabled = hooks.state === 'yes' || hooks.state === 'error';
  $('disconnect').disabled = hooks.state === 'no' || hooks.state === 'error';
  drawPets();
}

function showTab(tab) {
  if (!all('nav button').some((button) => button.dataset.tab === tab)) return;
  // The tabs share one scrolling area: a new one starts at its top.
  if ($(tab).hidden) document.querySelector('main').scrollTop = 0;
  for (const button of all('nav button')) button.classList.toggle('on', button.dataset.tab === tab);
  for (const section of all('section')) section.hidden = section.id !== tab;
  say('');
  if (tab === 'about') showAbout();
}
for (const button of all('nav button')) button.addEventListener('click', () => showTab(button.dataset.tab));
host.onTab(showTab);
showTab(location.hash.slice(1));
$('anim-stop').addEventListener('click', () => call(host.preview(null)));
$('feed').addEventListener('click', () => call(host.action('feed')));
$('play').addEventListener('click', () => call(host.action(state.playing ? 'stopPlay' : 'play')));

$('toggle').addEventListener('click', () => call(host.action(state.pet === 'stopped' ? 'show' : 'stop')));
for (const id of ['addFolder', 'tour', 'shortcut', 'quit', 'recover', 'connect', 'disconnect', 'cloudPlugin', 'newChannel', 'resetSpots', 'restart', 'openMeteo', 'ccBy']) {
  $(id).addEventListener('click', () => call(host.action(id)));
}
for (const button of all('#colors button')) button.addEventListener('click', () => call(host.set('color', button.dataset.color)));
for (const button of all('#dnd button')) button.addEventListener('click', () => call(host.set('dnd', button.dataset.dnd)));
for (const button of all('#character button')) button.addEventListener('click', () => call(host.set('character', button.dataset.character)));
for (const button of all('#browser button')) button.addEventListener('click', () => call(host.set('browserMedia', button.dataset.browser)));
$('name').addEventListener('change', async () => {
  await call(host.set('name', $('name').value));
  $('name').blur(); // show the cleaned name
  call(host.get()).then((fresh) => fresh && render(fresh));
});
$('birthday').addEventListener('change', async () => {
  say('');
  const answer = await host.set('birthday', $('birthday').value);
  $('birthday').dataset.refused = answer.ok ? '' : 'yes';
  if (!answer.ok) return say(answer.error, true);
  $('birthday').blur(); // show what is stored
  call(host.get()).then((fresh) => fresh && render(fresh));
});
$('city').addEventListener('change', async () => {
  say('');
  await call(host.set('city', $('city').value));
  $('city').blur(); // show what is stored
  call(host.get()).then((fresh) => fresh && render(fresh));
});
for (const box of all('input[data-key]')) box.addEventListener('change', () => call(host.set(box.dataset.key, box.checked)));

const item = (text, className = '') => element('li', { textContent: text, className });

$('check').addEventListener('click', async () => {
  $('check').disabled = true;
  $('apply').hidden = true;
  $('update-list').hidden = true;
  $('update-text').textContent = 'Перевіряю...';
  say('');
  const found = await call(host.action('check'));
  $('check').disabled = false;
  if (!found) {
    $('update-text').textContent = '';
    return;
  }
  if (found.upToDate) {
    $('update-text').textContent = found.ahead ? 'Нових комітів немає (у вас є власні, яких немає в origin).'
      : state.update ? 'Нових комітів немає.' : 'У вас найновіша версія.';
    return;
  }
  const notes = [`Нових комітів: ${found.total}${found.total > found.commits.length ? ` (показано ${found.commits.length})` : ''}. Нічого ще не змінено.`];
  if (found.hooks) notes.push('Увага: змінюється app/hook - код, який запускає Claude Code.');
  if (found.packages) notes.push('Увага: змінюються пакети, буде запущено npm install.');
  if (found.electron) notes.push('Нова версія Electron: її буде встановлено під час перезапуску (це кілька хвилин).');
  $('update-text').textContent = notes.join(' ');
  $('commits').replaceChildren(...found.commits.map((c) => item(`${c.id} ${c.subject}`)));
  $('files').replaceChildren(...found.files.map((f) => item(f.name, f.flagged ? 'flagged' : '')));
  $('update-list').hidden = false;
  $('apply').hidden = false;
});

$('apply').addEventListener('click', async () => {
  $('apply').disabled = true;
  $('check').disabled = true;
  $('update-text').textContent = 'Встановлюю...';
  const done = await call(host.action('apply'));
  $('apply').disabled = false;
  $('check').disabled = false;
  $('apply').hidden = true;
  if (!done) {
    $('update-text').textContent = '';
    return;
  }
  $('update-list').hidden = true;
  $('update-text').textContent = ''; // what is left to do comes with the state
});

host.onState(render);
call(host.get()).then((fresh) => fresh && render(fresh));
