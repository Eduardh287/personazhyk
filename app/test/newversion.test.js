const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const v = require('../src/lib/newversion');

const OLD = 'a'.repeat(40);
const NEW = 'b'.repeat(40);
const list = [{ sha: NEW }, { sha: OLD }];

test('a packed copy is newer only when its commit is found further down the list', async () => {
  const build = (commit) => ({ commit, archive: true });
  assert.strictEqual(await v.newerThan(build(OLD.slice(0, 7)), list), NEW);
  assert.strictEqual(await v.newerThan(build(NEW.slice(0, 7)), list), '');
  assert.strictEqual(await v.newerThan(build('c'.repeat(7)), list), null);
  await assert.rejects(v.newerThan(build(OLD), { message: 'rate limit' }));
});

test('a clone with commits of its own on top of main is not told of a new version', async () => {
  assert.strictEqual(await v.newerThan({ commit: 'c'.repeat(40), has: async () => true }, list), '');
  assert.strictEqual(await v.newerThan({ commit: OLD, has: async () => false }, list), NEW);
});

test('the installed commit comes from build-info.json or git, and is never guessed', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pet-version-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const appDir = path.join(root, 'app');
  fs.mkdirSync(appDir);
  const info = (commit) => fs.writeFileSync(path.join(appDir, 'build-info.json'), JSON.stringify({ commit }));
  assert.strictEqual(await v.installedBuild({ appDir, git: 'git' }), null);
  info('abc1234');
  assert.deepStrictEqual(await v.installedBuild({ appDir, git: 'git' }), { commit: 'abc1234', archive: true });
  for (const odd of ['', 'abc1234+зміни', 'main']) {
    info(odd);
    assert.strictEqual(await v.installedBuild({ appDir, git: 'git' }), null, odd);
  }
  fs.mkdirSync(path.join(root, '.git'));
  const exec = async (git, args) => (args[1] === '--show-toplevel' ? `${root}\n` : `${OLD}\n`);
  assert.strictEqual((await v.installedBuild({ appDir, git: 'git', exec })).commit, OLD);
  assert.strictEqual(await v.installedBuild({ appDir, git: null }), null);
});

test('asked once a day, not while off or paused, and remembered for the same copy', async () => {
  let asked = 0;
  const get = async () => { asked += 1; return list; };
  const build = async () => ({ commit: OLD, archive: true });
  const check = v.createVersionCheck({ build, get });
  assert.strictEqual(check.update({ enabled: false, now: 0 }), null);
  assert.strictEqual(check.update({ enabled: true, paused: true, now: 0 }), null);
  await check.update({ enabled: true, now: 1000 });
  assert.deepStrictEqual([asked, check.newer()], [1, true]);
  assert.strictEqual(check.update({ enabled: true, now: 2000 }), null);
  // The parcel comes first; once brought, the sign reminds once a day.
  assert.strictEqual(check.due(2000).name, 'parcel');
  assert.strictEqual(check.done('parcel', 2000), true);
  assert.strictEqual(check.due(3000), null);
  assert.strictEqual(check.due(2000 + v.EVERY).name, 'sign');
  check.shown('sign', 2000 + v.EVERY);
  assert.strictEqual(check.due(3000 + v.EVERY), null);
  await check.update({ enabled: true, now: 1000 + v.EVERY });
  assert.strictEqual(asked, 2);

  const again = v.createVersionCheck({ state: check.state(), build, get });
  await again.update({ enabled: true, now: 2000 + v.EVERY });
  assert.deepStrictEqual([asked, again.newer()], [2, true]);
  // After an update the old answer says nothing.
  const updated = v.createVersionCheck({ state: check.state(), build: async () => ({ commit: NEW, archive: true }), get });
  await updated.update({ enabled: true, now: 2000 + v.EVERY });
  assert.deepStrictEqual([asked, updated.newer()], [3, false]);
});

test('with no known commit nothing is asked; a failure is tried again later', async () => {
  let asked = 0;
  const get = async () => { asked += 1; throw new Error('offline'); };
  const unknown = v.createVersionCheck({ build: async () => null, get });
  await unknown.update({ enabled: true, now: 0 });
  assert.strictEqual(unknown.update({ enabled: true, now: v.EVERY * 2 }), null);
  assert.deepStrictEqual([asked, unknown.newer()], [0, false]);
  const offline = v.createVersionCheck({ build: async () => ({ commit: OLD, archive: true }), get });
  await offline.update({ enabled: true, now: 0 });
  assert.strictEqual(offline.update({ enabled: true, now: v.AGAIN - 1 }), null);
  await offline.update({ enabled: true, now: v.AGAIN });
  assert.strictEqual(asked, 2);
});

