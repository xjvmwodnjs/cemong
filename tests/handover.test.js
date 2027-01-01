'use strict';
// 인계 도구(handover.cmd): 인계서가 지금 사정대로 나오는지, 비밀값과 사람 이름이 새지 않는지, 사본으로 정말 이어 갈 수 있는지
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { main } = require('../scripts/handover');
const { secretIn } = require('../scripts/handover/keep');
const { look } = require('../app/main/integrations/tryOut');
const { coreTable, compare } = require('../scripts/core/owner');
const { temp, put, read, json } = require('./helpers/release');

const ROOT = path.join(__dirname, '..');
const PASS = ['hunter', '2024x'].join(''); // 시험용으로 지어낸 것
function desk(t, { files = {}, ask = async () => null } = {}) {
  const [root, dataDir, releaseDir, team] = [temp(t), temp(t), temp(t), temp(t)];
  put(root, { 'package.json': JSON.stringify({ name: 'cemong', version: '1.2.0' }), 'app/main/a.js': "'use strict';\n", 'docs/HANDOVER.md': '# 인계\n', 'run.cmd': '@echo off\r\n', 'runtime/electron.exe': 'exe', 'policy.json': JSON.stringify({ locked: { update: { key: 'A'.repeat(20) } } }), ...files });
  const s = { root, team, clock: new Date(2027, 0, 5, 14, 30), shown: [] };
  s.run = async (...argv) => { const said = []; const code = await main(argv, { root, dataDir, releaseDir, say: (x) => said.push(x), now: () => s.clock, ask, show: (f) => s.shown.push(f) }); return [code, said.join('\n')]; };
  s.page = () => read(s.shown.at(-1), '.').toString();
  return s;
}

