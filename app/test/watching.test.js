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

test('browser playback is a video, or music if the user says so; music apps stay music', () => {
  const spotify = { app: 'SpotifyAB.SpotifyMusic_x!Spotify', type: 'Music' };
  const chrome = { app: 'Chrome', type: 'Music' }; // browsers say Music for videos too
  assert.deepStrictEqual(w.videoApps({ media: [spotify], display: true }), []);
  assert.deepStrictEqual(w.videoApps({ media: [chrome] }), ['Chrome']);
  assert.deepStrictEqual(w.videoApps({ media: [chrome], display: true }, 'music'), []);
  assert.deepStrictEqual(w.videoApps({ media: [{ app: 'x', type: 'Video' }] }, 'music'), ['x']);
  assert.ok(w.musicPlaying({ media: [spotify] }));
  assert.ok(w.musicPlaying({ media: [chrome] }, 'music'));
  assert.ok(!w.musicPlaying({ media: [chrome] }));
  assert.ok(!w.musicPlaying({ media: [] }));
});

test('a video in a normal window is noticed within two seconds', () => {
  const watcher = w.createWatcher();
  const windowed = video({ display: false });
  assert.strictEqual(watcher.update(windowed, 0), null);
  assert.strictEqual(watcher.due(200), w.START.video - 200);
  assert.ok(w.START.video < 2000);
  assert.strictEqual(watcher.update(windowed, w.START.video).kind, 'video');
  assert.strictEqual(watcher.due(w.START.video), null);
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

test('with "music" only a fullscreen browser is a video, and stays one after a click elsewhere', () => {
  const watcher = w.createWatcher();
  const update = (report, now) => watcher.update(report, now, [], 'music');
  update(video(), 0);
  assert.strictEqual(update(video(), 10000), null);
  assert.ok(watcher.music());
  const full = video({ screens: screens(false, true) });
  update(full, 80000);
  assert.strictEqual(update(full, 90000).kind, 'video');
  const away = { ...full, fg: { exe: 'C:\\code.exe', screen: 0 } };
  assert.strictEqual(update(away, 90000 + 2 * w.GRACE).kind, 'video');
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

test('a browser playing behind another fullscreen program is not a video there', () => {
  const full = (cover) => [{ full: true, cover }];
  const media = [{ app: 'Chrome', type: 'Music' }];
  const slides = { screens: full(22), fg: { exe: 'C:\\POWERPNT.EXE', screen: 0 }, media, display: true };
  const watcher = w.createWatcher();
  watcher.update(slides, 0);
  assert.strictEqual(watcher.update(slides, 10000), null);
  // and a video in a window gets no grace once a presentation covers it
  const windowed = { screens: [{ full: false, cover: 0 }], fg: { exe: 'C:\\chrome.exe', screen: 0 }, media, display: true };
  watcher.update(windowed, 20000);
  assert.strictEqual(watcher.update(windowed, 25000).kind, 'video');
  assert.strictEqual(watcher.update(slides, 26000), null);
  // fullscreen in front it is one, and stays one on its screen
  const theatre = { ...windowed, screens: full(33) };
  watcher.update(theatre, 30000);
  assert.strictEqual(watcher.update(theatre, 35000).screen, 0);
  assert.strictEqual(watcher.update({ ...theatre, fg: { exe: 'C:\\code.exe', screen: 0 } }, 35000 + 2 * w.GRACE).kind, 'video');
});

test('a windowed video is not moved to a screen that another program fills', () => {
  const screens2 = [{ full: false, cover: 0 }, { full: true, cover: 22 }];
  const report = { screens: screens2, fg: { exe: 'C:\\chrome.exe', screen: 0 }, media: [{ app: 'Chrome', type: 'Music' }] };
  const watcher = w.createWatcher();
  watcher.update(report, 0);
  assert.strictEqual(watcher.update(report, 5000).screen, 0);
});

test('choosing "music" ends a browser video at once', () => {
  const report = { screens: screens(), fg: { exe: 'C:\\chrome.exe', screen: 0 }, media: [{ app: 'Chrome', type: 'Music' }] };
  const watcher = w.createWatcher();
  watcher.update(report, 0);
  assert.strictEqual(watcher.update(report, 10000).kind, 'video');
  assert.strictEqual(watcher.update(report, 10100, [], 'music'), null);
  assert.ok(watcher.music());
});

test('tools from Steam and the League client are no games', () => {
  for (const exe of ['C:\\S\\steamapps\\common\\Blender\\blender.exe', 'C:\\S\\steamapps\\common\\wallpaper_engine\\wallpaper64.exe',
    'C:\\S\\steamapps\\common\\OBS Studio\\bin\\64bit\\obs64.exe', 'C:\\Riot Games\\League of Legends\\LeagueClient.exe',
    'C:\\Riot Games\\League of Legends\\LeagueClientUx.exe']) assert.ok(!w.isGame(exe), exe);
  assert.ok(w.isGame('C:\\Riot Games\\League of Legends\\Game\\League of Legends.exe'));
  assert.ok(w.isGame('C:\\S\\steamapps\\common\\Blender\\blender.exe', ['blender.exe']));
});

test('notGames of games.json wins, and the file is not rewritten', (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'pet-games-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const file = path.join(folder, 'games.json');
  const text = '{"games": ["D:/Games"], "notGames": ["editor.exe", 5]}';
  fs.writeFileSync(file, text);
  const list = w.loadGames(file);
  assert.ok(w.isGame('D:\\Games\\a\\a.exe', list));
  assert.ok(!w.isGame('D:\\Games\\a\\editor.exe', list));
  assert.ok(!w.isGame('C:\\S\\steamapps\\common\\X\\editor.exe', list));
  assert.strictEqual(fs.readFileSync(file, 'utf8'), text);
});

test('a session whose monitor is gone ends at once', () => {
  const watcher = w.createWatcher();
  const media = [{ app: 'chrome', type: 'Video' }];
  const two = { screens: [{ full: false }, { full: true, cover: 7 }], fg: { exe: 'C:\\chrome.exe', screen: 1 }, media };
  watcher.update(two, 0);
  assert.strictEqual(watcher.update(two, 2000).screen, 1);
  assert.strictEqual(watcher.update({ screens: [{ full: false }], fg: { exe: '', screen: 0 }, media: [] }, 3000), null);
});

test('the time the computer slept is not watching', () => {
  const watcher = w.createWatcher();
  const report = { screens: [{ full: true, cover: 7 }], fg: { exe: 'D:\\steamapps\\common\\x\\x.exe', screen: 0 }, media: [] };
  watcher.update(report, 0);
  const began = watcher.update(report, 2000).since;
  watcher.update(report, 3000);
  watcher.slept(3 * 60 * 60 * 1000);
  const after = watcher.update(report, 3000 + 3 * 60 * 60 * 1000);
  assert.strictEqual(after.since, began + 3 * 60 * 60 * 1000);
});
