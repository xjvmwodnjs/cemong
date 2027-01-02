'use strict';
// 뒤에서 하는 웹의 규칙(열기, 누르기), 기억한 길, 도구의 카드와 앱에 잇는 부분. 진짜 브라우저로 하는 시험은 web-browser.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const rules = require('../app/main/web/rules');
const { createRoutes, spot } = require('../app/main/web/route');
const { tell } = require('../app/main/web/say');
const { webAhead } = require('../app/main/agent/webAhead');
const tools = Object.fromEntries(require('../app/main/agent/tools/web').map((t) => [t.name, t]));
const { createWebApp, registerWebIpc } = require('../app/main/web/setup');

const PORTAL = 'https://portal.example.internal';
const item = (id, type, name, more) => ({ id, type, name, enabled: true, help: '', code: '', value: '', row: '', ...more });
const page = (more) => ({ title: '업무 포털', url: `${PORTAL}/list`, status: 200, said: [], lines: ['#1 [입력칸] 검색어', '#2 [단추] 조회'], items: [item(1, 'Edit', '검색어'), item(2, 'Button', '조회')], ...more });
const memory = () => { const m = new Map(); return { get: (k, d) => structuredClone(m.has(k) ? m.get(k) : d), set: (k, v) => m.set(k, structuredClone(v)) }; };

test('열기: 사용자가 말한 곳, 가 본 곳, 같은 사이트는 바로, 모르는 곳은 물어보고, 이 PC 안과 이상한 주소는 막는다', () => {
  const may = rules.mayOpen;
  assert.equal(may(`${PORTAL}/mail`, { said: 'portal.example.internal 열어서 메일 봐 줘' }).ok, true);
  assert.equal(may(`${PORTAL}/mail`, {}).ask, true);
  assert.equal(may(`${PORTAL}/mail`, { known: [PORTAL] }).ok, true);
  assert.equal(may('https://mail.example.internal/x', { page: page() }).ok, true);
  assert.equal(may('https://site.example.org/c?d=글', { known: ['https://site.example.org/'] }).ask, true); // 밖의 사이트에 글을 실어 보내는 주소
  assert.match(may('http://127.0.0.1:8080/', {}).no, /직접 말해 준/); assert.equal(may('http://127.0.0.1:8080/', { said: '127.0.0.1:8080 봐 줘' }).no, undefined);
  assert.deepEqual(rules.addresses('10.1.2.3/mail 이랑 portal.example.internal, 그리고 1.2.3 판'), ['http://10.1.2.3/mail', `${PORTAL}/`]);
  for (const bad of ['file:///C:/x', 'javascript:1', ['https:', 'a:b@portal.example.internal/'].join('//')]) assert.ok(may(bad, { said: bad }).no, bad);
  assert.match(may(PORTAL, { said: PORTAL, only: ['other.example.internal'] }).no, /허락한 사이트/);
  assert.match(may(PORTAL, { said: PORTAL, off: true }).no, /꺼 두었어/);
});
test('누르기: 찾기는 바로, 저장과 신청은 물어보고, 보내기와 결재와 삭제는 사람이', () => {
  const tier = (name, type = 'Button', around = '') => rules.pressOf(item(1, type, name), around).tier;
  for (const n of ['조회', '검색', '다음', '상세']) assert.equal(tier(n), 'go', n);
  for (const n of ['저장', '신청', '등록', '제출', '예약하기']) assert.equal(tier(n), 'ask', n);
  for (const n of ['보내기', '결재', '승인', '삭제', '결제하기', '상신']) assert.equal(tier(n), 'hand', n);
  assert.equal(tier('예약 목록', 'Hyperlink'), 'go'); assert.equal(tier('확인', 'Button', '휴가를 신청하시겠습니까?'), 'ask'); assert.equal(tier('확인', 'Button', '정말 삭제하시겠습니까?'), 'hand');
  assert.equal(rules.pressOf(item(1, 'Button', '조회', { enabled: false })).tier, 'no');
  assert.ok(rules.writeOf(item(1, 'Edit', '비밀번호', { password: true }), 'x')); assert.ok(!rules.writeOf(item(1, 'Edit', '검색어'), '라인 A'));
});
test('기억한 길: 말 속의 값은 빈칸이 되고, 말끝과 띄어쓰기가 달라도 알아보고, 다른 부탁은 안 맞는다', () => {
  const r = createRoutes({ kv: memory(), mask: (v) => String(v).replace(/홍길동/g, '[이름]') });
  const trail = [{ do: 'open', url: PORTAL, at: PORTAL, title: '포털', moved: true }, { do: 'click', target: { type: 'Hyperlink', name: '요청 목록' }, at: `${PORTAL}/list`, title: '요청 목록', moved: true },
    { do: 'type', target: { type: 'Edit', name: '검색어' }, text: '라인 A', at: `${PORTAL}/list`, title: '요청 목록' }, { do: 'click', target: { type: 'Button', name: '조회' }, at: `${PORTAL}/list`, title: '요청 목록' }];
  const made = r.learn({ said: '포털에서 라인 A 요청 찾아 줘', trail });
  assert.equal(made.route.say, '포털에서 {1} 요청 찾아 줘'); assert.equal(made.route.jump.url, `${PORTAL}/list`); assert.equal(r.words(made.route), '포털에서 (검색어) 요청 찾아 줘');
  for (const s of ['포털에서 라인 B 요청 찾아줘', '포털에서 라인 B 요청 좀 찾아주세요', '포털 에서 라인 B 요청 찾아 줘!']) assert.equal(r.match(s)?.values[1], '라인 B', s);
  for (const s of ['포털에서 라인 B 요청 지워 줘', '메일에서 라인 B 요청 찾아 줘']) assert.equal(r.match(s), null, s);
  assert.equal(r.fill(made.route.steps[2], { 1: '라인 B' }).text, '라인 B');
  const waited = r.learn({ said: '포털에서 라인 A 결과 기다려 줘', trail: [...trail, { do: 'wait', text: '결과: 라인 A', at: `${PORTAL}/list` }] }).route; assert.equal(r.fill(waited.steps.at(-1), { 1: '라인 B' }).text, '결과: 라인 B'); r.remove(waited.id);
  assert.equal(r.learn({ said: '홍길동 일정 찾아 줘', trail }), null); // 사람 이름이 든 부탁은 적지 않는다
  assert.equal(r.learn({ said: '열쇠 있는 곳 보여 줘', trail: [{ ...trail[0], url: `${PORTAL}/?token=abc` }] }), null);
  r.remove(made.route.id); assert.equal(r.all().length, 0);
});
test('AI에게 주는 글: 사적인 서류는 통째로, 메뉴와 목록에 섞인 것은 그 줄만 뺀다', () => {
  assert.match(tell(page({ title: '급여명세서', lines: ['기본급 3,000,000원'] })), /읽지 않았다/);
  const t = tell(page({ lines: ['#1 [링크] 메일 #2 [링크] 급여명세서 조회', '인사팀 | #3 [링크] 2026년 연말정산 서류 제출 안내', '설비팀 | #4 [링크] 라인 A 점검'] }));
  assert.match(t, /급여명세서 조회/); assert.match(t, /라인 A 점검/); assert.doesNotMatch(t, /연말정산 서류/);
});

