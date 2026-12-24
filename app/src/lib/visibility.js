// A manual "hide" always wins. faceit: the FACEIT client is running. blocked: there is no screen the pet may be on (see director.js).
function shouldShow({ manualHidden, blocked, faceit }) {
  return !manualHidden && !blocked && !faceit;
}

module.exports = { shouldShow };
