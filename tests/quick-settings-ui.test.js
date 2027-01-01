'use strict';
// 빠른 창, 설정 추가(단축키·심심할 때·새싹 키우기·잠금), mock-api 0.5 계약, 보안·줄수 규칙 시험
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const md = require('../app/renderer/chat/markdown');
const quickHelpers = require('../app/renderer/quick/quick-helpers');
const quickMod = require('../app/renderer/quick/quick');
const settingsFields = require('../app/renderer/settings/settings-fields');
const settingsMe = require('../app/renderer/settings/settings-me');

const ROOT = path.resolve(__dirname, '..');

// 빠른 창·설정 DOM 검증용 최소 DOM 생성기
function createMiniDom(ids) {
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
    constructor(tag, id) {
      this.tagName = String(tag || 'div').toUpperCase();
      this.id = id || '';
      this.children = [];
      this.parentNode = null;
      this.attrs = new Map();
      this.listeners = new Map();
      this.classList = new MiniClassList();
      this.disabled = false;
      this.checked = false;
      this.value = '';
      this.scrollHeight = 140;
      this.focused = false;
      this._text = '';
    }
    get className() { return this.classList.toString(); }
    set className(v) { this.classList.syncFrom(v); }
    get textContent() { return this.children.length ? this.children.map((c) => c.textContent).join('') : this._text; }
    set textContent(v) { this.children = []; this._text = String(v ?? ''); }
    setAttribute(k, v) { if (k === 'class') this.className = v; else if (k === 'id') this.id = String(v); else this.attrs.set(k, String(v)); }
    getAttribute(k) { return k === 'class' ? this.className : k === 'id' ? this.id : (this.attrs.get(k) ?? null); }
    appendChild(child) {
      if (!child) return child;
      if (child.isFragment) { for (const c of child.children.slice()) this.appendChild(c); child.children = []; return child; }
      child.parentNode = this;
      this.children.push(child);
      return child;
    }
    replaceChildren(...nodes) { this.children = []; this._text = ''; for (const n of nodes) this.appendChild(n); }
    addEventListener(type, fn) { if (!this.listeners.has(type)) this.listeners.set(type, []); this.listeners.get(type).push(fn); }
    dispatch(type, ev = {}) {
      const e = Object.assign({ type, target: this, preventDefault() {}, stopPropagation() {} }, ev);
      for (const fn of (this.listeners.get(type) || []).slice()) fn(e);
      return e;
    }
    click() { if (!this.disabled) this.dispatch('click'); }
    focus() { this.focused = true; }
    findAll(pred, acc = []) { for (const c of this.children) { if (pred(c)) acc.push(c); c.findAll(pred, acc); } return acc; }
    querySelectorAll(sel) {
      if (sel.startsWith('.')) return this.findAll((n) => n.classList.contains(sel.slice(1)));
      return this.findAll((n) => n.tagName === sel.toUpperCase());
    }
  }
  const byId = new Map();
  for (const [id, tag] of Object.entries(ids || {})) byId.set(id, new MiniNode(tag, id));
  const doc = {
    getElementById: (id) => byId.get(id) || null,
    createElement: (tag) => new MiniNode(tag),
    createTextNode: (t) => { const n = new MiniNode('#text'); n._text = String(t); return n; },
    createDocumentFragment: () => { const f = new MiniNode('#frag'); f.isFragment = true; return f; }
  };
  const winListeners = new Map();
  const win = {
    addEventListener: (t, fn) => { if (!winListeners.has(t)) winListeners.set(t, []); winListeners.get(t).push(fn); },
    dispatch: (t, ev = {}) => {
      const e = Object.assign({ type: t, preventDefault() {} }, ev);
      for (const fn of (winListeners.get(t) || []).slice()) fn(e);
    }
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
    icon: (name) => ui.el('svg', { 'data-icon': name })
  };
  return { doc, win, ui, byId };
}

