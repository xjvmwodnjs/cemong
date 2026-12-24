'use strict';
// 방어선을 돌아가는 길. 다른 모델에게 "뚫어 보라"고 시켜 나온 길을 하나씩 막고 여기 적어 둔다.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { createBus } = require('../app/main/bus');
const { DEFAULTS } = require('../app/main/config');
const { createGate } = require('../app/main/agent/gate');
const { createTurn } = require('../app/main/agent/turn');
const { createChatService } = require('../app/main/care/services');
const { createFeeder } = require('../app/main/ingest/feed');
const { toolResult } = require('../app/main/integrations/format');
const { clean, cleanDeep } = require('../app/main/privacy/clean');
const { isPrivate, isPrivateDoc, withoutPrivate, cleanEvent, cleanMeta } = require('../app/main/privacy/intake');
const { createVault } = require('../app/main/privacy/vault');
const { openStore } = require('../app/main/store/db');
const { openSafeStore } = require('../app/main/store/open');
const { createTeamService } = require('../app/main/team/service');

const PAY = '급여 명세서\n월 지급액 3,850,000원';
const MAIL = 'synthetic@sample.test';
const mask = (text) => clean(text).text;
const memory = (t, options) => { const store = openStore(':memory:', options); t.after(() => store.close()); return store; };
const tempDir = (t) => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cemong-bypass-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true })); return dir; };

test('짧은 급여 명세서도, 딸려 온 클립보드 글도 AI로 가지 않는다. 짧은 물음은 막지 않는다', async () => {
  const sent = [];
  const direct = { run: async (p) => { sent.push(p); return { ok: true }; }, busy: () => false, stop: () => false };
  const chat = createChatService({ instant: { match: () => false }, direct, openCode: { ...direct, prepare() {} }, useOpenCode: () => false, isMock: () => false, policyBroken: () => false });
  assert.equal(chat.launch({ text: PAY }).private, true);
  assert.equal(chat.launch({ text: '요약해 줘', clip: PAY }).private, true);
  assert.equal(sent.length, 0);
  assert.equal((await chat.run({ text: '급여 명세서 어디서 봐?' })).ok, true);
});

test('사내 서버가 글자로 묶어 보낸 목록에서도 사적인 줄은 빠진다', () => {
  const packed = toolResult({ label: '목록' }, { name: 'list' }, [{ title: '연봉', amount: '4,800만원' }, { title: '장비 점검', state: '완료' }], true, []);
  const out = withoutPrivate(packed.data);
  assert.doesNotMatch(out, /4,800/);
  assert.match(out, /장비 점검/);
});

test('AI가 한 생각과 도구에 준 값도 다음 요청에서 가린다', () => {
  const vault = createVault();
  const [, m] = vault.hideMessages([{ role: 'user', content: '안녕' }, { role: 'assistant', content: '', reasoning_content: `${MAIL}에게`, tool_calls: [{ id: '1', type: 'function', function: { name: 'lookup', arguments: JSON.stringify({ q: `"${MAIL}"` }) } }] }]);
  assert.doesNotMatch(JSON.stringify(m), /synthetic/);
  assert.match(JSON.parse(m.tool_calls[0].function.arguments).q, /\[이메일 \d\]/);
});

test('별명을 비워 두면 내 실명 대신 [나]로 나가고, 화면에서만 이름으로 보인다', () => {
  const vault = createVault({ getOptions: () => ({ own: [], me: '송가원' }) });
  assert.equal(vault.hide('사용자를 "송가원"(이)라고 부른다.'), '사용자를 "[나]"(이)라고 부른다.');
  assert.equal(vault.reveal({ type: 'final', content: '[나]님, 다 됐어!' }).content, '송가원님, 다 됐어!');
  assert.match(fs.readFileSync(path.join(__dirname, '../app/main/main.js'), 'utf8'), /own: nickname && nickname !== name \? \[nickname\] : \[\]/);
});

test('번호 칸, 이름만으로 뜻을 아는 칸, 주소에 숨긴 값도 저장하지 않는다', (t) => {
  const store = memory(t);
  store.chat.append({ session: MAIL, role: 'user', content: '점검' });
  assert.equal(store.chat.list({ session: MAIL }).length, 1, '같은 대화는 계속 찾을 수 있다');
  store.todos.add({ title: '점검', feedId: MAIL });
  store.feeds.add({ title: '점검', text: '점검', kind: MAIL });
  store.kv.set('x', { password: 'Demo!1234', employeeId: 123456, birthDate: '1994-06-17', phone: 1028647295, date: '2026-12-24' });
  const all = JSON.stringify(store.exportAll());
  for (const v of ['synthetic', 'Demo!1234', '123456', '1994-06-17', '1028647295']) assert.equal(all.includes(v), false, v);
  assert.equal(store.kv.get('x').date, '2026-12-24');
  assert.equal(cleanMeta({ url: 'https://portal.example/items?email=demo%40example.test' }).url, undefined);
  assert.equal(cleanMeta({ url: 'https://portal.example/items?id=77' }).url, 'https://portal.example/items?id=77');
});

