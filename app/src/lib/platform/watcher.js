// The watcher of this system. Windows: watch.ps1, unchanged. Linux: linux-watch.js. Elsewhere there
// is none yet: the pet stays visible and simply knows nothing about the screens.
const { isWayland, physicalMonitors } = require('.');

function startWatcher({ tempDir, screen, onReport, onError, platform = process.platform }) {
  if (platform === 'win32') return require('../../watch').startWatch({ tempDir, onReport, onError });
  if (platform !== 'linux') return { stop() {}, status: () => null };
  return require('./linux-watch').startLinuxWatch({ monitors: () => physicalMonitors(screen), ledges: !isWayland(), onReport, onError });
}

module.exports = { startWatcher };
