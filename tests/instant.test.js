'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createInstant } = require('../app/main/agent/instant');
const { parseDue } = require('../app/main/agent/instant/dates');
const { createRegistry } = require('../app/main/agent/registry');
const { createGate } = require('../app/main/agent/gate');
const { openStore } = require('../app/main/store/db');
const { createFocus } = require('../app/main/care/focus');
const { createGrowth } = require('../app/main/care/growth');
const { getHelpGroups } = require('../app/renderer/chat/chat-help');
const { pickStarters } = require('../app/renderer/chat/chat-starters');
const { createCommands } = require('../app/main/computer/command');
const { createReplay } = require('../app/main/computer/replay');
const { createBus } = require('../app/main/bus');

const now = () => new Date(2026, 11, 23, 10, 0);
const config = () => ({ capabilities: { todo: true }, persona: { speech: 'banmal' } });
const matcher = (focus = {}) => createInstant({ getConfig: config, focus, care: {}, now, registry: { get: () => ({}) } });

const accepted = {
  hello: ['안녕', '안녕하세요!', '하이', '반가워', '반가워요.'],
  thanks: ['고마워', '고마워요', '고맙습니다', '감사해', '감사해요', '감사합니다', '땡큐'],
  night: ['잘 자', '잘자요', '좋은 밤', '굿나잇'],
  help: ['뭐 할 수 있어?', '도움말', '뭐 해 줄 수 있어요?', '뭘 할 수 있어?'],
  date: ['오늘 날짜', '오늘 날짜가 뭐야?', '오늘 무슨 요일이야?', '오늘 요일 알려줘', '오늘 몇 월 며칠이야?'],
  time: ['지금 몇 시야?', '지금 시간 알려줘', '지금 시각', '몇 시예요?'],
  after: ['3일 뒤 며칠이야', '1일 뒤에 며칠인가요?', '10일 뒤 날짜 알려줘'],
  until: ['12월 25일까지 며칠 남았어', '25일까지 며칠 남았나요?', '금요일까지 며칠 남았어'],
  math: ['1+2', '8 ÷ 4', '6 × (2+1)', '(2+3)*4', '0.1+0.2 계산해줘', '3--2', '10/0', '999999999999999999+1', '-2 * 3'],
  list: ['할 일 목록', '전체 할 일 보여줘', '오늘 할 일', '오늘 할 일 뭐 있어?', '이번 주 할 일 보기', '지난 할 일', '밀린 할일', '남은 할 일 알려줘'],
  add: [
    '장보기 할 일 추가', '할 일 추가: 장보기', '보고서 제출 할일 등록해줘', '내일 3시 회의 알려줘', '내일 오후 3시에 회의 알려줘', '30분 뒤에 전화하라고 알려줘',
    '금요일까지 보고서 할 일 추가', '다음 주 월요일 오전 9시 예약 알려줘', '모레 저녁 7시 반 운동 알려줘',
    '글피 정오 독서 알려줘', '12월 25일 아침 8시 15분 운동 알려줘', '27일 20시 운동 알려줘',
    '2시간 뒤 점검 알려줘', '내일 3시 우유 사기 알려줘', '오늘 오후 3시 독서 알림 등록', '오후 2시까지 제출 할 일 추가',
    '장보기 할 일로 추가해줘', '장보기 할 일에 넣어줘', '내일까지 고객A 로그 회신 할 일로 추가해줘'
  ],
  growth: ['우리 얼마나 자랐어?', '새싹 얼마나 자랐어?', '얼마나 컸니', '너 어디까지 자랐어요?'],
  focusStart: ['25분 집중', '1분 집중 시작', '180분 집중 시작해 주세요'],
  focusStop: ['집중 그만', '집중 종료', '집중 멈춰'],
  focusGet: ['집중 상태', '집중 시간', '집중 시간 얼마 남았어?']
};

