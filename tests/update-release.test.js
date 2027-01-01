'use strict';
// 새 판 내보내기(담당자의 release.cmd)와 갈아입히는 도우미, 서버가 파일을 나눠 주는 길. 받는 쪽의 차례는 update.test.js에 있다.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { main } = require('../scripts/release');
const place = require('../scripts/release/place');
const { run, RESULT } = require('../app/main/update/helper');
const { createProof, PROOF, PENDING, TAKEN } = require('../app/main/update/proof');
const early = require('../app/main/update/early');
const { createUpdateApp } = require('../app/main/update/setup');
const { createRecovery } = require('../app/main/recovery');
const { validate } = require('../scripts/specs-validate');
const { temp, put, read, json, makeApp } = require('./helpers/release');

// 담당자의 PC. 배포본 만들기와 시험은 가짜로 바꾸고 나머지는 진짜다
function desk(t, { policy = { locked: { team: { dir: '' } } }, tested = { ok: true, pass: 3, failed: [] } } = {}) {
  const [root, dir, to] = [temp(t), temp(t), temp(t)]; const s = { root, dir, to, said: [], built: [], version: '1.0.0', more: {}, pass: 'correct horse', clock: new Date(2027, 0, 5, 14, 30) };
  if (policy) { if (policy.locked?.team) policy.locked.team.dir = to; put(root, { 'policy.json': JSON.stringify(policy) }); }
  s.run = async (...argv) => { s.said = []; const code = await main(argv, { root, dir, say: (x) => s.said.push(x), ask: async () => s.pass, now: () => s.clock, test: () => tested,
    build: ({ release }) => { s.built.push(release); const out = path.join(root, 'dist', 'CEmong'); fs.rmSync(out, { recursive: true, force: true }); return makeApp(out, { version: s.version, release, more: { 'resources/app/policy.json': read(root, 'policy.json'), ...s.more } }); } }); return [code, s.said.join('\n')]; };
  s.card = () => place.current(to, json(root, 'policy.json').locked.update.key).card;
  return s;
}

test('열쇠 만들기 → 보낼 곳 정하기 → 내보내기. 옛 앱은 안내문의 판 번호만 보고 전처럼 알린다', async (t) => {
  const s = desk(t);
  assert.match((await s.run('go'))[1], /보낼 곳을 먼저/);
  s.pass = '짧은 암호'; assert.match((await s.run('key'))[1], /10자보다 길게/);
  s.pass = 'correct horse'; assert.equal((await s.run('key'))[0], 0);
  assert.match((await s.run('key'))[1], /이미 있어요/, '실수로 열쇠를 갈아 치우지 않는다');
  assert.ok(!read(s.dir, 'release-key.json').includes(json(s.root, 'policy.json').locked.update.key));
  assert.equal((await s.run('to', s.to))[0], 0);
  const [code, said] = await s.run('go', '--note=말풍선이 예뻐졌어', '--share=20');
  assert.equal(code, 0, said);
  assert.deepEqual([s.built, s.card().share, s.card().release], [[202701051430], 20, 202701051430]);
  const letter = json(s.to, 'releases/latest.json');
  assert.deepEqual([letter.version, letter.notes, letter.path], ['1.0.0', '말풍선이 예뻐졌어', 'CEmong-1.0.0-202701051430']);
  assert.ok(fs.existsSync(path.join(s.to, 'releases', letter.path, 'CEmong.exe')), '처음 까는 사람이 열 폴더');
  assert.equal(place.missing(s.to, s.card()), 0);
  assert.deepEqual(json(s.root, 'dist/releases/latest.json'), letter, '서버 담당에게 폴더째 넘겨도 된다');
  s.pass = '틀린 암호입니다만'; assert.match((await s.run('stop'))[1], /암호가 맞지 않/);
});

test('틀린 정책, 다른 열쇠, 실패한 시험으로는 내보내지 않는다', async (t) => {
  const s = desk(t); await s.run('key'); await s.run('to', s.to);
  const good = read(s.root, 'policy.json');
  for (const [text, why] of [['{', /읽지 못했어요/], [JSON.stringify({ ...JSON.parse(good), locked: { ...JSON.parse(good).locked, llm: 5 } }), /틀린 곳이 있어/], [JSON.stringify({ locked: { update: { key: 'MCowBQYDK2VwAyEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=' } } }), /이 PC의 열쇠가 없어요/]]) {
    put(s.root, { 'policy.json': text }); const [code, said] = await s.run('go'); assert.equal(code, 1); assert.match(said, why);
  }
  put(s.root, { 'policy.json': good });
  assert.equal(s.built.length, 0);
  const f = desk(t, { tested: { ok: false, pass: 1, failed: ['무엇이 된다'] } }); await f.run('key'); await f.run('to', f.to);
  assert.match((await f.run('go'))[1], /무엇이 된다/);
  assert.equal(fs.existsSync(path.join(f.to, 'releases', 'latest.json')), false);
  // 다른 담당자의 열쇠로 이미 나와 있는 곳에는 덮어쓰지 않는다
  await s.run('go'); const other = desk(t); await other.run('key'); await other.run('to', s.to);
  assert.match((await other.run('go'))[1], /서명이 이 PC의 열쇠와 달라요/);
});

