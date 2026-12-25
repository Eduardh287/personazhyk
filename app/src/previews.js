// The animations the user can ask to see. Shared by the main process and the settings window.
(function () {
  const PREVIEW_MS = 15 * 1000;

  // [scene of pet.js, title, what the small picture needs to look like the scene: a frame of it]
  const GROUPS = [
    ['Claude', [
      ['work', 'За ноутбуком'], ['ask', 'Питає', { turn: 2 }], ['letter', 'Читає листа'], ['energy', 'Енергетик'],
      ['celebrate', 'Святкує'],
    ]],
    ['Побут', [
      ['sleep', 'Сон'], ['exercise', 'Зарядка'], ['teeth', 'Чистить зуби'], ['breakfast', 'Сніданок'],
      ['lunch', 'Обід'], ['cooking', 'Готування'], ['dinner', 'Вечеря'], ['dishes', 'Миє посуд'],
    ]],
    ['Дозвілля', [
      ['coffee', 'Кава'], ['read', 'Книжка'], ['paint', 'Малює', { tick: 24 }], ['flower', 'Квітка', { growth: 5 }],
      ['plane', 'Літачок', { tick: 4 }], ['fish', 'Риболовля', { tick: 32 }], ['puzzle', 'Пазл', { tick: 30 }],
      ['meditate', 'Медитація'], ['telescope', 'Телескоп'], ['guitar', 'Гітара'],
    ]],
    ['Дрібниці й рух', [
      ['wave', 'Махає', { tick: 1 }], ['yawn', 'Позіхає', { tick: 3 }], ['stretch', 'Потягується', { tick: 3 }],
      ['look', 'Озирається'], ['sneeze', 'Чхає', { tick: 4 }], ['dance', 'Танцює', { tick: 1 }],
      ['umbrella', 'Парасолька'], ['catch', 'Ловить курсор'], ['wallpeek', 'Визирає', { tick: 6 }], ['walk', 'Прогулянка'],
      ['butterfly', 'Метелик'], ['perch', 'Сидить на краю'],
    ]],
    ['Свята', [
      ['feast', 'Сімейне свято', { tick: 12 }], ['birthday', 'День народження'], ['feastwork', 'Робота в свято', { tick: 14 }],
      ['birthdaywork', 'Робота в іменини', { tick: 14 }], ['tree', 'Ялинка'], ['fireworks', 'Феєрверк', { tick: 9 }],
      ['photo', 'Сімейне фото', { tick: 16 }], ['gift', 'Подарунок', { tick: 22 }],
    ]],
    ['Відео й ігри', [
      ['film', 'Дивиться фільм'], ['doze', 'Засинає', { tick: 20 }], ['hide', 'Ховає очі', { tick: 8 }],
      ['sofaAsk', 'Питає з дивана', { turn: 2 }], ['game', 'Грає'], ['cheer', 'Вболіває', { tick: 1 }],
      ['break', '«Перерва?»', { turn: 2 }],
    ]],
  ];

  const SCENES = new Set(GROUPS.flatMap(([, list]) => list.map(([scene]) => scene)));
  const isAnimation = (scene) => SCENES.has(scene);

  // preview: { scene, until } or null. It ends in time, and Claude's question ends it for good.
  const keepPreview = (preview, now, claude) => (preview && now < preview.until && claude !== 'ask' ? preview : null);

  const api = { PREVIEW_MS, GROUPS, isAnimation, keepPreview };
  if (typeof module !== 'undefined') module.exports = api;
  else window.Previews = api;
})();
