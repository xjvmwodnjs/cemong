'use strict';
// 외운 일: 방금 한 순서에 이름을 붙이고, 부르면 AI 없이 다시 한다. 틀린 값을 조용히 다시 적지 않는 것이 가장 중요하다.
const test = require('node:test');
const assert = require('node:assert/strict');
const { openStore } = require('../app/main/store/db');
const { clean } = require('../app/main/privacy/clean');
const { button, field, fakeScreen, make } = require('./helpers/screen');
const { createCommands } = require('../app/main/computer/command');
const { createLearned } = require('../app/main/computer/learned');
const { createReplay, readValues } = require('../app/main/computer/replay');
const { createInstant } = require('../app/main/agent/instant');
const { createChatService } = require('../app/main/care/services');
const { openScreen } = require('../app/main/computer/direct');
const { stamp, unstamp } = require('../app/main/computer/dates');
const site = require('../app/main/site');
const path = require('node:path');

const DAY = new Date(2026, 11, 25, 10);
// 채팅 한 번이 도구까지 가는 길을 그대로 잇는다. ai(tasks, text): AI가 할 일을 대신 적은 것.
function app(model, { direct = true, answer = 'once', ai, day = DAY, launch } = {}) {
  const store = openStore(':memory:'); const mask = (t) => clean(t, store.privacy.options()).text;
  const all = make(model, { computer: { direct }, launch }); let clock = day; const sent = []; const cards = [];
  const learned = createLearned({ store, mask, now: () => clock, team: () => [], taken: (n) => { const m = instant.match(n); return Boolean(m && m.kind !== 'learned'); } });
  const tasks = learned.watch(all.tasks);
  const getConfig = () => ({ ...all.getConfig(), persona: { speech: 'banmal' }, care: {} });
  const gate = { ask: async (tool, _args, ctx) => { const card = tool.preview({}, ctx); cards.push(card); return answer !== 'deny'; } };
  const instant = createInstant({ store, registry: null, gate, bus: { emit() {} }, getConfig, focus: null, care: null, baseCtx: {}, say: new Map(),
    commands: createCommands({ tasks, getConfig }), learned: createReplay({ tasks: all.tasks, learned, getConfig, mask, wait: async () => {}, now: () => clock }) });
  const engine = { busy: () => false, stop: () => false, run: async (p) => { await ai?.(tasks, p.text); p.send({ type: 'final', content: 'AI가 답함' }); return { ok: true }; } };
  const chat = createChatService({ instant, direct: engine, openCode: { busy: () => false, stop: () => false }, useOpenCode: () => false, isMock: () => false, policyBroken: () => false, learned });
  return { ...all, store, learned, cards, tasks, setDay: (d) => { clock = d; }, async say(text) { sent.length = 0; await chat.run({ text, session: 'main', send: (e) => sent.push(e) }); return sent.at(-1); } };
}
const form = (more = {}) => fakeScreen({ title: '비품 신청', items: [field('품명'), field('수량'), field('기한'), button('임시 저장'), button('보내기')], on: { '임시 저장': (m) => { m.text = ['저장됨']; } }, ...more });
const value = (model, name) => model.items.find((i) => i.name === name).value;
const wipe = (model) => { for (const i of model.items) if (i.type === 'Edit') i.value = ''; model.text = ['아직 없음']; };

test('직접 말한 것은 그대로 외우고, 이름을 부르면 AI 없이 다시 한다', async () => {
  const model = form(); const a = app(model);
  const first = await a.say("비품 신청 창에서 '품명'에 '복사용지' 적고 '임시 저장' 눌러 줘");
  assert.match(first.content, /다 했어/); assert.ok(first.keep, '여러 단계를 했으면 외우기를 권한다');
  const kept = await a.say('방금 한 거 주간 비품으로 외워 줘');
  assert.match(kept.content, /외웠어[\s\S]*"주간 비품 해 줘"/);
  wipe(model); model.calls.length = 0;
  const again = await a.say('주간 비품 해 줘');
  assert.match(again.content, /"주간 비품" 다 했어/); assert.equal(value(model, '품명'), '복사용지'); assert.deepEqual(model.text, ['저장됨']);
  assert.equal(again.keep, undefined, '외운 일을 다시 한 것은 또 권하지 않는다'); assert.equal(a.cards.length, 0);
  assert.equal(a.tasks.active(), false);
});

