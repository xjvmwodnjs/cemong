'use strict';
// 대화창의 할 일·자료·모두 찾기, 답에서 이어 누르기, 회사 기능이 저절로 나타나기
const test = require('node:test');
const assert = require('node:assert/strict');
const { createMiniDom } = require('./helpers/minidom');
const { createTodosController, dueLabel, moveTo } = require('../app/renderer/chat/chat-todos');
const { createFeedsController } = require('../app/renderer/chat/chat-feeds');
const { createFindController } = require('../app/renderer/chat/chat-find');
const { createOwnController } = require('../app/renderer/chat/chat-own');
const answer = require('../app/renderer/chat/chat-answer');
const help = require('../app/renderer/chat/chat-help');
const places = require('../app/renderer/shared/places');

const now = () => new Date(2026, 11, 31, 15, 0);
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const texts = (node, sel) => node.querySelectorAll(sel).map((n) => n.textContent);

function todoScreen(items, more = {}) {
  const { ui, doc } = createMiniDom(); const calls = []; const toasts = []; const shown = { menu: null }; let visible = true;
  const el = (tag) => ui.el(tag || 'div');
  const api = { todo: {
    list: async ({ status }) => ({ ok: true, items: items.filter((t) => t.status === status) }),
    update: async (id, patch) => { calls.push(['update', id, patch]); Object.assign(items.find((t) => t.id === id), patch); return { ok: true, undo: 'u1' }; },
    remove: async (id) => { calls.push(['remove', id]); items = items.filter((t) => t.id !== id); return { ok: true, undo: 'u2' }; },
    add: async (todo) => { calls.push(['add', todo]); return { ok: true, item: { id: 'n', title: todo.line || todo.title, due: null } }; },
    read: async ({ line, plain }) => ({ ok: true, item: { title: line, when: plain || !line.includes('내일') ? '' : '내일', customer: line.includes('고객A') ? '고객A' : '' } })
  } };
  const box = { form: el('form'), input: el('input'), hint: el(), list: el(), doneBtn: el('button') };
  const menu = { show: (button, list) => { shown.menu = list.filter(Boolean); return { close() {} }; } };
  const ctrl = createTodosController({ ui, api, menu, ...box, doc, now, hintMs: 0, isVisible: () => visible, onToast: (m, kind, a) => toasts.push([m, a]), ...more });
  return { ...box, ui, api, doc, ctrl, calls, toasts, shown, hide: () => { visible = false; }, show: () => { visible = true; ctrl.shown(); } };
}

test('할 일: 때에 따라 묶고, 한 줄로 적으면 읽은 날짜와 고객을 보여 주고 끌 수 있다', async () => {
  const s = todoScreen([{ id: 'a', title: '회신', due: '2026-12-30', status: 'open', customer: '고객B' }, { id: 'b', title: '점검', due: '2026-12-31T14:30:00', status: 'open' }, { id: 'c', title: '정리', due: null, status: 'open' }, { id: 'd', title: '끝난 일', status: 'done', doneAt: '2026-12-30T10:00:00' }]);
  await s.ctrl.load();
  assert.deepEqual(texts(s.list, '.pile-head'), ['밀린 것1', '오늘1', '날짜 없음1']);
  assert.deepEqual(texts(s.list, '.todo-due'), ['어제', '오늘 오후 2:30', '날짜']);
  s.input.value = '내일 고객A 회신'; s.input.dispatch('input'); await tick(5);
  assert.deepEqual(texts(s.hint, '.hint-pill'), ['내일', '고객A']);
  s.hint.querySelector('.hint-pill').click(); await tick(); assert.deepEqual(texts(s.hint, '.hint-pill'), ['고객A']);
  s.form.dispatch('submit'); await tick(); assert.deepEqual(s.calls.at(-1), ['add', { line: '내일 고객A 회신', plain: true }]); assert.equal(s.input.value, '');
  s.doneBtn.click(); await tick(); assert.deepEqual(texts(s.list, '.todo-title'), ['끝난 일']); assert.equal(s.doneBtn.textContent, '할 일로 돌아가기');
});

