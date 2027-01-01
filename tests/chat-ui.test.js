'use strict';
// 대화창 UI 단위 시험: 마크다운 평문 복사·영어 판별, 오늘 카드(5초 되돌리기), 도움말, 자료 칩·줄 서기, 스트리밍 rAF·액션·재시도
const test = require('node:test');
const assert = require('node:assert/strict');

const md = require('../app/renderer/chat/markdown');
const chatToday = require('../app/renderer/chat/chat-today');
const chatAttach = require('../app/renderer/chat/chat-attach');
const chatActions = require('../app/renderer/chat/chat-actions');
const chatStream = require('../app/renderer/chat/chat-stream');

// Electron 없이 렌더러 DOM 조립과 이벤트를 검증하기 위한 최소 DOM 흉내 객체
function createMiniDom() {
  class MiniClassList {
    constructor(el) { this.el = el; this.set = new Set(); }
    syncFrom(str) { this.set = new Set(String(str || '').split(/\s+/).filter(Boolean)); }
    add(...names) { for (const n of names) if (n) this.set.add(n); }
    remove(...names) { for (const n of names) this.set.delete(n); }
    toggle(n, force) {
      const on = force === undefined ? !this.set.has(n) : Boolean(force);
      if (on) this.set.add(n); else this.set.delete(n);
      return on;
    }
    contains(n) { return this.set.has(n); }
    toString() { return [...this.set].join(' '); }
  }

  class MiniNode {
    constructor(tag) {
      this.tagName = String(tag || 'div').toUpperCase();
      this.children = [];
      this.parentNode = null;
      this.attrs = new Map();
      this.listeners = new Map();
      this.classList = new MiniClassList(this);
      this.disabled = false;
      this.checked = false;
      this.value = '';
      this._text = '';
      this.focused = false;
    }
    get className() { return this.classList.toString(); }
    set className(v) { this.classList.syncFrom(v); }
    get textContent() { return this.children.length ? this.children.map((c) => c.textContent).join('') : this._text; }
    set textContent(v) { this.children = []; this._text = String(v ?? ''); }
    get childElementCount() { return this.children.length; }
    setAttribute(k, v) { if (k === 'class') this.className = v; else this.attrs.set(k, String(v)); }
    getAttribute(k) { return k === 'class' ? this.className : (this.attrs.get(k) ?? null); }
    appendChild(child) {
      if (!child) return child;
      if (child.isFragment) { for (const c of child.children.slice()) this.appendChild(c); child.children = []; return child; }
      if (child.parentNode) child.parentNode.removeChild(child);
      child.parentNode = this;
      this.children.push(child);
      return child;
    }
    removeChild(child) {
      const idx = this.children.indexOf(child);
      if (idx >= 0) { this.children.splice(idx, 1); child.parentNode = null; }
      return child;
    }
    replaceChildren(...nodes) {
      for (const c of this.children) c.parentNode = null;
      this.children = [];
      this._text = '';
      for (const n of nodes) this.appendChild(n);
    }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(fn);
    }
    dispatch(type, ev = {}) {
      const e = Object.assign({ type, target: this, preventDefault() {}, stopPropagation() {} }, ev);
      for (const fn of (this.listeners.get(type) || []).slice()) fn(e);
      return e;
    }
    click() { if (!this.disabled) this.dispatch('click'); }
    focus() { this.focused = true; }
    findAll(pred, acc = []) {
      for (const c of this.children) { if (pred(c)) acc.push(c); c.findAll(pred, acc); }
      return acc;
    }
    querySelectorAll(sel) {
      if (sel.startsWith('.')) return this.findAll((n) => n.classList.contains(sel.slice(1)));
      return this.findAll((n) => n.tagName === sel.toUpperCase());
    }
  }

  const doc = {
    createElement: (tag) => new MiniNode(tag),
    createElementNS: (_ns, tag) => new MiniNode(tag),
    createTextNode: (t) => { const n = new MiniNode('#text'); n._text = String(t); return n; },
    createDocumentFragment: () => { const f = new MiniNode('#frag'); f.isFragment = true; return f; }
  };
  const ui = {
    el(tag, attrs, ...children) {
      const node = doc.createElement(tag);
      if (attrs) {
        for (const [k, v] of Object.entries(attrs)) {
          if (v === null || v === undefined || v === false) continue;
          if (k === 'className') node.className = v;
          else if (k === 'text') node.textContent = String(v);
          else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2).toLowerCase(), v);
          else if (k === 'checked' || k === 'disabled' || k === 'selected' || k === 'readOnly') node[k] = Boolean(v);
          else if (k === 'value') node.value = String(v);
          else node.setAttribute(k, v === true ? '' : String(v));
        }
      }
      for (const ch of children.flat()) {
        if (ch === null || ch === undefined || ch === false) continue;
        node.appendChild(typeof ch === 'string' || typeof ch === 'number' ? doc.createTextNode(String(ch)) : ch);
      }
      return node;
    },
    clear: (n) => n && n.replaceChildren(),
    icon: (name) => ui.el('svg', { 'data-icon': name }),
    formatTime: () => '오후 6:40',
    petText: (t) => t.replace('{이름}', 'CE몽')
  };
  return { doc, ui, MiniNode };
}