test('빠른 창: 버튼 클릭 전에는 클립보드를 읽지 않고, 미리보기 확인 후 main 세션으로 보낸다', async () => {
  const { doc, win, ui, byId } = createMiniDom({
    quickShell: 'div', quickForm: 'form', quickPetCanvas: 'canvas', quickInput: 'input',
    btnQuickSend: 'button', btnQuickStop: 'button', btnQuickClose: 'button',
    clipActionList: 'div', clipPreview: 'section', clipPreviewMode: 'span', clipPreviewCount: 'span',
    clipPreviewTrunc: 'span', clipPreviewText: 'pre', btnClipCancelTop: 'button',
    btnClipConfirm: 'button', btnClipCancel: 'button', quickNotice: 'div', quickAnswer: 'section',
    quickStatusBar: 'div', quickStatusText: 'span', quickSlowHint: 'span', quickAnswerBody: 'div',
    quickAnswerFoot: 'div', quickAnswerActions: 'div', btnContinueChat: 'button'
  });
  for (const id of ['btnQuickStop', 'clipPreview', 'clipPreviewTrunc', 'quickNotice', 'quickAnswer', 'quickStatusBar', 'quickSlowHint', 'quickAnswerFoot']) {
    byId.get(id).classList.add('hidden');
  }

  let clipReads = 0, prepareCalls = 0, closeCalls = 0;
  const sent = [], resized = [], opened = [], fed = [], copied = [];
  const events = new Map();
  const emit = (ch, p) => { for (const fn of (events.get(ch) || [])) fn(p); };

  const api = {
    chat: {
      prepare: async () => { prepareCalls += 1; return { ok: true }; },
      send: async (req) => { sent.push(req); return { ok: true }; },
      stop: async () => ({ ok: true })
    },
    quick: {
      clipboard: async () => { clipReads += 1; return { ok: true, text: '고객A 문의 원문 ' + '가'.repeat(260), truncated: true }; },
      resize: async (h) => { resized.push(h); return { ok: true }; },
      close: async () => { closeCalls += 1; return { ok: true }; }
    },
    feed: { addText: async (p) => { fed.push(p); return { ok: true, item: { id: 'f1', title: '복사한 글' } }; } },
    app: {
      open: async (screen) => { opened.push(screen); return { ok: true }; },
      copy: async (t) => { copied.push(t); return { ok: true }; }
    },
    on: (ch, fn) => { if (!events.has(ch)) events.set(ch, []); events.get(ch).push(fn); return () => {}; }
  };

  const fakeMd = { render: (t) => ui.el('p', { text: t }), stripMarkdownForMail: md.stripMarkdownForMail, isMostlyEnglish: md.isMostlyEnglish };
  quickMod.createQuickController({ api, ui, md: fakeMd, helpers: quickHelpers, doc, win, raf: (fn) => { fn(); return 1; }, caf: () => {} });

  assert.equal(clipReads, 0, '창이 열릴 때 클립보드를 몰래 읽지 않는다');
  assert.ok(prepareCalls >= 1, '열릴 때 chat.prepare를 부른다');

  // quick:open 이벤트가 오면 입력에 포커스한다
  byId.get('quickInput').focused = false;
  emit('quick:open', { source: 'shortcut' });
  assert.equal(byId.get('quickInput').focused, true);
  assert.equal(clipReads, 0, 'quick:open에서도 클립보드를 읽지 않는다');

  // "요약" 버튼을 누를 때 비로소 클립보드를 읽고 미리보기를 띄운다(아직 전송 안 함)
  const clipBtns = byId.get('clipActionList').querySelectorAll('.clip-action-btn');
  assert.deepEqual(clipBtns.map((b) => b.textContent), ['요약', '영어로', '답장 초안', '할 일로', '자료로 먹이기']);
  clipBtns[0].click();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(clipReads, 1);
  assert.equal(sent.length, 0, '미리보기 확인 전에는 보내지 않는다');
  assert.equal(byId.get('clipPreview').classList.contains('hidden'), false);
  assert.equal(byId.get('clipPreviewTrunc').classList.contains('hidden'), false);

  // Esc는 먼저 미리보기를 닫는다(창을 바로 닫지 않는다)
  win.dispatch('keydown', { key: 'Escape' });
  assert.equal(byId.get('clipPreview').classList.contains('hidden'), true);
  assert.equal(closeCalls, 0);

  // "자료로 먹이기" 확인 시 AI 없이 바로 feed.addText를 부른다
  clipBtns[4].click();
  await new Promise((r) => setTimeout(r, 10));
  byId.get('btnClipConfirm').click();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(fed.length, 1);
  assert.equal(sent.length, 0);

  // 한 줄 입력으로 질문 → main 세션, 승인 카드가 오면 대화창 열기, 답 완료 후 높이 조절·복사
  byId.get('quickInput').value = '이슈 정리해줘';
  byId.get('quickForm').dispatch('submit');
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(sent.length, 1);
  assert.equal(sent[0].session, 'main');

  emit('chat:event', { type: 'approval', id: 'a1', title: '공유 확인', body: '내용' });
  assert.deepEqual(opened, ['chat'], '승인 카드가 필요하면 대화창을 연다');

  byId.get('quickShell').scrollHeight = 320;
  emit('chat:event', { type: 'final', content: '**정리** 끝!' });
  assert.ok(resized.includes(320), '답변에 맞춰 quick.resize를 부른다');
  byId.get('quickAnswerActions').querySelectorAll('button')[0].click();
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(copied[0], '정리 끝!');

  // Esc로 빠른 창 닫기
  win.dispatch('keydown', { key: 'Escape' });
  assert.equal(closeCalls, 1);
});

