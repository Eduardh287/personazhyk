// The themed looks: the scene of a game by its genre, and the costume of a film that is in cinemas.
// The order of what wins: a game, a holiday, a film's costume, the user's own things. Pure: the date
// comes in from outside, and nothing is asked over the network.

// genre of genres.js -> scene of pet.js. A game of no known genre keeps the ordinary gaming scene.
const GAME_SCENES = Object.freeze({
  strategy: 'gStrategy', colony: 'gColony', shooter: 'gShooter', rpg: 'gRpg', racing: 'gRacing',
  survival: 'gSurvival', horror: 'gHorror', sports: 'gSports', puzzle: 'gPuzzle',
});
const sceneFor = (genre) => (Object.hasOwn(GAME_SCENES, genre) ? GAME_SCENES[genre] : null);
const isGameScene = (scene) => Object.values(GAME_SCENES).includes(scene);

// Well-known films, by the day they open in Ukrainian cinemas. costume: of pet.js.
const FILMS = Object.freeze([
  // Avengers: Doomsday. Six weeks.
  Object.freeze({ from: '2026-12-17', days: 42, costume: 'warlord' }),
]);

// The midnight that many days after the day a film comes out.
function dayOf(film, after) {
  const [year, month, day] = film.from.split('-').map(Number);
  return new Date(year, month - 1, day + after);
}

// The film in cinemas on this day. Of two at once the newer wins.
function filmAt(date) {
  const running = FILMS.filter((film) => date >= dayOf(film, 0) && date < dayOf(film, film.days));
  return running.sort((a, b) => a.from.localeCompare(b.from)).at(-1);
}

// The costume of this day, or ''.
const costumeAt = (date) => filmAt(date)?.costume ?? '';

// The last day that costume is worn, as 'YYYY-MM-DD', or ''.
function costumeUntil(date) {
  const film = filmAt(date);
  if (!film) return '';
  const last = dayOf(film, film.days - 1);
  const two = (n) => String(n).padStart(2, '0');
  return `${last.getFullYear()}-${two(last.getMonth() + 1)}-${two(last.getDate())}`;
}

module.exports = { GAME_SCENES, FILMS, sceneFor, isGameScene, costumeAt, costumeUntil };
