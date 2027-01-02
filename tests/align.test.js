'use strict';
// 맞춤표 한 장으로 팀 설정과 사내 연결이 만들어지는지 본다. 값은 모두 지어낸 것이다.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { parse, render, readSheet, contextOf, shapeRule, FILE } = require('../scripts/align/sheet');
const { SECTIONS, fieldAt } = require('../scripts/align/fields');
const { questions, letters } = require('../scripts/align/ask');
const { main } = require('../scripts/align');
const { MANUAL, report } = require('../scripts/landing');
const { explain } = require('../scripts/landing/network');
const { loadConnections } = require('../app/main/integrations/schema');
const { loadRules } = require('../app/main/sync/rules');
const { createConfig } = require('../app/main/config');
const answers = require('../work/lib/answers');
const { readCards } = require('../work/lib/cards');
const { expect: cardExpect } = require('../work/lib/expect');

function makeRoot(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cemong-align-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'align', '조회'), { recursive: true });
  fs.copyFileSync(path.join(__dirname, 'fixtures', 'align', 'swagger2-mail.json'), path.join(root, 'align', 'mail.json'));
  const lines = [];
  return {
    root, lines,
    write(text) { fs.writeFileSync(path.join(root, FILE), text); },
    fill(values) { const raw = {}; for (const [place, v] of Object.entries(values)) { const i = place.lastIndexOf('/'); (raw[place.slice(0, i)] ||= {})[place.slice(i + 1)] = v; } this.write(render(raw)); },
    async run(...argv) { lines.length = 0; const options = typeof argv.at(-1) === 'object' ? argv.pop() : {}; return main(argv, { root, say: (l) => lines.push(l), ...options }); },
    json: (name) => JSON.parse(fs.readFileSync(path.join(root, name), 'utf8')), has: (name) => fs.existsSync(path.join(root, name)), text: () => lines.join('\n')
  };
}
const BASE = {
  '사내 AI/모델': 'corp/glm', '사내 AI/1분 횟수': '6회', '팀/팀 이름': '시험 팀', '팀/고객': '고객A, 고객B', '가릴 것/팀에 올릴 때': '과제번호: PJT-0000, @@@-000*',
  '연결 메일/API 문서': 'mail.json', '연결 메일/고정 헤더': 'X-System-Id: cemong', '연결 메일/자동으로 가져오기': '예',
  '연결 위키/방식': 'confluence', '연결 위키/주소': 'https://wiki.example', '연결 위키/로그인': '키', '확인받은 것/메일 읽기': '보안 담당 2027-01-04'
};

test('빈 맞춤표는 그대로 읽히고, 모든 칸에 설명이 있고, 다시 그려도 같다', () => {
  const blank = render();
  const p = parse(blank, contextOf());
  assert.deepEqual([p.problems, p.sections.length], [[], SECTIONS.length]);
  assert.equal(Object.values(p.values).every((v) => !Object.keys(v).length), true);
  for (const s of SECTIONS) for (const f of s.fields) assert.ok(f.help && fieldAt(`${s.name}/${f.key}`) === f, `${s.name}/${f.key}`);
  assert.match(blank, /\r\n/);
  const raw = { '사내 AI': { 모델: 'corp/glm' }, '연결 회의실': { '영문 이름': 'room', 주소: 'https://room.example' } };
  assert.deepEqual(parse(render(raw), contextOf()).raw['연결 회의실'], raw['연결 회의실']);
  assert.equal(render(parse(render(raw), contextOf()).raw), render(raw));
});