test('AI가 지은 글과 옮겨 온 값, 다른 날의 날짜는 할 때마다 묻는다. 오늘 날짜는 그날 날짜로 바꾼다', async () => {
  const model = form();
  const a = app(model, { ai: async (tasks) => { await tasks.begin(await tasks.prepare(), { session: 'main', direct: true }); await tasks.run([{ do: 'type', target: '#1', text: '복사용지' }, { do: 'type', target: '수량', text: '7' }, { do: 'type', target: '기한', text: '2026-12-25' }]); tasks.stop(); } });
  const done = await a.say('목록을 보고 복사용지 신청을 채워 줄래');
  assert.ok(done.keep);
  const d = a.learned.draft(done.keep);
  assert.deepEqual(d.fields.map((f) => [f.label, f.ask, f.today]), [['품명', false, false], ['수량', true, false], ['기한', false, true]]);
  assert.equal(d.steps[0].target, '품명', '번호로 고른 것도 이름으로 외운다');
  assert.equal(a.learned.save({ id: done.keep, name: '용지 신청' }).ok, true);
  wipe(model); a.setDay(new Date(2027, 0, 8, 9));
  const ask = await a.say('용지 신청 해 줘');
  assert.deepEqual(ask.ask.fields.map((f) => [f.label, f.last]), [['수량', '7']]); assert.equal(value(model, '품명'), '', '값을 듣기 전에는 아무것도 적지 않는다');
  const r = await a.say('용지 신청 해 줘. 수량은 12');
  assert.match(r.content, /다 했어/); assert.deepEqual(['품명', '수량', '기한'].map((n) => value(model, n)), ['복사용지', '12', '2027-01-08']);
});

test('보내기는 외운 일에서도 누르지 않고 자리를 짚는다', async () => {
  const sent = []; const model = form({ on: { 보내기: () => sent.push(1) } });
  const a = app(model);
  await a.say("비품 신청 창에서 '품명'에 '장갑' 적고 '보내기' 눌러 줘");
  assert.match((await a.say('방금 한 거 "장갑 신청"으로 외워 줘')).content, /직접 눌러 줘/);
  wipe(model); a.shown.length = 0;
  const r = await a.say('장갑 신청 해 줘');
  assert.match(r.content, /다 했어[\s\S]*마지막 "보내기"는 직접 눌러 줘\. 자리를 짚어 뒀어/); assert.equal(sent.length, 0); assert.ok(a.shown.includes('여기는 직접 해 줘!'));
  // 막는 낱말이 나중에 바뀌어도, 사람이 누르기로 외운 것은 누르지 않는다
  model.items.find((i) => i.name === '보내기').name = '올려 두기';
  const all = a.store.kv.get('screen:learned'); all[0].steps.at(-1).target = '올려 두기'; a.store.kv.set('screen:learned', all); model.on['올려 두기'] = () => sent.push(2);
  assert.match((await a.say('장갑 신청 해 줘')).content, /직접 눌러/); assert.equal(sent.length, 0);
});