test('같은 분에 다시 내보내도 번호가 늘고, 몫·멈춤·거둠을 바꿀 때마다 안내문 차례가 앞선다', async (t) => {
  const s = desk(t); await s.run('key'); await s.run('to', s.to); await s.run('go', '--share=10');
  const turns = [s.card().turn];
  for (const [argv, look] of [[['share', '50'], (c) => c.share === 50], [['stop'], (c) => c.hold], [['start'], (c) => !c.hold], [['back'], (c) => c.bad.includes(202701051430)]]) {
    const [code, said] = await s.run(...argv); assert.equal(code, 0, said); assert.ok(look(s.card()), argv[0]); turns.push(s.card().turn);
  }
  s.version = '1.0.1'; await s.run('go'); turns.push(s.card().turn);
  assert.deepEqual([s.card().release, s.card().bad, s.card().share], [202701051431, [202701051430], 100], '거둬들인 번호는 다음 판에도 적혀 있다');
  assert.deepEqual(turns, [...new Set(turns)].sort((a, b) => a - b));
  assert.match((await s.run('status'))[1], /1\.0\.1[\s\S]*모두에게[\s\S]*모두 있음/);
  for (const bad of [['share', '101'], ['share'], ['go', '--share=x'], ['go', '--모름'], ['go', '-share=10'], ['go', '10']]) assert.equal((await s.run(...bad))[0], 1, bad.join(' '));
});

test('옛 파일은 세 판 뒤에 치우고, 목록을 읽지 못하면 하나도 지우지 않는다', async (t) => {
  const s = desk(t); await s.run('key'); await s.run('to', s.to);
  const count = () => fs.readdirSync(path.join(s.to, 'releases', 'files')).length; const seen = [];
  for (let i = 0; i < 6; i += 1) { s.version = `1.0.${i}`; s.more = { 'resources/turn.txt': `판 ${i}` }; assert.equal((await s.run('go'))[0], 0); seen.push(count()); }
  assert.equal(seen[5], seen[2], '세 판 몫보다 늘지 않는다');
  assert.equal(fs.readdirSync(path.join(s.to, 'releases')).filter((n) => /^CEmong-/.test(n)).length, 2);
  assert.equal(place.missing(s.to, s.card()), 0);
  fs.writeFileSync(place.blob(s.to, json(s.to, 'releases/lists.json')[1]), '상함');
  assert.equal(place.tidy(s.to), 0);
  fs.rmSync(place.blob(s.to, s.card().list.sha256)); assert.match((await s.run('status'))[1], /목록을 읽지 못함/);
});

// 설치된 앱과 옆에 만들어 둔 새 판
function change(t, { ask = async () => true, start = () => {}, rename, ...more } = {}) {
  const root = temp(t); const to = path.join(root, 'CEmong'); const from = `${to}.next`; const stateDir = path.join(root, 'state'); fs.mkdirSync(stateDir);
  makeApp(to, { version: '1.0.0', release: 100 }); makeApp(from, { version: '1.1.0', release: 200 });
  const s = { root, to, stateDir, started: [], stopped: 0 };
  const io = { rename, wait: { leave: 60, prove: 120, mend: 3000, again: 5, step: 5 }, ask, stop: async () => { s.stopped += 1; },
    start(args) { const child = new EventEmitter(); s.started.push([args[0], json(to, 'manifest.json').release]); setImmediate(() => start(child, s, args)); return child; } };
  s.go = () => run({ from, to, dataDir: root, stateDir, pid: 0x7ffffffe, release: 200, version: '1.1.0', ...more }, io);
  s.now = () => json(to, 'manifest.json').release;
  s.result = () => json(stateDir, RESULT);
  return s;
}
const prove = (release) => (_child, s, [arg]) => { if (arg === '--updated') fs.writeFileSync(path.join(s.stateDir, PROOF), JSON.stringify({ release })); };