test('할 일: 날짜를 옮겨도 시각은 남고, 고치는 동안 다시 읽어도 쓰던 글이 사라지지 않는다', async () => {
  const s = todoScreen([{ id: 'b', title: '점검', due: '2026-12-31T14:30:00', status: 'open' }]);
  await s.ctrl.load();
  s.list.querySelector('.todo-due').click(); assert.deepEqual(s.shown.menu.filter((i) => i.label).map((i) => i.label), ['오늘', '내일', '다음 주 월요일', '날짜 지우기'], '내일이 금요일이면 한 번만');
  s.shown.menu[1].onClick(); await tick(); assert.deepEqual(s.calls.at(-1), ['update', 'b', { due: '2027-01-01T14:30:00' }]);
  s.list.querySelector('.todo-title').click(); const box = s.list.querySelector('.todo-edit'); box.value = '점검표 쓰기';
  await s.ctrl.load(); assert.equal(s.list.querySelector('.todo-edit'), box);
  box.dispatch('keydown', { key: 'Enter' }); await tick(); assert.deepEqual(s.calls.at(-1), ['update', 'b', { title: '점검표 쓰기' }]); assert.deepEqual(texts(s.list, '.todo-title'), ['점검표 쓰기']);
  s.list.querySelector('.todo-title').click(); const again = s.list.querySelector('.todo-edit'); again.value = '딴말'; again.dispatch('keydown', { key: 'Escape' }); assert.equal(s.calls.length, 2, 'Esc는 저장하지 않는다');
  assert.equal(moveTo('2027-01-05', '2026-12-31'), '2027-01-05'); assert.equal(dueLabel('2026-12-29T08:00:00', now()), '12/29(화)');
});

test('할 일: 엔터를 두 번 눌러도 하나만 들어가고, 넣는 사이에 적은 글은 남는다. 날짜를 숫자로 칠 때는 다 적기를 기다린다', async () => {
  const s = todoScreen([{ id: 'b', title: '점검', due: null, status: 'open' }]); await s.ctrl.load();
  let done = null; let sent = 0; s.api.todo.add = () => { sent += 1; return new Promise((r) => { done = () => r({ ok: true, item: {} }); }); };
  s.input.value = '회신'; s.form.dispatch('submit'); s.form.dispatch('submit'); assert.equal(sent, 1);
  s.input.value = '다음 일'; done(); await tick(); assert.equal(s.input.value, '다음 일'); s.form.dispatch('submit'); assert.equal(sent, 2); done(); await tick(); assert.equal(s.input.value, '');
  s.list.querySelector('.todo-due').click(); const field = s.shown.menu.find((i) => i.className === 'menu-field'); const day = field.querySelector('.menu-date'); const fix = field.querySelector('.btn');
  day.dispatch('keydown', { key: '2' }); day.value = '0002-01-05'; day.dispatch('change'); fix.click(); assert.equal(s.calls.length, 0, '덜 적은 해로 옮기지 않는다');
  day.value = '2027-01-05'; day.dispatch('change'); assert.equal(s.calls.length, 0); fix.click(); await tick(); assert.deepEqual(s.calls, [['update', 'b', { due: '2027-01-05' }]]);
  s.list.querySelector('.todo-due').click(); const pick = s.shown.menu.find((i) => i.className === 'menu-field').querySelector('.menu-date'); pick.value = '2027-01-06'; pick.dispatch('change'); await tick(); assert.deepEqual(s.calls.at(-1), ['update', 'b', { due: '2027-01-06' }], '달력에서 고르면 바로');
});

