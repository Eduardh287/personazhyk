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
    ['Оновлення', [
      ['parcel', 'Кур\'єр з коробкою', { tick: 14 }], ['unbox', 'Розпаковує', { tick: 6 }],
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
    ['Мишка', [
      ['happy', 'Гладять', { tick: 4 }], ['poke', 'Клацнули', { tick: 1 }], ['giggle', 'Подвійний клік', { tick: 1 }],
      ['eat', 'Їсть печиво', { tick: 3 }], ['full', 'Наївся'], ['fly', 'Летить', { tick: 1 }], ['dizzy', 'Паморочиться'],
      ['dart', 'Тікає', { tick: 1 }], ['caught', 'Спіймали', { tick: 1 }],
    ]],
    ['Реакції', [
      ['coding', 'Редактор коду'], ['call', 'Дзвінок'], ['writing', 'Текст чи слайди', { tick: 12 }], ['design', 'Дизайн', { tick: 3 }],
      ['telegram', 'Telegram', { tick: 3 }], ['lowbattery', 'Мало заряду', { tick: 1 }], ['charging', 'Зарядку під\'єднано', { tick: 4 }],
      ['breather', 'Час відпочити', { tick: 5 }],
    ]],
    ['Свята', [
      ['feast', 'Сімейне свято', { tick: 12 }], ['birthday', 'День народження'], ['feastwork', 'Робота в свято', { tick: 14 }],
      ['birthdaywork', 'Робота в іменини', { tick: 14 }], ['tree', 'Ялинка'], ['fireworks', 'Феєрверк', { tick: 9 }],
      ['photo', 'Сімейне фото', { tick: 16 }], ['gift', 'Подарунок', { tick: 22 }],
    ]],
    ['Родина й пори року', [
      ['momcall', 'Мама телефонує', { tick: 2 }], ['pester', 'Братик чіпляється', { tick: 10 }], ['pies', 'Бабусині пиріжки', { tick: 12 }],
      ['slippers', 'Песик і капці', { tick: 2 }], ['snowman', 'Сніговик', { tick: 4 }], ['spring', 'Весняні квіти', { tick: 4 }],
      ['beach', 'Пляж'], ['leaves', 'Листопад', { tick: 4 }], ['friends', 'П\'ятниця з друзями', { tick: 12 }],
      ['guest', 'Друг у гостях', { tick: 9 }], ['ill', 'Захворів'], ['relatives', 'Провідала родина', { tick: 5 }],
      ['room', 'Кімнатка', { things: 8 }], ['homecoming', 'З поїздки', { tick: 1 }],
    ]],
    ['Пам\'ять', [
      ['testpass', 'Тести пройшли', { tick: 1 }], ['testfail', 'Тести впали'], ['nobattery', 'Ліміт вичерпано'],
      ['levelup', 'Новий рівень', { tick: 1 }], ['summary', 'Підсумок дня', { tick: 8 }], ['rainy', 'Дощ надворі'],
      ['sunny', 'Сонячно'], ['frosty', 'Мороз'], ['joyful', 'Радісний'], ['gloomy', 'Сумний'],
    ]],
    ['Офіс', [
      ['officeTea', 'Менеджер п\'є чай', { tick: 8 }], ['officePhone', 'Менеджер на телефоні', { tick: 8 }],
      ['officeChat', 'Менеджери балакають', { tick: 2 }], ['officeScold', 'Директор сварить', { tick: 20 }],
      ['officeFolders', 'Директор дає теки', { tick: 14 }],
    ]],
    ['Ігри за жанром', [
      ['gStrategy', 'Стратегія', { tick: 8 }], ['gColony', 'Стратегія з бунтом', { tick: 27 }], ['gShooter', 'Шутер', { tick: 12 }],
      ['gRpg', 'RPG'], ['gRacing', 'Перегони', { tick: 2 }], ['gSurvival', 'Виживання', { tick: 150 }], ['gHorror', 'Жахи', { tick: 17 }],
      ['gSports', 'Спорт', { tick: 15 }], ['gPuzzle', 'Головоломка', { tick: 22 }],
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