test('도우미: 새 판이 잘 켜지면 끝내고, 죽거나 멈추면 전 판으로 되돌려 다시 켠다', async (t) => {
  const good = change(t, { start: prove(200) });
  assert.equal((await good.go()).ok, true);
  assert.deepEqual([good.now(), good.started, good.result().ok, json(`${good.to}.prev`, 'manifest.json').release], [200, [['--updated', 200]], true, 100]);
  const cases = { 죽음: [(child, _s, [a]) => { if (a === '--updated') child.emit('exit', 1); }, 0, /코드 1/], 멈춤: [() => {}, 1, /시간 넘김/], '못 띄움': [(child, _s, [a]) => { if (a === '--updated') child.emit('error', new Error('막힘')); }, 0, /코드 -1/], '다른 판의 표시': [prove(100), 1, /시간 넘김/] };
  for (const [name, [start, stopped, why]] of Object.entries(cases)) {
    const s = change(t, { start }); const r = await s.go();
    assert.deepEqual([r.ok, r.stage, s.now(), s.started, s.stopped], [false, 'start', 100, [['--updated', 200], ['--update-failed', 100]], stopped], name);
    assert.match(s.result().error, why, name);
  }
  const closed = change(t, { start: (child, _s, [a]) => { if (a === '--updated') child.emit('exit', 0); } });
  assert.equal((await closed.go()).ok, true, '사람이 바로 끈 것은 고장이 아니다');
});

// 다른 프로그램이 폴더를 잡고 있어서 이름을 못 바꾸는 때. stuck(from, to)이 참인 동안 막힌다
const held = (stuck) => async (from, to) => { if (stuck(path.basename(from), path.basename(to))) throw Object.assign(new Error('잡고 있음'), { code: 'EBUSY' }); return fs.promises.rename(from, to); };

test('도우미: 폴더가 잡혀 이름을 못 바꿔도 설치 폴더를 비워 두거나, 고장 난 새 판을 다시 켜지 않는다', async (t) => {
  let n = 0; // 새 판도 못 넣고 쓰던 판도 바로는 못 돌려놓는다. 한참 뒤에 풀린다
  const s = change(t, { rename: held((from, to) => (from.startsWith('CEmong.new') && to === 'CEmong') || (from === 'CEmong.prev' && to === 'CEmong' && (n += 1) < 8)) });
  makeApp(`${s.to}.prev`, { version: '0.9.0', release: 50 });
  const r = await s.go(); assert.deepEqual([r.ok, r.stage, s.now(), s.started], [false, 'swap', 100, [['--update-failed', 100]]]);
  assert.equal(fs.existsSync(path.join(s.to, 'CEmong.exe')), true); assert.equal(json(`${s.to}.prev`, 'manifest.json').release, 50, '더 옛 버전도 잃지 않는다'); assert.equal(fs.existsSync(path.join(s.stateDir, PENDING)), false);
  let m = 0; // 새 판이 죽었는데 남은 것이 폴더를 잡고 있다
  const b = change(t, { start: (child, _s, [a]) => { if (a === '--updated') child.emit('exit', 1); }, rename: held((from, to) => from === 'CEmong' && to.startsWith('CEmong.rollback-old') && (m += 1) < 7) });
  assert.equal((await b.go()).stage, 'start'); assert.deepEqual([b.now(), b.started], [100, [['--updated', 200], ['--update-failed', 100]]]);
});

test('도우미: 사람이 먼저 켰으면 그쪽이 잘 켜졌다고 할 때까지 본다', async (t) => {
  const by = (then) => change(t, { start: (child, s, [a]) => { if (a !== '--updated') return; s.pending = json(s.stateDir, PENDING); child.emit('exit', TAKEN); then(s); } });
  const good = by((s) => setTimeout(() => fs.writeFileSync(path.join(s.stateDir, PROOF), JSON.stringify({ release: 200 })), 20));
  assert.equal((await good.go()).ok, true); assert.equal(good.pending.release, 200); assert.equal(fs.existsSync(path.join(good.stateDir, PENDING)), false);
  const bad = by(() => {}); assert.equal((await bad.go()).stage, 'start'); assert.equal(bad.now(), 100);
});

test('도우미: 앱이 비켜 주지 않거나 꺼지지 않으면 아무것도 바꾸지 않는다', async (t) => {
  for (const more of [{ ask: async () => false }, { pid: process.pid }]) {
    const s = change(t, more); const r = await s.go();
    assert.deepEqual([r.ok, r.stage, s.now(), s.started, s.result()], [false, 'postponed', 100, [], null]);
  }
  const s = change(t); fs.appendFileSync(path.join(s.root, 'CEmong.next', 'CEmong.exe'), '바뀜');
  assert.equal((await s.go()).ok, false);
  assert.deepEqual([s.now(), s.started, s.result().ok], [100, [], false], '준비한 뒤에 누가 바꾼 새 판은 넣지 않는다');
});