test('틀린 곳은 줄 번호와 고치는 법으로 알려 주고, 비밀값은 읽지도 다시 찍지도 않는다', () => {
  const p = parse(['[사내AI]', '모델 = glm', '1 분 횟수 = 많이', '모뎀 = x', '[없는 구역]', 'a = b', '[연결 메일]', '키 헤더 = Bearer abcdefg', '비밀번호 = 1234', '주소 = https://a.example/?key=1', '주소 = https://b.example', '고정 헤더 = X-Api-Key: abc', '그냥 글', '[팀]', '공유 폴더 = Z:\\팀', '업무 묶음 = ce, 없음'].join('\n'), contextOf());
  assert.deepEqual(p.problems.map((x) => x.line), [2, 3, 4, 5, 8, 9, 10, 11, 12, 13, 15, 16]);
  const text = p.problems.map((x) => x.text).join('\n');
  assert.match(text, /"모델"인가요/);
  assert.match(text, /두 번 적었어요\(10번째 줄\)/);
  assert.doesNotMatch(text, /abcdefg|1234|abc\b/);
  assert.equal(JSON.stringify(p.raw).includes('abcdefg'), false);
});

test('메모장이 옛 한글 방식으로 저장해도 읽는다', (t) => {
  const r = makeRoot(t);
  // "[팀]\n고객 = 고객A"를 CP949로 적은 것
  r.write(Buffer.from([0x5b, 0xc6, 0xc0, 0x5d, 0x0a, 0xb0, 0xed, 0xb0, 0xb4, 0x20, 0x3d, 0x20, 0xb0, 0xed, 0xb0, 0xb4, 0x41]));
  assert.deepEqual(readSheet(r.root).values.팀.고객, ['고객A']);
});

test('가릴 모양은 쉬운 글자로 적고, 이어진 다른 번호는 건드리지 않는다', () => {
  const hide = (shape, text) => text.replace(new RegExp(shapeRule(shape).pattern, 'g'), '■');
  assert.equal(hide('과제번호: PJT-0000', 'PJT-1234와 XPJT-1234, PJT-12345'), '■와 XPJT-1234, PJT-12345');
  assert.equal(hide('@@@-000*', 'ABC-123X9 abc-123 ABC-12'), '■ abc-123 ABC-12');
  assert.equal(hide('A.B(00)', 'A.B(12) AxB(12)'), '■ AxB(12)');
  for (const bad of ['PJT', '*', '@', '***']) assert.equal(shapeRule(bad), null, bad);
});

test('처음 실행하면 표를 만들고, 채우면 바뀔 것만 보여 주고, apply를 해야 쓴다', async (t) => {
  const r = makeRoot(t);
  assert.equal(await r.run(), 0);
  assert.ok(r.has(FILE));
  r.fill(BASE);
  assert.equal(await r.run(), 0);
  assert.match(r.text(), /defaults\.opencode\.model: \(없음\) → "corp\/glm"/);
  assert.equal(r.has('policy.json') || r.has('connections.json'), false);
  assert.equal(await r.run('apply'), 0, r.text());
  const policy = r.json('policy.json');
  assert.deepEqual([policy.defaults.opencode, policy.locked.opencode, policy.locked.connections], [{ model: 'corp/glm', maxCallsPerMinute: 6 }, { allowedProviders: ['corp'] }, { allowedHosts: ['mail-api.example', 'wiki.example'] }]);
  // 앱이 진짜로 읽는 방법으로 다시 본다.
  const config = createConfig({ file: path.join(r.root, 'settings.json'), policyFiles: [path.join(r.root, 'policy.json')], readOnly: true });
  assert.deepEqual([config.policy().errors || [], config.get().opencode.allowedProviders], [[], ['corp']]);
  const { entries, errors } = loadConnections([path.join(r.root, 'connections.json')], path.join(r.root, 'none.json'));
  assert.deepEqual([errors, [...entries.keys()], entries.get('mail').headers], [[], ['mail', 'wiki'], { 'X-System-Id': 'cemong' }]);
  const rules = loadRules([path.join(r.root, 'connections.json')]);
  assert.deepEqual([rules.errors, rules.rules[0].from, rules.rules[0].args.fromDt, rules.rules[0].map.from], [[], 'api_mail_getmessagelist', '{sinceYmdHms}', 'senderName']);
  for (const want of [['connection', 'mail', 'read=1', 'only-read'], ['connection', 'wiki', 'read=1', 'only-read'], ['sync', 'mail'], ['policy', 'defaults.opencode.model', 'redactPatterns']]) assert.deepEqual(cardExpect(want, r.root), []);
  assert.deepEqual(r.json('align/team.json').customers, ['고객A', '고객B']);
  await r.run();
  assert.match(r.text(), /지금 파일과 맞춤표가 같아요/);
});

