'use strict';
// 팀 폴더 읽기: 안 바뀐 폴더는 건너뛰되, 바뀐 것은 놓치지 않는지 확인한다.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createShelf } = require('../app/main/team/shelf');

const OLD = new Date(Date.now() - 3 * 86400000);
const parse = (text, id, authorId) => { try { const v = JSON.parse(text); return v.title ? { id, authorId, title: v.title, updatedAt: v.at } : null; } catch { return null; } };
const body = (title) => JSON.stringify({ title, at: '2026-12-20T00:00:00.000Z' });

async function home(t, { people = 4, each = 5 } = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'cemong-shelf-'));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const team = path.join(root, 'team');
  for (let p = 0; p < people; p += 1) {
    const dir = path.join(team, 'issues', `person-${p}`);
    await fs.mkdir(dir, { recursive: true });
    for (let i = 0; i < each; i += 1) await fs.writeFile(path.join(dir, `i-${i}.json`), body(`점검 ${p}-${i}`));
    await fs.utimes(dir, OLD, OLD);
  }
  const seen = { stats: 0, opens: 0 };
  const count = (name, key) => { const real = fs[name]; t.mock.method(fs, name, (...a) => { if (String(a[0]).endsWith('.json') && String(a[0]).includes('issues')) seen[key] += 1; return real(...a); }); };
  count('lstat', 'stats'); count('open', 'opens');
  const time = { now: 0 };
  const shelf = (o = {}) => createShelf({ dir: team, name: 'issues', author: { id: 'person-0' }, parse, index: (v) => v.title, writeFailed: '저장 못 함', clock: () => time.now, ...o });
  const titles = async (s) => (await s.snapshot()).records.map((r) => r.item.title).sort();
  return { root, team, dir: (p) => path.join(team, 'issues', `person-${p}`), seen, time, shelf, titles, reset() { seen.stats = 0; seen.opens = 0; } };
}

test('안 바뀐 폴더의 파일은 다시 확인하지 않고, 바뀐 폴더만 확인한다', async (t) => {
  const h = await home(t);
  const s = h.shelf();
  assert.equal((await h.titles(s)).length, 20);
  assert.deepEqual(h.seen, { stats: 0, opens: 20 });
  h.reset();
  assert.equal((await h.titles(s)).length, 20);
  assert.deepEqual(h.seen, { stats: 0, opens: 0 });
  await fs.writeFile(path.join(h.dir(2), 'new.json'), body('새 이슈'));
  assert.ok((await h.titles(s)).includes('새 이슈'));
  assert.deepEqual(h.seen, { stats: 5, opens: 1 });
  h.reset();
  await h.titles(s);
  assert.equal(h.seen.stats, 6, '방금 바뀐 폴더는 눈금이 거친 저장소를 생각해 한 번 더 본다');
  h.time.now += 4000; await h.titles(s); h.reset(); await h.titles(s);
  assert.equal(h.seen.stats, 0);
  await fs.rm(path.join(h.dir(2), 'new.json'));
  assert.equal((await h.titles(s)).includes('새 이슈'), false);
  await fs.rm(h.dir(3), { recursive: true });
  assert.equal((await h.titles(s)).length, 15);
});

test('폴더 시각이 안 바뀌는 저장소는 뒤에서 확인하다 알아채고, 그 뒤로는 늘 전부 확인한다', async (t) => {
  const h = await home(t);
  const s = h.shelf();
  await h.titles(s);
  const quietly = async (p, title) => { await fs.writeFile(path.join(h.dir(p), 'i-0.json'), body(title)); await fs.utimes(h.dir(p), OLD, OLD); };
  await quietly(1, '몰래 바뀐 글');
  assert.equal((await h.titles(s)).includes('몰래 바뀐 글'), false);
  h.time.now += 11 * 60000;
  await h.titles(s); await s.idle();
  assert.ok((await h.titles(s)).includes('몰래 바뀐 글'));
  await quietly(2, '또 바뀐 글');
  assert.ok((await h.titles(s)).includes('또 바뀐 글'), '이제 바로 보인다');
});

test('쓰다 만 파일이 있는 폴더는 다 써질 때까지 계속 본다', async (t) => {
  const h = await home(t);
  const s = h.shelf();
  await fs.writeFile(path.join(h.dir(1), 'half.json'), '{"title":"반'); await fs.utimes(h.dir(1), OLD, OLD);
  assert.equal((await s.status()).broken, 1);
  await fs.writeFile(path.join(h.dir(1), 'half.json'), body('다 쓴 글')); await fs.utimes(h.dir(1), OLD, OLD);
  assert.ok((await h.titles(s)).includes('다 쓴 글'));
  assert.equal((await s.status()).broken, 0);
});