test('새 판은 화면이 뜬 뒤 탈이 없을 때만 잘 켜졌다고 적고, 그동안의 오류는 창 없이 바로 끝낸다', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const root = temp(t); const app = makeApp(path.join(root, 'CEmong'), { release: 200 }); const dir = path.join(root, 'update'); const exe = path.join(app, 'CEmong.exe');
  const plain = createProof({ argv: ['x'], dir, exe }); plain.shown(); t.mock.timers.tick(60000); assert.equal(json(dir, PROOF), null);
  const proof = createProof({ argv: ['x', '--updated'], dir, exe }); t.mock.timers.tick(60000);
  assert.equal(json(dir, PROOF), null, '화면이 안 떴으면 적지 않는다');
  const manual = () => createProof({ argv: ['x'], dir, exe }).proving(); const mark = (p) => fs.writeFileSync(path.join(dir, PENDING), JSON.stringify(p)); fs.mkdirSync(dir, { recursive: true });
  mark({ release: 200, at: Date.now() }); assert.equal(manual(), true, '갈아입는 사이에 사람이 켠 것도 지켜본다');
  mark({ release: 100, at: Date.now() }); assert.equal(manual(), false); mark({ release: 200, at: Date.now() - 6 * 60000 }); assert.equal(manual(), false, '남은 표시는 믿지 않는다'); fs.rmSync(path.join(dir, PENDING));
  const log = []; const recovery = createRecovery({ proving: proof.proving, exit: (c) => log.push(c), showErrorBox: () => log.push('창'), relaunch: () => log.push('다시 켬'), proc: new EventEmitter() });
  recovery.handleStartupError(new Error('고장')); assert.deepEqual(log, [1]);
  proof.shown(); t.mock.timers.tick(8000); proof.broken(); t.mock.timers.tick(60000); assert.equal(json(dir, PROOF), null, '화면이 죽었으면 다시 뜬 때부터 센다');
  proof.shown(); t.mock.timers.tick(12000);
  assert.deepEqual([json(dir, PROOF).release, proof.proving()], [200, false]);
  recovery.handleStartupError(new Error('고장')); assert.deepEqual(log, [1, '창', 1], '그 뒤로는 전처럼 알린다');

  const proc = new EventEmitter(); const codes = []; t.mock.method(console, 'error', () => {});
  const ready = early({ argv: ['x', '--updated'], proc, exit: (c) => codes.push(c) }); proc.emit('uncaughtException', new Error('부품이 없음')); assert.deepEqual(codes, [1]);
  ready(); assert.equal(proc.listenerCount('uncaughtException'), 0);
  early({ argv: ['x'], proc }); assert.equal(proc.listenerCount('uncaughtException'), 0, '평소에는 끼어들지 않는다');
});

test('설치해서 쓰는 앱만, 정책에 열쇠가 있을 때만 켜진다. 쓰는 창이 있으면 기다린다', async (t) => {
  const root = temp(t); const local = path.join(root, 'local'); const app = makeApp(path.join(local, 'Programs', 'CEmong'), { version: '1.0.0', release: 100 });
  const make = (more = {}) => createUpdateApp({ dataDir: path.join(root, 'data'), exe: path.join(app, 'CEmong.exe'), packaged: true, version: '1.0.0', getConfig: () => ({ team: { dir: '' }, update: { auto: true, early: false, key: 'x' } }), policy: () => ({ locked: { update: { key: 'k' } } }),
    integrations: { ledger: { info: () => null } }, windows: { showing: () => false }, busy: () => false, idle: () => 0, notify() {}, bus: { emit() {} }, quit() {}, localAppData: local, ...more });
  assert.deepEqual([make().status().on, make().status().release], [true, 100]);
  for (const more of [{ packaged: false }, { exe: path.join(root, '다른 곳', 'CEmong.exe') }, { policy: () => ({}) }, { policy: () => ({ defaults: { update: { key: 'k' } } }) }]) assert.equal(make(more).auto(), false, JSON.stringify(Object.keys(more)));
});

test('정책 규격이 배포 열쇠를 안다', () => {
  const schema = json(__dirname, '..', 'specs', 'policy.schema.json');
  assert.deepEqual(validate(schema, { locked: { update: { key: 'abc', auto: true } } }), []);
  assert.ok(validate(schema, { locked: { update: { key: 5 } } }).length);
});