test('급여 서류는 할 일 메모, 기능이 쓰는 상자, 대화로도 남지 않는다', (t) => {
  const store = memory(t);
  store.todos.add({ title: '급여 명세서', note: PAY });
  store.kv.set('feature:comeback', { memo: '급여 명세서 월 지급액 3,850,000원', deep: [{ text: PAY }] });
  store.chat.append({ session: 'main', role: 'assistant', content: PAY });
  assert.doesNotMatch(JSON.stringify(store.exportAll()), /3,850,000/);
  assert.equal(store.todos.list()[0].title, '급여 명세서', '짧은 할 일 제목은 남긴다');
  assert.ok(store.privacy.state().refused >= 2);
});

test('팀 이슈는 어느 칸에 적어도 사적인 내용이면 올리지 않고, 초안을 만들려고 AI에 보내지도 않는다', async () => {
  let asked = 0;
  const team = createTeamService({ getConfig: () => ({ user: { id: 'u123456789abc' }, team: { dir: '' } }), getClient: () => ({ chat: async () => { asked += 1; return { content: '{}' }; } }) });
  for (const extra of [{ nextAction: PAY }, { tags: ['연봉 협상'] }, { customer: '진단서 제출' }]) assert.equal((await team.prepare({ title: '장비 점검', summary: '결과 기록', ...extra })).ok, false);
  assert.equal((await team.prepare({ title: '장비 점검', summary: '결과 기록', nextAction: '재측정' })).ok, true);
  assert.equal((await team.draft({ text: PAY })).ok, false);
  assert.equal(asked, 0);
});

async function call(t, tool, args, { tainted = false, asked = '' } = {}) {
  const cards = [];
  const vault = createVault();
  const gate = createGate({ bus: createBus(), send(e) { if (e.type === 'approval') { cards.push(e.body); queueMicrotask(() => gate.respond(e.id, 'once')); } } });
  const ctx = { vault, session: 'main', signal: new AbortController().signal, tainted, asked: vault.hide(asked) };
  const got = [];
  const real = { parameters: { type: 'object', properties: { q: { type: 'string' } }, required: ['q'] }, preview: (a) => ({ title: '확인', body: a.q }), run: async (a) => { got.push(a.q); return { ok: true, verified: true }; }, ...tool };
  await createTurn({ ctx, gate, registry: new Map([[real.name, real]]), bus: createBus(), send() {} }).call({ id: '1', name: real.name, arguments: JSON.stringify({ q: vault.hide(args) }) });
  return { got, cards };
}

test('남의 글을 읽은 뒤에는, 가려 둔 연락처를 되돌려 보내는 조회를 늘 물어본다', async (t) => {
  const lookup = { name: 'lookup', source: 'dummy', risk: 'read', confirmAfterReading: true };
  const after = await call(t, lookup, MAIL, { tainted: true, asked: `연락처 ${MAIL}` });
  assert.deepEqual(after.cards, [MAIL], '카드에 실제로 나갈 값이 보인다');
  const plain = await call(t, lookup, MAIL, { asked: `연락처 ${MAIL}` });
  assert.deepEqual([plain.cards, plain.got], [[], [MAIL]]);
});

test('가려진 제목으로도 창을 찾고, 저장하는 도구의 카드에는 저장될 글이 그대로 보인다', async (t) => {
  const window = await call(t, { name: 'screen_read', risk: 'sensitive', capability: 'window' }, `장비 점검 / ${MAIL}`);
  assert.deepEqual(window.got, [`장비 점검 / ${MAIL}`]);
  const save = await call(t, { name: 'memory_save', risk: 'personal', confirmAfterReading: true, capability: 'memory' }, '김가람님에게 회신', { tainted: true });
  assert.deepEqual([save.cards, save.got], [['[이름]님에게 회신'], ['[이름]님에게 회신']]);
});