const rejected = [
  '내일 3시 회의 메일 초안 써줘', '할 일 관리 잘하는 법 알려줘', '안녕이라는 말을 영어로', '3일 뒤 납기라고 답장 써줘',
  '안녕 하면서 글 써줘', '안녕인지 알려줘', '안녕 고마워', '고맙지만 다시 봐줘', '고마워라고 답해줘', '잘 자라는 뜻이 뭐야',
  '뭐 할 수 있어? 그리고 오늘 일정도', '도움말에 대해 써줘', '오늘 날짜 형식 바꿔줘', '지금 몇 시인지 메일 보내줘',
  '지금 시각에 맞는 인사', '오늘 날짜랑 내일 날짜', '3일 뒤에 끝낼 수 있어?', '25일까지 며칠 남았어 계산하고 보고해줘',
  '2월 30일까지 며칠 남았어', '12월 32일까지 며칠 남았어', '2월 29일 운동 알려줘', '4월 31일 독서 알려줘',
  '오늘 오전 9시 회의 알려줘', '9시 회의 알려줘', '내일 25시 회의 알려줘', '내일 3시 90분 회의 알려줘',
  '내일 오전 13시 회의 알려줘', '내일 0시 반에 뭘 하면 좋아?', '0분 뒤 회의 알려줘', '오늘까지 보고서 할 일 추가',
  '내일 3시 회의 시간 알려줘', '내일 3시 회의 참석 여부 알려줘', '내일 3시 회의 일정 알려줘', '내일 회의인지 알려줘',
  '회의 말고 점검 할 일 추가', '회의 그리고 메일 할 일 추가', '회의하고 메일 보내줘', '자료에 있는 것 할 일 추가할까?',
  '매출이 얼마나 자랐어?', '얼마나 자랐는지 메일로 써줘', '할 일', '할 일 삭제', '할 일 전부 완료', '오늘 할 일 메일로 알려줘', '이번 주 할 일 관리법',
  '0분 집중', '181분 집중', '25분 집중할 수 있어?', '25분 집중하고 음악 틀어줘', '집중을 잘하는 방법',
  '집중 시간 왜 짧아?', '2+2 그리고 3+3', '1+2; 3+4', '1**2', '1+2+','1 2+3', '(1+2', '1/2/2027을 일정에 넣어줘',
  '4일 뒤에 운동 알려줘', '금요일 휴가자 알려줘', '내일 3시에 비가 오는지 알려줘', '다음 주 월요일 휴일 알려줘', '내일 2시 김대리 알려줘',
  '매일 아침 9시 스트레칭 알려줘', '매주 회의 할 일 추가', '내일까지 보고서 할 일 추가해줘 그리고 메일도',
  '12/24', '2026-12-24', '010-1234-5678', '12/25까지', '7', '안녕\n', '\n고마워', '잘\u2028자', '안녕' + ' '.repeat(79)
];

test('확실히 맞는 한 문장을 분류한다', () => {
  assert.ok(Object.values(accepted).flat().length >= 50);
  for (const [kind, texts] of Object.entries(accepted)) {
    for (const text of texts) assert.equal(matcher().match(text)?.kind, kind, text);
  }
});

test('여러 부탁, 해석이 애매한 일정, 붙인 자료는 가로채지 않는다', () => {
  assert.ok(rejected.length >= 40);
  for (const text of rejected) assert.equal(matcher().match(text), null, text);
  assert.equal(matcher().match('안녕', ['unknown-id']), null);
  assert.equal(matcher(null).match('25분 집중'), null);
  assert.equal(matcher(null).match('집중 그만'), null);
});

