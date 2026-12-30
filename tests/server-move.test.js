'use strict';
// 과제 저장 서버: 옮겨 담기, 명령줄, 위험한 설정 막기.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { main, importFrom } = require('../server');
const { check } = require('../server/config');
const { createStore } = require('../server/store');
const { createFolderStorage } = require('../app/main/ledger/storage/folder');
const { A, B, LINE, SIZE, PROXY, tempDir, server } = require('./helpers/server');

test('공유 폴더와 사본을 옮겨 담고, 주인이 끝내 없는 번호는 잠근다', async (t) => {
  const dir = tempDir(t);
  const team = path.join(dir, 'team');
  fs.mkdirSync(team);
  const folder = createFolderStorage({ dir: team });
  await folder.append(A, Buffer.from(LINE), 0);
  await folder.append(B, Buffer.from(LINE + LINE), 0);
  await folder.writeInfo('{"schema":1,"name":"우리 팀","managers":["u0b2"]}');
  const file = path.join(dir, 'config.json');
  fs.writeFileSync(file, JSON.stringify({ port: 0, dataDir: 'data', auth: { type: 'proxy' } }));
  const said = [];
  const run = (...args) => main([...args, `--config=${file}`], { say: (x) => said.push(x) });
  assert.equal(await run('import', team), 0);
  assert.match(said.at(-1), /기록 파일 2개, 팀 설정\.[\s\S]*server\.cmd pair u0b2 로그인/);
  await assert.rejects(run('import', team), /이미 기록이 있어요/);
  assert.equal(await run('status'), 0);
  assert.match(said.at(-1), /파일 2개/);
  const s = await server(t, PROXY, dir);
  await assert.rejects(run('pair', 'u0b2', 'boss'), /먼저 꺼 주세요/);
  assert.equal((await s.add('boss', B, SIZE * 2)).status, 403); // 옮긴 직후 관리자 번호는 서버 담당이 짝지어 준다
  assert.equal(JSON.parse((await s.ask('ja', 'GET /info')).text).name, '우리 팀');
  await s.close();
  assert.equal(await run('pair', 'u0b2', 'boss'), 0);
  assert.equal(await run('seal'), 0);
  assert.match(said.at(-1), /1개를 잠갔어요/);
  assert.equal(await run('who', 'boss'), 0);
  assert.match(said.at(-1), /짝지은 사람 번호: u0b2/);
  const s2 = await server(t, PROXY, dir);
  assert.equal((await s2.add('na', A, SIZE)).status, 403);
  assert.equal((await s2.add('boss', B, SIZE * 2)).status, 200);
  assert.equal((await s2.add('boss', A, SIZE)).status, 200);
});

test('상한 사본은 하나도 옮기지 않는다', async (t) => {
  const { createLedgerAdmin } = require('../app/main/ledger/admin');
  const dir = tempDir(t);
  fs.mkdirSync(path.join(dir, 'team'));
  const folder = createFolderStorage({ dir: path.join(dir, 'team') });
  await folder.append(A, Buffer.from(LINE), 0);
  await folder.append(B, Buffer.from(LINE), 0);
  await folder.writeInfo('{"schema":1,"name":"우리 팀"}');
  const made = await createLedgerAdmin({ storage: folder, getConfig: () => ({ user: { id: 'u0a1' } }) }).run('backup', { dir: path.join(dir, 'copy') });
  assert.equal(made.ok, true, made.lines.join('\n'));
  const copy = path.join(dir, 'copy', fs.readdirSync(path.join(dir, 'copy'))[0]);
  const empty = async (name) => { const store = createStore({ dir: path.join(dir, name) }); await store.open(); return store; };
  assert.deepEqual(await importFrom(await empty('one'), copy), { files: 2, info: true, items: 0 });
  const file = path.join(copy, 'log', ...B.split('/'));
  fs.writeFileSync(file, LINE.replace('샘플', '바뀜'));
  const two = await empty('two');
  await assert.rejects(importFrom(two, copy), /상한 파일이 있어 아무것도/);
  fs.rmSync(file);
  await assert.rejects(importFrom(two, copy), /빠진 파일이 있어 아무것도/);
  assert.deepEqual((await two.list({})).items, []);
  await assert.rejects(importFrom(two, path.join(dir, 'data-none')), /찾지 못했어요/);
});

