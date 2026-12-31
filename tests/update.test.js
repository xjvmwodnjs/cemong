'use strict';
// 새 판을 스스로 받아 갈아입기: 무엇을 믿는가, 어떻게 받는가, 언제 갈아입는가. 담당자 쪽 도구와 도우미는 update-release.test.js에 있다.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { openRelease, readList, digest, NEED } = require('../app/main/update/envelope');
const { folderSource, PART, LATE } = require('../app/main/update/source');
const { fetchFile } = require('../app/main/update/fetch');
const { createUpdater, TRIES } = require('../app/main/update/service');
const { pair, temp, put, read, json, makeApp, publish } = require('./helpers/release');

const HOUR = 3600000;
const keys = pair();
const card = (more = {}) => ({ schema: 1, turn: 5, release: 200, version: '1.1.0', list: { sha256: 'a'.repeat(64), size: 10 }, share: 100, over: 0, hold: false, bad: [], notes: '', ...more });
const letter = (payload, by = keys) => JSON.stringify({ version: '1.1.0', ...by.seal(payload) });

test('담당의 서명이 있는 안내문만 믿는다', () => {
  assert.equal(openRelease(letter(card()), keys.key).ok, true);
  const good = JSON.parse(letter(card()));
  const swapped = { ...good, sealed: Buffer.from(JSON.stringify(card({ release: 999 }))).toString('base64') };
  for (const [text, why, key = keys.key] of [
    ['', 'none'], ['글', 'none'], ['x'.repeat(300000), 'none'], [JSON.stringify({ version: '9.9.9', path: 'x' }), 'unsigned'],
    [JSON.stringify(swapped), 'forged'], [letter(card(), pair()), 'forged'], [JSON.stringify({ ...good, sign: '' }), 'forged'], [JSON.stringify(good), 'forged', ''], [JSON.stringify(good), 'forged', '엉뚱한 글'],
    [letter(card({ schema: 2 })), 'shape'], [letter('{'), 'shape'], [letter(card({ version: '1.1.0-x' })), 'shape'], [letter(card({ list: { sha256: '../x', size: 1 } })), 'shape'], [letter(card({ share: 101 })), 'shape'], [letter(card({ turn: 0 })), 'shape']
  ]) assert.equal(openRelease(text, key).why, why, text.slice(0, 60));
});

test('목록에 이상한 자리가 하나라도 있으면 통째로 받지 않는다', () => {
  const one = { size: 1, sha256: 'b'.repeat(64) };
  const base = Object.fromEntries(NEED.map((n) => [n, one]));
  assert.equal(Object.keys(readList(JSON.stringify({ files: base }))).length, NEED.length);
  for (const bad of ['../x', 'C:/x', '/x', 'a\\b', 'a/../b', 'a.', 'a /b', 'PROGRA~1/x', 'a:b', '', 'cemong.EXE']) assert.throws(() => readList(JSON.stringify({ files: { ...base, [bad]: one } })), /올바르지 않아/, bad);
  for (const files of [undefined, null, [], {}, { ...base, 'x.js': { size: -1, sha256: one.sha256 } }, { ...base, 'x.js': { size: 1, sha256: 'z' } }]) assert.throws(() => readList(JSON.stringify({ files })), /올바르지 않아/);
  const { [NEED[4]]: _gone, ...lacking } = base;
  assert.throws(() => readList(JSON.stringify({ files: lacking })), /올바르지 않아/, '도우미가 없는 판은 다음에 갈아입지 못한다');
});