test('방금 본 것을 다시 쓰는 동안에도 내가 올리고 거둔 것은 바로 보인다', async (t) => {
  const h = await home(t);
  const s = h.shelf({ ttlMs: 60000 });
  await h.titles(s);
  await fs.writeFile(path.join(h.dir(1), 'other.json'), body('남의 새 글'));
  assert.equal((await h.titles(s)).includes('남의 새 글'), false);
  assert.equal((await s.save(h.dir(0), { id: 'mine', title: '내 새 글', at: '2026-12-21T00:00:00.000Z' }, '큼')).ok, true);
  assert.ok((await h.titles(s)).includes('내 새 글'));
  assert.equal(await s.remove(await s.own('mine')), true);
  assert.equal((await h.titles(s)).includes('내 새 글'), false);
});

test('내 PC의 사본이 있으면 다시 켰을 때 바뀐 폴더만 읽고, 맞지 않는 사본은 쓰지 않는다', async (t) => {
  const h = await home(t);
  const copyFile = path.join(h.root, 'copy', 'issues.json');
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const s = h.shelf({ copyFile });
  await h.titles(s);
  t.mock.timers.tick(3000); t.mock.timers.reset();
  let saved = '';
  for (let i = 0; i < 100 && !saved; i += 1) { await new Promise((r) => { setTimeout(r, 20); }); saved = await fs.readFile(copyFile, 'utf8').catch(() => ''); }
  await fs.writeFile(path.join(h.dir(2), 'new.json'), body('꺼진 사이 온 글'));
  h.reset();
  const again = await h.titles(h.shelf({ copyFile }));
  assert.equal(again.length, 21);
  assert.deepEqual(h.seen, { stats: 5, opens: 1 });
  for (const wrong of [saved.replace(/"version":"[^"]+"/, '"version":"0.0.0"'), saved.slice(0, 200), saved.replace(/"root":"[^"]+"/, '"root":"C:/other"')]) {
    await fs.writeFile(copyFile, wrong); h.reset();
    assert.equal((await h.titles(h.shelf({ copyFile }))).length, 21);
    assert.equal(h.seen.opens, 21);
  }
  await s.drop();
  assert.equal(await fs.stat(copyFile).catch(() => null), null);
});

test('같은 경로에 다른 팀 폴더가 연결되면 읽어 둔 것도, 내 PC의 사본도 쓰지 않는다', async (t) => {
  const h = await home(t);
  const copyFile = path.join(h.root, 'copy', 'issues.json');
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const s = h.shelf({ copyFile });
  await h.titles(s);
  t.mock.timers.tick(3000); t.mock.timers.reset();
  for (let i = 0; i < 100 && !(await fs.stat(copyFile).catch(() => null)); i += 1) await new Promise((r) => { setTimeout(r, 20); });
  // 작성자 폴더의 이름과 시각까지 똑같은 다른 팀
  const other = path.join(h.root, 'other');
  for (let p = 0; p < 4; p += 1) {
    const dir = path.join(other, 'issues', `person-${p}`);
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, 'i-0.json'), body(`다른 팀 ${p}`));
    await fs.utimes(dir, OLD, OLD);
  }
  await fs.rename(h.team, path.join(h.root, 'old')); await fs.rename(other, h.team);
  const now = ['다른 팀 0', '다른 팀 1', '다른 팀 2', '다른 팀 3'];
  assert.deepEqual(await h.titles(s), now);
  assert.deepEqual(await h.titles(h.shelf({ copyFile })), now);
});

test('사본을 적는 도중에 지우라고 하면, 다 적힌 뒤에 지워서 다시 생기지 않는다', async (t) => {
  const h = await home(t);
  const copyFile = path.join(h.root, 'copy', 'issues.json');
  let go;
  const gate = new Promise((r) => { go = r; });
  const rename = fs.rename;
  let started = false;
  t.mock.method(fs, 'rename', async (a, b) => { if (b === copyFile) { started = true; await gate; } return rename(a, b); });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const s = h.shelf({ copyFile });
  await h.titles(s);
  t.mock.timers.tick(3000); t.mock.timers.reset();
  for (let i = 0; i < 100 && !started; i += 1) await new Promise((r) => { setTimeout(r, 10); });
  assert.equal(started, true);
  const dropped = s.drop();
  go();
  await dropped;
  assert.deepEqual(await fs.readdir(path.dirname(copyFile)), []);
});