const commit = (sha, message) => ({ sha, commit: { message } });
const MID = 'c'.repeat(40);

test('what is new: the «Новини:» lines of the commits the copy lacks, never their titles', async () => {
  const odd = 'Fix the sign\n\nSome body text\nНовини: Нова\u202e шапка\u0007 <img src=x>\nhttps://evil.example';
  const news = await v.newsOf({ commit: OLD, archive: true }, [
    commit(NEW, odd), commit(MID, `Merge pull request #1\r\n\r\nновини: ${'я'.repeat(500)}\r\nНовини: Нова шапка <img src=x>`),
    commit('d'.repeat(40), 'Plain title, про жучка'), commit('e'.repeat(40), 42),
    commit('a1'.repeat(20), 'Title\n\nНовини: English only\nНовини:\nНе Новини: про це'),
    commit(OLD, 'x\n\nНовини: вже встановлено'), commit('f'.repeat(40), 'x\n\nНовини: ще старіше'),
  ]);
  assert.deepStrictEqual(news, ['Нова шапка <img src=x>', `${'я'.repeat(79)}…`]);
  const many = Array.from({ length: 30 }, (_, i) => commit(i.toString(16).padStart(40, '1'), `t\n\nНовини: пункт ${i}`));
  assert.strictEqual((await v.newsOf({ commit: OLD, archive: true }, many)).length, 5);
  const clone = { commit: OLD, has: async (sha) => sha === MID };
  assert.deepStrictEqual(await v.newsOf(clone, [commit(NEW, 'Новини: нове'), commit(MID, 'Новини: моє')]), ['нове']);
  // What is kept in the settings is cleaned again when read.
  const kept = { at: 1, from: OLD, latest: NEW, news: ['Нова\u202e шапка', 'English', {}, ''], hand: true };
  assert.deepStrictEqual(v.checkFound(kept).news, ['Нова шапка']);
});

test('news kept by an older copy are commit titles and are not shown; its box stays', () => {
  const old = { at: 1, from: OLD, latest: NEW, news: ['Add «Режим»'], delivered: true, arrived: ['Fix «жучок»'] };
  const found = v.checkFound(old);
  assert.deepStrictEqual([found.news, found.arrived, found.delivered], [[], [], true]);
  assert.strictEqual(v.checkFound({ ...old, arrived: null }).arrived, null);
});

test('the only address opened is the project page on GitHub', () => {
  assert.strictEqual(v.DOWNLOAD, 'https://github.com/Eduardh287/personazhyk');
});

test('after the announced update is installed there is a box to unpack, once', async () => {
  const found = { at: 1, from: OLD, latest: NEW, news: ['Нова шапка'], delivered: true, arrived: null };
  const made = (installed, state = found, get = async () => [commit(NEW, 'Новини: Нова шапка'), commit(OLD, 'x')]) =>
    v.createVersionCheck({ state, build: async () => installed, get });
  const packed = made({ commit: NEW.slice(0, 7), archive: true });
  await packed.update({ enabled: true, now: 2 });
  assert.deepStrictEqual([packed.newer(), packed.due(2).name, packed.due(2).note], [false, 'unbox', 'Оновився! Нове:\nНова шапка']);
  // Not unpacked yet: still there after a restart.
  const again = made({ commit: NEW.slice(0, 7), archive: true }, packed.state());
  await again.update({ enabled: true, now: 3 });
  assert.strictEqual(again.due(3).name, 'unbox');
  assert.strictEqual(again.done('unbox', 3), true);
  assert.strictEqual(again.due(4), null);

  // A clone without a network knows it by git.
  const offline = made({ commit: MID, archive: false, has: async () => true }, found, async () => { throw new Error('offline'); });
  await offline.update({ enabled: true, now: 2 });
  assert.strictEqual(offline.due(2).name, 'unbox');

  // A packed copy newer than what was told of.
  const later = made({ commit: MID, archive: true }, found, async () => [commit(MID, 'z'), commit(NEW, 'Новини: Нова шапка')]);
  await later.update({ enabled: true, now: 2 });
  assert.strictEqual(later.due(2).name, 'unbox');

  // A change that is not the update (an older or another commit) unpacks nothing.
  for (const installed of [{ commit: MID, archive: true }, { commit: MID, archive: false, has: async () => false }]) {
    const other = made(installed, found, async () => [commit(NEW, 'Новини: Нова шапка'), commit(MID, 'z')]);
    await other.update({ enabled: true, now: 2 });
    assert.strictEqual(other.due(2).name, 'parcel');
  }
  // Switched off: nothing at all.
  const off = made({ commit: NEW, archive: true });
  off.update({ enabled: false, now: 2 });
  assert.strictEqual(off.due(2), null);
});