test('파일은 조각으로 받고, 끊기면 이어 받고, 지문이 다르거나 너무 커지면 버린다', async (t) => {
  const [to, into] = [temp(t), temp(t)];
  const data = require('node:crypto').randomBytes(PART * 2 + 5000); const sha256 = digest(data);
  const gz = zlib.gzipSync(data);
  put(to, { [`releases/files/${sha256}.gz`]: gz });
  const real = folderSource(to); const asked = []; let cut = 2;
  const source = { part: async (sha, at) => { asked.push(at); if (asked.length === cut) throw new Error('끊김'); return real.part(sha, at); } };
  const get = (more = {}) => fetchFile({ source, sha256, size: data.length, into, ...more });
  await assert.rejects(get(), /끊김/);
  assert.equal(fs.statSync(path.join(into, `${sha256}.gz`)).size, PART);
  cut = 0;
  assert.ok(fs.readFileSync(await get()).equals(data));
  assert.deepEqual(asked, [0, PART, PART, PART * 2], '받은 데서부터 이어 받는다');
  await get();
  assert.equal(asked.length, 4, '이미 받은 것은 다시 받지 않는다');
  fs.rmSync(path.join(into, sha256));
  await assert.rejects(get({ going: () => false }), (e) => e.stopped === true);

  const wrong = 'c'.repeat(64); put(to, { [`releases/files/${wrong}.gz`]: gz });
  await assert.rejects(get({ source: real, sha256: wrong }), /원본과 달라서/);
  const bomb = 'd'.repeat(64); put(to, { [`releases/files/${bomb}.gz`]: zlib.gzipSync(Buffer.alloc(50000000)) });
  await assert.rejects(get({ source: real, sha256: bomb, size: 1000 }), /원본과 달라서/, '작은 압축 파일로 디스크를 채우지 못한다');
  put(to, { [`releases/files/${'e'.repeat(64)}.gz`]: '압축이 아님' });
  await assert.rejects(get({ source: real, sha256: 'e'.repeat(64), size: 1000 }), /원본과 달라서/);
  await assert.rejects(get({ source: real, sha256: 'f'.repeat(64), size: 1000 }), { message: LATE });
  await assert.rejects(real.part('../../latest', 0), { message: LATE });
  assert.deepEqual(fs.readdirSync(into), [], '못 쓰는 조각을 남기지 않는다');
});

// 설치된 앱 하나와 팀 공유 폴더 하나
function setup(t, { own = { version: '1.0.0', release: 100 }, sources, ...given } = {}) {
  const root = temp(t);
  const install = { to: path.join(root, 'CEmong'), prev: path.join(root, 'CEmong.prev'), next: path.join(root, 'CEmong.next') };
  makeApp(install.to, own);
  const dir = path.join(root, 'state'); const share = path.join(root, 'share'); fs.mkdirSync(share);
  const s = { root, install, dir, share, told: [], jobs: [], left: 0, clock: 1e12, free: true, key: keys.key, auto: true, early: false, helper: 'ready', answers: [] };
  t.mock.method(console, 'error', () => {});
  s.make = (more = {}) => createUpdater({ dir, dataDir: root, install, own, sources: sources || (() => [folderSource(share)]), key: () => s.key, getConfig: () => ({ update: { auto: s.auto, early: s.early } }),
    may: () => s.free, now: () => s.clock, leave: () => { s.left += 1; }, tell: (what, r) => { s.told.push([what, r.version]); },
    launch: (job) => { s.jobs.push(job); if (s.onLaunch) s.onLaunch(job); return { said: Promise.resolve(s.helper), answer: (go) => s.answers.push(go) }; }, ...given, ...more });
  s.updater = s.make(); t.after(() => s.updater.close());
  s.state = () => json(dir, 'state.json');
  return s;
}

test('바뀐 파일만 받아 옆에 새 판을 만들고, 안 쓸 때 도우미를 불러 갈아입는다', async (t) => {
  const s = setup(t);
  await publish({ t, to: s.share, keys, more: { 'resources/new.txt': '새 파일' } });
  const seen = []; const real = folderSource(s.share);
  const u = s.make({ sources: () => [{ ...real, part: (sha, at) => { if (!at) seen.push(sha); return real.part(sha, at); } }] });
  await u.check();
  assert.equal(u.status().phase, 'ready');
  assert.equal(seen.length, 1 + 4, '목록 하나와 바뀐 파일 넷(manifest, package, main, new)');
  assert.equal(read(s.install.next, 'resources/new.txt'), '새 파일');
  assert.equal(json(s.install.to, 'manifest.json').release, 100, '아직 쓰던 판 그대로다');
  s.free = false;
  assert.equal((await u.change()).ok, false);
  assert.equal(s.jobs.length, 0, '쓰는 중에는 도우미도 부르지 않는다');
  s.free = true;
  assert.equal((await u.change()).ok, true);
  assert.deepEqual([s.left, s.answers, s.jobs[0].release, s.jobs[0].from], [1, [true], 200, s.install.next]);
});

