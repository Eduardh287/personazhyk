const { nativeImage } = require('electron');
const { petRects } = require('./pet');

// Draws the pet into a 36x36 bitmap (2 pixels per cell), so no image files are needed.
function trayIcon() {
  const size = 36;
  const pixels = Buffer.alloc(size * size * 4);
  for (const [x, y, w, h, color] of petRects()) {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
    const top = Math.round((y + 4) * 2);
    for (let py = top; py < Math.round((y + h + 4) * 2); py++) {
      for (let px = Math.round(x * 2); px < Math.round((x + w) * 2); px++) {
        pixels.set([b, g, r, 255], (py * size + px) * 4);
      }
    }
  }
  return nativeImage.createFromBitmap(pixels, { width: size, height: size, scaleFactor: 2 });
}

module.exports = { trayIcon };
