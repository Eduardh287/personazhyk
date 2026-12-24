// A manual "hide" always wins. blocked: there is no screen the pet may be on (see director.js).
function shouldShow({ manualHidden, blocked }) {
  return !manualHidden && !blocked;
}

module.exports = { shouldShow };
