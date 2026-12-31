'use strict';
// 작업 카드 도구: 사람의 답, 연결 카드의 약속, 바뀐 파일 보기, 결과의 모양, 수집 미리보기
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { readCards, checkCardFile } = require('../work/lib/cards');
const { runScenario } = require('../work/lib/scenario');
const { filesOf, allows, lintFeature } = require('../work/lib/check');
const answers = require('../work/lib/answers');
const snapshot = require('../work/lib/snapshot');
const { expect } = require('../work/lib/expect');
const { shape } = require('../app/main/integrations/shape');
const { look } = require('../app/main/integrations/tryOut');

const ROOT = path.join(__dirname, '..');
function folder(t) { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cemong-work-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); return dir; }
const write = (dir, name, value) => { const f = path.join(dir, name); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, typeof value === 'string' ? value : JSON.stringify(value)); };

test('모든 카드가 읽히고, 먼저 할 카드와 부르는 도구가 실제로 있다', () => {
  const { cards, errors } = readCards();
  assert.deepEqual(errors, []);
  const ids = new Set(cards.map((c) => c.id));
  assert.equal(ids.size, cards.length);
  for (const c of cards) {
    for (const n of c.needs || []) assert.ok(ids.has(n), `${c.id}의 needs ${n}`);
    for (const k of c.commands || []) { const file = k.args.find((a) => /\.js$/.test(a) && !a.startsWith('-') && !a.startsWith('site/')); if (file) assert.ok(fs.existsSync(path.join(ROOT, file)), `${c.id}: ${file}`); }
    for (const r of c.read || []) { const m = /^(?:docs|app|tests|work|scripts|eval)\/[\w./-]+\.\w+/.exec(r); if (m) assert.ok(fs.existsSync(path.join(ROOT, m[0])), `${c.id}: ${m[0]}`); }
    assert.ok(!filesOf(c).some((f) => f.startsWith('work/accept')), `${c.id}: 합격 시험은 고칠 수 없다`);
  }
});

test('사람의 답은 빈칸이 없을 때만 다 받은 것이고, 이미 적은 답을 덮어쓰지 않는다', (t) => {
  const dir = folder(t);
  const card = { id: 'C99', title: '시험', human: ['주소는?', '승인은?'] };
  assert.equal(answers.missing(card, dir).length, 2);
  answers.form(card, dir);
  assert.equal(answers.missing(card, dir).length, 2);
  const file = answers.fileOf(card, dir);
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('\n답:', '\n답: 첫 줄\r\n둘째 줄').replace(/\n답:\n/, '\n답:   \n'));
  answers.form(card, dir);
  assert.deepEqual(answers.read(card, dir).map((x) => x.a), ['첫 줄\n둘째 줄', '']);
  assert.deepEqual(answers.missing(card, dir), ['승인은?']);
});

test('팀 설정 파일은 그 카드의 파일일 때만 바뀐 것으로 보고 되돌린다', (t) => {
  const dir = folder(t);
  write(dir, 'app/a.js', '1'); write(dir, 'connections.json', { old: true });
  snapshot.take(dir);
  write(dir, 'connections.json', { old: false });
  assert.deepEqual(snapshot.changes(dir), []);
  snapshot.restore(dir);
  assert.match(fs.readFileSync(path.join(dir, 'connections.json'), 'utf8'), /false/, '다른 카드를 하는 동안 사람이 고친 설정은 되돌리지 않는다');

  snapshot.take(dir, ['connections.json', 'policy.json', 'eval/cases/local/**']);
  write(dir, 'connections.json', { mine: 1 }); write(dir, 'policy.json', {}); write(dir, 'eval/cases/local/a.json', {});
  assert.deepEqual(snapshot.changes(dir).map((c) => c.file), ['connections.json', 'eval/cases/local/a.json', 'policy.json']);
  snapshot.restore(dir);
  assert.deepEqual(snapshot.changes(dir), []);
  assert.ok(!allows({ files: ['connections.json'] }, 'policy.json'));
});

test('카드 밖의 설정 파일이 바뀌면 알려 주고, 고칠 수 있는 범위는 시작한 때로 고정된다', (t) => {
  const dir = folder(t);
  write(dir, 'connections.json', { a: 1 });
  snapshot.take(dir, ['app/features/x/**']);
  assert.deepEqual(snapshot.settings(dir), []);
  write(dir, 'connections.json', { a: 2 }); write(dir, 'policy.json', {});
  assert.deepEqual(snapshot.settings(dir), ['connections.json', 'policy.json']);
  assert.deepEqual(snapshot.scope(dir), ['app/features/x/**']);
  assert.doesNotMatch(fs.readFileSync(path.join(dir, 'work/.snapshot/index.json'), 'utf8'), /"a"/, '설정 내용은 남기지 않는다');
  snapshot.take(dir, ['connections.json']);
  write(dir, 'connections.json', { a: 3 });
  assert.deepEqual(snapshot.settings(dir), [], '카드의 파일은 바뀐 파일 목록에 나오므로 두 번 알리지 않는다');
});