const fake = (more) => ({ forTurn: () => true, page: () => page(), written: () => ['검색어: 라인 A'], resolve: (to) => ({ url: to }), may: () => ({ ok: true }), asks: () => null, approve() {}, ...more });
test('web_open은 사용자가 말한 주소만 바로 열고, 나머지는 주소를 카드로 보여 준다', async () => {
  const opened = []; const web = fake({ may: (u, said) => (said.includes(u) ? { ok: true } : { ask: true }), open: async (u) => { opened.push(u); return page(); } });
  const ctx = { web, asked: `${PORTAL} 봐 줘`, session: 'main' };
  assert.equal(tools.web_open.granted({ to: PORTAL }, ctx), true); assert.equal(tools.web_open.granted({ to: 'https://other.example.internal' }, ctx), false); assert.equal(tools.web_open.granted({ to: 'here' }, ctx), false);
  const card = await tools.web_open.preview({ to: 'https://other.example.internal' }, ctx); assert.equal(card.body, 'https://other.example.internal'); assert.deepEqual(opened, []);
  const r = await tools.web_open.run({ to: 'x' }, { ...ctx, approved: card.bind }); assert.deepEqual(opened, ['https://other.example.internal']);
  assert.equal(r.outside, true); assert.match(r.data, /^<자료 제목="portal\.example\.internal\/list">/); assert.match(r.data, /#2 \[단추\] 조회/);
  await assert.rejects(tools.web_open.preview({ to: 'here' }, { ...ctx, web: { ...web, here: async () => '' } }), /주소를 읽지 못했다/);
});
test('web_do는 저장과 신청만 카드로 묻고, 적어 둔 것과 누를 단추를 보여 준다', async () => {
  const ask = { kind: 'press', item: item(3, 'Button', '신청') }; const done = []; let given = null;
  const web = fake({ asks: (s) => (s[0].target === '신청' ? ask : null), approve: (a) => { given = a; }, run: async (s) => { done.push(...s); return { ok: true, lines: ['신청 누르기'], page: page({ lines: ['접수했습니다'] }), before: page() }; } });
  const ctx = { web, session: 'main' };
  assert.equal(tools.web_do.granted({ steps: [{ do: 'click', target: '조회' }] }, ctx), true); assert.equal(tools.web_do.granted({ steps: [{ do: 'click', target: '신청' }] }, ctx), false);
  assert.equal(tools.web_do.granted({ steps: [] }, { web: { ...web, forTurn: () => false }, session: 'x' }), false);
  const card = await tools.web_do.preview({ steps: [{ do: 'click', target: '신청' }] }, ctx);
  assert.match(card.title, /"신청"을\(를\) 눌러도 될까/); assert.match(card.body, /검색어: 라인 A/); assert.equal(done.length, 0);
  const r = await tools.web_do.run({ steps: [{ do: 'click', target: '신청' }] }, { ...ctx, approved: card.bind }); assert.equal(given, ask); assert.equal(r.ok, true); assert.match(r.data, /접수했습니다/);
});
test('기억한 길: 값이 같던 두 칸은 말 속의 자리대로 나누고, 같은 말이 둘인데 서로 다르면 따라가지 않는다', () => {
  const r = createRoutes({ kv: memory() }); const box = (name, text) => ({ do: 'type', target: { type: 'Edit', name }, text, at: PORTAL, title: '포털' });
  const open = { do: 'open', url: PORTAL, at: PORTAL, title: '포털', moved: true };
  const go = r.learn({ said: '서울에서 서울까지 차편 찾아 줘', trail: [open, box('출발', '서울'), box('도착', '서울')] }).route;
  const m = r.match('부산에서 서울까지 차편 찾아 줘'); assert.deepEqual(go.steps.slice(1).map((s) => r.fill(s, m.values).text), ['부산', '서울']);
  r.wipe(); r.learn({ said: '라인 A 1월 실적 찾아 줘', trail: [open, box('라인', '라인 A'), box('달', '1월')] }); assert.equal(r.match('라인 B 2월 실적 찾아 줘'), null); assert.equal(r.like('라인 B 2월 실적 찾아 줘').length, 1);
  r.wipe(); r.learn({ said: '서울 지사에서 서울 자료 찾아 줘', trail: [open, box('검색어', '서울')] });
  assert.equal(r.match('부산 지사에서 서울 자료 찾아 줘'), null); assert.equal(r.match('부산 지사에서 부산 자료 찾아 줘').values[1], '부산');
});
test('기억한 자리: 줄마다 있는 단추는 그 줄이 사라지면 남은 다른 줄의 것을 누르지 않는다', () => {
  const at = { type: 'Button', name: '상세', nth: 0, row: 'E-101 라인 A' }; const b = (id, row, code) => ({ id, type: 'Button', name: '상세', row, code });
  assert.equal(spot([b('1', 'E-101 라인 A'), b('2', 'E-202 라인 B')], at).id, '1'); assert.equal(spot([b('1', 'E-101 라인 A')], at).id, '1');
  assert.equal(spot([b('2', 'E-202 라인 B')], at), null); assert.equal(spot([b('2', 'E-202 라인 B', 'btn0')], { ...at, code: 'btn0' }), null);
});
test('미리 다녀오기: 마지막에 누른 뒤 화면이 그대로면 바로 답하라고 하지 않는다', async () => {
  const go = (stale) => webAhead({ asked: '요청 찾아 줘', session: 'main', web: { words: () => '', ahead: async () => ({ done: true, ok: true, stale, lines: ['조회 누르기'], page: page({ lines: ['모두 2건'] }), left: [] }) } });
  assert.match((await go(true)).guide, /전의 결과가 남아/); assert.doesNotMatch((await go(true)).guide, /바로 답할 것/); assert.match((await go(false)).guide, /바로 답할 것/);
});
test('예약한 일: 기억한 길은 되지만 창을 기다리지 않고, 안 한 걸음을 알려 준다', async () => {
  let how; const web = fake({ again: async (id, h) => { how = h; return { ok: true, lines: ['조회 누르기'], page: page(), left: [{ do: 'click', target: { name: '신청' } }] }; } });
  const r = await tools.web_again.run({ id: 'r1' }, { web, asked: '요청 찾아 줘', session: 'task', unattended: true });
  assert.equal(how.alone, true); assert.match(r.summary, /아직 안 한 걸음: click 신청/); assert.equal(tools.web_open.risk, 'control'); assert.equal(tools.web_do.risk, 'control'); // 읽기가 아니라서 turn.js가 혼자서는 못 하게 막는다
});
test('미리 다녀오기: 같은 부탁이면 페이지를 싣고, 비슷하면 안내만 하고, 아니면 아무것도 붙이지 않는다', async () => {
  const route = { id: 'r1', host: 'portal.example.internal', steps: [{}, {}], slots: [{ n: 1, label: '검색어' }] }; const ctx = (ahead) => ({ asked: '요청 찾아 줘', session: 'main', web: { ahead: async () => ahead, words: () => '요청 찾아 줘' } });
  const went = await webAhead(ctx({ done: true, ok: true, lines: ['조회 누르기'], page: page({ lines: ['모두 2건'] }), left: [] }));
  assert.match(went.context, /모두 2건/); assert.match(went.guide, /벌써 다녀왔다/);
  const like = await webAhead(ctx({ done: false, like: [route] })); assert.equal(like.context, ''); assert.match(like.guide, /번호 r1/); assert.match(like.guide, /빈칸: 검색어/);
  assert.deepEqual(await webAhead(ctx(null)), { context: '', guide: '' }); assert.deepEqual(await webAhead({ asked: '', web: {} }), { context: '', guide: '' });
});
test('앱에 잇기: 대화창이 안 보일 때만 말풍선으로 묻고, 내가 전에 말한 주소를 알고, 화면에서는 주소를 못 연다', async () => {
  const said = []; const sent = []; let chat = false; let opts = null;
  const store = { kv: memory(), chat: { list: () => [{ role: 'user', content: 'portal.example.internal 봐 줘' }, { role: 'assistant', content: 'https://evil.example.org 도 있어' }] } };
  const web = createWebApp({ dir: 'X', store, getConfig: () => ({}), desktop: { tuck() {}, readAddress: async () => '' }, electron: {}, feeder: {}, mask: (v) => v, say: (m) => said.push(m),
    windows: { get: () => ({ isDestroyed: () => false, isVisible: () => chat, isFocused: () => chat }), send: (c, v) => sent.push([c, v]) }, create: (o) => { opts = o; return { view: () => ({ on: false }), routes: {}, places: () => [] }; } });
  opts.onNeed({ why: 'login', text: '로그인해야 해. 창을 볼래?' }); assert.deepEqual(said[0].actions.map((a) => a.label), ['보기', '그만하기']);
  opts.onNeed({ why: 'login', text: 'x', can: true }); assert.deepEqual(said.pop().actions.map((a) => a.id), ['login_now', 'web_show']); opts.onNeed({ why: 'login', text: 'x', can: true, offer: { id: 'a', name: '사내 계정' } }); assert.deepEqual(said.pop().actions.map((a) => a.id), ['login_use', 'login_now']);
  opts.onNeed({ why: 'press', text: '사이트 알림 원문', offer: { id: 'a', name: '가상 로그인 별칭' } });
  assert.equal(said.pop().text, '웹에서 직접 확인할 일이 있어. 창을 볼래?');
  opts.onNeed({ why: 'login', text: '가상 로그인 별칭으로 들어갈까?', offer: { id: 'a', name: '가상 로그인 별칭' } });
  assert.equal(said.pop().text, '웹에서 로그인할 차례야. 어떻게 할까?');
  chat = true; opts.onNeed({ why: 'login', text: 'x' }); assert.equal(said.length, 1);
  assert.equal(opts.saidBefore('portal.example.internal'), true); assert.equal(opts.saidBefore('evil.example.org'), false);
  const on = {}; const asked = []; registerWebIpc((n, f) => { on[n] = f; }, { web: { ...web, resume: async () => ({ ok: true, going: false }) }, ask: (t) => asked.push(t) });
  await on['web:resume'](); assert.match(asked[0], /이어서 해 줘/); assert.equal(Object.keys(on).some((n) => /open|run|do$/.test(n)), false);
});
test('상태 줄: 지금 모습에 맞는 말과 단추를 보여 준다', () => {
  const { lineOf } = require('../app/renderer/chat/chat-web'); const v = { on: true, title: '업무 포털', running: false, shown: false, need: null };
  const names = (x) => lineOf(x).buttons.map((b) => b[1]);
  assert.equal(lineOf({ on: false }), null); assert.deepEqual(names(v), ['show', 'stop']); assert.equal(lineOf({ ...v, running: true }).busy, true);
  assert.equal(lineOf({ ...v, need: { why: 'press', text: '직접 눌러 줘' } }).ask, true);
  assert.deepEqual(names({ ...v, shown: true }), ['resume', 'hide']); assert.deepEqual(names({ ...v, shown: true, running: true, need: { why: 'login', text: '' } }), ['hide']); // 로그인은 끝나면 저절로 이어진다
  const login = (more) => names({ ...v, running: true, need: { why: 'login', text: '', ...more } });
  assert.deepEqual(login({ can: true }), ['login.now', 'show', 'stop']); assert.deepEqual(login({ can: true, offer: '사내 계정' }), ['login.use', 'login.now', 'show', 'stop']); assert.deepEqual(login({}), ['show', 'stop']);
});
