// A second click-through window under the pet where the subagent helpers, the bugs of the other
// sessions and the manager walk and sit. It exists only while there is somebody to show.
const { BrowserWindow } = require('electron');
const path = require('node:path');
const { DESKS, updateCrew, rowLayout, walkTime, progress } = require('./lib/helpers');

const LINGER = 7000; // ms the manager gets to walk off after everybody else has gone
const NOBODY = { desks: [], extra: 0, helpers: [], manager: false };

function createHelpers({ pet, areaOf, gap, onError }) {
  let win = null;
  let ready = false; // the page has painted
  let crew = []; // subagent helpers
  let deskCrew = []; // other sessions
  const looks = new Map(); // id -> colour, label and so on, kept while its bug walks away
  let message = null;
  let timer = null;
  let view = NOBODY;
  let managerUntil = 0;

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

  // next: what the roster says, { desks, extra, helpers, manager }.
  function update(next = view) {
    view = next;
    clearTimeout(timer);
    const petWindow = pet();
    if (petWindow.isDestroyed()) return; // quitting
    const now = Date.now();
    for (const item of [...view.helpers, ...view.desks]) {
      const before = looks.get(item.id);
      looks.set(item.id, { ...item, askedAt: item.asking ? before?.askedAt ?? now : null });
    }
    // The desks keep their places while somebody is still walking away from one.
    const taken = Math.max(0, ...deskCrew.map((d) => d.seat + 1), view.desks.length);
    const bounds = petWindow.getBounds();
    const layout = rowLayout(bounds, areaOf(bounds), gap, { desks: Math.min(DESKS, taken), badge: view.extra > 0 });
    deskCrew = updateCrew(deskCrew, view.desks.map((d) => d.id), now, (seat) => walkTime(layout, seat, 'desks'), DESKS);
    crew = updateCrew(crew, view.helpers.map((h) => h.id), now, (seat) => walkTime(layout, seat));
    for (const id of looks.keys()) if (![...crew, ...deskCrew].some((h) => h.id === id)) looks.delete(id);

    const somebody = crew.length + deskCrew.length > 0;
    if (view.manager) managerUntil = now + LINGER;
    if (!somebody && now >= managerUntil) return close();

    const dressed = (list) => list.map((h) => ({ ...h, ...looks.get(h.id) }));
    message = {
      crew: dressed(crew), desks: dressed(deskCrew), extra: view.extra, manager: view.manager,
      seats: layout.seats, deskSeats: layout.desks, badge: layout.badge, from: layout.from, origin: layout.bounds.x,
    };
    if (!win) open(layout.bounds);
    else win.setBounds(layout.bounds);
    send();
    if (!petWindow.isVisible()) win.hide();
    else if (ready && !win.isVisible()) {
      win.showInactive(); // never take the focus
      petWindow.moveTop(); // helpers walk behind the pet
    }

    // Come back when the next leaving bug is off the screen, or the manager is.
    const waits = [...crew, ...deskCrew].filter((h) => h.left !== null).map((h) => progress(h, now) * h.walk);
    if (!somebody) waits.push(managerUntil - now);
    if (waits.length > 0) timer = setTimeout(() => update(), Math.min(...waits) + 50);
  }

  return { update };
}

module.exports = { createHelpers };