test('고칠 것이 하나라도 있으면 아무 파일도 쓰지 않는다', async (t) => {
  const r = makeRoot(t);
  r.fill({ ...BASE, '연결 메일/API 문서': '없는파일.json' });
  assert.equal(await r.run('apply'), 1);
  assert.match(r.text(), /파일이 없어요: 없는파일\.json/);
  r.fill({ ...BASE, '사내 AI/1분 횟수': '9999' });
  assert.equal(await r.run('apply'), 1);
  assert.equal(r.has('policy.json') || r.has('connections.json') || r.has('align/.last.json'), false);
  fs.writeFileSync(path.join(r.root, 'policy.json'), '{ 깨짐');
  r.fill(BASE);
  await assert.rejects(r.run('apply'), /policy\.json의 문법이 깨져/);
  assert.equal(fs.readFileSync(path.join(r.root, 'policy.json'), 'utf8'), '{ 깨짐');
});

test('손으로 고치거나 지운 것은 두고, 비운 칸은 맞춤표가 쓴 것만 지운다', async (t) => {
  const r = makeRoot(t);
  fs.writeFileSync(path.join(r.root, 'policy.json'), JSON.stringify({ defaults: { proactive: { morning: '09:10' } }, locked: { connections: { allowedHosts: ['old.example', 'portal.example.internal'] } }, redactPatterns: [{ type: '손으로', pattern: 'ZZ\\d+' }] }));
  r.fill(BASE);
  await r.run('apply');
  let policy = r.json('policy.json');
  assert.equal(policy.defaults.proactive.morning, '09:10');
  assert.deepEqual(policy.locked.connections.allowedHosts, ['old.example', 'mail-api.example', 'wiki.example'], '예시 파일에서 온 주소는 뺀다');
  assert.deepEqual(policy.redactPatterns.map((x) => x.type), ['손으로', '과제번호', '사내코드']);
  const c = r.json('connections.json');
  c.api[1].label = '우리 위키';
  c.api.push({ id: 'mine', baseUrl: 'https://mine.example', tools: [] });
  fs.writeFileSync(path.join(r.root, 'connections.json'), JSON.stringify(c));
  r.fill({ ...BASE, '사내 AI/1분 횟수': '', '가릴 것/팀에 올릴 때': '', '연결 메일/API 문서': '', '연결 메일/자동으로 가져오기': '', '연결 메일/고정 헤더': '', '연결 위키/주소': 'https://wiki2.example' });
  await r.run('apply');
  assert.match(r.text(), /--again=wiki/);
  policy = r.json('policy.json');
  assert.deepEqual([policy.defaults.opencode, policy.redactPatterns.map((x) => x.type)], [{ model: 'corp/glm' }, ['손으로']]);
  assert.deepEqual([r.json('connections.json').api.map((e) => [e.id, e.label || '']), r.json('connections.json').sync], [[['wiki', '우리 위키'], ['mine', '']], []]);
  assert.deepEqual(policy.locked.connections.allowedHosts, ['old.example', 'wiki.example', 'mine.example']);
  await r.run('apply', '--again=wiki');
  assert.equal(r.json('connections.json').api[0].baseUrl, 'https://wiki2.example');
  assert.ok(fs.readdirSync(path.join(r.root, 'align', '사본')).length >= 1);
  const gone = r.json('connections.json');
  gone.api = gone.api.filter((e) => e.id !== 'wiki');
  fs.writeFileSync(path.join(r.root, 'connections.json'), JSON.stringify(gone));
  await r.run('apply');
  assert.match(r.text(), /손으로 지운 것이라/);
  assert.equal(r.json('connections.json').api.some((e) => e.id === 'wiki'), false);
});

