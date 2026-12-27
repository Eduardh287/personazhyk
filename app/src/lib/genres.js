// Which genre a game is, for the pet's themed scenes. A table of our own, sorted by Steam appid.
// The games come from public sources only, as they stood on 2026-12-26: Steam Charts "Most Played"
// (store.steampowered.com/charts/mostplayed), the Steam store's global "Top Sellers", other entries
// of well-known series, and a few other popular games. Each genre was judged from the game's Steam store page. A game
// that is not here gets the ordinary gaming scene. The pet's rule for a mix: you command many -
// strategy; you play one hero - the other genre. colony: a strategy where one of the staff loses their temper.
const fs = require('node:fs');
const path = require('node:path');

const STEAM = Object.freeze({
  70: 'shooter', // Half-Life
  220: 'shooter', // Half-Life 2
  400: 'puzzle', // Portal
  440: 'shooter', // Team Fortress 2
  550: 'shooter', // Left 4 Dead 2
  570: 'rpg', // Dota 2
  620: 'puzzle', // Portal 2
  730: 'shooter', // Counter-Strike 2
  4000: 'survival', // Garry's Mod
  8930: 'strategy', // Sid Meier's Civilization V
  20900: 'rpg', // The Witcher: Enhanced Edition Director's Cut
  20920: 'rpg', // The Witcher 2: Assassins of Kings Enhanced Edition
  22300: 'rpg', // Fallout 3
  22320: 'rpg', // The Elder Scrolls III: Morrowind Game of the Year Edition
  22370: 'rpg', // Fallout 3: Game of the Year Edition
  39210: 'rpg', // FINAL FANTASY XIV Online
  48700: 'strategy', // Mount & Blade: Warband
  105600: 'survival', // Terraria
  108600: 'survival', // Project Zomboid
  203770: 'strategy', // Crusader Kings II
  214950: 'strategy', // Total War: ROME II - Emperor Edition
  216150: 'rpg', // MapleStory
  221100: 'survival', // DayZ
  227300: 'racing', // Euro Truck Simulator 2
  230410: 'shooter', // Warframe
  236850: 'strategy', // Europa Universalis IV
  238320: 'horror', // Outlast
  238960: 'rpg', // Path of Exile
  239140: 'horror', // Dying Light
  242760: 'survival', // The Forest
  244210: 'racing', // Assetto Corsa
  251570: 'survival', // 7 Days to Die
  252490: 'survival', // Rust
  252950: 'sports', // Rocket League
  255710: 'strategy', // Cities: Skylines
  257510: 'puzzle', // The Talos Principle
  261550: 'strategy', // Mount & Blade II: Bannerlord
  264710: 'survival', // Subnautica
  266410: 'racing', // iRacing
  270880: 'racing', // American Truck Simulator
  271590: 'shooter', // Grand Theft Auto V Legacy
  275850: 'survival', // No Man's Sky
  281990: 'strategy', // Stellaris
  284160: 'racing', // BeamNG.drive
  286690: 'shooter', // METRO 2033 Redux
  287390: 'shooter', // METRO Last Light Redux
  289070: 'strategy', // Sid Meier’s Civilization VI
  292030: 'rpg', // The Witcher 3: Wild Hunt — Remastered
  294100: 'colony', // RimWorld
  306130: 'rpg', // The Elder Scrolls Online
  311210: 'shooter', // Call of Duty: Black Ops III
  322330: 'survival', // Don't Starve Together
  323190: 'strategy', // Frostpunk
  335300: 'rpg', // DARK SOULS II: Scholar of the First Sin
  359550: 'shooter', // Tom Clancy's Rainbow Six Siege
  361420: 'survival', // ASTRONEER
  373420: 'rpg', // Divinity: Original Sin - Enhanced Edition
  374320: 'rpg', // DARK SOULS III
  376210: 'survival', // The Isle
  377160: 'rpg', // Fallout 4
  379720: 'shooter', // DOOM
  381210: 'horror', // Dead by Daylight
  394360: 'strategy', // Hearts of Iron IV
  412020: 'shooter', // Metro Exodus
  413150: 'survival', // Stardew Valley
  414700: 'horror', // Outlast 2
  418370: 'horror', // Resident Evil 7 Biohazard
  427520: 'survival', // Factorio
  435150: 'rpg', // Divinity: Original Sin 2 - Definitive Edition
  489830: 'rpg', // The Elder Scrolls V: Skyrim Special Edition
  526870: 'survival', // Satisfactory
  529340: 'strategy', // Victoria 3
  534380: 'horror', // Dying Light 2 Stay Human: Reloaded Edition
  553850: 'shooter', // HELLDIVERS 2
  570940: 'rpg', // DARK SOULS: REMASTERED
  578080: 'shooter', // PUBG: BATTLEGROUNDS
  582010: 'rpg', // Monster Hunter: World
  582660: 'rpg', // Black Desert
  594650: 'shooter', // Hunt: Showdown 1896
  648800: 'survival', // Raft
  668580: 'shooter', // Atomic Heart
  690790: 'racing', // DiRT Rally 2.0
  714010: 'shooter', // Aimlabs
  739630: 'horror', // Phasmophobia
  779340: 'strategy', // Total War: THREE KINGDOMS
  782330: 'shooter', // DOOM Eternal
  805550: 'racing', // Assetto Corsa Competizione
  813780: 'strategy', // Age of Empires II: Definitive Edition
  835960: 'puzzle', // The Talos Principle 2
  848450: 'survival', // Subnautica: Below Zero
  883710: 'horror', // Resident Evil 2
  892970: 'survival', // Valheim
  933110: 'strategy', // Age of Empires III: Definitive Edition
  949230: 'strategy', // Cities: Skylines II
  952060: 'horror', // Resident Evil 3
  960090: 'strategy', // Bloons TD 6
  962130: 'survival', // Grounded
  976730: 'shooter', // Halo: The Master Chief Collection
  990080: 'rpg', // Hogwarts Legacy
  1086940: 'rpg', // Baldur's Gate 3
  1091500: 'rpg', // Cyberpunk 2077
  1142710: 'strategy', // Total War: WARHAMMER III
  1144200: 'shooter', // Ready or Not
  1145350: 'rpg', // Hades II
  1149460: 'survival', // ICARUS
  1151340: 'rpg', // Fallout 76
  1158310: 'strategy', // Crusader Kings III
  1172470: 'shooter', // Apex Legends
  1172710: 'survival', // Dune: Awakening
  1174180: 'shooter', // Red Dead Redemption 2
  1196590: 'horror', // Resident Evil Village
  1203620: 'survival', // Enshrouded
  1222680: 'racing', // Need for Speed Heat
  1229490: 'shooter', // ULTRAKILL
  1237970: 'shooter', // Titanfall 2
  1238810: 'shooter', // Battlefield V
  1238840: 'shooter', // Battlefield 1
  1238860: 'shooter', // Battlefield 4
  1240440: 'shooter', // Halo Infinite
  1245620: 'rpg', // ELDEN RING
  1281930: 'survival', // tModLoader
  1282100: 'shooter', // REMNANT II
  1285190: 'shooter', // Borderlands 4
  1293830: 'racing', // Forza Horizon 4
  1295660: 'strategy', // Sid Meier's Civilization VII
  1304930: 'horror', // The Outlast Trials
  1326470: 'survival', // Sons Of The Forest
  1361210: 'shooter', // Warhammer 40,000: Darktide
  1374490: 'survival', // RuneScape: Dragonwilds
  1407200: 'shooter', // World of Tanks
  1422450: 'shooter', // Deadlock
  1446780: 'rpg', // MONSTER HUNTER RISE
  1449560: 'shooter', // Metro Exodus
  1454890: 'shooter', // Titanfall­
  1462040: 'rpg', // FINAL FANTASY VII REMAKE INTERGRADE
  1466860: 'strategy', // Age of Empires IV: Anniversary Edition
  1517290: 'shooter', // Battlefield 2042
  1551360: 'racing', // Forza Horizon 5
  1593500: 'rpg', // God of War
  1601580: 'strategy', // Frostpunk 2
  1623730: 'survival', // Palworld
  1627720: 'rpg', // Lies of P
  1643320: 'shooter', // S.T.A.L.K.E.R. 2: Heart of Chornobyl
  1665460: 'sports', // eFootball
  1671210: 'rpg', // DELTARUNE
  1687950: 'rpg', // Persona 5 Royal
  1693980: 'horror', // Dead Space
  1771300: 'rpg', // Kingdom Come: Deliverance II
  1799840: 'rpg', // Queen's Domain
  1808500: 'shooter', // ARC Raiders
  1818450: 'shooter', // STALZONE
  1846380: 'racing', // Need for Speed Unbound
  1849250: 'racing', // EA SPORTS WRC
  1867240: 'shooter', // WARDOGS
  1888930: 'horror', // The Last of Us Part I
  1903340: 'rpg', // Clair Obscur: Expedition 33
  1934680: 'strategy', // Age of Mythology: Retold
  1938090: 'shooter', // Call of Duty
  1962663: 'shooter', // Call of Duty: Warzone
  1962700: 'survival', // Subnautica 2
  2050650: 'horror', // Resident Evil 4
  2054970: 'rpg', // Dragon's Dogma 2
  2073620: 'shooter', // Arena Breakout: Infinite
  2075800: 'strategy', // STAR WARS Zero Company
  2108330: 'racing', // F1 23
  2124490: 'horror', // SILENT HILL 2
  2139460: 'survival', // Once Human
  2161700: 'rpg', // Persona 3 Reload
  2183900: 'shooter', // Warhammer 40,000: Space Marine 2
  2186680: 'rpg', // Warhammer 40,000: Rogue Trader
  2195250: 'sports', // EA SPORTS FC 24
  2246340: 'rpg', // Monster Hunter Wilds
  2272360: 'strategy', // Warhammer 40,000: Dawn of War IV
  2322010: 'rpg', // God of War Ragnarök
  2338770: 'sports', // NBA 2K24
  2344520: 'rpg', // Diablo IV
  2357570: 'shooter', // Overwatch
  2358720: 'rpg', // Black Myth: Wukong
  2399830: 'survival', // ARK: Survival Ascended
  2406770: 'shooter', // Bodycam
  2440510: 'racing', // Forza Motorsport
  2483190: 'racing', // Forza Horizon 6
  2488620: 'racing', // F1 24
  2507950: 'shooter', // Delta Force
  2531310: 'horror', // The Last of Us Part II Remastered
  2584270: 'rpg', // Mortal Shell II
  2622380: 'rpg', // ELDEN RING NIGHTREIGN
  2623190: 'rpg', // The Elder Scrolls IV: Oblivion Remastered
  2661300: 'survival', // Grounded 2
  2669320: 'sports', // EA SPORTS FC 25
  2694490: 'rpg', // Path of Exile 2
  2767030: 'shooter', // Marvel Rivals
  2769570: 'rpg', // Fable
  2807960: 'shooter', // Battlefield 6
  2878980: 'sports', // NBA 2K25
  2909400: 'rpg', // FINAL FANTASY VII REBIRTH
  2947440: 'horror', // SILENT HILL f
  2958130: 'strategy', // Jurassic World Evolution 3
  2963950: 'rpg', // Persona 4 Revival
  3010850: 'shooter', // Gears of War: E-Day
  3017860: 'shooter', // DOOM: The Dark Ages
  3058630: 'racing', // Assetto Corsa EVO
  3059520: 'racing', // F1 25
  3065800: 'shooter', // Marathon
  3124540: 'shooter', // Far Far West
  3156770: 'shooter', // Witchfire
  3219030: 'strategy', // Planet Zoo 2
  3240220: 'shooter', // Grand Theft Auto V Enhanced
  3241660: 'horror', // R.E.P.O.
  3259780: 'rpg', // FINAL FANTASY RESONANCE
  3321460: 'rpg', // Crimson Desert Enhanced
  3405690: 'sports', // EA SPORTS FC 26
  3450310: 'strategy', // Europa Universalis V
  3489700: 'rpg', // Stellar Blade
  3513350: 'rpg', // Wuthering Waves
  3564740: 'rpg', // Where Winds Meet
  3585490: 'shooter', // Standard Procedures
  3669870: 'rpg', // CONTROL Resonant
  3751260: 'rpg', // The Blood of Dawnwalker
  3764200: 'horror', // Resident Evil Requiem
  3932890: 'shooter', // Escape from Tarkov
  3940610: 'sports', // EA SPORTS Madden NFL 27
  4078430: 'racing', // STAR WARS: Galactic Racer
  4080220: 'sports', // EA SPORTS FC 27
  4115450: 'rpg', // Phantom Blade Zero
  4356430: 'sports', // NBA 2K27
  4435490: 'shooter', // Call of Duty: Modern Warfare 4
  4530370: 'sports', // Football Manager 27
  4576490: 'survival', // Casualties: Unknown
  5246700: 'strategy', // Defilade
});