test('할 일: 안 보이는 동안에는 그리지 않고, 찾아가면 접혀 있어도 보인다. 지우면 되돌릴 수 있다', async () => {
  const many = Array.from({ length: 60 }, (_, i) => ({ id: 't' + i, title: '일 ' + i, due: null, status: 'open', customer: '' }));
  const s = todoScreen(many); s.hide(); await s.ctrl.load(); assert.equal(s.list.childElementCount, 0);
  s.show(); assert.equal(s.list.querySelectorAll('.todo-item').length, 6);
  await s.ctrl.reveal('t50', 'open'); await tick(); const hit = s.list.querySelector('.is-found'); assert.match(hit.textContent, /일 50/); assert.equal(hit.scrolledIntoView, 1);
  hit.querySelector('.todo-del').click(); await tick(); assert.deepEqual(s.toasts.at(-1), ['할 일을 지웠어.', 'u2']);
  assert.equal(await s.ctrl.addFrom([{ line: '내일까지 회신' }, { line: '점검' }]), true); assert.match(s.toasts.at(-1)[0], /2개를 넣었어/); assert.equal(s.toasts.at(-1)[1].label, '보기');
});

test('자료: 몇 개 없을 때는 찾는 칸을 숨기고, 열어서 바로 물어본다', async () => {
  const { ui, doc } = createMiniDom(); const el = (t) => ui.el(t || 'div'); const asked = []; let count = 3;
  const api = { feed: { list: async ({ query }) => ({ ok: true, items: query ? [] : Array.from({ length: count }, (_, i) => ({ id: 'f' + i, title: '자료 ' + i, text: '본문', kind: i % 2 ? 'mail' : 'file', createdAt: '2026-12-31T09:00:00' })) }), get: async (id) => ({ ok: true, item: { id, title: '자료 0', text: '전체 글', kind: 'file' } }), remove: async () => ({ ok: true, undo: 'u' }) } };
  const box = { search: el('input'), searchBox: el(), list: el(), browse: el(), view: el() }; const menu = { show: (b, items) => { menu.items = items; } }; const toasts = [];
  const ctrl = createFeedsController({ ui, api, menu, ...box, doc, now, isVisible: () => true, onAsk: (p) => asked.push(p), onSay: (t, p) => asked.push([t, p]), onIssue: (i) => asked.push(i), onToast: (m, k, a) => toasts.push([m, a]) });
  await ctrl.load(); assert.ok(box.searchBox.classList.contains('hidden')); count = 30; await ctrl.load(); assert.ok(!box.searchBox.classList.contains('hidden'));
  assert.deepEqual(texts(box.list, '.pile-chip'), ['전체30', '파일15', '메일15']);
  box.list.querySelector('.feed-row').click(); await tick(); assert.match(box.view.textContent, /전체 글/); assert.ok(box.browse.classList.contains('hidden'));
  box.view.querySelector('.btn-primary').click(); assert.deepEqual(asked[0], { id: 'f0', title: '자료 0' }); assert.ok(!box.browse.classList.contains('hidden')); assert.equal(ctrl.back(), false);
  await ctrl.open('f0'); box.view.querySelectorAll('.btn-icon')[1].click(); menu.items[1].onClick(); await tick(); assert.deepEqual(toasts[0], ['자료를 지웠어.', 'u']);
  box.search.value = '없는 말'; await ctrl.load(); assert.match(box.list.textContent, /"없는 말"에 맞는 자료가 없어/);
});

function findScreen(api, more = {}) {
  const { ui, doc } = createMiniDom(); const overlay = ui.el('div', { className: 'hidden' }); const went = [];
  const go = (name) => (...a) => went.push([name, ...a]);
  const ctrl = createFindController({ ui, api, overlay, places, doc, waitMs: 0, examples: () => [{ title: '3줄 요약', prompt: '방금 먹인 자료 핵심만 3줄로 요약해 줘' }], onOpenPast: go('past'), onOpenTodo: go('todo'), onOpenFeed: go('feed'), onOpenChat: go('chat'), onPrompt: go('prompt'), onAsk: go('ask'), onToast: go('toast'), ...more });
  const type = async (text) => { const i = overlay.querySelector('.find-input'); i.value = text; i.dispatch('input'); await tick(5); return i; };
  return { ctrl, overlay, went, doc, type };
}
test('지시문이 AI에게 부탁한 답의 모양을 화면이 정말 알아본다', () => {
  const { ANSWER_SHAPES } = require('../app/main/llm/persona');
  const { readTodoLine } = require('../app/main/care/todoLine');
  const said = (rx) => ANSWER_SHAPES.map((l) => rx.exec(l)?.[1]).find(Boolean);
  assert.deepEqual(answer.choicesIn('두 가지가 있어.\n1. 월요일 오전\n2. 화요일 오후\n' + said(/“([^”]+\?)”/)), ['월요일 오전', '화요일 오후']);
  const [todo] = answer.todosIn('회의에서 나온 일이야.\n' + said(/“(- \[ \][^”]+)”/));
  assert.equal(todo, '견적 회신 (1/3까지)');
  const read = readTodoLine(todo, new Date(2026, 11, 31, 10));
  assert.deepEqual([read.title, String(read.due).slice(0, 10)], ['견적 회신', '2027-01-03']);
});

