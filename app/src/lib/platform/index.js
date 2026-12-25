// What differs between systems, kept apart so that the Windows code paths stay as they are.

const isWayland = (env = process.env, platform = process.platform) =>
  platform === 'linux' && (env.XDG_SESSION_TYPE === 'wayland' || Boolean(env.WAYLAND_DISPLAY));

const X11_SWITCH = '--ozone-platform=x11';

// Under Wayland a program cannot place its own windows or read the pointer, so the pet runs through
// XWayland. Chromium picks its platform before the main script runs, which is too late for
// app.commandLine.appendSwitch: the switch has to be on the command line. Returns the arguments to
// relaunch with, or null. The guard variable stops a loop should the switch ever get lost.
function x11Relaunch({ argv = process.argv, env = process.env, platform = process.platform } = {}) {
  if (!isWayland(env, platform) || !env.DISPLAY || env.PERSONAZHYK_X11_RELAUNCH) return null;
  if (argv.includes(X11_SWITCH)) return null;
  return [...argv.slice(1).filter((a) => !a.startsWith('--ozone-platform=')), X11_SWITCH];
}

// How the pet's own windows are drawn.
function backend({ argv = process.argv, env = process.env, platform = process.platform } = {}) {
  if (platform !== 'linux') return 'native';
  if (!isWayland(env, platform)) return 'x11';
  return env.DISPLAY && argv.includes(X11_SWITCH) ? 'xwayland' : 'wayland';
}

// screenToDipRect exists on Windows only. X11 has one scale factor for all monitors. macOS reports
// windows in points, which are Electron's units already.
function toDip(screen, rect, platform = process.platform) {
  if (platform === 'darwin') return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
  if (typeof screen.screenToDipRect === 'function') return screen.screenToDipRect(null, rect);
  const scale = screen.getPrimaryDisplay().scaleFactor || 1;
  return {
    x: Math.round(rect.x / scale), y: Math.round(rect.y / scale),
    width: Math.round(rect.width / scale), height: Math.round(rect.height / scale),
  };
}

// The monitors in X11 pixels, as Electron knows them: the reverse of toDip.
function physicalMonitors(screen) {
  const scale = screen.getPrimaryDisplay().scaleFactor || 1;
  return screen.getAllDisplays().map(({ bounds: b }) => ({
    x: Math.round(b.x * scale), y: Math.round(b.y * scale),
    width: Math.round(b.width * scale), height: Math.round(b.height * scale),
  }));
}

module.exports = { X11_SWITCH, isWayland, x11Relaunch, backend, toDip, physicalMonitors };