// Games outside Steam, by the name of the exe or by their folder.
const EXES = Object.freeze({
  'sc2_x64.exe': 'strategy',
  'league of legends.exe': 'rpg',
  'genshinimpact.exe': 'rpg',
  'fortniteclient-win64-shipping.exe': 'shooter',
  'valorant.exe': 'shooter',
  'valorant-win64-shipping.exe': 'shooter',
  'worldoftanks.exe': 'shooter',
  'minecraft.windows.exe': 'survival',
});
const FOLDERS = Object.freeze({
  '\\riot games\\league of legends\\': 'rpg',
  '\\riot games\\valorant\\': 'shooter',
});

// A Steam game's exe: its library and the game's folder in it.
const IN_LIBRARY = /^(.*[\\/]steamapps)[\\/]common[\\/]([^\\/]+)[\\/]/i;
const MANIFEST = /^appmanifest_(\d+)\.acf$/i;
// The one field read from a manifest. The rest, the account's among it, is left alone.
const INSTALL_DIR = /^\s*"installdir"\s+"([^"]*)"/im;

const RETRY = 30 * 1000; // ms before a lookup that found nothing is made again

// The appid of the game installed in this folder of the library, or null. Throws when the library
// cannot be read.
function appIdOf(library, folder, files) {
  let first = null; // games may share a folder: Half-Life holds Counter-Strike 1.6 too
  for (const name of files.readdirSync(library)) {
    const id = MANIFEST.exec(name)?.[1];
    if (!id) continue;
    let dir;
    try {
      dir = INSTALL_DIR.exec(files.readFileSync(path.join(library, name), 'utf8'))?.[1];
    } catch {
      continue; // Steam is writing it: the others can still be read
    }
    if (dir?.toLowerCase() !== folder.toLowerCase()) continue;
    if (Object.hasOwn(STEAM, id)) return Number(id);
    first ??= Number(id);
  }
  return first;
}