test('창이 없거나 여러 개면 시작하지 않고, 숫자만 다른 창이면 카드로 묻는다', async () => {
  const windows = [{ handle: 7, title: '비품 12월', app: 'sample' }]; const model = form({ title: '비품 12월', windows });
  const a = app(model);
  await a.say("비품 12월 창에서 '품명'에 '장갑' 적고 '임시 저장' 눌러 줘"); await a.say('방금 한 거 장갑으로 외워 줘');
  wipe(model); windows[0].title = '비품 1월'; model.title = '비품 1월';
  assert.match((await a.say('장갑 해 줘')).content, /다 했어/); assert.equal(a.cards.length, 1); assert.match(a.cards[0].body, /전에는 "비품 12월"[\s\S]*지금은 "비품 1월"/);
  wipe(model); windows.push({ handle: 8, title: '비품 2월', app: 'sample' });
  assert.match((await a.say('장갑 해 줘')).content, /여러 개/); windows.length = 0; windows.push({ handle: 9, title: '전혀 다른 창', app: 'sample' });
  assert.match((await a.say('장갑 해 줘')).content, /안 보여서 시작하지 않았어/); assert.equal(value(model, '품명'), '');
  const [one] = [{ handle: 3, title: '표 1', app: 'sample' }]; const other = form({ title: '표 1', windows: [one] }); const no = app(other, { answer: 'deny' });
  await no.say("표 1 창에서 '품명'에 '장갑' 적고 '임시 저장' 눌러 줘"); await no.say('방금 한 거 표 채우기로 외워 줘'); wipe(other); one.title = '표 2'; other.title = '표 2';
  assert.match((await no.say('표 채우기 해 줘')).content, /하지 않았어/); assert.equal(value(other, '품명'), '');
});

test('물어보고 하기에서는 카드를 거치고, 꺼져 있으면 켤지 묻는다', async () => {
  const model = form(); const a = app(model); await a.say("비품 신청 창에서 '품명'에 '장갑' 적고 '임시 저장' 눌러 줘"); await a.say('방금 한 거 장갑으로 외워 줘'); wipe(model);
  model.settings = { direct: false }; const r = await a.say('장갑 해 줘');
  assert.match(r.content, /다 했어/); assert.equal(a.cards.length, 1); assert.equal(a.cards[0].offer, 'direct'); assert.match(a.cards[0].body, /1\. "품명"에 "장갑" 적기/);
  wipe(model); model.settings = { mode: 'off' }; const off = await a.say('장갑 해 줘'); assert.equal(off.offer, 'screen'); assert.equal(value(model, '품명'), '');
});

test('외운 일의 승인 카드에 이번에 적을 긴 값을 끝까지 보인다', async () => {
  const model = form();
  const a = app(model);
  await a.say("비품 신청 창에서 '품명'에 '장갑' 적고 '임시 저장' 눌러 줘");
  const draft = a.learned.draft();
  assert.equal(a.learned.save({ id: draft.id, name: '긴 품명', ask: [draft.fields[0].at] }).ok, true);
  wipe(model);
  model.settings = { direct: false };
  const text = '가'.repeat(205) + '끝';
  assert.match((await a.say(`긴 품명 해 줘. 품명은 "${text}"`)).content, /다 했어/);
  assert.ok(a.cards[0].body.includes(text));
  assert.equal(value(model, '품명'), text);
});

test('개인정보와 이름 없는 자리는 외우지 않는다', async () => {
  const model = form(); const a = app(model);
  await a.say("비품 신청 창에서 '품명'에 '010-1234-5678' 적고 '임시 저장' 눌러 줘");
  assert.equal(value(model, '품명'), '010-1234-5678'); // 화면에는 적는다
  const d = a.learned.draft(); assert.deepEqual([d.fields[0].must, d.fields[0].value], [true, '']);
  assert.equal(a.learned.save({ id: d.id, name: '연락 신청', ask: [] }).ok, true); assert.ok(!JSON.stringify(a.store.kv.get('screen:learned')).includes('1234'));
  assert.equal((await a.say('연락 신청 해 줘')).ask.fields[0].last, '');
  assert.equal(a.learned.save({ id: d.id, name: '김철수 책임' }).ok, false);
  const twin = app(fakeScreen({ title: '목록 보기', items: [button('상세', { rect: [0, 0, 9, 9] }), button('상세', { rect: [0, 20, 9, 29] }), field('메모')] }), { ai: async (tasks) => { await tasks.begin(await tasks.prepare(), { session: 'main', direct: true }); await tasks.run([{ do: 'type', target: '메모', text: '가' }, { do: 'click', target: '#2' }]); tasks.stop(); } });
  twin.learned.heard(''); const e = await twin.say('두 번째 상세 눌러 볼래'); assert.equal(e.keep, undefined);
});

