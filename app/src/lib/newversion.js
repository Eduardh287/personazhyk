// Is there a commit on GitHub newer than the installed one? Asked once a day, while switched on.
// What is sent: a request for the public list of commits with a generic User-Agent, no token and
// nothing about the user or the installed copy; GitHub sees the IP address, as with any request.
// Nothing is downloaded or installed. There are no version numbers, only commits: «what is new» is
// written by hand before a release, as lines «Новини: …» in the messages of the commits, and read
// from the same answer. That is still somebody else's text from the network: cut short, cleaned,
// and only ever shown as plain text. Commit titles are never shown.
const fs = require('node:fs');
const https = require('node:https');
const path = require('node:path');
const { findGit } = require('./programs');
const { run } = require('./update');

const COMMITS = 'https://api.github.com/repos/Eduardh287/personazhyk/commits?sha=main&per_page=100';
const EVERY = 24 * 60 * 60 * 1000;
const AGAIN = 3 * 60 * 60 * 1000; // after a failure
const MOST = 3 * 1024 * 1024;
const HASH = /^[0-9a-f]{7,40}$/;
const SHA = /^[0-9a-f]{40}$/;
// The only page «Завантажити» opens. Never an address from the answer.
const DOWNLOAD = 'https://github.com/Eduardh287/personazhyk';
const NEWS_MOST = 5;
const NEWS_LONG = 80;
const NEWS_LINE = /^\s*Новини:(.*)$/iu;
const UKRAINIAN = /[а-щьюяєіїґ]/iu;

// The first line of a text, without control and direction characters, cut short.
function subject(message) {
  if (typeof message !== 'string') return '';
  const line = [...message.split(/[\r\n\u2028\u2029]/)[0].replace(/\p{C}/gu, ' ').replace(/\s+/g, ' ').trim()];
  return line.length > NEWS_LONG ? `${line.slice(0, NEWS_LONG - 1).join('')}…` : line.join('');
}

// Cleaned lines of news; one without a Ukrainian letter is not ours.
const cleanNews = (value) => (Array.isArray(value) ? value : []).map(subject)
  .filter((line) => UKRAINIAN.test(line)).slice(0, NEWS_MOST);

// The lines «Новини: …» of a commit message.
const newsIn = (message) => (typeof message === 'string' ? message.split(/[\r\n\u2028\u2029]+/) : [])
  .map((line) => NEWS_LINE.exec(line)?.[1]).filter(Boolean);

// The news of the newest commits the installed copy lacks, each line once.
async function newsOf(build, list) {
  const news = [];
  for (const item of list.filter((c) => SHA.test(c?.sha))) {
    if (build.archive ? item.sha.startsWith(build.commit) : await build.has(item.sha)) break;
    news.push(...cleanNews(newsIn(item.commit?.message)).filter((line) => !news.includes(line)));
    if (news.length >= NEWS_MOST) break;
  }
  return news.slice(0, NEWS_MOST);
}

function getList(url = COMMITS) {
  return new Promise((resolve, reject) => {
    const headers = { 'User-Agent': 'update-check', Accept: 'application/vnd.github+json' };
    const req = https.get(url, { headers, signal: AbortSignal.timeout(15000) }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        body += chunk;
        if (body.length > MOST) req.destroy(new Error('answer too long'));
      });
      res.on('error', reject);
      res.on('end', () => {
        try {
          if (res.statusCode !== 200) throw new Error(`status ${res.statusCode}`);
          resolve(JSON.parse(body));
        } catch (err) {
          reject(err);
        }
      });
    });
    req.on('error', reject);
  });
}

// What is installed: { commit, archive, has(sha) } or null where it cannot be told. A packed copy
// says it in build-info.json (one built with local changes does not count), a clone is asked by git.
async function installedBuild({ appDir, git = findGit(), exec = run }) {
  const root = path.dirname(appDir);
  if (!fs.existsSync(path.join(root, '.git'))) {
    try {
      const { commit } = JSON.parse(fs.readFileSync(path.join(appDir, 'build-info.json'), 'utf8'));
      return HASH.test(commit) ? { commit, archive: true } : null;
    } catch {
      return null;
    }
  }
  if (!git) return null;
  try {
    const ask = async (...args) => (await exec(git, args, root, 15000)).trim();
    const real = (p) => fs.realpathSync.native(p).toLowerCase();
    if (real(await ask('rev-parse', '--show-toplevel')) !== real(root)) return null;
    const commit = await ask('rev-parse', 'HEAD');
    if (!SHA.test(commit)) return null;
    return { commit, archive: false, has: (sha) => ask('merge-base', '--is-ancestor', sha, 'HEAD').then(() => true, () => false) };
  } catch {
    return null;
  }
}

