// Where the pet's windows really are, on Linux. Under XWayland a compositor may lay the monitors
// out differently from the X server (seen on Hyprland): every window is then shifted by a constant
// that depends on the monitor it was created on, and Electron cannot tell, because getBounds()
// repeats what was asked for.
//
// This stands in for Electron's "screen" module. On Hyprland everything the pet knows is in the
// compositor's coordinates: monitors come from hyprctl, and each window is read back and the
// request corrected until the window is where it was meant to be (a closed loop, nothing is assumed
// about the shift). The model of one window is real = requested / k + c: k is 1 unless XWayland is
// left unscaled on a scaled monitor (xwayland:force_zero_scaling), then position, size, page zoom
// and pointer all have to be multiplied or divided by it. Where the real layout cannot be known (Wayland without a working hyprctl) the
// pet keeps to one monitor, and the user can move it to the next one.
const { isWayland } = require('.');
const { findHyprctl, parseMonitors, parseClients } = require('./hyprland');

const FAST = 250; // ms between looks while a window is not where it should be
const SLOW = 1000;
const SETTLE = 100; // a request younger than this may not have arrived yet
const PATIENCE = 800; // how old a request is before it is corrected, doubled after each miss
const PATIENCE_MAX = 3200; // so a slow compositor is outwaited, not chased
const IMPATIENT = 2000; // a window that keeps moving is checked this often all the same
const HISTORY = 5000; // requests this recent may be what the compositor still shows
const WAIT = 500; // first wait for a request on its way, doubled each time it has to be repeated
const WAIT_MAX = 2000;
const TRIES = 6;
const FAILURES = 3; // hyprctl answers missed before the layout counts as unknown
const PIN_TRIES = 4; // the two ways of asking, twice each
const MISSES = 8; // looks without finding a shown window of ours

const within = (p, r) => p.x >= r.x && p.x < r.x + r.width && p.y >= r.y && p.y < r.y + r.height;
const overlap = (a, b) => Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x))
  * Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
const gapTo = (r, b) => Math.hypot(r.x + r.width / 2 - b.x - b.width / 2, r.y + r.height / 2 - b.y - b.height / 2);
const nearest = (displays, rect) => [...displays].sort((a, b) => overlap(rect, b.bounds) - overlap(rect, a.bounds) || gapTo(rect, a.bounds) - gapTo(rect, b.bounds))[0];
const centre = (r) => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 });
const inside = (rect, area) => ({
  ...rect,
  x: Math.round(Math.max(area.x, Math.min(rect.x, area.x + area.width - rect.width))),
  y: Math.round(Math.max(area.y, Math.min(rect.y, area.y + area.height - rect.height))),
});