const own = (table, key) => (Object.hasOwn(table, key) ? table[key] : null);

// genreOf(exe) -> a genre of the table, or null. A game that has been found is not looked up again;
// one that has not been (the library or its manifest cannot be read just now) after a while.
function createGenres({ files = fs, now = Date.now } = {}) {
  const found = new Map(); // library|folder -> appid
  const failed = new Map(); // library|folder -> when it was not found

  function genreOf(exe) {
    const full = String(exe ?? '');
    const low = full.toLowerCase().replace(/\//g, '\\');
    const steam = IN_LIBRARY.exec(full);
    if (!steam) {
      const folder = Object.keys(FOLDERS).find((part) => low.includes(part));
      return own(EXES, low.split('\\').pop()) ?? (folder ? FOLDERS[folder] : null);
    }
    const [, library, folder] = steam;
    const key = `${library}|${folder}`.toLowerCase();
    if (!found.has(key)) {
      // Either way round: the clock may have been set back.
      if (Math.abs(now() - (failed.get(key) ?? -Infinity)) < RETRY) return null;
      let id = null;
      try {
        id = appIdOf(library, folder, files);
      } catch {
        // as not found
      }
      if (id === null) {
        failed.set(key, now());
        return null;
      }
      failed.delete(key);
      found.set(key, id);
    }
    return own(STEAM, found.get(key));
  }

  return { genreOf };
}

module.exports = { RETRY, STEAM, EXES, FOLDERS, createGenres };