test('준비하는 사이에 다시 쓰기 시작하면 끄지 않고 다음에 한다. 사람이 지금 하라고 하면 바로 한다', async (t) => {
  const s = setup(t); await publish({ t, to: s.share, keys }); await s.updater.check();
  s.onLaunch = () => { s.free = false; };
  assert.equal((await s.updater.change()).ok, false);
  assert.deepEqual([s.left, s.answers, s.state().tries], [0, [false], null], '미룬 것은 실패로 세지 않는다');
  assert.equal((await s.updater.change({ force: true })).ok, true);
  assert.equal(s.left, 1);
});

test('도우미가 막혀도 앱은 계속 켜져 있고, 세 번 막히면 그 판은 그만둔다', async (t) => {
  const s = setup(t); const p = await publish({ t, to: s.share, keys }); await s.updater.check();
  s.helper = 'no';
  assert.match((await s.updater.change()).error, /보안 프로그램/);
  assert.equal((await s.updater.change()).ok, false);
  assert.equal(s.jobs.length, 1, '막힌 뒤에는 한 시간 쉰다');
  for (let i = 1; i < TRIES; i += 1) { s.clock += HOUR + 1; await s.updater.change(); }
  s.clock += HOUR + 1; await s.updater.change();
  assert.deepEqual([s.jobs.length, s.left, s.told, s.state().gaveUp], [TRIES, 0, [['failed', '1.1.0']], 200]);
  assert.equal(fs.existsSync(s.install.next), false);
  await s.updater.check();
  assert.equal(s.updater.status().phase, 'gaveUp', '같은 판을 다시 받지 않는다');
  await publish({ t, to: s.share, keys, version: '1.2.0', release: 300, turn: p.packed.card.turn + 5 }); await s.updater.check();
  assert.deepEqual([s.updater.status().phase, s.updater.status().next.version], ['ready', '1.2.0'], '다음 판은 다시 해 본다');
});

test('옛 안내문을 다시 내밀거나, 서명이 다르거나, 열쇠가 정책에 없으면 따르지 않는다', async (t) => {
  const s = setup(t); const p = await publish({ t, to: s.share, keys, card: { hold: true }, turn: 5000 }); await s.updater.check();
  assert.equal(s.updater.status().phase, 'hold');
  p.again({ hold: false, turn: 4000 }); await s.updater.check({ manual: true });
  assert.match(s.updater.status().problem, /오래된 안내문/);
  assert.equal(fs.existsSync(s.install.next), false);
  await publish({ t, to: s.share, keys: pair(), turn: 9000 }); await s.updater.check();
  assert.match(s.updater.status().problem, /서명이 우리 팀 것과 달라서/);
  s.key = ''; p.again({ hold: false, turn: 9999 }); await s.updater.check();
  assert.deepEqual([s.updater.status().on, fs.existsSync(s.install.next)], [false, false]);
  s.key = keys.key; s.auto = false; await s.updater.check();
  assert.equal(fs.existsSync(s.install.next), false, '사람이 끈 자동 업데이트는 하지 않는다');
  s.auto = true; await s.updater.check();
  assert.equal(s.updater.status().phase, 'ready');
});

test('조금씩 나눠 주기: 몫에 뽑힌 PC만, 저마다 다른 때에 받는다. 먼저 받아 보기를 켰으면 바로 받는다', async (t) => {
  const s = setup(t); const p = await publish({ t, to: s.share, keys, card: { share: 0, over: 600 } }); await s.updater.check();
  assert.equal(s.updater.status().phase, 'share');
  s.early = true; await s.updater.check(); assert.equal(s.updater.status().phase, 'ready');
  s.early = false; s.updater.close(); fs.rmSync(s.install.next, { recursive: true, force: true });
  let [in30, soon] = [0, 0];
  for (let i = 0; i < 60; i += 1) {
    fs.rmSync(s.dir, { recursive: true, force: true }); p.again({ share: 30, over: 600 });
    const parts = []; const real = folderSource(s.share);
    const u = s.make({ sources: () => [{ ...real, part: async () => { parts.push(1); throw new Error('여기까지'); } }] });
    await u.check(); if (u.status().phase !== 'share') in30 += 1; if (parts.length) soon += 1;
    s.clock += 600 * 60000 + 1; await u.check(); if (u.status().phase === 'soon') assert.ok(parts.length, '나눠 받는 시간이 지났으면 받는다'); s.clock -= 600 * 60000 + 1; u.close();
  }
  assert.ok(in30 > 6 && in30 < 32, `30%인데 60대 중 ${in30}대`);
  assert.ok(soon <= 4, '모두가 한꺼번에 받지 않는다');
});