test('모두 찾기: 아무것도 안 적으면 지난 대화, 적으면 할 일부터 설정까지 한 번에. Enter와 화살표로 연다', async () => {
  let past = [{ id: 'past:a', title: '지난 이야기', at: '2026-12-30T01:00:00Z' }]; const opened = [];
  const api = { past: { list: async () => ({ ok: true, items: past }), remove: async (id) => { past = past.filter((p) => p.id !== id); return { ok: true, undo: 'u' }; }, removeAll: async () => ({ ok: true, count: 1 }) }, app: { openSettings: (id) => opened.push(id) }, ledger: { show: (p) => opened.push(p) },
    find: { all: async ({ query }) => ({ ok: true, groups: query === '요약' ? [{ id: 'todos', label: '할 일', total: 9, items: [{ id: 't1', title: '요약 쓰기', status: 'done', snippet: '요약 쓰기' }] }, { id: 'projects', label: '과제', total: 1, items: [{ id: 'p1', title: '요약 과제' }] }] : [] }) } };
  const s = findScreen(api, { features: (query) => (query === '요약' ? [{ title: '주간 요약', sub: '한 주 정리', run: () => opened.push('card') }] : []) });
  s.doc.press('k', { ctrlKey: true, code: 'KeyK' }); await tick(); assert.ok(s.ctrl.isOpen()); assert.match(s.overlay.textContent, /지난 이야기/);
  const input = await s.type('요약');
  assert.deepEqual(texts(s.overlay, '.find-group-title'), ['할 일 9개 중 1개', '과제', '기능', '이렇게 시켜 봐', '설정']);
  assert.match(s.overlay.querySelector('.is-at').textContent, /요약 쓰기끝낸 것/);
  input.dispatch('keydown', { key: 'Enter' }); assert.deepEqual(s.went[0], ['todo', 't1', 'done']); assert.equal(s.ctrl.isOpen(), false);
  await s.ctrl.open(); await s.type('요약'); const box = s.overlay.querySelector('.find-input'); for (let i = 0; i < 2; i += 1) box.dispatch('keydown', { key: 'ArrowDown' }); box.dispatch('keydown', { key: 'Enter' }); assert.deepEqual(opened, ['card']);
  await s.ctrl.open(); await s.type('어둡게'); s.overlay.querySelector('.find-go').click(); assert.deepEqual(opened.at(-1), 'look');
  await s.ctrl.open(); await s.type('아무도 모르는 말'); assert.match(s.overlay.textContent, /맞는 것이 없어/); s.overlay.querySelector('.link-btn').click(); assert.deepEqual(s.went.at(-1), ['ask', '아무도 모르는 말']);
});
test('모두 찾기: 치자마자 엔터를 눌러도 앞서 찾은 것이 아니라 지금 적은 말의 결과를 열고, 대화는 그 말이 있는 자리로 간다', async () => {
  const api = { find: { all: async ({ query }) => { await tick(3); return { ok: true, groups: query === '없음' ? [] : [{ id: 'chats', label: '대화', total: 1, items: [{ id: query === '가' ? 'main' : 'past:' + query, title: query }] }] }; } } };
  const s = findScreen(api, { waitMs: 40 }); await s.ctrl.open(); const box = s.overlay.querySelector('.find-input'); const put = (text) => { box.value = text; box.dispatch('input'); };
  const until = async (run) => { for (let i = 0; i < 200 && !run(); i += 1) await tick(5); assert.ok(run()); }; // 다른 시험과 함께 돌면 늦을 수 있다
  put('가'); await until(() => s.overlay.querySelector('.is-at'));
  put('나'); box.dispatch('keydown', { key: 'Enter' }); await until(() => s.went.length); assert.deepEqual(s.went, [['past', 'past:나', '나']]);
  await s.ctrl.open(); const again = s.overlay.querySelector('.find-input'); again.value = '가'; again.dispatch('input'); again.dispatch('keydown', { key: 'Enter' }); await until(() => s.went.length > 1); assert.deepEqual(s.went.at(-1), ['chat', '가']);
});
test('모두 찾기: 알아들은 설정은 고른 뒤에 적용하고 직접 바꿀 설정은 그 자리를 연다', async () => {
  const applied = []; const opened = [];
  const screen = findScreen({
    tune: {
      peek: async (text) => ({ item: text === '어둡게' ? { label: '화면을 어둡게', place: 'profile' } : { label: '볼 수 있는 것', place: 'capabilities', manual: true } }),
      apply: async (text) => { applied.push(text); return { ok: true, text: '화면을 어둡게 바꿨어.', undo: 'u' }; }
    },
    app: { openSettings: (id) => opened.push(id) }
  });
  await screen.ctrl.open(); await screen.type('어둡게');
  assert.deepEqual(applied, []);
  assert.match(screen.overlay.querySelector('.is-at').textContent, /화면을 어둡게적용하기/);
  screen.overlay.querySelector('.find-go').click(); await tick();
  assert.deepEqual(applied, ['어둡게']);
  assert.deepEqual(screen.went.at(-1), ['toast', '화면을 어둡게 바꿨어.', undefined, 'u']);
  await screen.ctrl.open(); await screen.type('클립보드 읽기 켜 줘');
  screen.overlay.querySelector('.find-go').click();
  assert.deepEqual(opened, ['capabilities']);
  assert.deepEqual(applied, ['어둡게']);
});