// Returns Electron's own screen outside Linux: nothing changes there.
function createPlacement(electron, {
  platform = process.platform, env = process.env, ownPid = process.pid, hyprctl,
  now = Date.now, auto = true,
} = {}) {
  if (platform !== 'linux') return electron;
  const wayland = isWayland(env, platform);
  const hypr = hyprctl !== undefined ? hyprctl : wayland ? findHyprctl({ env, platform }) : null;
  const windows = []; // the managed ones
  const listeners = { 'display-added': [], 'display-removed': [], 'display-metrics-changed': [] };
  const lostListeners = [];
  let monitors = null; // from hyprctl; null until it has answered
  let asked = false;
  let failures = 0;
  let lastError = null;
  let chosen = null; // the one monitor the pet keeps to while the layout is unknown
  let timer = null;
  let busy = false;
  let rounds = 0;
  let told = false; // the user is shown the warning once a run
  let pinWay = 0; // the way of asking to pin that worked last

  const fail = (what, err) => {
    failures += 1;
    lastError = `${what}: ${String(err?.message ?? err).split('\n')[0]}`.slice(0, 200);
  };

  // The first question is asked at once and waited for: the pet is placed right after it.
  function first() {
    if (asked || !hypr) return;
    asked = true;
    try {
      monitors = parseMonitors(hypr.runSync(['-j', 'monitors']));
    } catch (err) {
      fail('hyprctl monitors', err);
    }
  }

  const known = () => Boolean(monitors) && failures < FAILURES;
  const blind = () => windows.some((t) => t.misses >= MISSES);
  const unverified = () => wayland && (!known() || blind());
  const every = () => (first(), monitors ?? electron.getAllDisplays());

  function getAllDisplays() {
    const all = every();
    if (!unverified() || all.length < 2) return all;
    chosen = all.find((d) => d.id === chosen?.id) ?? all.find((d) => d.id === electron.getPrimaryDisplay().id) ?? all[0];
    return [chosen];
  }

  function getPrimaryDisplay() {
    const all = getAllDisplays();
    if (monitors || all.length === 1) return all[0];
    const primary = electron.getPrimaryDisplay();
    return all.find((d) => d.id === primary.id) ?? all[0];
  }

  const getDisplayMatching = (rect) => nearest(getAllDisplays(), rect);

  // The corrected request of a window, and where it is meant to appear.
  const target = (t) => (t.confine ? inside(t.want, t.confine) : t.want);

  function apply(t) {
    const goal = target(t);
    const next = {
      x: Math.round(goal.x * t.k + t.off.x), y: Math.round(goal.y * t.k + t.off.y),
      width: Math.round(goal.width * t.k), height: Math.round(goal.height * t.k),
    };
    if (t.req && ['x', 'y', 'width', 'height'].every((k) => next[k] === t.req[k])) return;
    send(t, next);
  }

  function send(t, req) {
    const again = t.req === req;
    t.req = again ? { ...req } : req;
    t.changed = now();
    // The few latest are kept however old: one of them may be what is still on the screen.
    if (!again) t.sent = [...t.sent.filter((s, i) => t.changed - s.at < HISTORY || i >= t.sent.length - 3), { req, at: t.changed }];
    t.set(req);
  }

  // The page is drawn k times larger inside a window k times larger.
  function zoom(t) {
    try {
      t.win.webContents?.setZoomFactor(t.k);
    } catch {
      // not loaded yet: did-finish-load does it
    }
  }

  // The X pointer is right over our own windows, in the same shifted (and maybe scaled) coordinates
  // as they are asked for in.
  function getCursorScreenPoint() {
    const p = electron.getCursorScreenPoint();
    const t = windows.find((w) => w.req && !w.win.isDestroyed());
    if (!t || !known()) return p;
    const goal = target(t);
    return { x: Math.round(goal.x + (p.x - t.req.x) / t.k), y: Math.round(goal.y + (p.y - t.req.y) / t.k) };
  }

  const emit = (event) => listeners[event].forEach((fn) => fn());

  function lose(t) {
    t.lost = true;
    if (told) return;
    told = true;
    lostListeners.forEach((fn) => fn());
  }

  // Correcting does not settle. Keeps to a monitor where the window has been seen.
  function giveUp(t, real) {
    t.tries = 0;
    t.waiting = null;
    const here = monitors.find((m) => within(centre(real), m.bounds))?.workArea;
    t.confine = here ?? t.good?.area ?? null;
    t.off = { ...(t.good?.off ?? { x: 0, y: 0 }) };
    if (!here) lose(t);
    apply(t);
  }

  // Compares one window with what the compositor says about it.
  function judge(t, client, req, startedAt) {
    const patience = Math.min(PATIENCE * 2 ** t.tries, PATIENCE_MAX);
    const age = req === t.req ? startedAt - t.changed : -1;
    const moving = age < SETTLE;
    if (moving && startedAt - t.judged < Math.max(IMPATIENT, patience)) return;
    const real = client.rect;
    const stirred = real.x !== t.seen?.x || real.y !== t.seen?.y;
    // k: X11 units per compositor unit, seen from the size. It is left alone while the size fits a
    // recent request, or rounding would make it flicker.
    let scaled = false;
    if (real.width > 0 && !t.sent.some((s) => Math.abs(s.req.width / t.k - real.width) <= 1.5)) {
      const k = Math.round((t.req.width / real.width) * 100) / 100;
      if (k >= 0.5 && k <= 4 && k !== t.k) {
        t.k = k;
        scaled = true;
        zoom(t);
      }
    }
    const goal = target(t);
    const arrived = Math.abs(goal.x - real.x) <= 2 && Math.abs(goal.y - real.y) <= 2;
    // Being where it should be is good news at any age. Anything else waits for the request.
    if (!arrived && !moving && age < patience) return;
    t.judged = startedAt;
    t.seen = real;
    if (arrived) {
      // The size may still be wrong: apply() asks for it.
      if (scaled) t.off = { x: t.req.x - real.x * t.k, y: t.req.y - real.y * t.k };
      apply(t);
      t.measured = true;
      t.tries = 0;
      t.waiting = null;
      t.good = { off: { ...t.off }, area: monitors.find((m) => within(centre(real), m.bounds))?.workArea };
      t.lost = false;
      return;
    }
    // Does a request we sent, with the shift we believe in, put the window where it is?
    const shows = (r) => Math.abs(r.x - real.x * t.k - t.off.x) <= 2 * t.k && Math.abs(r.y - real.y * t.k - t.off.y) <= 2 * t.k;
    if (!scaled && !shows(t.req) && t.sent.some((s) => shows(s.req))) {
      // Yes, an earlier one: the latest is still on its way. Correcting again now would overshoot.
      // A window that moves along with what we ask is being followed, not stuck.
      if (stirred) {
        t.tries = 0;
        t.waiting = null;
        return;
      }
      t.waiting ??= { since: startedAt, delay: WAIT };
      if (startedAt - t.waiting.since < t.waiting.delay) return;
      t.waiting = { since: startedAt, delay: Math.min(t.waiting.delay * 2, WAIT_MAX) };
      t.tries += 1;
      if (t.tries > 2 && !monitors.some((m) => within(centre(real), m.bounds))) lose(t);
      if (t.tries > TRIES) giveUp(t, real);
      else t.set(t.req);
      return;
    }
    t.waiting = null;
    if (!moving) t.tries += 1; // a miss while the pet walks proves nothing
    if (t.tries > TRIES) {
      giveUp(t, real);
      return;
    }
    t.off = { x: t.req.x - real.x * t.k, y: t.req.y - real.y * t.k };
    apply(t);
  }

  // Pinned: shown on every workspace of its monitor. Hyprland 0.55 and newer read a dispatcher as
  // Lua (with a Lua config), older ones as words. The word form is a toggle, so anything is asked only
  // for a window that says it is not pinned, and only one way per look.
  const PIN = [
    (address) => [`hl.dsp.window.pin({ action = "enable", window = "address:${address}" })`],
    (address) => ['pin', `address:${address}`],
  ];

  async function pin(t, client) {
    if (client.pinned) {
      t.pins = 0;
      t.unpinnable = false;
      return;
    }
    if (!client.floating || !/^0x[0-9a-f]+$/.test(client.address)) return;
    if (t.pins >= PIN_TRIES) {
      t.unpinnable = true;
      return;
    }
    const way = PIN[(pinWay + t.pins) % PIN.length];
    t.pins += 1;
    try {
      const answer = (await hypr.run(['dispatch', ...way(client.address)])).trim();
      if (answer === 'ok') pinWay = PIN.indexOf(way);
      else lastError = `hyprctl dispatch pin: ${answer.split('\n')[0]}`.slice(0, 200);
    } catch (err) {
      lastError = `hyprctl dispatch pin: ${String(err.message).split('\n')[0]}`.slice(0, 200);
    }
  }

  async function readMonitors() {
    const before = JSON.stringify(monitors?.map((m) => [m.id, m.bounds, m.workArea]));
    const next = parseMonitors(await hypr.run(['-j', 'monitors']));
    const changed = JSON.stringify(next.map((m) => [m.id, m.bounds, m.workArea])) !== before;
    monitors = next;
    if (changed) {
      for (const t of windows) Object.assign(t, { confine: null, tries: 0, waiting: null, measured: false });
      emit('display-metrics-changed');
    }
  }

  // One look at the compositor.
  async function tick() {
    if (busy || !hypr) return;
    busy = true;
    try {
      const wasKnown = known();
      if (!monitors || failures > 0 || rounds++ % 4 === 0) await readMonitors();
      const shown = windows.filter((t) => !t.win.isDestroyed() && t.win.isVisible() && t.req);
      if (shown.length > 0) {
        const startedAt = now();
        const reqs = shown.map((t) => t.req);
        const clients = parseClients(await hypr.run(['-j', 'clients']), ownPid);
        for (const [i, t] of shown.entries()) {
          const client = clients.find((c) => c.pid === ownPid && c.title === t.title && c.mapped);
          if (!client) {
            // Not being able to check is as bad as being off screen: say so.
            if (++t.misses === MISSES) {
              lastError = 'hyprctl clients: our window is not listed';
              lose(t);
              emit('display-metrics-changed');
            }
            continue;
          }
          t.misses = 0;
          await pin(t, client);
          if (!t.win.isDestroyed()) judge(t, client, reqs[i], startedAt);
        }
      }
      failures = 0;
      if (!wasKnown) emit('display-metrics-changed');
    } catch (err) {
      fail('hyprctl', err);
      if (failures === FAILURES) emit('display-metrics-changed');
    } finally {
      busy = false;
    }
  }

  function schedule(delay) {
    clearTimeout(timer);
    timer = null;
    if (!auto || !hypr || windows.length === 0) return;
    timer = setTimeout(async () => {
      await tick();
      schedule(windows.some((t) => !t.measured || t.tries > 0) && failures === 0 ? FAST : SLOW);
    }, delay);
    timer.unref?.();
  }

  // title tells this window from our others in the compositor's list. bounds: what it was made with.
  function manage(win, title, bounds) {
    try {
      win.setVisibleOnAllWorkspaces(true);
    } catch {
      // not every system can
    }
    if (!hypr) return;
    first();
    win.setTitle(title);
    win.on('page-title-updated', (e) => e.preventDefault());
    const set = win.setBounds.bind(win);
    const get = win.getBounds.bind(win);
    const t = {
      win, title, set, want: null, req: null, sent: [], off: { x: 0, y: 0 }, k: 1, confine: null, good: null,
      tries: 0, waiting: null, pins: 0, unpinnable: false, misses: 0, lost: false, measured: false, judged: now(), changed: 0,
    };
    windows.push(t);
    win.setBounds = (next) => {
      t.want = { ...get(), ...t.want, ...next };
      apply(t);
    };
    win.getBounds = () => (t.want ? { ...target(t) } : get());
    win.getContentBounds = win.getBounds; // no frame
    // A window shown again may be given to another monitor.
    win.on('show', () => {
      Object.assign(t, { measured: false, tries: 0, waiting: null, pins: 0, misses: 0, judged: now() });
      schedule(FAST);
    });
    win.webContents?.on('did-finish-load', () => zoom(t));
    win.on('closed', () => {
      windows.splice(windows.indexOf(t), 1);
      if (windows.length === 0) clearTimeout(timer);
    });
    if (bounds) win.setBounds(bounds);
    schedule(FAST);
  }

  // Before the pet is first placed: its saved spot says which monitor to keep to.
  function prefer(pos) {
    if (!Number.isFinite(pos?.x) || !Number.isFinite(pos?.y)) return;
    chosen = every().find((d) => within(pos, d.bounds)) ?? null;
  }

  // "I cannot see the pet": forgets the corrections and hands out the next monitor. pos: the pet's
  // saved spot, size: of the pet. Returns the new spot, the bottom right corner of that monitor.
  function recover(pos, size) {
    const all = every();
    const rect = { x: pos?.x, y: pos?.y, ...size };
    const at = unverified() ? all.findIndex((d) => d.id === chosen?.id)
      : Number.isFinite(rect.x) ? all.indexOf(nearest(all, rect)) : 0;
    chosen = all[(Math.max(0, at) + 1) % all.length];
    for (const t of windows) {
      Object.assign(t, { off: { x: 0, y: 0 }, req: null, sent: [], confine: null, good: null, tries: 0, waiting: null, pins: 0, unpinnable: false, misses: 0, lost: false, measured: false, judged: now() });
      if (t.want) apply(t);
    }
    schedule(FAST);
    const area = chosen.workArea;
    return { x: area.x + area.width - size.width - 40, y: area.y + area.height - size.height };
  }

  // What the settings window and the "about" tab say.
  function status() {
    const several = wayland && every().length > 1;
    const pet = windows[0];
    const lost = windows.some((t) => t.lost);
    let text = '';
    if (blind()) text = 'Не вдається перевірити, де вікно жучка: якщо його не видно, перенесіть на інший монітор.';
    else if (lost) text = 'Жучок опинився поза екраном, і виправити це не вдалося.';
    else if (windows.some((t) => t.unpinnable)) {
      text = 'Не вдалося закріпити жучка на всіх робочих столах: він лишається на тому, де з’явився.';
    } else if (several && unverified()) {
      text = 'Wayland і кілька моніторів: справжнє розташування вікон невідоме, тому жучок тримається одного монітора.';
    }
    return {
      several,
      text,
      hyprland: Boolean(hypr) && known() && !blind(),
      lost,
      unverified: unverified(),
      shift: pet?.measured ? { x: Math.round(pet.off.x), y: Math.round(pet.off.y) } : null,
      scale: pet?.k ?? 1,
      unpinned: windows.some((t) => t.unpinnable),
      confined: Boolean(pet?.confine),
      lastError,
    };
  }

  return {
    getAllDisplays,
    getPrimaryDisplay,
    getDisplayMatching,
    getCursorScreenPoint,
    on(event, fn) {
      listeners[event]?.push(fn);
      electron.on(event, () => {
        // Electron noticed first: ask hyprctl again before anything is placed.
        if (hypr) readMonitors().catch((err) => fail('hyprctl monitors', err)).finally(fn);
        else fn();
      });
    },
    onLost: (fn) => lostListeners.push(fn),
    get hyprctl() {
      first();
      return known() ? hypr : null;
    },
    manage,
    prefer,
    recover,
    status,
    tick,
  };
}

module.exports = { createPlacement };