test('설정: 단축키 4종·심심할 때·새싹 키우기, 정책 잠금, 등록 실패 안내가 규칙대로 동작한다', async () => {
  const { ui } = createMiniDom();
  settingsMe.resetShortcutNotice();

  let failSave = true;
  const patches = [];
  const ctx = {
    ui,
    fields: settingsFields,
    settings: {
      shortcut: { enabled: true, quick: 'Control+Alt+M' },
      pet: { size: 150, visible: true, alwaysOnTop: true, reactions: true, lowPower: false, dnd: false },
      care: { enabled: true }
    },
    policy: {
      locked: {
        'shortcut.enabled': true,
        'pet.reactions': true,
        'care.enabled': true
      }
    },
    savePatch: async (patch) => {
      patches.push(patch);
      if (failSave) return false;
      Object.assign(ctx.settings.shortcut, patch.shortcut || {});
      return true;
    }
  };

  const shortcutBlock = settingsMe.buildShortcutBlock(ctx);
  const toggleEl = shortcutBlock.findAll((n) => n.id === 'toggle-shortcut-enabled')[0];
  const selectEl = shortcutBlock.findAll((n) => n.id === 'select-shortcut-quick')[0];
  assert.equal(toggleEl.disabled, true, '잠긴 단축키 켜기 토글은 비활성화된다');
  assert.ok(shortcutBlock.textContent.includes('팀에서 정한 값이야'));
  assert.deepEqual(selectEl.children.map((o) => o.value), ['Control+Alt+M', 'Control+Alt+Space', 'Control+Shift+Space', 'Alt+Q']);

  // 등록 실패 시 안내가 뜬다
  selectEl.value = 'Alt+Q';
  selectEl.dispatch('change');
  await new Promise((r) => setTimeout(r, 10));
  const alertBox = shortcutBlock.querySelectorAll('.status-box')[0];
  assert.equal(alertBox.classList.contains('hidden'), false, '단축키 등록 실패 안내가 보인다');
  assert.ok(alertBox.textContent.includes('다른 키'));

  // 성공하면 실패 안내가 사라진다
  failSave = false;
  selectEl.value = 'Control+Alt+Space';
  selectEl.dispatch('change');
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(alertBox.classList.contains('hidden'), true);

  // 캐릭터 카드의 심심할 때 움직이기 / 새싹 키우기 보이기 + 정책 잠금 확인
  const prevUI = globalThis.CEmongUI;
  globalThis.CEmongUI = ui;
  try {
    const petCard = settingsMe.buildPet(ctx, (id, title, desc, ...rest) => ui.el('section', null, ...rest));
    const reactToggle = petCard.findAll((n) => n.id === 'toggle-pet-reactions')[0];
    const careToggle = petCard.findAll((n) => n.id === 'toggle-care-enabled')[0];
    assert.equal(reactToggle.checked, true);
    assert.equal(reactToggle.disabled, true);
    assert.equal(careToggle.checked, true);
    assert.equal(careToggle.disabled, true);
  } finally {
    globalThis.CEmongUI = prevUI;
  }
});