test('지난 대화: 하나씩 지우면 되돌릴 수 있고, 모두 지우기는 한 번 더 묻는다', async () => {
  let all = 0; const api = { past: { list: async () => ({ ok: true, items: [{ id: 'past:a', title: '가', at: '2026-12-30T01:00:00Z' }] }), remove: async () => ({ ok: true, undo: 'u' }), removeAll: async () => { all += 1; return { ok: true, count: 1 }; } } };
  const s = findScreen(api); await s.ctrl.open();
  s.overlay.querySelector('.find-del').click(); await tick(); assert.deepEqual(s.went.at(-1), ['toast', '지난 대화를 지웠어.', undefined, 'u']);
  s.overlay.querySelector('.link-btn').click(); await tick(); assert.equal(all, 0); assert.match(s.overlay.textContent, /정말 모두 지울게/);
  s.overlay.querySelector('.link-btn').click(); await tick(); assert.equal(all, 1);
  s.overlay.querySelector('.find-go').click(); assert.deepEqual(s.went.at(-1), ['past', 'past:a']);
});

test('답의 물음은 단추가 되고, 물음이 아니거나 길면 되지 않는다', () => {
  assert.deepEqual(answer.choicesIn('세 가지가 있어.\n\n1. **짧게**: 두 줄\n2. **자세히** - 원인까지\n3. 영어로 (해외 담당)\n\n어느 걸로 할까?'), ['짧게', '자세히', '영어로']);
  assert.deepEqual(answer.choicesIn('어떤 과제 말이야?\n- 알파\n- 베타'), ['알파', '베타']);
  for (const text of ['정리했어.\n- 알파 완료\n- 베타 진행', '어떤 게 좋을까?\n- 하나뿐', '어느 걸로 할까?\n- ' + '긴'.repeat(40) + '\n- 짧게', '무엇이 바뀌었어?\n- 가\n- 나\n\n첫째.\n둘째.\n셋째.', '```\n어느 거?\n- a\n- b\n```', '']) assert.deepEqual(answer.choicesIn(text), [], text);
});
test('답이 뽑아 준 할 일만 한꺼번에 넣는다. 이미 있는 할 일을 읊은 것은 아니다', () => {
  assert.deepEqual(answer.todosIn('정리했어\n- [ ] 내일까지 **회신**\n- [x] 끝난 것\n- [ ] 점검'), ['내일까지 회신', '점검']);
  assert.deepEqual(answer.todosIn('## 액션 아이템\n1. 로그 받기\n2. 회신하기\n\n## 참고\n- 원문'), ['로그 받기', '회신하기']);
  assert.deepEqual(answer.todosIn('오늘 할 일은 이래:\n- 회신\n- 점검'), []); assert.deepEqual(answer.todosIn('- 그냥 목록\n- 둘'), []);
  assert.deepEqual(answer.todosIn('현재 할 일은 이래:\n- [ ] 회신\n- [ ] 점검'), []); assert.deepEqual(answer.todosIn('현재 할 일:\n- [ ] 회신\n\n새로 나온 일:\n- [ ] 로그 받기'), ['로그 받기']);
});
test('답 아래에서 찾아온 자료를 펼쳐 본다', () => {
  const { ui } = createMiniDom(); globalThis.CEmongBlocks = require('../app/renderer/shared/blocks');
  try {
    const [node] = answer.viewsOf([{ label: '문의 찾기', total: 1200, columns: [{ key: 't', label: '제목' }], rows: [{ t: '가' }, { t: '나' }, { t: '다' }] }, { label: '빈 것', rows: [] }, null], { ui });
    const btn = node.querySelector('.view-line'); assert.equal(btn.textContent, '문의 찾기 1,200건 펼쳐 보기'); assert.equal(node.querySelectorAll('.blk').length, 0, '누르기 전에는 만들지 않는다');
    btn.click(); assert.deepEqual(texts(node, '.blk-name'), ['가', '나', '다']); btn.click(); btn.click(); assert.equal(node.querySelectorAll('.blk').length, 1);
  } finally { delete globalThis.CEmongBlocks; }
});