// The newest commit's sha when the installed copy lacks it, '' when it does not, null when unknown.
async function newerThan(build, list) {
  const shas = (Array.isArray(list) ? list : []).map((c) => c?.sha).filter((sha) => SHA.test(sha));
  if (shas.length === 0) throw new Error('unknown answer');
  const [latest] = shas;
  if (latest.startsWith(build.commit)) return '';
  // A packed copy knows only its own commit: it must be in the list, or nothing can be said.
  if (build.archive) return shas.some((sha) => sha.startsWith(build.commit)) ? latest : null;
  return await build.has(latest) ? '' : latest; // a clone may have commits of its own on top
}

// news: what is new in `latest`; delivered: the parcel has been brought; arrived: the news of an
// update that has been installed since and not yet unpacked, or null.
// hand: the news is hand-written. Without it, it was kept by an older copy and holds commit titles.
const NEW_FOUND = Object.freeze({ at: 0, from: '', latest: '', news: Object.freeze([]), delivered: false, arrived: null, hand: true });

function checkFound(value) {
  const ok = Number.isFinite(value?.at) && HASH.test(value.from) && (value.latest === '' || SHA.test(value.latest));
  if (!ok) return { ...NEW_FOUND };
  const news = (lines) => (value.hand === true ? cleanNews(lines) : []);
  return {
    at: value.at, from: value.from, latest: value.latest, news: news(value.news),
    delivered: value.delivered === true, arrived: Array.isArray(value.arrived) ? news(value.arrived) : null, hand: true,
  };
}

// state: what the last check found, kept in the settings. build: () => installedBuild(...).
function createVersionCheck({ state = NEW_FOUND, build, get = getList, onChange = () => {} }) {
  let kept = state;
  let installed; // undefined until asked
  let on = false;
  let next = 0;
  let asking = false;
  let shownAt = -Infinity;

  async function look(now) {
    try {
      if (installed === undefined) {
        installed = await build();
        // What was found for this very copy still holds; after an update it does not.
        if (installed && kept.from === installed.commit && now - kept.at >= 0 && now - kept.at < EVERY) {
          next = kept.at + EVERY;
          return;
        }
      }
      if (!installed) {
        next = Infinity; // nothing to compare with: nothing is asked
        return;
      }
      // Was the update that was told of installed since? Then there is a box to unpack.
      const arrive = () => { kept = { ...NEW_FOUND, from: installed.commit, arrived: kept.news }; };
      const other = () => kept.latest !== '' && kept.from !== installed.commit;
      if (other() && (kept.latest.startsWith(installed.commit) || await installed.has?.(kept.latest))) arrive();
      const list = await get();
      const latest = await newerThan(installed, list) ?? '';
      // A packed copy may be newer than what was told of: then it stands above it in the list.
      if (other() && installed.archive) {
        const mine = list.findIndex((c) => c?.sha?.startsWith(installed.commit));
        if (mine >= 0 && mine <= list.findIndex((c) => c?.sha === kept.latest)) arrive();
      }
      const same = kept.from === installed.commit;
      kept = {
        at: now, from: installed.commit, latest, news: latest ? await newsOf(installed, list) : [],
        delivered: same && latest !== '' && kept.delivered, arrived: same ? kept.arrived : null, hand: true,
      };
      next = now + EVERY;
    } catch {
      next = now + AGAIN; // offline or refused: quietly later
    }
  }

  // Called often. Returns the request, for the tests.
  function update({ enabled, paused = false, now }) {
    on = enabled;
    if (next !== Infinity && next - now > EVERY) next = now; // the clock was set back
    if (!enabled || paused || asking || now < next) return null;
    asking = true;
    return look(now).finally(() => {
      asking = false;
      onChange();
    });
  }

  const here = () => on && Boolean(installed) && kept.from === installed.commit;
  const newer = () => here() && kept.latest !== '';

  // What the pet has to show now, as a reaction for brain.js; or null. After an update the box is
  // unpacked; a new version is brought once as a parcel, then the sign reminds once a day.
  function due(now) {
    if (here() && kept.arrived) {
      const [first] = kept.arrived;
      const line = first && [...first].length > 36 ? `${[...first].slice(0, 35).join('')}…` : first;
      return { name: 'unbox', ms: 10000, note: line ? `Оновився! Нове:\n${line}` : 'Оновився!' };
    }
    if (!newer()) return null;
    if (!kept.delivered) return { name: 'parcel', ms: 5000, note: 'Є оновлення!', walk: 'herald' };
    return now - shownAt >= EVERY ? { name: 'sign', ms: 15000, note: 'Є оновлення!' } : null;
  }
  const shown = (name, now) => { if (name === 'sign') shownAt = now; };

  // The scene was shown to its end. True: there is something new to keep.
  function done(name, now) {
    if (name === 'parcel') {
      if (!newer() || kept.delivered) return false;
      kept = { ...kept, delivered: true };
      shownAt = now; // the reminder is for another day
    } else if (name === 'unbox') kept = { ...kept, arrived: null };
    else return false;
    return true;
  }

  return { update, newer, due, shown, done, state: () => kept, news: () => kept.news, archive: () => Boolean(installed?.archive) };
}

module.exports = { EVERY, AGAIN, DOWNLOAD, NEW_FOUND, checkFound, getList, installedBuild, newerThan, newsOf, createVersionCheck };