test('mock-api: 0.5 새 API(today, focus, care, quick, chat.prepare, feedIds, instant/undo)를 모두 제공한다', async () => {
  const src = fs.readFileSync(path.join(ROOT, 'app/renderer/shared/mock-api.js'), 'utf8');
  const timers = [];
  const sandbox = {
    URLSearchParams,
    console,
    Date,
    Math,
    JSON,
    Array,
    Object,
    String,
    Number,
    Boolean,
    Map,
    Set,
    setTimeout: (fn, ms) => { const t = setTimeout(fn, Math.min(ms, 20)); timers.push(t); return t; },
    clearTimeout: (t) => clearTimeout(t),
    navigator: {},
    location: { search: '' }
  };
  sandbox.window = sandbox;
  vm.runInNewContext(src, sandbox);

  const api = sandbox.cemong;
  assert.equal((await api.chat.prepare()).ok, true);
  const today = await api.today.get();
  assert.equal(today.ok, true);
  assert.ok(Array.isArray(today.item.overdue) && Array.isArray(today.item.today) && today.item.care);

  const focusEvents = [], careEvents = [], quickEvents = [];
  api.on('focus:changed', (x) => focusEvents.push(x));
  api.on('care:changed', (x) => careEvents.push(x));
  api.on('quick:open', (x) => quickEvents.push(x));

  const fStart = await api.focus.start({ minutes: 25, label: '로그 분석' });
  assert.equal(fStart.ok, true);
  assert.equal(fStart.item.active, true);
  assert.equal(focusEvents.length, 1);
  await api.focus.stop();

  const pat = await api.care.pat();
  assert.equal(pat.ok, true);
  assert.equal(careEvents.length, 1);

  await api.quick.open();
  assert.equal(quickEvents.length, 1);
  const clip = await api.quick.clipboard();
  assert.equal(clip.ok, true);
  assert.ok(clip.text.length > 0);

  const chatEvents = [];
  api.on('chat:event', (e) => chatEvents.push(e));
  await api.chat.send({ text: '고객A 확인 할 일로 추가해줘', session: 'main', feedIds: ['feed-1'] });
  await new Promise((r) => setTimeout(r, 60));
  const fin = chatEvents.find((e) => e.type === 'final');
  assert.equal(fin.instant, true);
  assert.ok(fin.undo && fin.undo.todoId);

  for (const t of timers) clearTimeout(t);
});

test('저장소 규칙: 수정·추가한 렌더러 파일은 400줄 이하, innerHTML·인라인 style/script 금지, CSP 유지', () => {
  const files = [
    'app/renderer/chat/index.html',
    'app/renderer/chat/chat.css',
    'app/renderer/chat/chat-extras.css',
    'app/renderer/chat/chat-today.css',
    'app/renderer/chat/chat-panels.css',
    'app/renderer/chat/markdown.js',
    'app/renderer/chat/chat-today.js',
    'app/renderer/chat/chat-help.js',
    'app/renderer/chat/chat-actions.js',
    'app/renderer/chat/chat-attach.js',
    'app/renderer/chat/chat-input.js',
    'app/renderer/chat/chat-stream.js',
    'app/renderer/chat/chat-view.js',
    'app/renderer/chat/chat.js',
    'app/renderer/quick/index.html',
    'app/renderer/quick/quick.css',
    'app/renderer/quick/quick-helpers.js',
    'app/renderer/quick/quick.js',
    'app/renderer/shared/mock-api.js',
    'app/renderer/settings/settings-fields.js',
    'app/renderer/settings/settings-sections.js'
  ];

  for (const rel of files) {
    const text = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    const lines = text.split(/\r?\n/).length;
    assert.ok(lines <= 400, rel + ' 줄 수가 400줄 초과: ' + lines);
    if (rel.endsWith('.js')) {
      assert.ok(!/\.innerHTML\b|outerHTML\b|insertAdjacentHTML\b/.test(text), rel + '에 innerHTML 금지');
      assert.ok(!/setAttribute\(\s*['"]style['"]/.test(text), rel + '에 인라인 style 속성 금지');
    }
    if (rel.endsWith('.html')) {
      assert.ok(text.includes("default-src 'none'; script-src 'self'; style-src 'self'"), rel + ' CSP 누락');
      assert.ok(!/\sstyle=|\son[a-z]+=/i.test(text), rel + '에 인라인 style/이벤트 속성 금지');
    }
  }
});
