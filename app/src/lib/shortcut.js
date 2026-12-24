// The desktop shortcut that opens the settings window, and its icon.
const path = require('node:path');

const FILE_NAME = 'Персонажик.lnk';

// An .ico file holding one PNG picture, at most 256 px.
function icoFromPng(png, size) {
  const header = Buffer.alloc(22);
  header.writeUInt16LE(1, 2); // type: icon
  header.writeUInt16LE(1, 4); // one picture
  header.writeUInt8(size % 256, 6);
  header.writeUInt8(size % 256, 7);
  header.writeUInt16LE(1, 10); // planes
  header.writeUInt16LE(32, 12); // bits per pixel
  header.writeUInt32LE(png.length, 14);
  header.writeUInt32LE(header.length, 18);
  return Buffer.concat([header, png]);
}

// Run from source: the target is electron.exe and the app folder is its first argument.
function shortcutSpec({ desktop, execPath, appDir, icon }) {
  return {
    file: path.join(desktop, FILE_NAME),
    options: {
      target: execPath,
      args: `"${appDir}" --launcher`, // a Windows folder name cannot hold a quote
      cwd: appDir,
      description: 'Персонажик: налаштування',
      ...(icon ? { icon, iconIndex: 0 } : {}),
    },
  };
}

module.exports = { FILE_NAME, icoFromPng, shortcutSpec };