test('답변: 메일에 붙일 말("> ")은 인용 칸으로 그리고, 복사할 때는 기호를 뗀다', () => {
  const { doc, ui } = createMiniDom(); const root = { CEmongUI: ui };
  require('node:vm').runInNewContext(require('node:fs').readFileSync(require.resolve('../app/renderer/chat/markdown'), 'utf8'), { window: root, document: doc });
  const md = root.CEmongMarkdown; const box = ui.el('div');
  box.appendChild(md.render('메일에 붙일 말:\n> Would **Mon** work?\n> Thanks.\n이어지는 말\n>>> 겹친 인용'));
  assert.deepEqual(box.children.map((n) => [n.tagName.toLowerCase(), n.textContent]), [['p', '메일에 붙일 말:'], ['blockquote', 'Would Mon work?Thanks.'], ['p', '이어지는 말'], ['blockquote', '겹친 인용']]);
  assert.equal(md.stripMarkdownForMail('> Would **Mon** work?'), 'Would Mon work?'); md.render(`${'>'.repeat(20000)} 깊은 인용`);
});

test('쓰는 도중에 나눠 그려도 한꺼번에 그린 것과 늘 같다', () => {
  const { doc, ui } = createMiniDom();
  const root = { CEmongUI: ui };
  require('node:vm').runInNewContext(require('node:fs').readFileSync(require.resolve('../app/renderer/chat/markdown'), 'utf8'), { window: root, document: doc });
  const real = root.CEmongMarkdown;
  const text = '# 제목\n첫 문단이야\n이어지는 줄\n\n- 하나\n- **둘**\n\n1. 첫째\n2. 둘째\n\n```js\nconst a = 1;\n\nconst b = 2;\n```\n\n| 고객 | 상태 |\n|---|---|\n| 고객A | 확인 중 |\n\n   \n> 인용한 말\n> 둘째 줄\n\n마지막 `코드` 문단\n\n끝';
  const shape = (n) => (n.children.length ? [n.tagName, n.children.map(shape)] : [n.tagName, n.textContent]);
  const list = ui.el('div');
  let frame = null;
  const ctrl = chatStream.createStreamController({ messageList: list, ui, md: real, actions: chatActions, api: {}, raf: (fn) => { frame = fn; return 1; }, caf() {} });
  ctrl.handleEvent({ type: 'start', session: 'main' });
  let kept = null;
  for (let i = 0; i < text.length; i += 1) {
    ctrl.handleEvent({ type: 'delta', text: text[i] });
    frame();
    const content = list.querySelectorAll('.msg-content')[0];
    const whole = ui.el('div'); whole.appendChild(real.render(text.slice(0, i + 1)));
    assert.deepEqual(content.children.map(shape), whole.children.map(shape), `${i}번째 글자`);
    if (i === 40) [kept] = content.children;
    if (i > 40) assert.equal(content.children[0], kept, '다 쓴 문단은 다시 만들지 않는다');
  }
  ctrl.reset();
});

