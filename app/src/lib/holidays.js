// Holidays and the user's birthday: which days they are and what the pet does on them.

// Scenes that are a celebration: music does not turn them into the guitar.
const HOLIDAY_SCENES = new Set(['feast', 'birthday', 'gift', 'fireworks']);
// What a feast becomes while Claude works.
const AT_WORK = { feast: 'feastwork', birthday: 'birthdaywork' };
// Scenes much wider than a desk: the bugs of other sessions have to make room for them.
const WIDE_SCENES = new Set([...HOLIDAY_SCENES, ...Object.values(AT_WORK), 'tree', 'photo',
  'officeTea', 'officePhone', 'officeChat', 'officeScold', 'officeFolders',
  'snowman', 'spring', 'beach', 'leaves', 'homecoming', 'pester', 'guest', 'room', 'friends', 'relatives',
  'gStrategy', 'gColony', 'gRpg', 'gRacing', 'gSurvival', 'gSports']); // and the games' wide scenes

// At work during a feast the pet sits on the side of the screen's middle, the family on the side of
// the near edge: the manager then has room to stand by the pet, not by the table. pet: its home box.
const feastMirrored = (pet, area) => pet.x + pet.width / 2 >= area.x + area.width / 2;

// Which scene's width the other bugs' desks leave free: the widest of the desk, the holiday scene
// that is on (unless a video or game has taken its place), a previewed one and an occasional one
// being played. It does not otherwise follow what is shown at the moment, so a question or a
// celebration does not move the desks.
function roomScene(idle, watching, preview, widthOf, occasional) {
  return [watching ? null : idle, preview, occasional].filter((scene) => WIDE_SCENES.has(scene))
    .reduce((widest, scene) => (widthOf(scene) > widthOf(widest) ? scene : widest), 'work');
}

// 'D.M' or 'DD.MM' as 'DD.MM'; '' stays '' (no birthday). Anything else gives null.
function cleanBirthday(value) {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (text === '') return '';
  const match = /^(\d{1,2})\.(\d{1,2})$/.exec(text);
  if (!match) return null;
  const [day, month] = [Number(match[1]), Number(match[2])];
  // 2000 is a leap year, so 29 February counts.
  if (month < 1 || month > 12 || day < 1 || day > new Date(2000, month, 0).getDate()) return null;
  return [day, month].map((n) => String(n).padStart(2, '0')).join('.');
}

// birthday: 'DD.MM' or ''. Born on 29 February: celebrated on the 28th in other years.
function isBirthday(date, birthday) {
  if (!birthday) return false;
  let [day, month] = birthday.split('.').map(Number);
  if (day === 29 && month === 2 && new Date(date.getFullYear(), 2, 0).getDate() === 28) day = 28;
  return date.getDate() === day && date.getMonth() + 1 === month;
}

const on = (date, month, ...days) => date.getMonth() === month - 1 && days.includes(date.getDate());

const isGiftDay = (date, birthday) => on(date, 12, 24, 25, 31) || on(date, 1, 1) || isBirthday(date, birthday);

// The present is opened from 10:00 to 10:30, and what was in it is worn until midnight.
const GIFT = [10 * 60, 10 * 60 + 30];
const minutesOf = (date) => date.getHours() * 60 + date.getMinutes();
const wearsScarf = (date, birthday) => isGiftDay(date, birthday) && minutesOf(date) >= GIFT[1];

// The days of the Christmas tree and the family photo: 20 December to 7 January.
const isTreeSeason = (date) => (date.getMonth() === 11 && date.getDate() >= 20)
  || (date.getMonth() === 0 && date.getDate() <= 7);

// The holiday scene of this moment, or null. asleep: the schedule says it is time to sleep, which
// only the New Year's night and its fireworks override.
function holidayAt(date, birthday, asleep) {
  const hour = date.getHours();
  const now = minutesOf(date);
  if (on(date, 1, 1) && now < 15) return 'fireworks';
  const evening = hour >= 17 && hour < 23;
  const feast = evening && isBirthday(date, birthday) ? 'birthday' : 'feast';
  if ((on(date, 12, 31) && hour >= 18) || (on(date, 1, 1) && hour < 1)) return feast;
  if (asleep) return null;
  if (now >= GIFT[0] && now < GIFT[1] && isGiftDay(date, birthday)) return 'gift';
  if (evening && (isBirthday(date, birthday) || on(date, 12, 24, 25) || on(date, 1, 1))) return feast;
  return null;
}

module.exports = { HOLIDAY_SCENES, AT_WORK, WIDE_SCENES, roomScene, feastMirrored, cleanBirthday, isBirthday, wearsScarf, isTreeSeason, holidayAt };