test('자정·월말·연말·윤년을 현지 달력으로 처리한다', () => {
  const cases = [
    ['30분 뒤', new Date(2026, 11, 31, 23, 45), new Date(2027, 0, 1, 0, 15)],
    ['내일 오전 12시', new Date(2026, 11, 31, 23, 55), new Date(2027, 0, 1)],
    ['다음 주 월요일 3시', new Date(2026, 11, 31), new Date(2027, 0, 4, 15)],
    ['내일 정오', new Date(2026, 3, 30), new Date(2026, 4, 1, 12)],
    ['2월 29일 오후 12시', new Date(2028, 1, 28), new Date(2028, 1, 29, 12)],
    ['모레 아침 7시 반', new Date(2028, 1, 28), new Date(2028, 2, 1, 7, 30)],
    ['30분 뒤', new Date(2026, 11, 31, 23, 45, 30), new Date(2027, 0, 1, 0, 16)],
    ['29일', new Date(2027, 1, 1), null], ['3시', new Date(2026, 11, 23, 15), null],
    ['12월 25일', new Date(2026, 11, 26), null]
  ];
  for (const [text, current, expected] of cases) assert.deepEqual(parseDue(text, current), expected, text);
});

function setup(t, { approve = true } = {}) {
  const store = openStore(':memory:');
  t.after(() => store.close());
  const settings = config();
  const getConfig = () => settings;
  const registry = createRegistry({ getConfig });
  const bus = createBus();
  const fired = [];
  bus.on('*', (_p, type) => fired.push(type));
  const gate = createGate({ bus, send: (e) => { if (e.type === 'approval') gate.respond(e.id, approve ? 'once' : 'deny'); } });
  const events = [];
  // 흉내가 아니라 진짜 집중 기능을 쓴다. 둘의 모양이 어긋나면 여기서 드러난다.
  const focus = createFocus({ store, now });
  t.after(() => focus.destroy());
  const care = createGrowth({ store, now });
  const instant = createInstant({ store, registry, gate, bus, getConfig, now, focus, care });
  const run = (text) => instant.run({ text, send: (e) => events.push(e) });
  return { store, settings, instant, run, registry, events, focus, care, fired };
}

test('도움말에서 "바로 답해 줘"에 적은 예시는 정말 AI 없이 답한다', () => {
  for (const group of getHelpGroups('이슈')) for (const { prompt } of group.items) if (!group.screen) assert.equal(Boolean(matcher().match(prompt)), Boolean(group.instant), prompt);
});

test('도움말의 화면 예시와 추천 말은 바로 알아듣는다. 여러 창을 오가는 것만 AI가 맡는다', () => {
  const tasks = {}; const config = () => ({ capabilities: { computer: true }, computer: { mode: 'drive', direct: true } });
  const learned = { list: () => [], draft: () => ({ ok: true }) };
  const heard = (text) => Boolean(createCommands({ tasks, getConfig: config }).match(text) || createReplay({ tasks, learned, getConfig: config }).match(text));
  const items = getHelpGroups('이슈').find((g) => g.screen).items;
  assert.deepEqual(items.filter((i) => !heard(i.prompt)).map((i) => i.title), ['여러 창 오가기']);
  for (const s of pickStarters([], {}, true)) assert.ok(heard(s.text), s.text);
});

test('얼마나 자랐는지는 함께 지낸 날과 다음 모습을 알려주고, 꺼져 있으면 켜는 곳을 알려준다', async (t) => {
  const { settings, run, care } = setup(t);
  care.visit();
  assert.equal((await run('우리 얼마나 자랐어?')).content, '함께 지낸 지 1일째! 지금 모습은 "새싹"이고, 다음 모습까지 12점 남았어.');
  settings.care = { enabled: false };
  assert.match((await run('우리 얼마나 자랐어?')).content, /꺼져 있어.*캐릭터/);
});

test('할 일은 검증 뒤 ID와 해석된 시각을 담고, 권한이 꺼지면 저장하지 않는다', async (t) => {
  const { store, settings, run, events } = setup(t);
  const result = await run('내일 3시 회의 알려줘');
  assert.match(result.content, /12\/24\(목\) 오후 3:00/);
  assert.equal(store.todos.get(result.undo.todoId).title, '회의');
  assert.deepEqual(events.map((e) => e.type), ['start', 'tool', 'tool', 'final']);
  assert.deepEqual(events.at(-1).undo, result.undo);
  assert.equal(events.at(-1).instant, true);
  const [user, assistant] = store.chat.list({ session: 'main' });
  assert.equal(user.content, '내일 3시 회의 알려줘');
  assert.deepEqual(assistant.extra.undo, result.undo);
  settings.capabilities.todo = false;
  assert.equal(await run('장보기 할 일 추가'), null);
  assert.equal(await run('할 일 목록'), null);
  assert.equal(store.todos.list({}).length, 1);
});