test('허락이 필요한 것은 답을 적기 전까지 넣지 않는다', async (t) => {
  const r = makeRoot(t);
  const wants = { '연결 메신저/방식': 'MCP', '연결 메신저/주소': 'https://chat.example/mcp', '연결 메신저/로그인': 'Windows', '연결 메신저/쓸 기능': 'list', '연결 공통/메신저 읽기 허용': '예', '파일과 화면/화면 대신 하기': '대신 누르기', '연결 메일/API 문서': 'mail.json', '연결 메일/쓸 기능': 'getMessageList, getMessage, sendMessage', '연결 메일/고정 헤더': 'X-System-Id: a' };
  r.fill(wants);
  await r.run('apply');
  assert.deepEqual([r.has('connections.json'), r.json('policy.json').locked.computer.mode, r.json('policy.json').locked.sync, r.json('policy.json').locked.connections], [false, 'guide', undefined, undefined]);
  assert.match(r.text(), /\[연결 메일\] 허락이 먼저예요/);
  const read = { ...wants, '확인받은 것/메일 읽기': '보안 담당 2027-01-04' };
  r.fill(read);
  await r.run('apply');
  assert.deepEqual([r.json('connections.json').mcp, r.json('connections.json').api.map((e) => e.id)], [undefined, ['mail']]);
  r.fill({ ...read, '확인받은 것/메신저 읽기': '보안 담당 2027-01-05', '확인받은 것/대신 누르기': '보안 담당 2027.1.5', '확인받은 것/메일 보내기': '메일 담당 2027/01/06' });
  await r.run('apply');
  const c = r.json('connections.json');
  assert.deepEqual([c.mcp[0].tools, c.api.map((e) => [e.id, e.tools.map((x) => x.risk).join()])], [{ list: 'read' }, [['mail', 'read,read'], ['mail_send', 'external']]]);
  assert.deepEqual([r.json('policy.json').locked.computer, r.json('policy.json').locked.sync.chat], [{ mode: 'drive' }, true]);
});

test('"보안 문서"는 고른 대로 잠그고, 비워 두면 정책에 적지 않는다', async (t) => {
  const r = makeRoot(t);
  for (const [answer, want] of [['', undefined], ['끔', { sealed: 'off' }], ['내 PC에만', { sealed: 'mine' }], ['팀까지', { sealed: 'team' }]]) {
    r.fill({ '파일과 화면/화면 대신 하기': '보여주기', '파일과 화면/보안 문서': answer }); await r.run('apply'); assert.deepEqual(r.json('policy.json').locked?.documents, want, answer);
  }
});
test('폴더, 물어보는 정도, 로그인 기억하기는 적은 것만 잠근다', async (t) => {
  const r = makeRoot(t);
  const lock = async (rows) => { r.fill({ '파일과 화면/화면 대신 하기': '보여주기', ...Object.fromEntries(Object.entries(rows).map(([k, v]) => [`파일과 화면/${k}`, v])) }); await r.run('apply'); const l = r.json('policy.json').locked || {}; return [l.folder?.scope, l.approval?.mode, l.web?.logins]; };
  assert.deepEqual(await lock({ '내 PC 폴더': '정해 둔 폴더만', '물어보는 정도': '중요한 것만', '로그인 기억하기': '막음' }), ['list', 'smart', false]);
  assert.deepEqual(await lock({ '내 PC 폴더': '그때그때', '물어보는 정도': '바꾸는 일마다', '로그인 기억하기': '각자' }), ['pick', 'ask', undefined]);
  assert.deepEqual(await lock({ '내 PC 폴더': '', '물어보는 정도': '각자', '로그인 기억하기': '' }), [undefined, undefined, undefined]);
});
test('"지난 대화"는 고른 대로 잠그고, 비워 두면 기본값을 쓴다', async (t) => {
  const r = makeRoot(t);
  for (const [answer, want] of [['남김', { keepPast: true }], ['안 남김', { keepPast: false }], ['', undefined]]) {
    r.fill({ '파일과 화면/화면 대신 하기': '보여주기', '파일과 화면/지난 대화': answer });
    await r.run('apply');
    assert.deepEqual(r.json('policy.json').locked?.chat, want, answer);
  }
});
test('"바로 하기"는 아니오일 때만 잠그고, 옛 칸 이름으로 적은 맞춤표도 읽는다', async (t) => {
  const r = makeRoot(t);
  const sheet = (answer) => { r.fill({ '파일과 화면/화면 대신 하기': '대신 누르기', '파일과 화면/바로 하기': answer, '확인받은 것/대신 누르기': '보안 담당 2027-01-05' }); };
  sheet('아니오');
  await r.run('apply');
  assert.deepEqual(r.json('policy.json').locked.computer, { mode: 'drive', direct: false });
  sheet('예');
  r.write(fs.readFileSync(path.join(r.root, FILE), 'utf8').replace(/^화면 대신 하기/m, 'PC 도와주기'));
  await r.run('apply');
  assert.deepEqual(r.json('policy.json').locked.computer, { mode: 'drive' });
});

