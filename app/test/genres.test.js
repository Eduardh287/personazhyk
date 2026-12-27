const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { RETRY, STEAM, EXES, FOLDERS, createGenres } = require('../src/lib/genres');
const { FILMS, sceneFor, costumeAt } = require('../src/lib/themes');
const { createWatcher, START } = require('../src/lib/watching');

// A Steam library with the manifests given: [appid, folder].
function library(t, manifests) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pet-steam-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const apps = path.join(dir, 'steamapps');
  fs.mkdirSync(apps);
  for (const [id, folder] of manifests) {
    fs.writeFileSync(path.join(apps, `appmanifest_${id}.acf`), `"AppState"\n{\n\t"appid"\t\t"${id}"\n\t"installdir"\t\t"${folder}"\n}\n`);
  }
  return { apps, exe: (folder) => path.join(apps, 'common', folder, 'bin', 'x.exe') };
}

test('every genre of the table has a scene, and the table is sorted by appid', () => {
  for (const genre of [...Object.values(STEAM), ...Object.values(EXES), ...Object.values(FOLDERS)]) assert.ok(sceneFor(genre), genre);
  const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'lib', 'genres.js'), 'utf8');
  const ids = [...source.matchAll(/^ {2}(\d+): '/gm)].map((m) => Number(m[1]));
  assert.strictEqual(ids.length, Object.keys(STEAM).length);
  assert.deepStrictEqual(ids, [...ids].sort((a, b) => a - b));
  assert.strictEqual(sceneFor('constructor'), null);
  assert.strictEqual(sceneFor(null), null);
});

test('a Steam game is told by the manifest of its folder', (t) => {
  const { exe } = library(t, [[730, 'Shooting'], [105600, 'Digging'], [999999999, 'Unheard']]);
  const { genreOf } = createGenres();
  assert.strictEqual(genreOf(exe('Shooting')), 'shooter');
  assert.strictEqual(genreOf(exe('digging')), 'survival');
  assert.strictEqual(genreOf(exe('Unheard')), null);
  assert.strictEqual(genreOf(exe('NoManifest')), null);
});

// A library with one manifest, whose clock and troubles the test sets.
function troubled() {
  const state = { at: 1000000, library: false, manifest: false, listed: 0, read: [] };
  const files = {
    readdirSync: () => {
      state.listed += 1;
      if (state.library) throw new Error('unreadable');
      return ['libraryfolders.vdf', 'common', 'appmanifest_294100.acf'];
    },
    readFileSync: (file) => {
      state.read.push(file);
      if (state.manifest) throw new Error('busy');
      return '"AppState" { \n "LastOwner" "1" \n "installdir" "Colony" \n }';
    },
  };
  const { genreOf } = createGenres({ files, now: () => state.at });
  return { state, look: () => genreOf('D:\\Lib\\steamapps\\common\\Colony\\a.exe') };
}

test('only the manifests of that library are read, and a found game once', () => {
  const { state, look } = troubled();
  assert.strictEqual(look(), 'colony');
  state.at += RETRY * 10;
  assert.strictEqual(look(), 'colony');
  assert.strictEqual(state.listed, 1);
  assert.strictEqual(state.read.length, 1);
  assert.ok(state.read[0].endsWith('appmanifest_294100.acf'));
});

for (const trouble of ['library', 'manifest']) {
  test(`a ${trouble} that cannot be read is tried again after a while, not at once`, () => {
    const { state, look } = troubled();
    state[trouble] = true;
    assert.strictEqual(look(), null);
    state[trouble] = false;
    state.at += RETRY - 1;
    assert.strictEqual(look(), null);
    assert.strictEqual(state.listed, 1);
    state.at += 1;
    assert.strictEqual(look(), 'colony');
    assert.strictEqual(state.listed, 2);
  });
}

test('a clock set back does not hold the next try off', () => {
  const { state, look } = troubled();
  state.library = true;
  look();
  state.library = false;
  state.at -= RETRY * 100;
  assert.strictEqual(look(), 'colony');
});

test('games outside Steam are told by exe or folder', () => {
  const { genreOf } = createGenres();
  assert.strictEqual(genreOf('C:\\Riot Games\\VALORANT\\live\\ShooterGame\\Binaries\\Win64\\VALORANT-Win64-Shipping.exe'), 'shooter');
  assert.strictEqual(genreOf('C:/Riot Games/League of Legends/Game/x.exe'), 'rpg');
  assert.strictEqual(genreOf('E:\\x\\GenshinImpact.exe'), 'rpg');
  assert.strictEqual(genreOf('C:\\x\\notepad.exe'), null);
  assert.strictEqual(genreOf(null), null);
  assert.strictEqual(genreOf('constructor'), null);
});

test('the watcher remembers the exe of the game, also after Alt+Tab', () => {
  const watcher = createWatcher();
  const screens = [{ full: true, cover: 5 }];
  const exe = 'D:\\steamapps\\common\\A\\a.exe';
  const playing = { screens, fg: { exe, screen: 0 } };
  watcher.update(playing, 0);
  watcher.update(playing, START.game);
  assert.strictEqual(watcher.game(), exe);
  watcher.update({ screens, fg: { exe: 'C:\\x\\chat.exe', screen: 0 } }, START.game + 1000);
  assert.strictEqual(watcher.game(), exe);
});

test('a film costume is worn from the first day in cinemas for six weeks', () => {
  assert.strictEqual(costumeAt(new Date(2026, 11, 16, 23, 59)), '');
  assert.strictEqual(costumeAt(new Date(2026, 11, 17)), 'warlord');
  assert.strictEqual(costumeAt(new Date(2027, 0, 27, 23, 59)), 'warlord');
  assert.strictEqual(costumeAt(new Date(2027, 0, 28)), '');
  assert.strictEqual(costumeAt(new Date(2027, 11, 20)), '');
  for (const { from, days, costume } of FILMS) {
    assert.match(from, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(days > 0 && costume);
  }
});

test('Fallout 3 is a role-playing game; of two games in one folder the known one counts', (t) => {
  assert.deepStrictEqual([STEAM[22300], STEAM[22370]], ['rpg', 'rpg']);
  const { exe } = library(t, [[10, 'Half-Life'], [70, 'Half-Life']]);
  assert.strictEqual(createGenres().genreOf(exe('Half-Life')), 'shooter');
});