test('markdown: 메일용 평문 변환, 영어 판별, 할 일 제목 추출이 정확하다', () => {
  const sample = [
    '## 고객A 정리',
    '- **펌웨어 v2.4** 로그 확인(`todo_add` 참고)',
    '- 안내서: [내부 가이드](https://llm.example.internal/guide)',
    '',
    '| 고객 | 상태 |',
    '|---|---|',
    '| 고객A | 확인 중 |',
    '',
    '```text',
    'OK',
    '```'
  ].join('\n');

  const mail = md.stripMarkdownForMail(sample);
  assert.ok(!mail.includes('##') && !mail.includes('**') && !mail.includes('```') && !mail.includes('---'));
  assert.ok(mail.includes('고객A 정리'));
  assert.ok(mail.includes('todo_add'), '식별자의 밑줄은 지우지 않는다');
  assert.ok(mail.includes('내부 가이드 (https://llm.example.internal/guide)'));
  assert.ok(mail.includes('고객A | 확인 중'));

  assert.equal(md.isMostlyEnglish('고객A 펌웨어 v2.4 API 로그 확인했습니다.'), false);
  assert.equal(md.isMostlyEnglish('Hello, thank you for sharing the firmware logs. We will reply tomorrow.'), true);
  assert.equal(md.extractTodoTitle('요청한 내용 정리해 봤어!\n- **고객A** 로그 회신하기\n- 고객B 점검'), '고객A 로그 회신하기');
});

test('오늘 보기: 빈 화면은 밀린 것부터 3개만, 서랍은 더 많이. 체크하면 5초 동안 되돌릴 수 있다', async () => {
  const { ui, doc } = createMiniDom();
  const emptySlot = doc.createElement('div');
  const drawerSlot = doc.createElement('div');
  drawerSlot.classList.add('hidden');
  const updates = [];

  const todosData = {
    greeting: '좋은 아침이야!',
    dateLabel: '12월 23일 (수)',
    overdue: [{ id: 'o1', title: '밀린 로그 회신', due: '2026-12-22', status: 'open', customer: '고객A' }],
    today: [
      { id: 't1', title: '오늘 할 일 1', due: '2026-12-23', status: 'open' },
      { id: 't2', title: '오늘 할 일 2', due: '2026-12-23', status: 'open' },
      { id: 't3', title: '오늘 할 일 3', due: '2026-12-23', status: 'open' },
      { id: 't4', title: '오늘 할 일 4(접힘)', due: '2026-12-23', status: 'open' }
    ],
    upcoming: [],
    openCount: 5,
    focus: null,
    care: { stage: 1, stageLabel: '튼튼 새싹', points: 14, nextAt: 25, days: 3 }
  };

  const api = {
    today: { get: async () => ({ ok: true, item: todosData }) },
    todo: {
      update: async (id, patch) => {
        updates.push({ id, patch });
        if (patch.status === 'done') todosData.today = todosData.today.filter((t) => t.id !== id);
        return { ok: true };
      }
    }
  };

  const ctrl = chatToday.createTodayController({ api, ui, emptySlot, drawerSlot, undoMs: 80 });
  await ctrl.refresh();

  const text = emptySlot.textContent;
  assert.ok(text.includes('좋은 아침이야!'));
  assert.deepEqual(emptySlot.querySelectorAll('.today-todo-title').map((n) => n.textContent), ['밀린 로그 회신', '오늘 할 일 1', '오늘 할 일 2'], '밀린 것이 먼저, 모두 합쳐 3개');
  assert.equal(emptySlot.querySelectorAll('.is-late').length, 1);
  assert.ok(text.includes('할 일 2개 더 보기'));
  assert.ok(!text.includes('튼튼 새싹'), '꽃 키우기는 서랍에서만 보인다');
  drawerSlot.classList.remove('hidden'); ctrl.render();
  assert.ok(drawerSlot.textContent.includes('오늘 할 일 4(접힘)') && drawerSlot.textContent.includes('튼튼 새싹'));

  // 첫 번째 오늘 할 일 체크 → 즉시 완료 + 되돌리기 버튼 표시 (중간 refresh에도 유지!)
  const checks = emptySlot.querySelectorAll('.today-todo-check');
  assert.equal(checks.length, 3);
  checks[1].checked = true;
  checks[1].dispatch('change');
  await new Promise((r) => setTimeout(r, 10));
  await ctrl.refresh();
  assert.equal(updates[0].id, 't1');
  assert.equal(updates[0].patch.status, 'done');
  const undoBtn = emptySlot.querySelectorAll('.today-undo-btn')[0];
  assert.ok(undoBtn, '5초 되돌리기 버튼이 유지된다');
  undoBtn.click();
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(updates[1], { id: 't1', patch: { status: 'open' } });

  // care.enabled=false이면 새싹 한 줄을 숨긴다
  ctrl.setCareEnabled(false);
  assert.ok(!drawerSlot.textContent.includes('튼튼 새싹'));

  // 할 일이 없으면 끌어놓기 안내를 보여준다
  todosData.overdue = [];
  todosData.today = [];
  todosData.openCount = 0;
  await ctrl.refresh();
  assert.ok(emptySlot.textContent.includes('끌어다 놓으면'));
  ctrl.destroy();
});

