// The settings page. All text from outside (names, commit subjects, paths) goes in as textContent.
const { GRIDS, petRects } = window.Pet;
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
    const frame = { color: state.settings.color, festive: state.festive, tick, dy: Math.floor(tick / 3) % 2 ? -0.5 : 0, blink: tick % 12 === 11 };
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

function element(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

async function saveHours(schedule) {
  await call(host.schedule(schedule));
}

function renderHours(schedule) {
  const next = JSON.stringify(schedule);
  if (next === shownHours || $('hours').contains(document.activeElement) && document.activeElement.type === 'time') return;
  shownHours = next;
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
      element('button', { textContent: '×', title: 'Прибрати проміжок', onclick: () => edit((list) => list.splice(i, 1)) })));
    const add = element('button', {
      textContent: '+', title: 'Додати проміжок', disabled: schedule[name].length >= 4,
      onclick: () => edit((list) => list.push(['12:00', '13:00'])),
    });
    return element('div', { className: 'hours' }, element('b', { textContent: title }), ...ranges, add);
  }));
}

function render(next) {
  state = next;
  const { settings, hooks } = state;
  $('status').textContent = `${PET[state.pet]} ${CLAUDE[state.claude]}`;
  $('toggle').textContent = state.pet === 'stopped' ? 'Показати жучка' : 'Зупинити жучка';
  $('preview-name').textContent = settings.name;
  $('preview-name').hidden = !settings.name;
  for (const button of all('#colors button')) button.ariaPressed = String(button.dataset.color === settings.color);
  for (const button of all('#browser button')) button.ariaPressed = String(button.dataset.browser === settings.browserMedia);
  if (document.activeElement !== $('name')) $('name').value = settings.name;
  for (const box of all('input[data-key]')) box.checked = settings[box.dataset.key];
  $('faceit-hint').textContent = `Поки запущено ${state.faceitProcesses.join(', ')}, жучок схований і не стежить за вікнами та курсором. Якщо FACEIT лишається в треї після закриття, вийдіть із нього повністю.`;
  renderHours(state.schedule);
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

for (const button of all('nav button')) {
  button.addEventListener('click', () => {
    for (const other of all('nav button')) other.classList.toggle('on', other === button);
    for (const section of all('section')) section.hidden = section.id !== button.dataset.tab;
    say('');
  });
}

$('toggle').addEventListener('click', () => call(host.action(state.pet === 'stopped' ? 'show' : 'stop')));
for (const id of ['shortcut', 'quit', 'connect', 'disconnect', 'restart']) {
  $(id).addEventListener('click', () => call(host.action(id)));
}
for (const button of all('#colors button')) button.addEventListener('click', () => call(host.set('color', button.dataset.color)));
for (const button of all('#browser button')) button.addEventListener('click', () => call(host.set('browserMedia', button.dataset.browser)));
$('name').addEventListener('change', async () => {
  await call(host.set('name', $('name').value));
  $('name').blur(); // show the cleaned name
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
