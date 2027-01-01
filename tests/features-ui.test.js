'use strict';
// 기능 카드, 대화창 소식·기능 카드, 설정의 비서 기능, mock-features 단위 시험
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createMiniDom } = require('./helpers/minidom');

// 바쁜 PC에서도 맞게, 정한 시간 대신 화면이 바뀔 때까지 기다린다.
const until = async (check) => { for (let i = 0; i < 400 && !check(); i += 1) await new Promise((r) => setTimeout(r, 10)); };

const ROOT = path.resolve(__dirname, '..');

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
  // 누른 뒤의 새로고침까지 끝나야 아래에서 부른 수를 셀 수 있다. 바쁜 PC에서는 얼마나 걸릴지 모르므로 올 때까지 기다린다.
  for (let i = 0; i < 200 && cardsCalls < 2; i += 1) await new Promise((r) => setTimeout(r, 10));
  assert.equal(cardsCalls, 2);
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
  const shows = (rx, yes = true) => until(() => rx.test(emptySlot.textContent) === yes);
  let items = [{ feature: 'f1', order: 1, title: '회의록', buttons: [{ id: 'make', label: '정리' }, { id: 'note', label: '추가' }] }];
  let finish = null;
  const press = (p) => p.button === 'note' ? Promise.resolve({ ok: true, text: '추가했어' }) : new Promise((r) => { finish = r; });
  const api = { features: { cards: async () => ({ ok: true, items }), news: async () => ({ ok: true, items: [] }), press } };
  const ctrl = featMod.createFeaturesController({ api, ui, card: cardMod, storage: createMemoryStorage(), debounceMs: 5, noteMs: 400, emptySlot, isEmptyVisible: () => true, isDrawerOpen: () => false });
  await ctrl.refresh();
  const btns = () => emptySlot.querySelectorAll('.fcard-btn');

  btns()[0].click();
  items = [];
  await ctrl.refresh();
  assert.match(emptySlot.textContent, /하는 중/, '기다리는 카드는 목록에서 빠져도 남는다');
  finish({ ok: true, card: { title: '회의록 초안', text: '결정한 것' } });
  await shows(/결정한 것/);
  await ctrl.refresh();
  assert.match(emptySlot.textContent, /결정한 것/);

  items = [{ feature: 'f1', order: 1, title: '회의록', buttons: [{ id: 'make', label: '정리' }, { id: 'note', label: '추가' }] }];
  emptySlot.querySelectorAll('.fcard-back-btn')[0].click();
  await until(() => btns().length === 2);
  assert.doesNotMatch(emptySlot.textContent, /결정한 것/, '닫으면 원래 카드로 돌아간다');

  btns()[1].click();
  await shows(/추가했어/);
  await ctrl.refresh();
  assert.match(emptySlot.textContent, /추가했어/, '한 줄 안내는 읽을 동안 남는다');
  await shows(/추가했어/, false);
  assert.doesNotMatch(emptySlot.textContent, /추가했어/);
  ctrl.destroy();
});

