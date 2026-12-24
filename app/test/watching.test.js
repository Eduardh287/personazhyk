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
  const watcher = w.createWatcher();
  assert.strictEqual(watcher.update(video(), 0), null);
  assert.strictEqual(watcher.update(video(), w.START.video).screen, 1);
  assert.strictEqual(watcher.update(quiet, w.START.video + w.GRACE - 1).kind, 'video');
  assert.strictEqual(watcher.update(quiet, w.START.video + w.GRACE), null);
});

test('the video stays on its screen when the user works on the other one', () => {
  const watcher = w.createWatcher();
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