test('이름은 다른 뜻의 말과 겹치지 않고, 같은 이름은 물어본 뒤에만 바꾼다', async () => {
  const model = form(); const a = app(model); const again = () => a.say("비품 신청 창에서 '품명'에 '장갑' 적고 '임시 저장' 눌러 줘");
  await again();
  for (const bad of ['안녕', '몇 시', '가', '<b>', '아주아주아주아주아주아주아주아주아주아주 긴 이름']) assert.equal(a.learned.save({ name: bad }).ok, false, bad);
  assert.equal(a.learned.save({ name: '장갑 신청' }).ok, true);
  const same = a.learned.save({ name: '장갑신청' }); assert.equal(same.exists, true); assert.equal(a.learned.save({ name: '장갑신청', replace: true }).ok, true); assert.equal(a.learned.list().length, 1);
  assert.match((await a.say('방금 한 거 장갑 신청이라고 외워 줘')).content, /이미 외운 이름/);
  assert.match((await a.say('외운 일 보여 줘')).content, /장갑신청 · 2단계/);
  const alone = await a.say('장갑 신청'); assert.match(alone.content, /지금 할까/); assert.deepEqual(alone.ask, { name: '장갑신청', fields: [] });
  assert.match((await a.say('장갑 신청 순서 보여 줘')).content, /1\. "품명"에 "장갑" 적기/);
  assert.match((await a.say('장갑 신청 잊어 줘')).content, /잊었어/); assert.equal(a.learned.list().length, 0);
});

test('한 일이 없으면 외우지 않고, 기억해 달라는 말은 AI에게 넘긴다', async () => {
  const a = app(form()); assert.match((await a.say('방금 한 거 외워 줘')).content, /방금 화면에서 한 일이 없어/);
  assert.equal((await a.say('이거 기억해 줘')).content, 'AI가 답함'); assert.equal((await a.say('영어 단어 외워야 하는데 도와줘')).content, 'AI가 답함');
});

test('다르게 해 달라는 말은 AI가 맡고, 외운 순서를 함께 준다', async () => {
  const model = form(); const a = app(model); await a.say("비품 신청 창에서 '품명'에 '장갑' 적고 '임시 저장' 눌러 줘"); await a.say('방금 한 거 장갑 신청으로 외워 줘'); wipe(model);
  assert.equal((await a.say('장갑 신청 해 줘 그런데 품명은 마스크로 바꿔서')).content, 'AI가 답함'); assert.equal((await a.say('장갑 신청 해야 하나?')).content, 'AI가 답함');
  const ctx = { asked: 'x', session: 'main', screen: null }; const config = a.getConfig();
  const text = await openScreen({ ctx, config, computer: { recall: a.learned.recall }, text: '장갑 신청인데 품명만 마스크로' });
  assert.match(text, /"장갑 신청"[\s\S]*\[비품 신청\] "품명"에 "장갑" 적기/); assert.equal(ctx.plannedScreens, undefined);
  // 이름을 불러 시킨 것이면 그 창은 사용자가 정한 것이다. 앞서 남의 글을 읽은 대화여도 카드 없이 이어 한다. 묻기만 한 말은 아니다.
  const read = { ...ctx, tainted: true, signal: new AbortController().signal }; const computer = { tasks: a.tasks, recall: a.learned.recall };
  assert.match(await openScreen({ ctx: read, config, computer, text: '장갑 신청 순서 중에 뭐가 제일 오래 걸려?' }), /외운 일/); assert.equal(a.tasks.active(), false); assert.equal(read.plannedScreens, undefined);
  assert.match(await openScreen({ ctx: read, config, computer, text: '장갑 신청인데 품명만 마스크로 바꿔서 해 줘' }), /외운 일[\s\S]*이미 맡아 두었다[\s\S]*품명/); assert.equal(a.tasks.active(), true); a.tasks.stop();
  assert.equal(await openScreen({ ctx: { ...ctx, unattended: true }, config, computer: { recall: a.learned.recall }, text: '장갑 신청' }), '');
});