test('배포를 여럿이 맡기: 더한 열쇠는 처음 사람이 한 번 내보낸 뒤부터 쓰이고, 처음 사람이 떠나도 이어진다', async (t) => {
  const { openRelease, trustedOf } = require('../app/main/update/envelope');
  const s = desk(t); await s.run('key'); await s.run('to', s.to); await s.run('go');
  const first = json(s.root, 'policy.json').locked.update.key;
  // 둘째 사람은 자기 PC에서 같은 키트로 열쇠를 만든다. 처음 사람의 열쇠를 지우지 않는다
  const two = desk(t); two.clock = new Date(2027, 0, 6, 9, 0); put(two.root, { 'policy.json': read(s.root, 'policy.json') });
  const [, made] = await two.run('key'); const mine = /trust 내이름표 (\S+)/.exec(made)[1];
  assert.equal(json(two.root, 'policy.json').locked.update.key, first); await two.run('to', s.to);
  assert.match((await two.run('go'))[1], /이 PC의 열쇠가 없어요/);
  for (const [args, why] of [[['둘째'], /한 칸 띄워/], [['둘째', 'abc'], /공개 열쇠가 아니에요/], [['처음', mine], /이미 쓰고/], [['첫째', first], /이미 믿고/]]) assert.match((await s.run('trust', ...args))[1], why);
  assert.equal((await s.run('trust', '둘째', mine))[0], 0); assert.match((await s.run('trust', '둘째', mine))[1], /믿도록/); assert.match((await s.run('keys'))[1], /열쇠 2개[\s\S]*둘째/);
  put(two.root, { 'policy.json': read(s.root, 'policy.json') });
  const before = read(s.to, 'releases/latest.json'); assert.match((await two.run('go'))[1], /아직 몰라요/); assert.match((await two.run('stop'))[1], /아직 몰라요/); assert.equal(read(s.to, 'releases/latest.json'), before, '사람들이 모르는 열쇠로는 아무것도 바꾸지 않는다');
  s.clock = new Date(2027, 0, 7, 9, 0); assert.equal((await s.run('go'))[0], 0);
  two.clock = new Date(2027, 0, 8, 9, 0); two.version = '1.1.0'; const [code, said] = await two.run('go'); assert.equal(code, 0, said);
  const letter = read(s.to, 'releases/latest.json'); const all = trustedOf(json(s.root, 'policy.json').locked.update);
  assert.equal(openRelease(letter, all).release.version, '1.1.0'); assert.equal(openRelease(letter, first).why, 'forged', '옛 앱은 처음 열쇠만 안다');
  assert.match((await s.run('status'))[1], /1\.1\.0/); assert.equal((await two.run('untrust', '처음'))[0], 0);
  assert.deepEqual(json(two.root, 'policy.json').locked.update, { key: mine }); assert.match((await two.run('untrust', '처음'))[1], /하나뿐이라/);
});

test('열쇠를 가진 사람이 없을 때: 새로 시작하면 옛 안내문 위에 내보낼 수 있고, 한 번뿐이다', async (t) => {
  const s = desk(t); await s.run('key'); await s.run('to', s.to); await s.run('go');
  const old = json(s.root, 'policy.json').locked.update.key;
  const two = desk(t); two.clock = new Date(2027, 0, 6, 9, 0); put(two.root, { 'policy.json': read(s.root, 'policy.json') }); await two.run('to', s.to);
  assert.match((await two.run('key', '--new'))[1], /그만뒀어요/, '말을 그대로 치지 않으면 아무 일도 없다');
  assert.equal(json(two.root, 'policy.json').locked.update.key, old);
  const said = []; const asks = ['새로 시작', 'battery staple', 'battery staple'];
  assert.equal(await main(['key', '--new'], { root: two.root, dir: two.dir, say: (x) => said.push(x), ask: async () => asks.shift(), now: () => two.clock }), 0, said.join('\n'));
  const mine = json(two.root, 'policy.json').locked.update; assert.ok(mine.key !== old && !mine.keys);
  two.pass = 'battery staple'; const [code, out] = await two.run('go'); assert.equal(code, 0, out);
  assert.equal(place.current(s.to, mine.key).card.release, 202701060900); assert.equal(json(two.dir, 'place.json').fresh, undefined);
  put(s.to, { 'releases/latest.json': JSON.stringify({ ...json(s.to, 'releases/latest.json'), sign: 'AAAA' }) }); two.clock = new Date(2027, 0, 7, 9, 0);
  assert.match((await two.run('go'))[1], /서명이 이 PC의 열쇠와 달라요/, '그다음부터는 낯선 안내문을 덮지 않는다');
});
