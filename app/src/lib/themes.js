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

// The costume of this day, or ''. Of two films at once the newer wins.
function costumeAt(date) {
  const running = FILMS.filter(({ from, days }) => {
    const [year, month, day] = from.split('-').map(Number);
    return date >= new Date(year, month - 1, day) && date < new Date(year, month - 1, day + days);
  });
  return running.sort((a, b) => a.from.localeCompare(b.from)).at(-1)?.costume ?? '';
}

module.exports = { GAME_SCENES, FILMS, sceneFor, isGameScene, costumeAt };