test('단추가 연 새 창까지 이어서 다시 한다', async () => {
  const windows = [{ handle: 7, title: '목록', app: 'mailer' }];
  const reset = () => { windows.length = 0; windows.push({ handle: 7, title: '목록 보기', app: 'mailer' }); model.items = [button('새로 쓰기')]; };
  const model = fakeScreen({ app: 'mailer', items: [], windows, on: { '새로 쓰기': (m) => { windows.unshift({ handle: 8, title: '새 글', app: 'mailer' }); m.items = [field('제목')]; } } }); reset();
  const a = app(model, { ai: async (tasks) => { await tasks.begin(await tasks.prepare(), { session: 'main', direct: true }); await tasks.run([{ do: 'click', target: '새로 쓰기' }, { do: 'type', target: '제목', text: '문의' }]); tasks.stop(); } });
  const done = await a.say('새 글 열어서 제목에 문의 채워 볼래'); assert.equal(a.learned.save({ id: done.keep, name: '문의 글' }).ok, true);
  assert.deepEqual(a.learned.find('문의 글').steps.map((s) => [s.title, s.born === true]), [['목록 보기', false], ['새 글', true]]);
  reset(); assert.match((await a.say('문의 글 해 줘')).content, /다 했어/); assert.equal(model.items[0].value, '문의');
});

test('프로그램을 여는 것부터 외우고, 이미 열려 있으면 그것을 쓴다', async () => {
  const windows = []; const opened = []; const launch = async (x) => { opened.push(x); windows.unshift({ handle: 20 + opened.length, title: '제목 없음 - 메모장', app: 'Notepad' }); return { ok: true }; };
  const model = fakeScreen({ title: '제목 없음 - 메모장', app: 'Notepad', items: [field('텍스트 편집기', '', { type: 'Document' })], windows }); const a = app(model, { launch });
  assert.match((await a.say("메모장 열고 '회의록' 적어 줘")).content, /다 했어|여기까지/);
  const d = a.learned.draft(); assert.deepEqual(d.steps.map((s) => s.open || s.do), ['notepad', 'add']); assert.equal(a.learned.save({ id: d.id, name: '회의 준비' }).ok, true);
  windows.length = 0; model.items[0].value = ''; assert.match((await a.say('회의 준비 해 줘')).content, /다 했어/); assert.deepEqual(opened, ['notepad', 'notepad']); assert.equal(model.items[0].value, '회의록');
  model.items[0].value = ''; assert.match((await a.say('회의 준비 부탁해')).content, /다 했어/); assert.equal(model.items[0].value, '회의록'); assert.equal(opened.length, 2, '열려 있으면 또 열지 않는다');
});

test('고르는 칸은 고를 수 있는 것도 함께 외운다', async () => {
  const model = fakeScreen({ title: '비품 신청', items: [field('분류', '', { type: 'ComboBox', options: ['장비', '문서'] }), field('담당', '', { type: 'ComboBox', options: ['김철수 책임', '이영희 책임'] }), button('임시 저장')], on: { '임시 저장': (m) => { m.text = ['저장됨']; } } });
  const a = app(model, { ai: async (tasks) => { await tasks.begin(await tasks.prepare(), { session: 'main', direct: true }); await tasks.run([{ do: 'choose', target: '분류', text: '문서' }, { do: 'choose', target: '담당', text: '이영희 책임' }, { do: 'click', target: '임시 저장' }]); tasks.stop(); } });
  const done = await a.say('알아서 채워 볼래'); assert.equal(a.learned.save({ id: done.keep, name: '분류 신청' }).ok, true);
  const saved = JSON.stringify(a.store.kv.get('screen:learned')); assert.ok(!saved.includes('영희') && !saved.includes('철수'));
  assert.deepEqual((await a.say('분류 신청 해 줘')).ask.fields.map((f) => [f.label, f.options, f.last]), [['분류', ['장비', '문서'], '문서'], ['담당', undefined, '']]);
  const same = await a.say("분류 신청 해 줘. '분류'는 '장비', '담당'은 '김철수 책임'"); assert.match(same.content, /눌렀지만 화면은 그대로야/); assert.ok(!/screen_|할 것/.test(same.content), '일꾼에게 하는 말은 보이지 않는다');
  model.text = ['아직']; assert.match((await a.say("분류 신청 해 줘. '분류'는 '장비', '담당'은 '김철수 책임'")).content, /다 했어/); assert.deepEqual(model.items.map((i) => i.value).slice(0, 2), ['장비', '김철수 책임']);
});

