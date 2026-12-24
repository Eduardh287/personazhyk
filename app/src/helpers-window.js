// A second click-through window under the pet where the subagent helpers walk and sit.
// It exists only while there is a helper to show.
const { BrowserWindow } = require('electron');
const path = require('node:path');
const { updateCrew, rowLayout, walkTime, progress } = require('./lib/helpers');

function createHelpers({ pet, areaOf, gap, color, onError }) {
  let win = null;
  let ready = false; // the page has painted
  let crew = [];
  let message = null;
  let timer = null;
  let ids = [];

  const send = () => win?.webContents.send('crew', message);

  function open(bounds) {
    win = new BrowserWindow({
      ...bounds,
      show: false,
      frame: false,
      transparent: true,
      resizable: false,
      maximizable: false,
      fullscreenable: false,
      hasShadow: false,
      focusable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      webPreferences: {
        preload: path.join(__dirname, 'preload.js'),
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        spellcheck: false,
        devTools: false,
      },
    });
    win.setIgnoreMouseEvents(true); // helpers never catch the mouse
    win.on('closed', () => {
      win = null;
      ready = false;
    });
    win.webContents.on('will-navigate', (e) => e.preventDefault());
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('did-finish-load', send);
    // Show only after the first paint: a transparent window shown earlier can crash the renderer
    // when it is captured (seen in testing).
    win.once('ready-to-show', () => {
      ready = true;
      update();
    });
    win.webContents.on('render-process-gone', (_e, details) => {
      onError(`helpers renderer gone: ${details.reason}`);
      close();
    });
    win.loadFile(path.join(__dirname, 'helpers.html'));
  }

  function close() {
    win?.destroy(); // 'closed' resets the state
  }

  function update(next = ids) {
    ids = next;
    clearTimeout(timer);
    const petWindow = pet();
    if (petWindow.isDestroyed()) return; // quitting
    const layout = rowLayout(petWindow.getBounds(), areaOf(petWindow.getBounds()), gap);
    const now = Date.now();
    crew = updateCrew(crew, ids, now, (seat) => walkTime(layout, seat));
    if (crew.length === 0) return close();

    message = { crew, seats: layout.seats, from: layout.from, color: color() };
    if (!win) open(layout.bounds);
    else win.setBounds(layout.bounds);
    send();
    if (!petWindow.isVisible()) win.hide();
    else if (ready && !win.isVisible()) {
      win.showInactive(); // never take the focus
      petWindow.moveTop(); // helpers walk behind the pet
    }

    // Come back when the next leaving helper is off the screen.
    const waits = crew.filter((h) => h.left !== null).map((h) => progress(h, now) * h.walk);
    if (waits.length > 0) timer = setTimeout(() => update(), Math.min(...waits) + 50);
  }

  return { update };
}

module.exports = { createHelpers };
