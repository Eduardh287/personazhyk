const test = require('node:test');
const assert = require('node:assert');
const { EVERY, AGAIN, createWeather, skyOf } = require('../src/lib/weather');

// Stands in for the service: no test goes to the network.
function service(current = { temperature_2m: 5, weather_code: 61, is_day: 1 }) {
  const asked = [];
  const state = { down: false, current };
  const get = async (url) => {
    asked.push(url);
    if (state.down) throw new Error('offline');
    if (!url.includes('geocoding')) return { current: state.current };
    return url.includes('nowhere') ? {} : { results: [{ name: 'Київ', country: 'Україна', latitude: 50.45, longitude: 30.52 }] };
  };
  return { asked, state, get };
}

test('nothing is asked while it is off or no city is typed', () => {
  const { asked, get } = service();
  const weather = createWeather({ get });
  assert.strictEqual(weather.update({ enabled: false, city: 'Київ', now: 0 }), null);
  assert.strictEqual(weather.update({ enabled: true, city: '', now: 0 }), null);
  assert.deepStrictEqual(asked, []);
});

test('the city is sent once to find it, then only its coordinates, once an hour', async () => {
  const { asked, get } = service();
  const weather = createWeather({ get });
  await weather.update({ enabled: true, city: 'Київ', now: 0 });
  assert.strictEqual(weather.update({ enabled: true, city: 'Київ', now: EVERY - 1 }), null);
  await weather.update({ enabled: true, city: 'Київ', now: EVERY });
  assert.strictEqual(asked.length, 3);
  assert.ok(asked[0].startsWith('https://geocoding-api.open-meteo.com/') && asked[0].includes(encodeURIComponent('Київ')));
  for (const url of asked.slice(1)) {
    assert.strictEqual(url, 'https://api.open-meteo.com/v1/forecast?latitude=50.45&longitude=30.52&current=temperature_2m,weather_code,is_day');
  }
  assert.strictEqual(weather.sky(EVERY), 'rainy');
  assert.deepStrictEqual(weather.status(), { problem: null, place: 'Київ, Україна', temperature: 5 });
});

test('offline is quiet, old weather is forgotten, an unknown city is not asked again', async () => {
  const { asked, state, get } = service();
  const weather = createWeather({ get });
  await weather.update({ enabled: true, city: 'Київ', now: 0 });
  state.down = true;
  await weather.update({ enabled: true, city: 'Київ', now: EVERY });
  assert.strictEqual(weather.status().problem, 'offline');
  assert.strictEqual(weather.update({ enabled: true, city: 'Київ', now: EVERY + AGAIN - 1 }), null);
  assert.strictEqual(weather.sky(4 * EVERY), null);
  state.down = false;
  await weather.update({ enabled: true, city: 'nowhere', now: 5 * EVERY });
  assert.strictEqual(weather.status().problem, 'notfound');
  const before = asked.length;
  assert.strictEqual(weather.update({ enabled: true, city: 'nowhere', now: 50 * EVERY }), null);
  assert.strictEqual(asked.length, before);
  weather.update({ enabled: false, city: 'nowhere', now: 50 * EVERY });
  assert.deepStrictEqual(weather.status(), { problem: null, place: null, temperature: null });
});

test('an answer that comes after it was switched off is dropped', async () => {
  const { asked, get } = service();
  const weather = createWeather({ get });
  const pending = weather.update({ enabled: true, city: 'Київ', now: 0 });
  weather.update({ enabled: false, city: 'Київ', now: 1 });
  await pending;
  assert.strictEqual(asked.length, 1); // no coordinates sent after it
  assert.strictEqual(weather.sky(1), null);
});

test('what the pet makes of the weather', () => {
  const sky = (temperature, code, day = true) => skyOf({ temperature, code, day });
  assert.strictEqual(sky(10, 63), 'rainy');
  assert.strictEqual(sky(-5, 3), 'frosty');
  assert.strictEqual(sky(1, 73), 'frosty');
  assert.strictEqual(sky(25, 0), 'sunny');
  assert.strictEqual(sky(25, 0, false), null);
  assert.strictEqual(sky(15, 3), null);
});

test('stopped, it sends nothing more, and switched off then it drops what was on its way', async () => {
  const { asked, get } = service();
  const weather = createWeather({ get });
  assert.strictEqual(weather.update({ enabled: true, city: 'Київ', paused: true, now: 0 }), null);
  const pending = weather.update({ enabled: true, city: 'Київ', now: 0 });
  weather.update({ enabled: true, city: 'Київ', paused: true, now: 1 });
  await pending;
  assert.strictEqual(asked.length, 1); // the coordinates are not sent while stopped
  await weather.update({ enabled: true, city: 'Київ', now: 2 });
  assert.strictEqual(asked.length, 2); // and then the city is not asked for again
  weather.update({ enabled: false, city: 'Київ', paused: true, now: 3 });
  assert.deepStrictEqual(weather.status(), { problem: null, place: null, temperature: null });
});