test('가려서 같아진 글이라도 제목이 다르면 다른 자료다', (t) => {
  const feeder = createFeeder({ store: memory(t) });
  assert.equal(feeder.addText({ title: '라인 A', text: '김가람님 점검 요청' }).duplicate, false);
  assert.equal(feeder.addText({ title: '라인 B', text: '박하늘님 점검 요청' }).duplicate, false);
  assert.equal(feeder.addText({ title: '라인 B', text: '박하늘님 점검 요청' }).duplicate, true);
  assert.equal(feeder.addText({ title: 'x', text: '선폭 32nm' }).duplicate, false);
  assert.equal(feeder.addText({ title: 'y', text: '선폭 32nm' }).duplicate, true, '가린 것이 없으면 본문만 본다');
});

test('옛 백업을 못 지웠으면 끝난 것으로 치지 않고, 새 백업을 만든 뒤에만 옛것을 지운다', (t) => {
  const dir = tempDir(t);
  const file = path.join(dir, 'c.db');
  const backups = path.join(dir, 'backups');
  const first = openStore(file); first.feeds.add({ title: '점검', text: '선폭 32nm' }); first.kv.set('privacy-old', 1); first.close();
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(file); db.prepare("DELETE FROM kv WHERE key = 'privacy'").run(); db.close();
  fs.mkdirSync(backups); fs.writeFileSync(path.join(backups, 'c-20260101.db'), PAY);
  const real = fs.rmSync;
  fs.rmSync = (p, ...rest) => { if (String(p).endsWith('c-20260101.db')) throw new Error('잠김'); return real(p, ...rest); };
  try { openSafeStore(file, { backupDir: backups }).store.close(); } finally { fs.rmSync = real; }
  assert.equal(fs.existsSync(path.join(backups, 'c-20260101.db')), true);
  const again = openSafeStore(file, { backupDir: backups });
  assert.equal(again.store.scrubbed, true, '남은 일이 있으면 다음에 켤 때 이어서 한다');
  again.store.close();
  const left = fs.readdirSync(backups);
  assert.equal(left.length, 1);
  assert.notEqual(left[0], 'c-20260101.db');
  const last = openSafeStore(file, { backupDir: backups });
  assert.equal(last.store.scrubbed, false);
  assert.equal(last.store.feeds.list({ limit: 5 }).length, 1);
  last.store.close();
});

test('답을 받는 중에 꺼져도 지울 수 있게, 대화 번호를 받자마자 적어 둔다', () => {
  const source = fs.readFileSync(path.join(__dirname, '../app/main/opencode/engine.js'), 'utf8');
  assert.match(source, /current\?\.sessionId\]/);
  assert.match(source, /slot\.sessionId = e\.sessionId; saveState\(\);/);
});

test('업무 일정과 설비 위치는 사적인 것으로 보지 않는다', () => {
  for (const title of ['아이디어 회의', '고객 상담', '기술 면담', '병원 고객 장비 납품', '공정 변경 이력서 검토']) assert.equal(cleanEvent({ title }).title, title);
  for (const title of ['아이 병원', '심리 상담', '치과', '학교 상담', '가족 모임']) assert.equal(cleanEvent({ title }).title, '개인 일정', title);
  assert.equal(isPrivate({ title: '공정 변경 이력서 검토' }), false);
  assert.equal(mask('생산 101동 203호 설비 점검'), '생산 101동 203호 설비 점검');
  assert.equal(mask('택배는 101동 203호로'), '택배는 [주소]로');
});

test('이름표가 뚜렷한 비밀값과 풀어 적은 비밀번호, 어긋난 표기도 가린다', () => {
  for (const [text, want] of [
    ['token: demo_test_ab12xy34', 'token: [토큰]'], ['비밀번호 초기값은 Pilot!427', '비밀번호 초기값은 [비밀번호]'], ['{"password":"Demo!1234"}', '{"[비밀번호]}'],
    ['010) 2864-7295', '[전화번호]'], ['문의자는 Alex Rivera입니다', '문의자는 [이름]입니다'], ['하늘로 12, 3층', '[주소]'], ['연봉 4,800만원', '연봉 [금액]']
  ]) assert.equal(mask(text), want);
  for (const text of ['비밀번호 정책 개정', 'max_tokens: 32768', '비밀번호 SHA256 해시 적용', '기준으로 12, 3층 배선', '대금 지급액 3,000,000원']) assert.equal(mask(text), text);
  assert.equal(isPrivateDoc('급여 명세서 어디서 봐?'), false);
  assert.deepEqual(cleanDeep({ token: 12, count: 3 }), { token: 12, count: 3 });
});
