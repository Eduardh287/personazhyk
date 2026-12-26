// A manual "hide" always wins. quiet: «Не турбувати» with no question waiting. faceit: the FACEIT client is running. blocked: there is no screen the pet may be on (see director.js).
function shouldShow({ manualHidden, blocked, faceit, quiet }) {
  return !manualHidden && !blocked && !faceit && !quiet;
}

module.exports = { shouldShow };