test('회사에서 붙인 기능은 화면을 고치지 않아도 메뉴, 할 수 있는 일, 찾기에 나온다', async () => {
  const { ui } = createMiniDom(); const line = ui.el('div'); const menu = ui.el('div', null, ui.el('button', { text: '오늘 보기' }), line); const went = [];
  let items = [
    { id: 'leave', label: '휴가 신청 도우미', about: '남은 휴가 보기', enabled: true, working: true, asks: ['남은 휴가 며칠이야?', '휴가 신청 글 써 줘'], menu: true, hasCards: true, site: true },
    { id: 'weekly', label: '주간 정리', about: '한 주', enabled: true, working: true, asks: ['이번 주 정리해 줘'], menu: true, hasCards: false, site: false },
    { id: 'off', label: '꺼 둔 것', about: '', enabled: false, asks: ['안 나와야 해'], menu: true, site: true }, { id: 'blocked', label: '못 쓰는 것', about: '', enabled: true, working: false, asks: ['안 나와야 해'], menu: true, site: true },
    { id: 'old', label: '0.16.1에서 만든 것', about: '', enabled: true, working: true } // 새 칸이 없는 옛 기능
  ];
  const own = createOwnController({ ui, api: { features: { list: async () => ({ ok: true, items }) } }, menu, before: line, onShowCard: (id) => went.push(id), onPrompt: (t) => went.push(t) });
  await own.load(); await own.load(); const labels = () => texts(menu, '.menu-label');
  assert.deepEqual(labels(), ['휴가 신청 도우미', '주간 정리'], '두 번 읽어도 두 번 붙지 않는다'); assert.equal(menu.children.at(-1), line);
  for (const b of menu.querySelectorAll('.menu-item')) b.click(); assert.deepEqual(went, ['leave', '이번 주 정리해 줘']);
  const ctrl = help.createHelpController({ ui, overlay: ui.el('div'), ownGroups: own.groups });
  assert.deepEqual(ctrl.examples()[0], { title: '남은 휴가 며칠이야?', prompt: '남은 휴가 며칠이야?', from: '휴가 신청 도우미' }, '회사 것이 맨 앞'); assert.ok(ctrl.prompts().includes('이번 주 정리해 줘')); assert.ok(!ctrl.prompts().includes('안 나와야 해'));
  assert.deepEqual(own.find('휴가', 3).map((f) => f.title), ['휴가 신청 도우미']); assert.deepEqual(own.find('ㅎㄱ 도우', 3).map((f) => f.title), ['휴가 신청 도우미'], '초성으로도'); assert.deepEqual(own.find('0.16.1에서', 3), [], '열 것이 없는 기능은 찾기에 내지 않는다');
  items = []; await own.load(); assert.deepEqual(labels(), []); assert.deepEqual(own.groups(), []);
});

