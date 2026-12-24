// "Start with Windows". Windows itself is the only place this is stored.
// Electron quotes the path and the arguments itself, so they are passed as they are.
const APP_ID = 'personazhyk'; // the name of our entry under HKCU\...\Run

const options = (execPath, appDir) => ({ path: execPath, args: [appDir] });

// True only if our entry is there, with these arguments, and not switched off in Task Manager.
function readAutostart(app, execPath, appDir) {
  const state = app.getLoginItemSettings(options(execPath, appDir));
  const own = state.launchItems?.find((item) => item.name === APP_ID);
  return Boolean(state.openAtLogin) && own?.enabled !== false;
}

function writeAutostart(app, execPath, appDir, on) {
  app.setLoginItemSettings({ ...options(execPath, appDir), openAtLogin: Boolean(on), enabled: true });
}

module.exports = { APP_ID, readAutostart, writeAutostart };