test('조회문 파일로 DB 연결을 만들고, 비밀번호 자리는 이름만 남긴다', async (t) => {
  const r = makeRoot(t);
  const db = { '연결 업무 DB/드라이버': 'SQL Server', '연결 업무 DB/서버': 'db.example,1433', '연결 업무 DB/데이터베이스': 'VOC', '연결 업무 DB/로그인': '아이디와 비밀번호' };
  r.fill(db);
  await r.run();
  assert.match(r.text(), /더 필요한 것: 조회문[\s\S]*허락이 먼저예요/);
  r.fill({ ...db, '확인받은 것/DB 조회': 'DB 담당 2027-01-05' });
  fs.writeFileSync(path.join(r.root, 'align', '조회', '열린 문의.sql'), "-- 열린 문의 찾기\r\nSELECT id FROM voc\r\n-- 고객만\r\nWHERE customer = :customer AND at = '12:30';\r\n");
  assert.equal(await r.run('apply'), 0, r.text());
  const e = r.json('connections.json').db[0];
  assert.deepEqual([e.id, e.connection, e.secretConnection, e.queries[0].name, e.queries[0].description, e.queries[0].parameters.required], ['work', 'Driver={SQL Server};Server=db.example,1433;Database=VOC', ['UID', 'PWD'], 'query_1', '열린 문의 찾기', ['customer']]);
  assert.deepEqual(r.json('policy.json').locked.connections.allowedHosts, ['db.example']);
  fs.writeFileSync(path.join(r.root, 'align', '조회', '지우기.sql'), 'DELETE FROM voc');
  assert.equal(await r.run('apply'), 1, '바꾸는 문장은 받지 않는다');
});

test('앱에서 맞춘 칸은 저장되고, 다음 apply가 덮지 않는다', async (t) => {
  const r = makeRoot(t);
  r.fill(BASE);
  await r.run('apply');
  const rule = { id: 'mail', label: '사내 메일', kind: 'mail', from: 'api_mail_getmessagelist', args: {}, items: 'rows', map: { id: 'no', title: 't', text: 'b' } };
  const run = async (root, spec, say) => { assert.deepEqual(spec, { name: 'fit:mail', args: { kind: 'mail', label: '사내 메일' } }); say(`맞췄어.\nSYNC ${JSON.stringify(rule)}`); };
  assert.equal(await r.run('fit', 'mail', { run }), 0);
  assert.doesNotMatch(r.text(), /SYNC/);
  await r.run('apply');
  assert.doesNotMatch(r.text(), /짐작했어요|align\.cmd fit mail/);
  assert.deepEqual(r.json('connections.json').sync, [rule]);
  await r.run('apply', '--again=mail');
  assert.equal(r.json('connections.json').sync[0].items, 'list');
  assert.equal(await r.run('fit', 'mail', { run: async (a, b, say) => say('막힘: 먼저 켜 줘.') }), 1);
  await assert.rejects(r.run('fit', 'wiki'), /맞출 수 있는 것: mail/);
});

