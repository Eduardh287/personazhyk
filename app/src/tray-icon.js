const { nativeImage } = require('electron');
const { petRects } = require('./pet');

// Draws the pet into a square bitmap (size / 18 pixels per cell), so no image files are needed.
function trayIcon(color, size = 36, scaleFactor = 2) {
  const k = size / 18;
  const pixels = Buffer.alloc(size * size * 4);
  for (const [x, y, w, h, fill] of petRects({ color })) {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(fill.slice(i, i + 2), 16));
    for (let py = Math.round((y + 4) * k); py < Math.round((y + h + 4) * k); py++) {
      for (let px = Math.round(x * k); px < Math.round((x + w) * k); px++) {
        pixels.set([b, g, r, 255], (py * size + px) * 4);
      }
    }
  }
  return nativeImage.createFromBitmap(pixels, { width: size, height: size, scaleFactor });
}

module.exports = { trayIcon };
