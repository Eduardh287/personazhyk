// A manual "hide" always wins; fullscreen hides only while the option is on.
function shouldShow({ manualHidden, hideOnFullscreen, fullscreen }) {
  return !manualHidden && !(hideOnFullscreen && fullscreen);
}

module.exports = { shouldShow };