test('자료 붙이기와 대기 줄: 최대 10개 제한, 읽기/실패 상태, 빠른 버튼 4개, 1개 줄 세우기/취소', async () => {
  const { ui, doc } = createMiniDom();
  const trayEl = doc.createElement('div'), chipsEl = doc.createElement('div'), actionsEl = doc.createElement('div');
  const queueBarEl = doc.createElement('div'), queueTextEl = doc.createElement('span');
  const toasts = [], quickPrompts = [];
  let failNext = false;

  const api = {
    feed: {
      addFiles: async (files) => {
        assert.ok(Array.isArray(files), '화면이 받은 목록(FileList)을 그대로 넘기면 앱 안쪽에 빈 것이 닿는다'); // 진짜 드롭은 화면 점검(demo.js의 smokeDrop)이 본다
        if (failNext) return { ok: false, error: '지원하지 않는 파일이야' };
        return { ok: true, items: Array.from(files).map((f, i) => ({ id: 'f-' + f.name + i, title: f.name })) };
      }
    }
  };

  const ctrl = chatAttach.createAttachController({
    api, ui, trayEl, chipsEl, actionsEl, queueBarEl, queueTextEl,
    onQuickPrompt: (p) => quickPrompts.push(p),
    onToast: (m) => toasts.push(m)
  });

  const many = Array.from({ length: 12 }, (_, i) => ({ name: i + '.txt' }));
  await ctrl.ingestFiles({ ...many, length: 12, item: (i) => many[i] }); // 창에 떨어뜨리면 배열이 아니라 이런 모양이 온다
  assert.equal(ctrl.getAttached().length, 10, '한 번에 10개까지만 붙는다');
  assert.ok(toasts.some((m) => m.includes('10개')));
  const quickBtns = actionsEl.querySelectorAll('.attach-quick-btn');
  assert.deepEqual(quickBtns.map((b) => b.textContent), ['3줄 요약', '할 일 뽑기', '답장 초안', '영어로']);
  quickBtns[0].click();
  assert.equal(quickPrompts.length, 1);

  failNext = true;
  await ctrl.ingestFiles([{ name: 'bad.bin' }]);
  assert.ok(chipsEl.querySelectorAll('.is-error').length === 1, '실패 칩이 분명히 표시된다');

  const feeds = ctrl.takeReadyFeeds();
  assert.equal(feeds.length, 10);
  assert.equal(ctrl.enqueue('다음 질문', feeds), true);
  assert.equal(ctrl.enqueue('두 번째 질문', []), false, '줄 서기는 1개만 허용한다');
  const restored = ctrl.cancelQueued();
  assert.equal(restored.text, '다음 질문');
  assert.equal(ctrl.getAttached().filter((x) => x.status === 'ready').length, 10, '취소 시 붙였던 자료를 복원한다');
});