test('값 읽기: 알아들은 것만', () => {
  const read = (s, l = ['수량', '기한']) => { const m = readValues(s, l); return m && Object.fromEntries(m); };
  assert.deepEqual(read("수량은 '5', 기한은 '내일 모레'"), { 수량: '5', 기한: '내일 모레' }); assert.deepEqual(read('수량은 5로 기한은 12/30'), { 수량: '5', 기한: '12/30' }); assert.deepEqual(read(''), {});
  assert.deepEqual(read('"수량"은 "1,200"'), { 수량: '1,200' });
  for (const s of ['수량은 5로 하고 메일도 보내 줘', '품명은 5', '수량은 도로', '빨리', '수량은 5, 수량은 6']) assert.equal(read(s), null, s);
});

test('날짜는 적힌 모양대로 그날 것으로', () => {
  const later = new Date(2027, 1, 3);
  for (const [s, want] of [['2026-12-25', '2027-02-03'], ['2026.12.25 회의', '2027.02.03 회의'], ['12월 25일', '2월 3일'], ['20261225_보고', '20270203_보고'], ['12/25', '2/3'], ['A-2026-12-250', 'A-2026-12-250'], ['3.12/25', '3.12/25'], ['품번 112/255', '품번 112/255']]) {
    const got = unstamp(stamp(s, DAY), later); assert.ok(got === want || (s === '12/25' && got === '02/03'), `${s} → ${got}`);
  }
});

test('팀이 함께 쓰는 외운 일: 모양이 틀린 것은 빼고 알린다', () => {
  const file = path.join(require('node:os').tmpdir(), `learned-${process.pid}.json`); const fs = require('node:fs');
  const good = { name: '주간 비품', steps: [{ open: 'excel' }, { app: 'EXCEL', title: '대장', do: 'type', target: 'B3', ask: '수량', evil: 1 }] };
  fs.writeFileSync(file, JSON.stringify({ jobs: [good, { name: '가' }, { name: '이상한 일', steps: [{ do: 'run', app: 'a', title: 'b' }] }, { name: '경로', steps: [{ open: 'C:\\a.exe' }] }] }));
  const r = site.readLearned(file); fs.rmSync(file);
  assert.deepEqual(r.items, [{ name: '주간 비품', steps: [{ open: 'excel' }, { app: 'excel', title: '대장', do: 'type', target: 'B3', ask: '수량' }] }]); assert.equal(r.problems.length, 3);
  assert.deepEqual(site.readLearned(path.join(__dirname, '없음.json')), { items: [], problems: [] });
});

test('창을 오가는 순서는 창이 바뀌는 자리에 창 이름을 보여 주고, 한 창뿐이면 붙이지 않는다', () => {
  const step = (title, target) => ({ app: 'excel', title, do: 'type', target, text: '1' }); const store = openStore(':memory:');
  const jobs = [{ name: '오가기', steps: [step('대장.xlsx - Excel', 'B2'), step('대장.xlsx - Excel', 'B3'), step('요청서 쓰기', '제목')] }, { name: '한 창', steps: [step('요청서 쓰기', '제목')] }];
  const learned = createLearned({ store, mask: (t) => t, team: () => jobs.map((j) => ({ ...j, team: true })), taken: () => false });
  assert.deepEqual(learned.view(learned.find('오가기')).steps.map((s) => s.includes(' 창에서 ') && s.split(' 창에서 ')[0]), ['대장.xlsx', false, '요청서 쓰기']);
  assert.deepEqual(learned.view(learned.find('한 창')).steps, ['"제목"에 "1" 적기']);
  store.close?.();
});

