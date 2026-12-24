'use strict';
// 기능 카드, 대화창 소식·기능 카드, 설정의 비서 기능, mock-features 단위 시험
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');

// Electron 없이 렌더러 DOM과 이벤트를 검증하기 위한 최소 DOM 흉내 객체
function createMiniDom() {
  class MiniClassList {
    constructor() { this.set = new Set(); }
    syncFrom(s) { this.set = new Set(String(s || '').split(/\s+/).filter(Boolean)); }
    add(...ns) { for (const n of ns) if (n) this.set.add(n); }
    remove(...ns) { for (const n of ns) this.set.delete(n); }
    toggle(n, f) { const on = f === undefined ? !this.set.has(n) : Boolean(f); if (on) this.set.add(n); else this.set.delete(n); return on; }
    contains(n) { return this.set.has(n); }
    toString() { return [...this.set].join(' '); }
  }
  class MiniNode {
    constructor(tag) {
      this.tagName = String(tag || 'div').toUpperCase();
      this.id = ''; this.children = []; this.parentNode = null; this.attrs = new Map();
      this.dataset = {}; this.listeners = new Map(); this.classList = new MiniClassList();
      this.disabled = false; this.checked = false; this.value = ''; this._text = ''; this.scrolledIntoView = 0;
    }
    get className() { return this.classList.toString(); }
    set className(v) { this.classList.syncFrom(v); }
    get textContent() { return this.children.length ? this.children.map((c) => c.textContent).join('') : this._text; }
    set textContent(v) { this.children = []; this._text = String(v ?? ''); }
    get childElementCount() { return this.children.length; }
    setAttribute(k, v) { if (k === 'class') this.className = v; else if (k === 'id') this.id = String(v); else this.attrs.set(k, String(v)); }
    getAttribute(k) { return k === 'class' ? this.className : k === 'id' ? this.id : (this.attrs.get(k) ?? null); }
    appendChild(child) {
      if (!child) return child;
      if (child.parentNode) child.parentNode.removeChild(child);
      child.parentNode = this; this.children.push(child); return child;
    }
    removeChild(child) { const i = this.children.indexOf(child); if (i >= 0) { this.children.splice(i, 1); child.parentNode = null; } return child; }
    replaceChildren(...nodes) { for (const c of this.children) c.parentNode = null; this.children = []; this._text = ''; for (const n of nodes) this.appendChild(n); }
    addEventListener(type, fn) { if (!this.listeners.has(type)) this.listeners.set(type, []); this.listeners.get(type).push(fn); }
    dispatch(type, ev = {}) { const e = Object.assign({ type, target: this, preventDefault() {}, stopPropagation() {} }, ev); for (const fn of (this.listeners.get(type) || []).slice()) fn(e); return e; }
    click() { if (!this.disabled) this.dispatch('click'); }
    scrollIntoView() { this.scrolledIntoView += 1; }
    findAll(pred, acc = []) { for (const c of this.children) { if (pred(c)) acc.push(c); c.findAll(pred, acc); } return acc; }
    querySelectorAll(sel) { return sel.startsWith('.') ? this.findAll((n) => n.classList.contains(sel.slice(1))) : this.findAll((n) => n.tagName === sel.toUpperCase()); }
  }
  const doc = {
    createElement: (tag) => new MiniNode(tag),
    createTextNode: (t) => { const n = new MiniNode('#text'); n._text = String(t); return n; }
  };
  const ui = {
    el(tag, attrs, ...children) {
      const node = doc.createElement(tag);
      if (attrs) {
        for (const [k, v] of Object.entries(attrs)) {
          if (v === null || v === undefined || v === false) continue;
          if (k === 'className') node.className = v;
          else if (k === 'text') node.textContent = String(v);
          else if (k === 'dataset' && typeof v === 'object') Object.assign(node.dataset, v);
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
    formatTime: () => '오전 9:00',
    formatShortDate: () => '12/24'
  };
  return { doc, ui };
}

function createMemoryStorage() {
  const map = new Map();
  return { getItem: (k) => (map.has(k) ? map.get(k) : null), setItem: (k, v) => { map.set(k, String(v)); }, removeItem: (k) => { map.delete(k); } };
}

test('카드 그리기: 긴 글, 항목 없음, HTML처럼 생긴 글자, 복사 버튼을 안전하게 그린다', async () => {
  const cardMod = require('../app/renderer/shared/card');
  const { ui } = createMiniDom();
  const copied = [];
  const htmlLike = '<img src=x onerror=alert(1)><b>굵게</b>\n둘째 줄 **마크다운아님**';
  const el = cardMod.render({
    title: '<b>제목</b>', text: htmlLike + '\n' + '가'.repeat(300),
    items: [], note: '<script>x</script>', copy: '복사할 원문\n둘째 줄'
  }, { ui, copy: async (t) => { copied.push(t); return { ok: true }; } });

  assert.equal(el.querySelectorAll('img').length, 0, 'HTML 태그를 해석하지 않는다');
  assert.equal(el.querySelectorAll('b').length, 0, 'HTML 태그를 해석하지 않는다');
  assert.equal(el.querySelectorAll('ul').length, 0, '항목이 없으면 목록을 그리지 않는다');
  assert.ok(el.textContent.includes('<img src=x onerror=alert(1)><b>굵게</b>'));
  assert.ok(el.textContent.includes('**마크다운아님**'));
  assert.ok(el.textContent.includes('<script>x</script>'));

  const copyBtn = el.querySelectorAll('.fcard-copy-btn')[0];
  assert.ok(copyBtn, 'copy가 있으면 복사 버튼이 있다');
  copyBtn.click();
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(copied, ['복사할 원문\n둘째 줄']);
});

test('카드 버튼: 누르는 동안 두 번 눌리지 않고, 결과 카드 교체·잠깐 안내·실패 문구를 보여준다', async () => {
  const cardMod = require('../app/renderer/shared/card');
  const { ui } = createMiniDom();
  let resolvePress;
  const calls = [];
  let mode = 'card';
  const el = cardMod.render({
    title: '예약',
    items: [{ text: '아침 정리', sub: '평일 09:00', tone: 'warn', buttons: [{ id: 'run', label: '지금', value: 'r1' }] }],
    buttons: [{ id: 'refresh', label: '새로', value: 'all' }]
  }, {
    ui, messageMs: 30,
    onPress: (btn) => {
      calls.push(btn.id);
      if (mode === 'card') return new Promise((r) => { resolvePress = r; });
      if (mode === 'text') return Promise.resolve({ ok: true, text: '잠깐 보여줄 글' });
      return Promise.resolve({ ok: false, error: '지금은 쓸 수 없어.' });
    }
  });

  assert.equal(el.querySelectorAll('.fcard-dot').length, 1);
  const btns = el.querySelectorAll('.fcard-btn');
  assert.equal(btns.length, 2);

  // 누르는 동안 모든 버튼 비활성화 + "하는 중..." + 중복 클릭 무시
  btns[0].click();
  assert.ok(el.textContent.includes('하는 중...'));
  assert.equal(btns[0].disabled, true);
  assert.equal(btns[1].disabled, true);
  btns[0].dispatch('click');
  btns[1].dispatch('click');
  assert.deepEqual(calls, ['run'], '누르는 동안 두 번 눌리지 않는다');

  // 결과 card가 오면 그 자리에서 카드 교체
  resolvePress({ ok: true, card: { title: '정리 끝', text: '바뀐 내용', buttons: [{ id: 'again', label: '또 해줘', value: '1' }] } });
  await new Promise((r) => setTimeout(r, 10));
  assert.ok(el.textContent.includes('정리 끝') && el.textContent.includes('바뀐 내용'));
  assert.ok(!el.textContent.includes('아침 정리'));

  // 결과 text가 오면 아래에 잠깐 보여주고 시간이 지나면 지운다
  mode = 'text';
  el.querySelectorAll('.fcard-btn')[0].click();
  await new Promise((r) => setTimeout(r, 10));
  assert.ok(el.textContent.includes('잠깐 보여줄 글'));
  await new Promise((r) => setTimeout(r, 45));
  assert.ok(!el.textContent.includes('잠깐 보여줄 글'));

  // 실패 시 부드러운 오류 문구 표시 + 버튼 복구
  mode = 'error';
  el.querySelectorAll('.fcard-btn')[0].click();
  await new Promise((r) => setTimeout(r, 10));
  const status = el.querySelectorAll('.fcard-status')[0];
  assert.ok(status.classList.contains('is-error'));
  assert.ok(status.textContent.includes('지금은 쓸 수 없어.'));
  assert.equal(el.querySelectorAll('.fcard-btn')[0].disabled, false);
});

test('대화창 기능: 접기 기억(위 두 장만 펼침), 빈 상태 미렌더, 보일 때만 cards(), features:show, 300ms 모으기', async () => {
  const cardMod = require('../app/renderer/shared/card');
  const featMod = require('../app/renderer/chat/chat-features');
  const { ui, doc } = createMiniDom();
  const storage = createMemoryStorage();
  const emptySlot = doc.createElement('div');
  const drawerSlot = doc.createElement('div');
  const todayBtn = doc.createElement('button');
  todayBtn.setAttribute('aria-label', '오늘 카드 보기');

  let emptyVis = true, drawerOpen = false, cardsCalls = 0;
  const seenCalls = [], pressCalls = [], listeners = new Map();
  const emit = (ch, p) => { for (const fn of (listeners.get(ch) || [])) fn(p); };
  let cardsData = [
    { feature: 'f1', id: 'c1', order: 1, title: '첫째 카드', text: '내용1' },
    { feature: 'f2', id: 'c2', order: 2, title: '둘째 카드', text: '내용2' },
    { feature: 'f3', id: 'c3', order: 3, title: '셋째 카드', text: '내용3' }
  ];
  let newsData = [
    { id: 'n1', feature: 'f1', label: '비서1', text: '안 본 소식', card: { title: '새 소식', text: '본문1', buttons: [{ id: 'go', label: '실행', value: 'v1' }] }, at: new Date().toISOString(), seen: false },
    { id: 'n2', feature: 'f2', label: '비서2', text: '이미 본 소식', card: { title: '옛 소식', text: '본문2' }, at: new Date().toISOString(), seen: true }
  ];
  const api = {
    features: {
      cards: async () => { cardsCalls += 1; return { ok: true, items: cardsData }; },
      news: async () => ({ ok: true, items: newsData }),
      seen: async (id) => { seenCalls.push(id); const n = newsData.find((x) => x.id === id); if (n) n.seen = true; return { ok: true }; },
      press: async (p) => { pressCalls.push(p); return { ok: true, text: '했어' }; }
    },
    on: (ch, fn) => { if (!listeners.has(ch)) listeners.set(ch, []); listeners.get(ch).push(fn); return () => {}; }
  };

  const ctrl = featMod.createFeaturesController({
    api, ui, card: cardMod, storage, debounceMs: 30, noteMs: 20, emptySlot, drawerSlot, todayBtn,
    isEmptyVisible: () => emptyVis, isDrawerOpen: () => drawerOpen, onOpenDrawer: () => { drawerOpen = true; }
  });

  await ctrl.refresh();
  assert.equal(cardsCalls, 1);

  // 안 본 소식 점 표시(숫자 없이 점, aria-label에는 개수)
  const dot = todayBtn.querySelectorAll('.today-unread-dot')[0];
  assert.ok(dot && !dot.classList.contains('hidden'));
  assert.equal(dot.textContent, '', '점에는 숫자를 넣지 않는다');
  assert.ok(todayBtn.getAttribute('aria-label').includes('1'));

  // 소식: 안 본 것만 펼치고 본 것은 한 줄로 접힘 / 버튼 누를 때 news id 전달
  const newsToggles = emptySlot.querySelectorAll('.fnews-toggle');
  assert.deepEqual(newsToggles.map((b) => b.getAttribute('aria-expanded')), ['true', 'false']);
  emptySlot.querySelectorAll('.fcard-btn')[0].click();
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(pressCalls[0].news, 'n1');

  // 기능 카드: 처음에는 위 두 장만 펼치고 셋째는 접힌다 + 접기 기억
  const cardToggles = emptySlot.querySelectorAll('.fcard-toggle');
  assert.deepEqual(cardToggles.map((b) => b.getAttribute('aria-expanded')), ['true', 'true', 'false']);
  cardToggles[0].click();
  cardToggles[2].click();
  const ctrl2 = featMod.createFeaturesController({
    api, ui, card: cardMod, storage, debounceMs: 30, noteMs: 20, emptySlot, drawerSlot, todayBtn,
    isEmptyVisible: () => emptyVis, isDrawerOpen: () => drawerOpen, onOpenDrawer: () => { drawerOpen = true; }
  });
  await ctrl2.refresh();
  assert.deepEqual(emptySlot.querySelectorAll('.fcard-toggle').map((b) => b.getAttribute('aria-expanded')), ['false', 'true', 'true']);
  ctrl2.destroy();

  // 대화 중(서랍 닫힘)에는 cards()를 부르지 않는다
  emptyVis = false; drawerOpen = false;
  const beforeHidden = cardsCalls;
  await ctrl.refresh();
  assert.equal(cardsCalls, beforeHidden, '안 보일 때는 cards()를 부르지 않는다');

  // data:changed 5번 몰려와도 300ms(시험 30ms) 모아서 한 번만 호출 + 관련 없는 kind 무시
  drawerOpen = true;
  const beforeBurst = cardsCalls;
  emit('data:changed', { kind: 'memory' });
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(cardsCalls, beforeBurst, '관련 없는 kind는 무시한다');
  for (const kind of ['features', 'todo', 'feed', 'team', 'all']) emit('data:changed', { kind });
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(cardsCalls, beforeBurst + 1, '몰려온 data:changed를 한 번으로 모은다');

  // features:show: 대화 중 서랍이 닫혀 있어도 서랍을 열고, 그 소식으로 스크롤한 뒤 seen 호출
  drawerOpen = false;
  emit('features:show', { id: 'n2' });
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(drawerOpen, true);
  assert.ok(seenCalls.includes('n2'));
  const target = drawerSlot.findAll((n) => n.dataset && n.dataset.newsId === 'n2')[0];
  assert.ok(target && target.scrolledIntoView >= 1);

  // 카드와 소식이 하나도 없으면 아무것도 그리지 않는다
  cardsData = []; newsData = []; emptyVis = true;
  await ctrl.refresh();
  assert.equal(emptySlot.childElementCount, 0);
  ctrl.destroy();
});

test('대화창 기능: 버튼 결과를 보는 동안에는 목록이 새로고침돼도 그 카드를 지우지 않는다', async () => {
  const cardMod = require('../app/renderer/shared/card');
  const featMod = require('../app/renderer/chat/chat-features');
  const { ui, doc } = createMiniDom();
  const emptySlot = doc.createElement('div');
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  let items = [{ feature: 'f1', order: 1, title: '회의록', buttons: [{ id: 'make', label: '정리' }, { id: 'note', label: '추가' }] }];
  let finish = null;
  const press = (p) => p.button === 'note' ? Promise.resolve({ ok: true, text: '추가했어' }) : new Promise((r) => { finish = r; });
  const api = { features: { cards: async () => ({ ok: true, items }), news: async () => ({ ok: true, items: [] }), press } };
  const ctrl = featMod.createFeaturesController({ api, ui, card: cardMod, storage: createMemoryStorage(), debounceMs: 5, noteMs: 40, emptySlot, isEmptyVisible: () => true, isDrawerOpen: () => false });
  await ctrl.refresh();
  const btns = () => emptySlot.querySelectorAll('.fcard-btn');

  btns()[0].click();
  items = [];
  await ctrl.refresh();
  assert.match(emptySlot.textContent, /하는 중/, '기다리는 카드는 목록에서 빠져도 남는다');
  finish({ ok: true, card: { title: '회의록 초안', text: '결정한 것' } });
  await wait(15);
  await ctrl.refresh();
  assert.match(emptySlot.textContent, /결정한 것/);

  items = [{ feature: 'f1', order: 1, title: '회의록', buttons: [{ id: 'make', label: '정리' }, { id: 'note', label: '추가' }] }];
  emptySlot.querySelectorAll('.fcard-back-btn')[0].click();
  await wait(15);
  assert.doesNotMatch(emptySlot.textContent, /결정한 것/, '닫으면 원래 카드로 돌아간다');

  btns()[1].click();
  await wait(10);
  await ctrl.refresh();
  assert.match(emptySlot.textContent, /추가했어/, '한 줄 안내는 읽을 동안 남는다');
  await wait(60);
  assert.doesNotMatch(emptySlot.textContent, /추가했어/);
  ctrl.destroy();
});

test('설정 비서 기능: aiLeft, aiPerDay, 스위치 전환, 팀 정책 잠금, 권한 안내, 읽지 못한 기능, 전체 권한', async () => {
  const fields = require('../app/renderer/settings/settings-fields');
  const featSettings = require('../app/renderer/settings/settings-features');
  const { ui } = createMiniDom();

  assert.ok(fields.CAPABILITY_ITEMS.some((c) => c.key === 'features' && c.label === '비서 기능'));
  let items = [
    { id: 'routines', label: '예약 비서', about: '정해 둔 시각에 정리해 줘.', enabled: true, working: true, needs: [], usesAi: true, tools: ['예약 만들기'] },
    { id: 'locked-feat', label: '잠긴 기능', about: '팀 정책으로 꺼진 기능', enabled: false, working: false, needs: [], usesAi: false, tools: [] },
    { id: 'need-todo', label: '할 일 도우미', about: '할 일을 챙겨 줘.', enabled: true, working: false, needs: ['todo', 'feed'], usesAi: false, tools: [] }
  ];
  const toggled = [];
  const ctx = {
    ui, fields, savePatch: async () => true, toast: () => {},
    settings: { capabilities: { features: true, todo: false, feed: false }, features: { off: ['locked-feat'], on: [], aiPerDay: 30 } },
    policy: { locked: { 'features.off': ['locked-feat'], 'features.aiPerDay': 30 } },
    features: {
      list: async () => ({ ok: true, items, errors: [{ id: 'bad-feat', reason: '약속에 없는 칸이야' }], aiLeft: 17 }),
      setEnabled: async (id, val) => {
        toggled.push({ id, val });
        items = items.map((it) => (it.id === id ? { ...it, enabled: val, working: val && it.needs.length === 0 } : it));
        return { ok: true, items, errors: [{ id: 'bad-feat', reason: '약속에 없는 칸이야' }], aiLeft: 17 };
      }
    }
  };

  const makeCard = (id, title, desc, ...ch) => ui.el('section', { id: 'sec-' + id }, ui.el('h2', { text: title }), ui.el('p', { text: desc }), ...ch);
  const card = featSettings.buildFeaturesCard(ctx, makeCard);
  await new Promise((r) => setTimeout(r, 20));

  assert.ok(card.textContent.includes('오늘 AI를 17번 더 쓸 수 있어'));
  const limitInput = card.findAll((n) => n.id === 'field-features-aiPerDay')[0];
  assert.equal(limitInput.getAttribute('min'), '0');
  assert.equal(limitInput.getAttribute('max'), '500');
  assert.equal(limitInput.disabled, true, '잠긴 aiPerDay는 비활성화된다');

  const lockedToggle = card.findAll((n) => n.id === 'feat-toggle-locked-feat')[0];
  assert.equal(lockedToggle.disabled, true, '정책으로 잠긴 기능 스위치는 비활성화된다');
  assert.ok(card.textContent.includes('팀에서 정한 값이야'));
  assert.ok(card.textContent.includes('AI 사용'), 'AI를 쓰는 기능을 표시한다');
  assert.ok(card.textContent.includes('할 일 관리') && card.textContent.includes('먹인 자료 검색') && card.textContent.includes('권한을 켜면 움직여'));
  assert.ok(card.textContent.includes('읽지 못한 기능') && card.textContent.includes('bad-feat') && card.textContent.includes('약속에 없는 칸이야'));

  // 잠금 없는 컨텍스트에서 스위치 전환 확인
  ctx.policy = { locked: {} };
  const card2 = featSettings.buildFeaturesCard(ctx, makeCard);
  await new Promise((r) => setTimeout(r, 20));
  const sw = card2.findAll((n) => n.id === 'feat-toggle-routines')[0];
  assert.equal(sw.disabled, false);
  sw.checked = false;
  sw.dispatch('change');
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(toggled, [{ id: 'routines', val: false }]);
});

test('mock-features: 카드 4장, 소식 2개, 기능 6개, 읽지 못한 기능 1개와 press/seen/setEnabled를 제공한다', async () => {
  const apiSrc = fs.readFileSync(path.join(ROOT, 'app/renderer/shared/mock-api.js'), 'utf8');
  const featSrc = fs.readFileSync(path.join(ROOT, 'app/renderer/shared/mock-features.js'), 'utf8');
  const timers = [];
  const sandbox = {
    URLSearchParams, console, Date, Math, JSON, Array, Object, String, Number, Boolean, Map, Set,
    setTimeout: (fn, ms) => { const t = setTimeout(fn, Math.min(ms, 20)); timers.push(t); return t; },
    clearTimeout: (t) => clearTimeout(t), navigator: {}, location: { search: '' }
  };
  sandbox.window = sandbox;
  vm.runInNewContext(apiSrc, sandbox);
  vm.runInNewContext(featSrc, sandbox);

  const api = sandbox.cemong;
  assert.equal((await api.features.cards()).items.length, 4);
  assert.equal((await api.features.news()).items.length, 2);
  const list = await api.features.list();
  assert.equal(list.items.length, 6);
  assert.equal(list.errors.length, 1);

  const toggled = await api.features.setEnabled(list.items[0].id, false);
  assert.equal(toggled.items[0].enabled, false);
  await api.features.seen((await api.features.news()).items[0].id);
  assert.equal((await api.features.news()).items[0].seen, true);
  for (const t of timers) clearTimeout(t);
});