test('목록에 없는 횟수는 가장 가까운 칸이 아니라 지금 값 그대로 보인다. 세 번 쓰는데 "안 쓰기"로 보이지 않는다', () => {
  const fields = require('../app/renderer/settings/settings-fields');
  const { ui } = createMiniDom();
  const draw = (aiPerDay) => fields.radioCardsField({ ui, fields, savePatch: async () => true, settings: { features: { aiPerDay } }, policy: {} },
    { path: 'features.aiPerDay', label: '하루에', compact: true, near: true, now: (n) => `지금 ${n}번`, options: [{ value: 0, label: '안 쓰기' }, { value: 10, label: '아껴서' }] });
  const look = (n) => { const box = draw(n); return [box.querySelectorAll('.radio-card').length, box.querySelectorAll('.is-selected').map((c) => c.textContent.trim())]; };
  assert.deepEqual(look(3), [3, ['지금 3번']]);
  assert.deepEqual(look(0), [2, ['안 쓰기']]);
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
  // 숫자 대신 네 칸에서 고른다. 팀이 정해 둔 값이면 고를 수 없다
  const limits = card.querySelectorAll('.radio-card input');
  assert.deepEqual(limits.map((n) => n.value), ['0', '10', '30', '100']);
  assert.ok(limits.every((n) => n.disabled), '잠긴 aiPerDay는 비활성화된다');
  assert.deepEqual(limits.filter((n) => n.checked).map((n) => n.value), ['30']);

  const lockedToggle = card.findAll((n) => n.id === 'feat-toggle-locked-feat')[0];
  assert.equal(lockedToggle.disabled, true, '정책으로 잠긴 기능 스위치는 비활성화된다');
  assert.ok(card.textContent.includes('팀에서 정한 값이야'));
  assert.ok(card.textContent.includes('AI 사용'), 'AI를 쓰는 기능을 표시한다');
  assert.ok(card.textContent.includes('할 일 적고 알려 주기') && card.textContent.includes('먹인 자료 찾아보기') && card.textContent.includes('권한을 켜면 움직여'));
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

test('mock-features: 카드 5장, 소식 2개, 기능 7개, 읽지 못한 기능 1개와 press/seen/setEnabled를 제공한다', async () => {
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
  assert.equal((await api.features.cards()).items.length, 5);
  assert.equal((await api.features.news()).items.length, 2);
  const list = await api.features.list();
  assert.equal(list.items.length, 7);
  assert.equal(list.errors.length, 1);

  const toggled = await api.features.setEnabled(list.items[0].id, false);
  assert.equal(toggled.items[0].enabled, false);
  await api.features.seen((await api.features.news()).items[0].id);
  assert.equal((await api.features.news()).items[0].seen, true);
  for (const t of timers) clearTimeout(t);
});

test('설정 자동으로 가져오기: 목록이 없으면 숨고, 하나씩 켜며, 정책이 막은 것은 까닭을 보여 준다', async () => {
  const { buildSyncCard } = require('../app/renderer/settings/settings-sync');
  const { ui } = createMiniDom();
  const wait = () => new Promise((r) => setTimeout(r, 5));
  const makeCard = (id, title, desc, ...children) => ui.el('section', { id }, ui.el('h2', { text: title }), ...children);
  const base = { kindLabel: '메일', everyMin: 10, lastAt: '', note: '' };
  let items = [];
  const calls = [];
  const sync = { syncList: async () => ({ ok: true, items, errors: [] }), setSync: async (id, on) => { calls.push([id, on]); if (id === 'bad') return { ok: false, error: '안 돼' }; items = items.map((i) => (i.id === id ? { ...i, enabled: on } : i)); return { ok: true }; } };
  assert.ok(buildSyncCard({ ui, sync }, makeCard).classList.contains('hidden'));

  items = [{ ...base, id: 'mail', label: '받은 메일', enabled: false, allowed: true }, { ...base, id: 'chat', label: '메신저', enabled: false, allowed: false, note: '메신저는 팀 정책에서 허용해야 켤 수 있어.' }, { ...base, id: 'bad', label: '고장', enabled: false, allowed: true }];
  const said = [];
  const card = buildSyncCard({ ui, sync, toast: (m) => said.push(m) }, makeCard);
  await wait();
  assert.ok(!card.classList.contains('hidden'));
  const toggles = () => card.querySelectorAll('.switch-input');
  assert.deepEqual(toggles().map((x) => x.disabled), [false, true, false]);
  assert.match(card.textContent, /팀 정책에서 허용/);
  toggles()[0].checked = true; toggles()[0].dispatch('change');
  await wait();
  assert.match(card.textContent, /곧 처음으로/);
  toggles()[2].checked = true; toggles()[2].dispatch('change');
  await wait();
  assert.equal(toggles()[2].checked, false, '실패하면 스위치를 되돌린다');
  assert.deepEqual(said, ['안 돼']);
  assert.deepEqual(calls, [['mail', true], ['bad', true]]);
});