test('멈추면 준비해 둔 것도 버리고, 거둬들이면 보관한 전 판으로 돌아간다', async (t) => {
  const s = setup(t); const p = await publish({ t, to: s.share, keys }); await s.updater.check();
  p.again({ hold: true }); await s.updater.check();
  assert.deepEqual([s.updater.status().phase, fs.existsSync(s.install.next)], ['hold', false]);
  p.again({ hold: false }); await s.updater.check(); assert.equal(s.updater.status().phase, 'ready');

  const b = setup(t, { own: { version: '1.1.0', release: 200 } }); makeApp(b.install.prev, { version: '1.0.0', release: 100 });
  const q = await publish({ t, to: b.share, keys }); q.again({ bad: [200] }); await b.updater.check();
  assert.deepEqual([b.updater.status().phase, json(b.install.next, 'manifest.json').release], ['ready', 100]);
  assert.equal((await b.updater.change()).ok, true);
  assert.equal(b.jobs[0].release, 100);
  // 전 판도 거둬들인 것이면 돌아갈 곳이 없으므로 그대로 둔다
  const c = setup(t, { own: { version: '1.1.0', release: 200 } }); makeApp(c.install.prev, { version: '1.0.0', release: 100 });
  const r = await publish({ t, to: c.share, keys }); r.again({ bad: [100, 200] }); await c.updater.check();
  assert.equal(fs.existsSync(c.install.next), false);
});

test('갈아입은 결과는 앱이 먼저 켜져 있어도 알아채고 한 번만 알린다', async (t) => {
  const s = setup(t); const p = await publish({ t, to: s.share, keys }); await s.updater.check(); await s.updater.change(); s.updater.close();
  const now = s.make({ own: { version: '1.1.0', release: 200 } });
  await now.settle();
  assert.deepEqual([s.told, s.state().ready], [[], null]);
  put(s.dir, { 'result.json': JSON.stringify({ ok: true, release: 200, version: '1.1.0' }) }); // 새 앱이 켜진 지 12초쯤 뒤에 도우미가 적는다
  await now.settle(); await now.settle();
  assert.deepEqual(s.told, [['changed', '1.1.0']]);
  now.close();
  const failed = s.make({ own: { version: '1.0.0', release: 100 } });
  put(s.dir, { 'result.json': JSON.stringify({ ok: false, release: 200, version: '1.1.0', stage: 'start', error: '켜지지 않음' }) });
  await failed.settle();
  assert.deepEqual([s.told.at(-1), s.state().gaveUp], [['failed', '1.1.0'], 200]);
  p.again({ notes: '그대로' }); await failed.check();
  assert.equal(failed.status().phase, 'gaveUp'); failed.close();
});

test('새 판이 하루 넘게 기다리면 하루에 한 번만 물어본다. 말할 때가 아니면 미룬다', async (t) => {
  let quiet = true; const asked = [];
  const s = setup(t, { tell: (what, r) => { if (quiet) return false; asked.push([what, r.version]); return true; } });
  await publish({ t, to: s.share, keys }); await s.updater.check(); s.free = false;
  await s.updater.tick(); s.clock += 25 * HOUR; await s.updater.tick();
  assert.equal(asked.length, 0); quiet = false;
  await s.updater.tick(); await s.updater.tick(); s.clock += 25 * HOUR; await s.updater.tick();
  assert.deepEqual(asked, [['waiting', '1.1.0'], ['waiting', '1.1.0']]);
});

test('서버와 폴더 둘 다 있으면 더 새 안내문을 따르고, 한쪽이 끊겨도 다른 쪽으로 받는다', async (t) => {
  const s = setup(t); const other = path.join(s.root, 'other'); fs.mkdirSync(other);
  await publish({ t, to: s.share, keys, version: '1.1.0', release: 200, turn: 10 }); await publish({ t, to: other, keys, version: '1.2.0', release: 300, turn: 20 });
  const down = { latest: async () => { throw new Error('서버에 닿지 않아.'); } };
  const u = s.make({ sources: () => [down, folderSource(s.share), folderSource(other)] });
  await u.check(); assert.equal(u.status().next.version, '1.2.0'); u.close();
  const alone = s.make({ sources: () => [down] }); await alone.check();
  assert.equal(alone.status().problem, '서버에 닿지 않아.'); alone.close();
});