test('옮겨 담다가 멈추면 처음으로 되돌리고, 꺼져서 반만 옮겨졌으면 다시 옮길 때까지 켜지 않는다', async (t) => {
  const dir = tempDir(t);
  fs.mkdirSync(path.join(dir, 'team'));
  const folder = createFolderStorage({ dir: path.join(dir, 'team') });
  for (const name of [A, B, 'u0c3/2026-12.jsonl']) await folder.append(name, Buffer.from(LINE), 0);
  const data = path.join(dir, 'data');
  const store = createStore({ dir: data });
  await store.open();
  const real = store.append;
  let n = 0;
  store.append = (...a) => { n += 1; if (n === 2) throw Object.assign(new Error('full'), { code: 'ENOSPC' }); return real(...a); };
  await assert.rejects(importFrom(store, path.join(dir, 'team')), /옮기다 멈춰서\(ENOSPC\)/);
  store.append = real;
  assert.deepEqual((await store.list({})).items, []);
  assert.equal(fs.existsSync(path.join(data, 'import-unfinished')), false);
  await store.append(A, 0, LINE);
  fs.writeFileSync(path.join(data, 'import-unfinished'), '');
  await assert.rejects(server(t, PROXY, dir), /옮겨 담다가 멈춘 폴더/);
  assert.deepEqual(await importFrom(store, path.join(dir, 'team')), { files: 3, info: false, items: 0 });
  // 옮겨 온 번호는 한 로그인이 하나만 이어받는다. 더 필요하면 서버 담당이 짝지어 준다
  const s = await server(t, PROXY, dir);
  assert.equal((await s.add('ja', A, SIZE)).status, 200);
  assert.equal((await s.add('ja', B, SIZE)).status, 403);
  assert.equal((await s.add('na', B, SIZE)).status, 200);
  assert.equal((await s.add('ja', 'new1/2026-12.jsonl')).status, 200);
  await s.close();
  await folder.writeInfo('{');
  const other = createStore({ dir: path.join(dir, 'other') });
  await other.open();
  await assert.rejects(importFrom(other, path.join(dir, 'team')), /팀 설정\(ledger\.json\)이 깨져/);
});

test('위험하거나 잘못 적은 설정이면 켜지 않고, 무엇을 고칠지 모두 알려 준다', () => {
  const why = (raw) => { try { check(raw); return ''; } catch (e) { return e.message; } };
  assert.equal(why({}), '');
  assert.match(why({ host: '0.0.0.0' }), /암호화하지 않고/);
  assert.equal(why({ host: '0.0.0.0', plainHttp: true }), '');
  assert.match(why({ host: '0.0.0.0', plainHttp: true, auth: { type: 'none' } }), /로그인 없이/);
  assert.match(why({ host: '0.0.0.0', plainHttp: true, auth: { type: 'proxy' } }), /auth\.from에 프록시의 IP/);
  assert.match(why({ auth: { type: 'proxy', form: ['x'] }, prot: 1 }), /prot, auth\.form/);
  assert.match(why({ port: '1', basePath: '/a/../b', managers: 'x', tls: { pfx: 1 } }), /port[\s\S]*basePath[\s\S]*managers[\s\S]*tls/);
  assert.match(why([]), /모양이어야/);
  assert.deepEqual(check({ managers: ['ab12'] }).managers, ['token:ab12']);
  assert.deepEqual(check(JSON.parse(fs.readFileSync(path.join(__dirname, '../server/config.example.json'), 'utf8'))).auth, { type: 'token' });
});

