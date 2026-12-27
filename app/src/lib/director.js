// Where the pet should be and which watching scene it shows.

const { areaIndex } = require('./motion');

// mode: 'home' (where the user put it), 'away' (watching from another screen),
// 'corner' (pushed into a corner) or 'hidden'. full: [boolean] per screen.
function placement({ home, watching, full, hideOnFullscreen }) {
  // Never over a fullscreen game while there is another screen; with one screen the small pet
  // watches from the corner, on top of the video or game. Other fullscreen things follow the option.
  const game = watching?.kind === 'game';
  const blocked = (i) => full[i] && (hideOnFullscreen || (game && i === watching.screen));
  const free = full.map((_, i) => i).filter((i) => !blocked(i) && i !== watching?.screen);

  if (watching) {
    if (free.length > 0) return { mode: 'away', screen: free.includes(home) ? home : free[0] };
    // One screen only, or nothing fullscreen is left on the watched one and there is nowhere else to
    // go: it watches from the corner.
    if (full.length === 1 || !full[watching.screen]) return { mode: 'corner', screen: watching.screen };
    return { mode: 'hidden', screen: home };
  }
  if (!blocked(home)) return { mode: 'home', screen: home };
  return free.length > 0 ? { mode: 'corner', screen: free[0] } : { mode: 'hidden', screen: home };
}

// The bottom corner of a screen nearest to the screen being watched (bottom right without one).
function corner(area, size, watched) {
  const left = watched && watched.x + watched.width / 2 < area.x + area.width / 2;
  return {
    x: Math.round(left ? area.x + 40 : area.x + area.width - size.width - 40),
    y: area.y + area.height - size.height,
  };
}

// The place itself: the home box, or a corner of the screen it has gone to. hidden: nowhere.
function standing({ home, size, areas, watching, full, hideOnFullscreen }) {
  const on = areaIndex(home, size, areas);
  const { mode, screen } = placement({ home: on, watching, full, hideOnFullscreen });
  const stays = screen === on && (mode === 'home' || mode === 'away');
  return { spot: stays ? home : corner(areas[screen], size, watching && areas[watching.screen]), hidden: mode === 'hidden' };
}

const MINUTE = 60 * 1000;
const BREAK_AFTER = 120 * MINUTE;

// elapsed: ms since the video or game started.
// dozeAfter: of the character, ms of a video before it dozes.
function watchScene(kind, elapsed, dozeAfter = 20 * MINUTE) {
  if (kind === 'game') {
    if (elapsed >= BREAK_AFTER) {
      const late = elapsed - BREAK_AFTER;
      if (late < 2 * MINUTE || late % (30 * MINUTE) < MINUTE) return 'break';
    }
    return elapsed % (90 * 1000) >= 82 * 1000 ? 'cheer' : 'game';
  }
  const phase = elapsed % (4 * MINUTE);
  if (phase >= 150 * 1000 && phase < 160 * 1000) return 'hide';
  return elapsed >= dozeAfter && phase >= 3 * MINUTE ? 'doze' : 'film';
}

module.exports = { standing, BREAK_AFTER, placement, corner, watchScene };
