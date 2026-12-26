// One line of watch.ps1 output into an object. Rectangles are still in physical pixels.
const rect = ([x, y, width, height]) => ({ x, y, width, height });

function parseReport(line) {
  if (!line.startsWith('{')) return null;
  try {
    const data = JSON.parse(line);
    return {
      screens: data.screens.map((s) => ({ ...rect(s), full: s[4] === 1, cover: s[5] ?? 0 })),
      fg: data.fg && { exe: data.fg[0], monitor: rect(data.fg.slice(1)), ...(data.fg[5] && { where: data.fg[5] }) },
      windows: data.windows.map(([id, x, y, width, height, max]) => ({ id, x, y, width, height, max: max === 1 })),
      media: data.media.map(([app, type]) => ({ app, type })),
      display: data.display === true,
    };
  } catch {
    return null;
  }
}

module.exports = { parseReport };