test('외울 때 없던 새 창이 열려도 그 창에 적지 않고 원래 창에서 잇는다', async () => {
  const windows = [{ handle: 7, title: '신청', app: 'sample' }]; const first = [button('상세'), field('수량')]; const second = [field('수량')];
  const model = fakeScreen({ title: '신청', items: [], windows, on: { 상세: (m) => { m.text = ['펼침']; } } });
  Object.defineProperty(model, 'items', { get: () => (model.bound?.handle === 8 ? second : first) });
  const a = app(model); await a.say("신청 창에서 '상세' 누르고 '수량'에 '3' 적어 줘"); assert.match((await a.say('방금 한 거 수량 고치기로 외워 줘')).content, /외웠어/);
  first[1].value = ''; model.text = ['접힘']; model.on['상세'] = (m) => { m.text = ['펼침']; windows.push({ handle: 8, title: '신청 상세', app: 'sample' }); };
  assert.match((await a.say('수량 고치기 해 줘')).content, /다 했어/); assert.deepEqual([first[1].value, second[0].value], ['3', '']);
});

test('칸 이름이 바뀌었으면 비슷한 칸에 적지 않고 멈춘다', async () => {
  const model = form(); const a = app(model); await a.say("비품 신청 창에서 '품명'에 '복사용지' 적고 '수량'에 '3' 적어 줘"); await a.say('방금 한 거 용지로 외워 줘'); await a.say('방금 한 거 용지 신청으로 외워 줘');
  wipe(model); model.items[1].name = '지난번 수량';
  assert.match((await a.say('용지 신청 해 줘')).content, /여기까지 했어[\s\S]*"수량"이\(가\) 없어/); assert.equal(value(model, '지난번 수량'), '');
});

test('다시 할 때 처음 고른 창을 쓰고, 없어지거나 제목이 바뀌면 멈춘다', async () => {
  const book = (handle, title) => ({ handle, title, app: 'excel' });
  const old = book('1', 'Book1'); const other = book('3', 'Book1');
  const chosen = book('2', 'Book2');
  const recipe = { name: '정리', steps: [{ app: 'excel', title: 'Book1', do: 'click', target: '확인' }] };
  for (const [first, after, want, reason] of [
    [chosen, [old, chosen], '2'],
    [old, [other, old], '1'],
    [chosen, [old], null, /안 보여/],
    [chosen, [old, book('2', 'Book3')], null, /제목/]
  ]) {
    const prepared = []; let reads = 0; let approvals = 0;
    const tasks = {
      windows: async () => reads++ ? after : [first],
      prepare: async (w) => { prepared.push(w.handle); return w; },
      active: () => false, begin() {}, state: () => null, done() {},
      run: async () => ({ ok: true, verified: true, lines: ['확인'] })
    };
    const replay = createReplay({ tasks, learned: { find: () => recipe, view: () => ({ steps: ['확인'], fields: [] }) },
      getConfig: () => ({ computer: { mode: 'drive', direct: true } }) });
    const got = await replay.answer({ act: 'run', name: recipe.name }, {
      say: (s) => s, approve: async (card) => { approvals++; assert.match(card.body, /Book2/); return true; }
    });
    assert.equal(approvals, first === chosen ? 1 : 0);
    assert.deepEqual(prepared, want ? [want] : []);
    assert.equal(got.ok, Boolean(want));
    if (reason) assert.match(got.content, reason);
  }
});

test('적기 시작하면 제목이 바뀌는 프로그램에서도 같은 창이면 끝까지 한다', async () => {
  for (const [later, changed] of [['*Book1', '*Book1'], ['Book1', '누설 문의 - 메시지']]) {
    const model = fakeScreen({ title: 'Book1', items: [button('열기'), field('값')], on: { '열기': (m) => { m.title = changed; } } });
    const { tasks, getConfig } = make(model, { computer: { direct: true } });
    const recipe = { name: '정리', steps: [{ app: 'sample', title: 'Book1', do: 'click', target: '열기' }, { app: 'sample', title: later, do: 'type', target: '값', text: '시험' }] };
    const replay = createReplay({ tasks, getConfig, learned: { find: () => recipe, view: () => ({ fields: [], steps: [] }) } });
    const result = await replay.answer({ act: 'run', name: recipe.name }, { say: (s) => s, approve: async () => true });
    assert.equal(result.ok, true, result.content); assert.equal(value(model, '값'), '시험');
  }
});