test('스트리밍: 즉시 점 말풍선, 상태 전환, 10초 안내 1회, rAF 묶음 렌더, 마지막 답변 버튼·instant·sources·재시도', async () => {
  const { ui, doc } = createMiniDom();
  const messageList = doc.createElement('div');
  let rafQueue = [];
  let renderCount = 0;
  const fakeMd = {
    render: (text) => { renderCount += 1; const f = doc.createDocumentFragment(); f.appendChild(ui.el('p', { text })); return f; },
    settledEnd: md.settledEnd,
    stripMarkdownForMail: md.stripMarkdownForMail,
    isMostlyEnglish: md.isMostlyEnglish
  };
  const copied = [], openedFeeds = [], retried = [], removedTodos = [];
  const api = {
    app: { copy: async (t) => { copied.push(t); return { ok: true }; } },
    todo: { remove: async (id) => { removedTodos.push(id); return { ok: true }; } }
  };

  const phases = [];
  const ctrl = chatStream.createStreamController({
    messageList, api, ui, md: fakeMd, actions: chatActions,
    slowMs: 40,
    raf: (fn) => { rafQueue.push(fn); return rafQueue.length; },
    caf: () => { rafQueue = []; },
    onPhase: (p, text) => phases.push(p + ':' + text),
    onOpenFeed: (id) => openedFeeds.push(id),
    onRetry: (payload) => retried.push(payload)
  });

  // 1) 보내자마자 점 말풍선 → start 재사용(중복 없음) → tool(자료 읽는 중) → 10초 안내(40ms) → delta 10조각 1프레임 1렌더
  ctrl.beginPendingTurn({ text: '요약해줘', feeds: [{ id: 'feed-1', title: '고객A.eml' }] });
  assert.equal(messageList.children.length, 1);
  assert.ok(messageList.querySelectorAll('.typing-dot').length === 3);

  ctrl.handleEvent({ type: 'start', session: 'main' });
  assert.equal(messageList.children.length, 1, 'start 이벤트는 대기 말풍선을 재사용한다');
  ctrl.handleEvent({ type: 'tool', callId: 'c1', name: 'feed_search', label: '먹인 자료 살펴보기', status: 'running' });
  await new Promise((r) => setTimeout(r, 55));
  assert.equal(messageList.querySelectorAll('.msg-slow-hint')[0].classList.contains('hidden'), false, '지연 안내가 1회 표시된다');

  renderCount = 0;
  for (let i = 0; i < 10; i += 1) ctrl.handleEvent({ type: 'delta', text: '조각' + i });
  assert.equal(renderCount, 0, '프레임 전에는 다시 그리지 않는다');
  const flushed = rafQueue.splice(0);
  for (const fn of flushed) fn();
  assert.equal(renderCount, 1, '10조각이 와도 한 프레임에 한 번만 그린다');
  assert.ok(phases.includes('think:생각하는 중') && phases.includes('read:자료 읽는 중') && phases.includes('write:쓰는 중'));

  // 2) 첫 번째 일반 답변 완료: 출처 + 버튼 4개 + 복사("복사했어")
  ctrl.handleEvent({ type: 'final', content: '**고객A** 확인 완료', sources: [{ id: 'feed-1', title: '고객A.eml' }] });
  const firstActions = messageList.children[0].querySelectorAll('.msg-action-btn');
  assert.deepEqual(firstActions.map((b) => b.textContent), ['복사', '더 짧게', '더 쉽게', '영어로', '할 일로']);
  firstActions[0].click();
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(copied[0], '고객A 확인 완료');
  assert.equal(firstActions[0].textContent, '복사했어');
  messageList.children[0].querySelectorAll('.source-pill')[0].click();
  assert.deepEqual(openedFeeds, ['feed-1']);

  // 3) 두 번째 instant + undo 답변 완료: 첫 번째 버튼은 사라지고, instant에는 복사·되돌리기만 나온다
  ctrl.handleEvent({ type: 'start', session: 'main' });
  ctrl.handleEvent({ type: 'final', content: '할 일 추가했어!', instant: true, undo: { todoId: 'todo-99' } });
  assert.equal(messageList.children[0].querySelectorAll('.msg-actions').length, 0, '이전 답변 버튼은 제거된다');
  const secondActions = messageList.children[1].querySelectorAll('.msg-action-btn');
  assert.deepEqual(secondActions.map((b) => b.textContent), ['복사', '되돌리기']);
  secondActions[1].click();
  await new Promise((r) => setTimeout(r, 5));
  assert.deepEqual(removedTodos, ['todo-99']);

  // 4) 영어 답변에는 "한국어로" 버튼이 나온다
  ctrl.handleEvent({ type: 'start', session: 'main' });
  ctrl.handleEvent({ type: 'final', content: 'Hello, we reviewed the firmware logs and will update you soon.' });
  assert.ok(messageList.children[2].querySelectorAll('.msg-action-btn').some((b) => b.textContent === '한국어로'));

  // 5) 오류 뒤 "다시 해보기"는 같은 말과 같은 자료를 돌려준다
  const payload = { text: '다시 보낼 말', feeds: [{ id: 'feed-2', title: '메모.txt' }] };
  ctrl.beginPendingTurn(payload);
  ctrl.handleEvent({ type: 'error', message: '잠깐 끊겼어.' });
  const retryBtn = messageList.children[3].querySelectorAll('.retry-btn')[0];
  assert.ok(retryBtn);
  retryBtn.click();
  assert.deepEqual(retried[0], payload);
  ctrl.reset();
});
