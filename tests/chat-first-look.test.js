'use strict';
// 처음 쓰는 사람이 보는 것: 도움말, 추천 말, 첫날 인사

const test = require('node:test');
const assert = require('node:assert/strict');
const { createMiniDom } = require('./helpers/minidom');
const chatHelp = require('../app/renderer/chat/chat-help');
const chatStarters = require('../app/renderer/chat/chat-starters');
const chatStream = require('../app/renderer/chat/chat-stream');
const { createToday } = require('../app/main/care/today');
const { createLines } = require('../app/main/care/lines');
const { DEFAULTS } = require('../app/main/config');

test('도움말: 하는 일이 다른 묶음을 보여주고 클릭 시 입력으로 넘기며, 화면 대신 하기가 막혔으면 그 묶음을 뺀다', () => {
  const { ui, doc } = createMiniDom();
  const overlay = doc.createElement('div');
  overlay.classList.add('hidden');
  const triggerBtn = doc.createElement('button');
  let picked = '';

  const ctrl = chatHelp.createHelpController({ ui, overlay, triggerBtn, onPick: (p) => { picked = p; } });
  ctrl.open();
  const cards = overlay.querySelectorAll('.help-card');
  assert.deepEqual(overlay.querySelectorAll('.help-group-title').map((n) => n.textContent), ['바로 답해 줘', '웹에서 대신 찾아 줘', '설치된 프로그램에서 대신 해 줘', '읽고 써 줘', '문서 만들어 줘', '폴더 맡길게', '말로 설정 바꾸기', '쉬어 가자']);
  assert.equal(cards.length, 35);
  cards[0].click();
  assert.equal(picked, '오늘 할 일 보여줘');
  assert.equal(ctrl.isOpen(), false);
  ctrl.set({ issueTerm: '안건', screen: false }); ctrl.open();
  assert.equal(overlay.textContent.includes('설치된 프로그램에서'), false);
  assert.ok(overlay.textContent.includes('팀 공유 안건') && overlay.textContent.includes('폴더 맡길게'));
  ctrl.set({ folder: false }); assert.equal(overlay.textContent.includes('폴더 맡길게'), false);
  ctrl.set({ web: false }); assert.equal(overlay.textContent.includes('웹에서 대신'), false);
});

test('추천 말: 먹인 자료나 할 일이 있어야 쓸 수 있는 말은 생긴 뒤에 보여주고, 화면 대신 하기가 막혔으면 권하지 않는다', () => {
  const { ui, doc } = createMiniDom();
  const list = doc.createElement('div'); const said = []; let more = 0;
  const ctrl = chatStarters.createStartersController({ ui, list, onSay: (t) => said.push(t), onMore: () => { more += 1; } });
  const labels = () => list.querySelectorAll('.starter-btn').map((b) => b.textContent);
  const starters = [{ label: '할 일 정리', text: '할 일 정리해 줘', needs: 'todo' }, { label: '요약', text: '요약해 줘', needs: 'feed' }, { label: '초안', text: '초안 써 줘' }];
  ctrl.set({ starters, screen: true });
  assert.deepEqual(labels(), ['메모장 열어 줘', '초안']);
  ctrl.count('feed', 1); ctrl.count('todo', 2);
  assert.deepEqual(labels(), ['메모장 열어 줘', '할 일 정리', '요약']);
  const kept = list.querySelectorAll('.starter-btn')[0]; ctrl.count('todo', 3);
  assert.equal(list.querySelectorAll('.starter-btn')[0], kept, '보이는 것이 그대로면 다시 그리지 않는다');
  list.querySelectorAll('.starter-btn')[2].click(); list.querySelectorAll('.starter-more')[0].click();
  assert.deepEqual([said, more], [['요약해 줘'], 1]);
  ctrl.set({ starters, screen: false, place: '업무 포털' }); assert.equal(labels()[0], '업무 포털에 새로 온 것 봐 줘'); // 가 본 곳이 있으면 웹을 먼저 권한다
  assert.equal(chatStarters.screenOn({ computer: { mode: 'off' }, capabilities: { computer: false } }), false); assert.equal(chatStarters.screenOn({ computer: { mode: 'drive' }, capabilities: { computer: true } }), true);
  const allowed = chatStarters.screenAllowed;
  assert.equal(allowed({ computer: { mode: 'off' }, capabilities: { computer: false } }, {}), true, '아직 안 켠 것은 권한다');
  assert.equal(allowed({ computer: { mode: 'off' } }, { 'computer.mode': 'off' }), false);
  assert.equal(allowed({ computer: { mode: 'drive' } }, { 'capabilities.computer': false }), false);
  assert.equal(allowed({ computer: { mode: 'drive', tasks: false } }, {}), false);
});

test('첫날 아무것도 없는 사람에게는 늦은 시각이라도 처음 만난 인사를 하고, 할 일이나 자료가 생기거나 다음 날이면 평소처럼 인사한다', () => {
  const date = new Date(2026, 11, 23, 22); const getConfig = () => DEFAULTS;
  let todos = []; let feeds = []; let days = 1;
  const today = createToday({ store: { todos: { list: ({ status } = {}) => todos.filter((t) => !status || t.status === status) }, feeds: { list: () => feeds } }, getConfig, now: () => date,
    lines: createLines({ getConfig, now: () => date, random: () => 0 }), focus: { get: () => null }, care: { get: () => ({ days }) } });
  const welcome = /만나서 반가워/;
  assert.match(today.get().greeting, welcome);
  todos = [{ title: '회신', status: 'done' }]; assert.doesNotMatch(today.get().greeting, welcome);
  todos = []; feeds = [{ id: 'f' }]; assert.doesNotMatch(today.get().greeting, welcome);
  feeds = []; days = 2; assert.doesNotMatch(today.get().greeting, welcome);
});

test('승인 카드가 떠 있는 동안은 생각하는 중이 아니라 답을 기다린다고 하고, 고르면 단추를 치우고 이어서 한다', () => {
  const { ui, doc } = createMiniDom();
  const list = doc.createElement('div'); const sent = [];
  const ctrl = chatStream.createStreamController({ messageList: list, ui, md: { render: (t) => doc.createTextNode(t) }, actions: {}, api: { approval: { respond: async (...a) => { sent.push(a); return { ok: true }; } } }, raf: (fn) => { fn(); return 1; }, caf() {}, slowMs: 5 });
  const status = () => list.querySelectorAll('.msg-status-text')[0].textContent;
  ctrl.handleEvent({ type: 'start' });
  assert.equal(status(), '생각하는 중');
  ctrl.handleEvent({ type: 'approval', id: 'a1', title: '올릴까?', body: '내용' });
  assert.equal(status(), '위에서 골라 주면 이어서 할게');
  const row = list.querySelectorAll('.approval-actions')[0];
  row.querySelectorAll('button')[0].click();
  assert.deepEqual(sent, [['a1', 'once']]);
  assert.ok(row.classList.contains('hidden'));
  assert.equal(list.querySelectorAll('.approval-result')[0].textContent, '하기로 했어.');
  assert.equal(status(), '생각하는 중');
  ctrl.handleEvent({ type: 'tool', callId: 'c', name: 'screen_do', label: '화면에서 하기', status: 'running' });
  assert.equal(status(), '화면에서 하는 중');
});