test('되돌리기 전의 모습을 남겨 사람이 만든 파일을 잃지 않는다', (t) => {
  const dir = folder(t);
  write(dir, 'app/a.js', '처음');
  snapshot.take(dir);
  write(dir, 'app/a.js', '고침'); write(dir, '메모.txt', '사람이 적은 것');
  const r = snapshot.restore(dir);
  assert.equal(r.count, 2);
  assert.match(fs.readFileSync(path.join(dir, r.kept, '메모.txt'), 'utf8'), /사람이 적은 것/);
  assert.match(fs.readFileSync(path.join(dir, r.kept, 'app/a.js'), 'utf8'), /고침/);
  assert.equal(fs.existsSync(path.join(dir, '메모.txt')), false);
  assert.deepEqual(snapshot.changes(dir), [], '남긴 사본은 바뀐 파일로 세지 않는다');
  for (let i = 0; i < 6; i += 1) { write(dir, 'app/a.js', String(i)); snapshot.restore(dir); }
  assert.ok(fs.readdirSync(path.join(dir, 'work/.undo')).length <= 5);
});

test('연결 카드의 약속: 이름, 읽기 도구, 수집, 정책 칸을 확인한다', (t) => {
  const dir = folder(t);
  assert.match(expect(['connection', 'mail', 'read=1'], dir)[0], /아직 없어/);
  write(dir, 'connections.json', { api: [{ id: 'mail', tools: [{ name: 'list', risk: 'read' }, { name: 'send' }] }], mcp: { wiki: { tools: { search: 'read' } } }, db: [{ id: 'work', queries: [{}] }], sync: [{ id: 'mail', kind: 'mail', from: 'api_mail_list', map: { id: 'id', text: 'body' } }, { id: 'x', kind: 'mail' }] });
  assert.deepEqual(expect(['connection', 'mail', 'read=1'], dir), []);
  assert.match(expect(['connection', 'mail', 'read=1', 'only-read'], dir)[0], /읽기 도구만/);
  assert.deepEqual(expect(['connection', 'wiki', 'read=1', 'only-read'], dir), []);
  assert.deepEqual(expect(['connection', 'work', 'read=1', 'only-read'], dir), []);
  assert.match(expect(['connection', 'calendar', 'read=1'], dir)[0], /mail, work, wiki/);
  assert.match(expect(['sync', 'mail'], dir)[0], /sync 'x'/);
  assert.match(expect(['sync', 'event'], dir).at(-1), /event/);
  write(dir, 'policy.json', { locked: { sync: { chat: true }, opencode: { allowedProviders: [] } } });
  assert.deepEqual(expect(['policy', 'locked.sync.chat'], dir), []);
  assert.equal(expect(['policy', 'locked.opencode.allowedProviders', 'defaults.team.dir'], dir).length, 2);
  assert.deepEqual(expect(['policy', 'sync.chat?'], dir), []);
  assert.match(expect(['policy', 'app.keepDays?'], dir)[0], /defaults\.app\.keepDays나 locked/);
});

test('결과의 모양에는 칸 이름과 종류만 나오고 내용은 나오지 않는다', () => {
  const lines = shape({ data: { messages: [{ id: 1766534400000, subject: '비밀 제목', from: { name: '고객A' }, at: '2026-12-24T08:00:00Z', body: '<p>본문</p>' }, { id: 2, subject: '' }] }, more: false }).join('\n');
  assert.match(lines, /data\.messages: 목록 2개/);
  assert.match(lines, /from\.name: 글 \(3자\).*2개 중 1개/);
  assert.match(lines, /at: 날짜 글 \(시간대 있음\)/);
  assert.match(lines, /body: HTML 글/);
  assert.doesNotMatch(lines, /비밀 제목|고객A|본문/);
  assert.deepEqual(shape([]), ['(맨 위): 목록 0개']);
  assert.deepEqual(shape('글'), ['(맨 위): 글 (1자)']);
  // 이름 자리에 자료가 든 묶음은 이름도 보여주지 않는다.
  const table = shape({ byUser: { '고객A 담당': { open: 1, note: '비밀' }, '고객B 담당': { open: 2, note: '비밀' }, 김하늘: { open: 3, note: '비밀' } }, byNo: { 20261224001: '완료' } }).join('\n');
  assert.match(table, /byUser: 이름마다 하나씩 담긴 묶음 3개/);
  assert.match(table, /open: 숫자/);
  assert.doesNotMatch(table, /고객A|김하늘|비밀|20261224001|완료/);
});

test('할 일의 기한과 메모까지 견주고, 카드의 잘못된 상자 이름을 알려 준다', async () => {
  const feature = { id: 'x', label: 'x', on: true, needs: ['todo'], about: 'x', tools: [], rules: [], cards: [], actions: {} };
  const s = (todos) => ({ name: 's', given: { now: '2026-12-24T09:00', todos: [{ title: '고객A 회의 준비', due: '2026-12-24T14:00', note: '회의실 3' }] }, do: [{ wait: '1m', expect: { todos } }] });
  const run = async (todos) => (await runScenario([feature], s(todos))).problems.join('\n');
  assert.equal(await run({ open: 1, due: { 고객A: '2026-12-24T14:00' }, note: { 고객A: '회의실' } }), '');
  assert.match(await run({ due: { 고객A: '2026-12-24T15:00' } }), /기한이 2026-12-24T15:00/);
  assert.match(await run({ note: { 고객A: '회의실 7' } }), /메모에 '회의실 7'/);
  const card = { id: 'N01', title: 't', kind: 'feature', feature: 'xy', why: 'w', result: 'r', make: { about: 'a', box: { noonTold: '날짜' } } };
  assert.match(checkCardFile(card, 'N01.json').join(' '), /'noonTold'은 영문 소문자/);
});

