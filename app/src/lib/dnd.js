// «Не турбувати»: switched on by hand, for an hour or until switched off. The pet hides and makes
// no sound; only a small «?» shows while Claude waits. value, kept in the settings: 0 off, -1 until
// switched off, else the time the hour ends.
const HOUR = 60 * 60 * 1000;
const FOREVER = -1;

// choice: 'hour', 'on' or 'off'.
const dndValue = (choice, now) => (choice === 'hour' ? now + HOUR : choice === 'on' ? FOREVER : 0);

// 'on', 'hour' or 'off'. A clock set back must not stretch the hour.
function dndKind(value, now) {
  if (value === FOREVER) return 'on';
  return value > now && value - now <= HOUR ? 'hour' : 'off';
}

module.exports = { HOUR, FOREVER, dndValue, dndKind };
