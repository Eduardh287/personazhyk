const fs = require('node:fs');

const DEFAULTS = Object.freeze({ x: null, y: null, hideOnFullscreen: true, calm: false });

// A missing or damaged file must never stop the app: fall back to defaults field by field.
function loadSettings(file) {
  let data = {};
  try {
    data = JSON.parse(fs.readFileSync(file, 'utf8')) ?? {};
  } catch {
    // keep defaults
  }
  return {
    x: Number.isFinite(data.x) ? data.x : DEFAULTS.x,
    y: Number.isFinite(data.y) ? data.y : DEFAULTS.y,
    hideOnFullscreen:
      typeof data.hideOnFullscreen === 'boolean' ? data.hideOnFullscreen : DEFAULTS.hideOnFullscreen,
    calm: typeof data.calm === 'boolean' ? data.calm : DEFAULTS.calm,
  };
}

// Write to a temporary file first so a crash cannot leave a half-written one.
function saveSettings(file, settings) {
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(settings, null, 2));
  fs.renameSync(tmp, file);
}

module.exports = { loadSettings, saveSettings };