test('기능 규칙: 반말 자리에 글말로 끝나는 문장이 있거나 존댓말 짝이 없으면 고치라고 한다', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cemong-lint-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const check = (code) => { write(dir, 'app/features/x/feature.js', code); return lintFeature(dir, 'x').join('\n'); };
  assert.equal(check("ctx.speak('다 됐다! 붙여 넣으면 칸이 나뉘어.|다 됐어요! 붙여 넣으면 칸이 나뉘어요.');"), '');
  assert.match(check("ctx.speak('붙여 넣으면 칸이 나뉜다.|붙여 넣으면 칸이 나뉩니다.');"), /말하듯이/);
  assert.match(check("ctx.speak('다 됐어.');"), /존댓말 짝/);
});

test('시험 부르기는 막힌 까닭을 알려 주고 읽기 도구만 지난다', async () => {
  const spec = (v) => Buffer.from(JSON.stringify(v)).toString('base64url');
  const calls = [];
  const integrations = { readRaw: async (name, args) => { calls.push([name, args]); return name === 'api_a_list' ? { ok: true, value: [{ id: 1 }] } : { ok: false, error: '꺼져 있어.' }; } };
  const good = await look({ integrations, spec: spec({ name: 'api_a_list', args: { limit: 1 } }) });
  assert.equal(good.ok, true);
  assert.deepEqual(calls, [['api_a_list', { limit: 1 }]]);
  assert.match((await look({ integrations, spec: spec({ name: 'api_b_list' }) })).lines[0], /꺼져 있어/);
  // 서버가 값을 거절하면 어떤 값을 보냈고 무엇을 받는 도구인지 알려 준다. 값 자체는 적지 않는다.
  const reject = { readRaw: async () => ({ ok: false, error: '서버가 요청을 받지 않았어.', status: 400, values: 'receivedFrom(꼭 필요)' }) };
  const no = (await look({ integrations: reject, spec: spec({ name: 'api_a_list', args: { receivedFrom: '비밀 값' } }) })).lines.join('\n');
  assert.match(no, /번호 400[\s\S]*보낸 값의 이름: receivedFrom[\s\S]*receivedFrom\(꼭 필요\)/);
  assert.doesNotMatch(no, /비밀 값/);
  const sync = { preview: async (id) => ({ ok: true, label: id, total: 2, looked: 2, fields: [{ name: 'id', filled: 2 }] }) };
  assert.match((await look({ integrations, sync, spec: spec({ name: 'sync:mail' }) })).lines.join('\n'), /mail: 목록 2개[\s\S]*켜면 돼/);
});

// work.cmd의 명령 하나를 가짜 카드로 돌리고, 한 말과 적은 상태를 준다
async function command(...argv) {
  const vm = require('node:vm');
  const { createRequire } = require('node:module');
  const script = path.join(ROOT, 'scripts/work.js');
  const load = createRequire(script);
  const said = []; const wrote = [];
  const state = { current: 'N12', done: {}, checked: '확인' };
  await vm.runInNewContext(fs.readFileSync(script, 'utf8'), {
    require(name) {
      if (name === '../work/lib/cards') return { ROOT, readCards: () => ({ cards: [{ id: 'N12', title: '시험' }], errors: [] }),
        readState: () => state, writeState: (s) => wrote.push(s) };
      if (name === '../work/lib/snapshot') return { stamp: () => '확인', changes: () => [], settings: () => [], clear() {}, restore: (_root, only = () => true) => ({ count: ['site/a.js', 'site/b.js'].filter(only).length, missed: [], kept: 'work/.undo/때' }) };
      return load(name);
    },
    process: { argv: ['node', script, ...argv] }, console: { log: (line) => said.push(line), error: (error) => { throw error; } }
  });
  return { said: said.join('\n'), wrote };
}
test('작업 끝내기 안내는 새 카드와 사람의 답도 커밋에 넣는다', async () => {
  const { said } = await command('done');
  assert.match(said, /work\/cards\/N12\.json/); assert.match(said, /work\/answers\/N12\.md/);
});
test('되돌리기는 하던 카드를 놓고 몇 개를 되돌렸는지 말한다', async () => {
  const all = await command('undo');
  assert.match(all.said, /파일 2개를 시작할 때로 되돌렸어/); assert.equal(all.wrote.at(-1).current, null);
  const one = await command('undo', 'site\\a.js');
  assert.match(one.said, /site\/a\.js를 되돌렸어/); assert.equal(one.wrote.length, 0, '파일 하나만 되돌리면 카드는 이어서 한다');
});
