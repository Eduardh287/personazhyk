// Not a Node module: macOS's osascript runs this text (JavaScript for Automation), see mac-watch.js.
// Every two seconds it prints one line with the windows on the screen: owner process, layer and
// rectangle, plus the path of each owner's program. Asking for these needs no permission. Window
// titles (which would need "Screen Recording") are never asked for: only the keys below are read.
ObjC.import('Cocoa');
ObjC.import('CoreGraphics');
ObjC.import('unistd');

const ON_SCREEN = 1 | 16; // on screen only, without the desktop's own elements
const ROUNDS = 300; // then it ends and is started again: what osascript piles up is given back

function windowList() {
  const ref = $.CGWindowListCopyWindowInfo(ON_SCREEN, 0);
  // Releases of macOS differ in how the list has to be turned into an object: try each way.
  const ways = [
    () => ObjC.castRefToObject(ref),
    () => ref,
    () => {
      ObjC.bindFunction('CFMakeCollectable', ['id', ['void *']]);
      return $.CFMakeCollectable(ref);
    },
  ];
  for (const way of ways) {
    try {
      const list = way();
      if (Number.isFinite(Number(list.count))) return list;
    } catch (err) {
      // the next one
    }
  }
  throw new Error('cannot read the list of windows');
}

function run() {
  const out = $.NSFileHandle.fileHandleWithStandardOutput;
  const paths = {};
  for (let round = 0; round < ROUNDS; round++) {
    if ($.getppid() === 1) return; // the pet is gone
    const list = windowList(); // front to back
    const windows = [];
    const seen = {};
    for (let i = 0; i < Number(list.count); i++) {
      const info = list.objectAtIndex(i);
      const value = (key) => ObjC.deepUnwrap(info.objectForKey(key));
      const layer = value('kCGWindowLayer');
      if (layer !== 0 && layer !== 24) continue; // ordinary windows and the menu bar
      const bounds = value('kCGWindowBounds');
      const pid = value('kCGWindowOwnerPID');
      windows.push({ id: value('kCGWindowNumber'), pid, layer, alpha: value('kCGWindowAlpha'), x: bounds.X, y: bounds.Y, width: bounds.Width, height: bounds.Height });
      if (layer !== 0 || pid in seen) continue;
      if (!(pid in paths)) {
        const app = $.NSRunningApplication.runningApplicationWithProcessIdentifier(pid);
        paths[pid] = app.isNil() || app.executableURL.isNil() ? '' : ObjC.unwrap(app.executableURL.path);
      }
      seen[pid] = paths[pid];
    }
    out.writeData($(`${JSON.stringify({ windows, paths: seen })}\n`).dataUsingEncoding($.NSUTF8StringEncoding));
    delay(2);
  }
}