test('할 수 있는 일: 묶음이 길면 접고, 적은 말로(초성도) 추린다', () => {
  const { ui, doc } = createMiniDom();
  const overlay = doc.body.appendChild(ui.el('div', { className: 'hidden' }));
  const picked = [];
  const many = Array.from({ length: 47 }, (_, i) => ({ title: `${i}번 업무 시키기`, prompt: `${i}번 업무 해 줘`, from: i === 40 ? '휴가 신청 도우미' : `기능 ${i}` }));
  const list = help.createHelpController({ ui, overlay, onPick: (p) => picked.push(p), ownGroups: () => [{ title: '우리 팀 기능', items: many }] });
  list.open();
  const cards = () => overlay.querySelectorAll('.help-card');
  const first = () => overlay.querySelectorAll('.help-group')[0];
  assert.equal(first().querySelectorAll('.help-card').length, 6);
  assert.match(first().querySelector('.help-more').textContent, /^41개 더 보기/);
  first().querySelector('.help-more').click();
  assert.equal(first().querySelectorAll('.help-card').length, 47);
  const find = overlay.querySelector('.help-find');
  const type = (v) => { find.value = v; find.dispatch('input'); };
  type('ㅎㄱ');
  assert.ok(cards().some((c) => c.textContent.includes('휴가 신청 도우미')), '접혀 있던 것도 찾는다');
  type('없는 일');
  assert.equal(cards().length, 0);
  assert.match(overlay.textContent, /맞는 예시가 없어/);
  type('휴가 신청'); cards()[0].click();
  assert.deepEqual(picked, ['40번 업무 해 줘']);
  list.open();
  assert.equal(first().querySelectorAll('.help-card').length, 6, '다시 열면 처음 모습');
});

test('목록에서 찾기: 띄어쓰기·대소문자·초성을 가리지 않고, 가운데 글자는 정확해야 한다', () => {
  const { hits } = require('../app/renderer/shared/seek');
  assert.equal(hits(['고객A 신규 샘플', 'NPI'], '고객a신규'), true);
  assert.equal(hits(['고객A 신규 샘플', 'NPI'], 'npi 샘플'), true);
  assert.equal(hits(['고객A 신규 샘플'], 'ㄱㄱA ㅅㅍ'), true);
  assert.equal(hits(['고객A 신규 샘플'], '샘프'), true);
  assert.equal(hits(['고객A 신규 샘플'], '새플'), false);
  assert.equal(hits(['고객A'], ''), true);
  assert.equal(hits(['방금 먹인 자료 핵심만'], 'ㅈㄹ'), true);
  assert.equal(hits(['방금 먹인 자료 핵심만'], 'ㅇㅈ'), false, '초성은 낱말 첫머리에서만 찾는다');
  assert.equal(hits([undefined, null, 3], '3'), true);
});
