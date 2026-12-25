// The watcher of this system. Windows: watch.ps1, unchanged. Linux: linux-watch.js. macOS:
// mac-watch.js. Elsewhere there is none: the pet stays visible and knows nothing about the screens.
const { isWayland, physicalMonitors } = require('.');

function startWatcher({ tempDir, screen, onReport, onError, platform = process.platform }) {
  if (platform === 'win32') return require('../../watch').startWatch({ tempDir, onReport, onError });
  if (platform === 'darwin') {
    return require('./mac-watch').startMacWatch({ monitors: () => screen.getAllDisplays(), onReport, onError });
  }
  if (platform !== 'linux') return { stop() {}, status: () => null };
  // screen.hyprctl: set by placement.js on Hyprland. It lists every window, native Wayland ones too.
  const hyprctl = screen.hyprctl ?? null;
  const watcher = require('./linux-watch').startLinuxWatch({
    monitors: () => physicalMonitors(screen), ledges: Boolean(hyprctl) || !isWayland(), hyprctl, onReport, onError,
  });
  const missing = require('./diagnostics').toolNotice(watcher.status());
  if (missing) console.warn(missing);
  return watcher;
}

module.exports = { startWatcher };
