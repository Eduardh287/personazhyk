const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const w = require('../src/lib/watching');

test('games are found by folder or by the user list', () => {
  assert.ok(w.isGame('D:\\SteamLibrary\\steamapps\\common\\Hades\\Hades.exe'));
  assert.ok(w.isGame('C:\\Riot Games\\VALORANT\\live\\VALORANT.exe'));
  assert.ok(!w.isGame('C:\\Riot Games\\Riot Client\\RiotClientServices.exe'));
  assert.ok(!w.isGame('C:\\Program Files (x86)\\Steam\\steam.exe'));
  assert.ok(!w.isGame(''));
  assert.ok(w.isGame('C:\\x\\Minecraft.exe', ['minecraft.exe']));
  assert.ok(w.isGame('E:\\Games\\Foo\\bin\\foo.exe', ['E:/Games/Foo']));
  assert.ok(!w.isGame('E:\\Games\\FooBar\\foo.exe', ['E:\\Games\\Foo']));
});

test('music is not a video', () => {
  const spotify = { app: 'SpotifyAB.SpotifyMusic_x!Spotify', type: 'Music' };
  const chrome = { app: 'Chrome', type: 'Music' }; // browsers say Music for videos too
  assert.deepStrictEqual(w.videoApps({ media: [spotify], display: true }), []);
  assert.deepStrictEqual(w.videoApps({ media: [chrome], display: false }), []);
  assert.deepStrictEqual(w.videoApps({ media: [chrome], display: true }), ['Chrome']);
  assert.deepStrictEqual(w.videoApps({ media: [{ app: 'x', type: 'Video' }] }), ['x']);
  assert.ok(w.musicPlaying({ media: [spotify] }));
  assert.ok(!w.musicPlaying({ media: [] }));
});

const screens = (first = false, second = false) => [{ full: first }, { full: second }];
const video = (extra) => ({ screens: screens(), fg: { exe: 'C:\\chrome.exe', screen: 1 }, media: [{ app: 'Chrome', type: 'Music' }], display: true, ...extra });
const quiet = { screens: screens(), fg: { exe: 'C:\\code.exe', screen: 0 }, media: [], display: false };

test('a video starts after a few seconds and survives a pause', () => {
  const watcher = started();
  assert.strictEqual(watcher.update(video(), 0), null);
  assert.strictEqual(watcher.update(video(), w.START.video).screen, 1);
  assert.strictEqual(watcher.update(quiet, w.START.video + w.GRACE - 1).kind, 'video');
  assert.strictEqual(watcher.update(quiet, w.START.video + w.GRACE), null);
});

test('the video stays on its screen when the user works on the other one', () => {
  const watcher = started();
  watcher.update(video(), 0);
  const elsewhere = video({ fg: { exe: 'C:\\code.exe', screen: 0 } });
  assert.strictEqual(watcher.update(elsewhere, 5000).screen, 1);
  assert.strictEqual(watcher.update({ ...elsewhere, screens: screens(false, true) }, 6000).screen, 1);
});

test('a game keeps its screen while it stays fullscreen, even after Alt+Tab', () => {
  const watcher = w.createWatcher();
  const game = { screens: screens(true), fg: { exe: 'D:\\steamapps\\common\\g\\g.exe', screen: 0 } };
  watcher.update(game, 0);
  assert.strictEqual(watcher.update(game, w.START.game).kind, 'game');
  const away = { ...quiet, screens: screens(true), fg: { exe: 'C:\\code.exe', screen: 1 } };
  const later = w.START.game + 10 * w.GRACE;
  assert.deepStrictEqual(watcher.update(away, later), { kind: 'game', screen: 0, since: w.START.game });
});

test('the games file is created once and tolerates damage', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'pet-games-')), 'games.json');
  assert.deepStrictEqual(w.loadGames(file), []);
  assert.ok(fs.existsSync(file));
  fs.writeFileSync(file, '\uFEFF{"games":["a.exe",5]}');
  assert.deepStrictEqual(w.loadGames(file), ['a.exe']);
  fs.writeFileSync(file, '{oops');
  assert.deepStrictEqual(w.loadGames(file), []);
  assert.strictEqual(fs.readFileSync(file, 'utf8'), '{oops');
});

// A first quiet report, so that the display request is seen turning on.
const started = () => {
  const watcher = w.createWatcher();
  watcher.update(quiet, -10000);
  return watcher;
};

test('app ids that do not look like the exe still find their screen', () => {
  for (const [app, exe] of [
    ['308046B0AF4A39CB', 'C:\\firefox.exe'],
    ['Microsoft.ZuneMusic_8wekyb3d8bbwe!Microsoft.ZuneMusic', 'C:\\Microsoft.Media.Player.exe'],
  ]) {
    const watcher = started();
    const playing = { media: [{ app, type: 'Video' }] };
    watcher.update(video({ ...playing, fg: { exe, screen: 1 } }), 0);
    const elsewhere = video({ ...playing, fg: { exe: 'C:\\winword.exe', screen: 0 } });
    assert.strictEqual(watcher.update(elsewhere, 5000).screen, 1, app);
  }
});

test('a video on an unknown screen does not follow the focus', () => {
  const watcher = started();
  const on = (screen) => video({ fg: { exe: 'C:\\code.exe', screen } });
  watcher.update(on(0), 0);
  assert.strictEqual(watcher.update(on(0), 5000).screen, 0);
  assert.strictEqual(watcher.update(on(1), 6000).screen, 0);
});

test('music is not a video when the display was already kept on', () => {
  const watcher = w.createWatcher();
  const held = { ...quiet, display: true };
  watcher.update(held, 0);
  watcher.update(video(), 60000);
  assert.strictEqual(watcher.update(video(), 70000), null);
  assert.ok(watcher.music());
  // a fullscreen browser is a video all the same
  const full = video({ screens: screens(false, true) });
  watcher.update(full, 80000);
  assert.strictEqual(watcher.update(full, 90000).kind, 'video');
  // and stays one after a click on the other screen
  const away = { ...full, fg: { exe: 'C:\\code.exe', screen: 0 } };
  assert.strictEqual(watcher.update(away, 90000 + 2 * w.GRACE).kind, 'video');
});

test('a request that came long after the music started is not the browser\'s', () => {
  const watcher = started();
  watcher.update(video({ display: false }), 0);
  watcher.update(video(), 60000);
  assert.strictEqual(watcher.update(video(), 70000), null);
});

test('the next video in a row is still a video', () => {
  const watcher = started();
  watcher.update(video(), 0);
  watcher.update(video(), 5000);
  watcher.update(video({ display: false }), 100000);
  watcher.update(video(), 101000);
  assert.strictEqual(watcher.update(video(), 101000 + 2 * w.GRACE).kind, 'video');
});

test('a closed game does not live on in another fullscreen window', () => {
  const full = (cover) => [{ full: true, cover }, { full: false, cover: 0 }];
  const game = { screens: full(11), fg: { exe: 'D:\\steamapps\\common\\g\\g.exe', screen: 0 } };
  const watcher = w.createWatcher();
  watcher.update(game, 0);
  watcher.update(game, w.START.game);
  const other = { ...quiet, screens: full(22), fg: { exe: 'C:\\code.exe', screen: 1 } };
  assert.strictEqual(watcher.update(other, w.START.game + w.GRACE), null);
});
