// The weather of the city the user typed, from Open-Meteo (https://open-meteo.com, no key). Asked
// only while enabled. What is sent: the city's name to find it, then its coordinates, and the IP
// address that any request carries. Nothing is written to disk.
const https = require('node:https');

const EVERY = 60 * 60 * 1000;
const AGAIN = 30 * 60 * 1000; // after a failure
const STALE = 3 * 60 * 60 * 1000;
const GEOCODE = 'https://geocoding-api.open-meteo.com/v1/search';
const FORECAST = 'https://api.open-meteo.com/v1/forecast';

function getJson(url) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { signal: AbortSignal.timeout(10000) }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        body += chunk;
        if (body.length > 100000) req.destroy(new Error('answer too long'));
      });
      res.on('error', reject);
      res.on('end', () => {
        try {
          if (res.statusCode !== 200) throw new Error(`status ${res.statusCode}`);
          resolve(JSON.parse(body));
        } catch (err) {
          reject(err);
        }
      });
    });
    req.on('error', reject);
  });
}

// What the pet does about it: 'rainy' (umbrella), 'frosty' (scarf), 'sunny' (sunglasses) or null.
// code: WMO weather code.
function skyOf({ temperature, code, day }) {
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82) || code >= 95) return 'rainy';
  if (temperature <= 0 || (code >= 71 && code <= 77) || code === 85 || code === 86) return 'frosty';
  return day && code <= 1 && temperature >= 18 ? 'sunny' : null;
}

function createWeather({ get = getJson, onChange = () => {} } = {}) {
  let city = '';
  let place = null; // { name, latitude, longitude }
  let latest = null; // { temperature, code, day, at }
  let problem = null; // 'notfound' or 'offline'
  let next = 0;
  let asking = false;
  let paused = false; // the pet is stopped: nothing is sent

  async function fetch(now) {
    const asked = city;
    try {
      let found = place;
      if (!found) {
        const answer = await get(`${GEOCODE}?name=${encodeURIComponent(asked)}&count=1&language=uk&format=json`);
        const first = answer?.results?.[0];
        if (!Number.isFinite(first?.latitude) || !Number.isFinite(first?.longitude)) {
          if (asked !== city) return;
          problem = 'notfound';
          next = Infinity; // until another city is typed
          return;
        }
        found = { name: [first.name, first.country].filter((v) => typeof v === 'string').join(', ').slice(0, 80), latitude: first.latitude, longitude: first.longitude };
      }
      if (asked !== city) return; // another city, or switched off, meanwhile
      place = found;
      if (paused) return; // the coordinates wait until it goes on
      const answer = await get(`${FORECAST}?latitude=${found.latitude}&longitude=${found.longitude}&current=temperature_2m,weather_code,is_day`);
      const current = answer?.current;
      if (!Number.isFinite(current?.temperature_2m) || !Number.isFinite(current?.weather_code)) throw new Error('unknown answer');
      if (asked !== city) return;
      latest = { temperature: current.temperature_2m, code: current.weather_code, day: current.is_day === 1, at: now };
      problem = null;
      next = now + EVERY;
    } catch {
      if (asked !== city) return;
      problem = 'offline';
      next = now + AGAIN;
    }
  }

  // Called often; asks the service only when it is time. Returns the request, for the tests.
  function update({ enabled, city: typed, paused: stopped = false, now }) {
    paused = stopped;
    const wanted = enabled ? typed : '';
    if (wanted !== city) {
      city = wanted;
      place = latest = problem = null;
      next = 0;
    }
    // A clock set back must not stop it for long.
    if (next !== Infinity && next - now > EVERY) next = now;
    if (paused || !city || asking || now < next) return null;
    asking = true;
    return fetch(now).finally(() => {
      asking = false;
      onChange();
    });
  }

  const sky = (now) => (latest && now - latest.at < STALE ? skyOf(latest) : null);

  // For the settings window.
  const status = () => ({
    problem,
    place: place?.name ?? null,
    temperature: latest ? Math.round(latest.temperature) : null,
  });

  return { update, sky, status };
}

module.exports = { EVERY, AGAIN, createWeather, getJson, skyOf };