test('OpenCode에 적어 둔 MCP를 가져오되 비밀값은 옮기지 않고, 있는 것은 두 번 넣지 않는다', async (t) => {
  const r = makeRoot(t);
  fs.writeFileSync(path.join(r.root, 'opencode.json'), JSON.stringify({ mcp: { wiki: { type: 'remote', url: 'https://mcp.example/mcp', headers: { Authorization: 'Bearer 진짜열쇠12345' } } } }));
  await r.run('mcp', 'opencode.json');
  assert.equal(r.json('connections.json').mcp[0].id, 'wiki');
  assert.doesNotMatch(fs.readFileSync(path.join(r.root, 'connections.json'), 'utf8') + r.text(), /진짜열쇠/);
  await r.run('mcp', 'opencode.json');
  assert.equal(r.json('connections.json').mcp.length, 1);
});

test('물어볼 글은 비어 있는 것만 담당자별로 묶고, 적어 둔 사내 값은 넣지 않는다', () => {
  const none = questions(null);
  assert.ok(none.get('AI 운영 담당').length >= 3 && none.get('메일 시스템 담당').length >= 2);
  assert.equal([...none.values()].flat().some((q) => /메일을 이 프로그램으로 읽어도/.test(q)), false, '붙이지 않을 시스템의 허락은 묻지 않는다');
  const sheet = parse(render({ '사내 AI': { 모델: 'corp/glm' }, '연결 메일': { 주소: 'https://mail.example' }, '연결 일정': { 방식: '안 씀' } }), contextOf());
  const text = letters(sheet);
  assert.doesNotMatch(text, /corp\/glm|mail\.example|일정 시스템 담당/);
  assert.match(text, /메일을 이 프로그램으로 읽어도/);
});

test('카드는 맞춤표의 답을 알아보고, 다시 묻지 않는다', (t) => {
  const r = makeRoot(t);
  const { cards, errors } = readCards();
  assert.deepEqual(errors, []);
  const c04 = cards.find((c) => c.id === 'C04');
  r.fill({ '연결 메일/주소': 'https://mail.example', '연결 메일/로그인': '키', '연결 메일/방식': 'API' });
  assert.deepEqual(answers.missing(c04, r.root), [c04.human[2]]);
  assert.match(answers.read(c04, r.root)[0].a, /주소: https:\/\/mail\.example, 방식: API/);
  r.fill({ '연결 메일/방식': 'API' });
  assert.equal(answers.missing(c04, r.root).length, 3, '주소가 없으면 답이 아니다');
});

test('착륙 보고서에 확인받은 것이 옮겨지고, Windows 로그인 안내가 맞다', () => {
  const place = MANUAL.map((m) => m[3]);
  assert.equal(place.every((key) => fieldAt(`확인받은 것/${key}`)), true);
  const { md, json } = report({ items: [], facts: {}, gates: [] }, { version: '0', at: '', answers: { '분당 한도': { text: 'AI 운영 담당 2027-01-05', date: '2027-01-05' } } });
  assert.match(md, /- \[x\] \*\*AI 운영 담당\*\* .+ 맡은 일\/날짜: AI 운영 담당 2027-01-05/);
  assert.equal(json.manual.filter((m) => m.done).length, 1);
  const windows = { status: 401, auth: 'Negotiate, NTLM', ms: 3 };
  assert.equal(explain(windows, { auth: 'windows' }).status, 'ok');
  assert.match(explain(windows, { auth: 'bearer' }).fix, /Windows로 바꾸고/);
  assert.equal(explain({ status: 401, auth: 'Bearer realm="a"', ms: 3 }, { auth: 'windows' }).status, 'fail');
});