test('명령줄: 설정이 없으면 만들어 주고, 키는 한 번만 보여 준다', async (t) => {
  const file = path.join(tempDir(t), 'config.json');
  const said = [];
  const run = (...args) => main([...args, `--config=${file}`], { say: (x) => said.push(x) });
  assert.equal(await run('start'), 1);
  assert.match(said.at(-1), /설정 파일을 만들었어요/);
  assert.equal(await run('token', 'add', '1번', '2번'), 0);
  assert.equal(said.filter((x) => /cml_/.test(x)).length, 2);
  assert.equal(await run('token', 'list'), 0);
  assert.match(said.at(-1), /1번\n.*2번/);
  assert.doesNotMatch(said.at(-1), /cml_/);
  assert.equal(await run('token', 'drop', 'zz'), 1);
  assert.equal(await run('지우기'), 1);
  assert.equal(await run(), 0);
  fs.writeFileSync(file, '{ "host": "127.0.0.1", }');
  await assert.rejects(run('status'), /쉼표와 따옴표/);
});

test('공유 폴더: 바꿔치기와 덧붙이기가 겹쳐도 기록이 빠지지 않는다', async (t) => {
  const io = require('node:fs/promises');
  const dir = tempDir(t);
  const admin = createFolderStorage({ dir });
  const writer = createFolderStorage({ dir });
  const file = path.join(dir, 'ledger', 'log', A);
  await writer.append(A, Buffer.from('앞'), 0);
  const [before] = await admin.list();
  let entered, resume;
  const renaming = new Promise((resolve) => { entered = resolve; });
  const held = new Promise((resolve) => { resume = resolve; });
  const rename = io.rename;
  t.mock.method(io, 'rename', async (from, to) => {
    if (to === file) { entered(); await held; }
    return rename(from, to);
  });
  const swap = admin.replace(A, Buffer.from('새 앞'), before.tag);
  await renaming;
  const append = writer.append(A, Buffer.from('뒤'), before.size);
  await Promise.race([append, new Promise((resolve) => setTimeout(resolve, 80))]).finally(resume);
  assert.equal((await swap).ok, true);
  assert.equal((await append).moved, true);
  const [after] = await writer.list();
  assert.equal((await writer.append(A, Buffer.from('뒤'), after.size)).ok, true);
  assert.equal((await writer.read(A)).toString(), '새 앞뒤');
});

test('공유 폴더: 오래된 잠금 파일을 치우고 목록에는 기록만 보인다', async (t) => {
  const dir = tempDir(t);
  const folder = createFolderStorage({ dir });
  await folder.append(A, Buffer.from('a'), 0);
  const lock = path.join(dir, 'ledger', 'log', A + '.lock');
  fs.writeFileSync(lock, '');
  const old = new Date(Date.now() - 65000);
  fs.utimesSync(lock, old, old);
  assert.deepEqual((await folder.list()).map(({ name }) => name), [A]);
  assert.equal((await folder.append(A, Buffer.from('b'), 1)).ok, true);
  assert.equal(fs.existsSync(lock), false);
});

test('저장 폴더가 공유 스토리지에 있을 때: 다른 컴퓨터의 서버가 쓰고 있으면 켜지 않고, 꺼진 서버의 자리는 이어받는다', async (t) => {
  const s = await server(t);
  const lease = path.join(s.data, 'lease.json');
  const mine = JSON.parse(fs.readFileSync(lease, 'utf8'));
  assert.deepEqual([mine.host, mine.pid], [require('node:os').hostname(), [process.pid]]);
  await s.close();
  assert.equal(fs.existsSync(lease), false, '끄면 자리를 비운다');
  const there = (more) => fs.writeFileSync(lease, JSON.stringify({ ...mine, id: 'x', ...more }));
  there({ host: 'other-pc', at: Date.now() / 1000 - 5 });
  await assert.rejects(server(t, {}, s.dir), /다른 서버\(other-pc\)가 이 저장 폴더를 쓰고 있어요/);
  there({ host: 'other-pc', at: Date.now() / 1000 - 60 });
  await (await server(t, {}, s.dir)).close();
  there({ pid: [2 ** 22 + 1], at: Date.now() / 1000 }); // 같은 컴퓨터에서 갑자기 꺼진 서버
  await (await server(t, {}, s.dir)).close();
});