test('인계서: 지금 사정과 챙길 것이 나오고, 로그인 이름과 비밀값은 나오지 않는다', async (t) => {
  const s = desk(t, { files: {
    'site/features/daily/feature.js': "module.exports = { id: 'daily', label: '아침 <점검>', about: 'x' };\n", 'site/crm.json': JSON.stringify({ name: '업무 시스템 가' }),
    'server-flask/config.json': JSON.stringify({ dataDir: 'D:\\store', backupDir: '', auth: { type: 'proxy' }, managers: ['gildong.kim'] }), 'server-flask/systems.json': JSON.stringify({ systems: [{ id: 'wiki', label: '사내 위키' }] })
  } });
  const [code, said] = await s.run(); assert.equal(code, 0, said);
  assert.match(said, /열쇠가 하나뿐/); assert.match(said, /사본이 없어요/); assert.match(said, /백업 자리를 안 정했어요/);
  const html = fs.readFileSync(s.shown[0], 'utf8');
  for (const has of ['아침 &lt;점검&gt;', '업무 시스템 가', 'D:\\store', '사내 위키', '서버가 있는 곳', '이어받는 사람의 첫날', 'serve.py admin code']) assert.ok(html.includes(has), has);
  assert.ok(!html.includes('gildong') && !said.includes('gildong'), '관리자의 로그인 이름은 세기만 한다');
  assert.ok(!/<script|https?:\/\//.test(html), '밖을 부르지 않는 한 장');
  assert.equal((await s.run('check'))[0], 1, '먼저 할 것이 남았으면 1');
});

test('사람만 아는 것은 한 번 적으면 다음 인계서에도 남고, 비밀번호처럼 보이면 적지 않는다', async (t) => {
  const s = desk(t); assert.match((await s.run('note'))[1], /서버가 있는 곳: \(비어 있음\)/);
  assert.equal((await s.run('note', '서버가 있는', '3층', '서버실'))[0], 0);
  assert.equal(json(s.root, 'site/handover.json').notes['서버가 있는 곳'], '3층 서버실');
  assert.match((await s.run('note', '암호를 적어 둔 곳', `비밀번호: ${PASS}`))[1], /적지 않았어요/);
  assert.match((await s.run('note', '모르는칸', 'x'))[1], /그런 칸이 없어요/);
  await s.run(); assert.ok(fs.readFileSync(s.shown[0], 'utf8').includes('3층 서버실'));
  assert.equal((await s.run('keeep'))[0], 1);
});

test('서버가 아는 것도 함께 적고, 못 물어봐도 만든다', async (t) => {
  const served = [{ how: 'bad', title: '관리자가 한 명뿐이야', text: '한 명 더 정해 줘.' }, { how: 'ok', title: '조직마다 장이 있어', text: '' }];
  for (const answer of [served, null]) {
    const s = desk(t, { files: { 'policy.json': JSON.stringify({ locked: { ledger: { store: 'api' } } }) }, ask: async () => answer });
    const [code, said] = await s.run(); assert.equal(code, 0); const html = fs.readFileSync(s.shown[0], 'utf8');
    assert.equal(html.includes('관리자가 한 명뿐이야'), Boolean(answer)); assert.equal(/함께 적지 못했어요/.test(said), !answer);
  }
  const call = async (_, { do: what }) => (what === 'me' ? { on: true, units: [{ id: 'u1', name: '1파트' }] } : { admins: 1, empty: ['u1'], backup: {}, done: {} });
  const spec = Buffer.from(JSON.stringify({ name: 'lead' })).toString('base64url');
  const r = await look({ integrations: { ledger: { info: () => ({ ready: true }), call } }, spec });
  const rows = JSON.parse(r.lines[0].slice(5)); assert.ok(rows.some((g) => /한 명뿐/.test(g.title)) && rows.some((g) => g.text.includes('1파트')));
  assert.equal((await look({ integrations: { ledger: { info: () => null } }, spec })).ok, false);
});

test('키트 사본: 사내에서 만든 것까지 그대로 가고, 서버 자료와 열쇠는 빠지고, 사본에서 틀이 그대로인지 볼 수 있다', async (t) => {
  const s = desk(t, { files: { 'site/words.json': '{"say":{"낼 할거":"내일 할 일"}}', 'align/맞춤표.txt': '팀 이름: 우리 팀\n', 'work/answers/F01.json': '{}', 'AGENTS.md': '# 안내\n',
    'server-flask/config.json': '{}', 'server-flask/data/org.json': '{}', 'server-flask/keys/wiki.txt': 'k', 'server/data/x.json': '{}', 'eval/cases/local/a.json': '{}', 'node_modules/x/i.js': '1', 'dist/CEmong/a': '1' } });
  put(s.root, { 'kit-manifest.json': JSON.stringify({ version: '1.2.0', core: coreTable(s.root) }), '.env': 'A=1' });
  assert.match((await s.run('keep'))[1], /어디에 둘지/); assert.match((await s.run('keep', path.join(s.root, 'dist')))[1], /이 폴더 안에는/); assert.match((await s.run('keep', path.join(s.team, '없는곳')))[1], /닿지 않아요/);
  const [code, said] = await s.run('keep', s.team); assert.equal(code, 0, said);
  const home = path.join(s.team, 'CE몽_개발키트'); const copy = path.join(home, '1.2.0_20270105-1430');
  for (const f of ['site/words.json', 'align/맞춤표.txt', 'work/answers/F01.json', 'AGENTS.md', 'policy.json', 'runtime/electron.exe', 'run.cmd', 'kit-manifest.json']) assert.ok(fs.existsSync(path.join(copy, f)), f);
  for (const f of ['server-flask/config.json', 'server-flask/data', 'server-flask/keys', 'server/data', 'eval/cases/local', 'node_modules', 'dist', '.env', '인계']) assert.ok(!fs.existsSync(path.join(copy, f)), f);
  const diff = compare(copy); assert.deepEqual([diff.changed, diff.missing], [[], []]);
  assert.match(fs.readFileSync(path.join(home, '인계서.html'), 'utf8'), /개발 키트의 사본이 있어요/); assert.ok(fs.existsSync(path.join(home, '먼저 읽기.txt')));
  // 세 개까지만 남긴다. 우리가 두지 않은 폴더는 건드리지 않는다
  fs.mkdirSync(path.join(home, '남의 폴더')); for (const d of [6, 7, 8]) { s.clock = new Date(2027, 0, d, 9, 0); assert.equal((await s.run('keep'))[0], 0, '두 번째부터는 자리를 안 적어도 된다'); }
  assert.deepEqual(fs.readdirSync(home).filter((n) => /^1\.2|남의/.test(n)).sort(), ['1.2.0_20270106-0900', '1.2.0_20270107-0900', '1.2.0_20270108-0900', '남의 폴더'].sort());
  s.clock = new Date(2027, 5, 1); assert.match((await s.run('check'))[1], /사본이 옛것/);
});

test('비밀값처럼 보이는 글이 있으면 사본을 두지 않는다. 틀에 든 보기 파일은 걸리지 않는다', async (t) => {
  const s = desk(t, { files: { 'site/prompt.txt': `사내 위키 비밀번호: ${PASS}\n` } });
  const [code, said] = await s.run('keep', s.team); assert.equal(code, 1); assert.match(said, /site\/prompt\.txt/); assert.ok(!said.includes(PASS)); assert.deepEqual(fs.readdirSync(s.team), []);
  assert.equal((await s.run('keep', s.team, '--ok'))[0], 0);
  for (const f of ['connections.example.json', 'policy.example.json', 'server-flask/systems.example.json', 'site/words.json', 'site/README.md']) assert.equal(secretIn(fs.readFileSync(path.join(ROOT, f), 'utf8')), false, f);
});