test('추가 도구에 승인이 필요하고 거절되면 등록하거나 취소 버튼을 보내지 않는다', async (t) => {
  const { registry, store, events, run } = setup(t, { approve: false });
  const get = registry.get;
  registry.get = (name) => {
    const tool = get(name);
    return tool && { ...tool, risk: 'sensitive' };
  };
  const result = await run('장보기 할 일 추가');
  assert.match(result.content, /추가하지 않았어/);
  assert.equal(events.find((e) => e.type === 'tool').status, 'denied');
  assert.equal(result.undo, undefined);
  assert.equal(store.todos.list({}).length, 0);
});

test('인사 순환, 말투, 계산, 날짜 계산, 집중 명령을 답과 기록에 반영한다', async (t) => {
  const { run, settings, focus } = setup(t);
  assert.notEqual((await run('안녕')).content, (await run('안녕')).content);
  assert.equal((await run('0.1+0.2')).content, '0.3');
  assert.equal((await run('2-(0.1+1.9)')).content, '0');
  assert.equal((await run('2+3*4')).content, '14');
  assert.equal((await run('0.1/(0.3-0.2)')).content, '1');
  assert.match((await run('1/0')).content, /0으로/);
  assert.match((await run('99999999999999999+1')).content, /너무 커서/);
  assert.match((await run('12월 25일까지 며칠 남았어')).content, /12\/25\(금\).*2일 남았어/);
  assert.match((await run('10일 뒤 며칠이야')).content, /1\/2\(토\)/);
  settings.persona.speech = 'jondaemal';
  assert.match((await run('안녕')).content, /요/);
  assert.match((await run('25분 집중')).content, /25분.*어요/);
  assert.match((await run('집중 상태')).content, /10:25/);
  assert.equal(focus.active(), true);
  assert.match((await run('집중 그만')).content, /멈췄어요/);
  assert.equal(focus.active(), false);
  assert.match((await run('집중 상태')).content, /집중 중이 아니에요/);
  assert.match((await run('집중 그만')).content, /집중 중이 아니에요/);
});

test('대화로 넣은 할 일은 끄덕임으로 알리고 완료 축하가 그것을 덮지 않는다', async (t) => {
  const { run, fired } = setup(t);
  await run('장보기 할 일 추가');
  assert.ok(fired.includes('todo_added'), '도구가 끄덕임 사건을 낸다');
  assert.ok(!fired.includes('action_completed_verified'), '끄덕임이 완료 축하에 바로 덮이지 않는다');
  assert.ok(fired.includes('idle'), '끝난 뒤에는 스스로 돌아온다');
});

test('할 일 목록의 오늘·이번 주·지난 범위를 고른다', async (t) => {
  const { store, run } = setup(t);
  const add = (title, day, hour) => store.todos.add({ title, due: new Date(2026, 11, day, hour).toISOString() });
  add('지난 주', 18, 10);
  add('오늘 지남', 23, 9);
  add('오늘 남음', 23, 11);
  add('금요일', 25, 10);
  store.todos.add({ title: '기한 없음' });
  assert.match((await run('전체 할 일')).content, /5개/);
  assert.match((await run('오늘 할 일')).content, /2개/);
  assert.match((await run('이번 주 할 일')).content, /3개/);
  const overdue = (await run('지난 할 일')).content;
  assert.match(overdue, /2개/);
  assert.doesNotMatch(overdue, /오늘 남음|금요일|기한 없음/);
});
