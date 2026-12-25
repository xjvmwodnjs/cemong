'use strict';
// 이어 쓰기 추천, 답 아래 단추, 되돌리기 알림, 마음 엽서, 고른 글 단추
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createMiniDom } = require('./helpers/minidom');
const { makeCozy } = require('./helpers/cozy');
const suggest = require('../app/renderer/shared/suggest');
const cards = require('../app/renderer/chat/chat-postcard');
const actions = require('../app/renderer/chat/chat-actions');
const { getHelpGroups } = require('../app/renderer/chat/chat-help');
const { buildClipboardPrompt } = require('../app/renderer/quick/quick-helpers');
const postcard = require('../app/main/care/postcard');
const { CAST, SEATS, seatOf } = require('../app/assets/characters/catalog');
const poses = require('../app/assets/characters/poses');

const pool = suggest.poolOf({ jobs: ['주간 비품 신청'], often: ['오늘 할 일 보여줘'], places: ['고객A 본사'] }, ['오늘 할 일 보여줘', '25분 집중 시작']);
const texts = (typed) => suggest.pick(typed, pool).map((x) => x.text);

test('이어 쓰기: 글자를 만드는 중에도 맞추고, 낱말 가운데서는 맞추지 않는다', () => {
  assert.deepEqual([texts('곰'), texts('고ㅁ'), texts('고마')].map((t) => t[0]), Array(3).fill('고마워 엽서 만들어 줘'));
  assert.deepEqual(texts('오늘'), ['오늘 할 일 보여줘'], '같은 말은 한 번만'); assert.equal(texts('비품')[0], '주간 비품 신청 해 줘'); assert.equal(texts('고객a')[0], '고객A 본사 지금 몇 시야?');
  for (const t of ['', '오', '품 신', '오늘 할 일 보여줘', '오늘\n할', '가'.repeat(41), '갸갸갸']) assert.deepEqual(texts(t), [], t);
  assert.ok(texts('집중').length <= 3); assert.equal(suggest.pick('오늘', pool)[0].hint, '자주 하는 말');
});

test('이어 쓰기와 도움말에 "바로"라고 적은 말은 정말 AI 없이 답한다', () => {
  const { instant } = makeCozy();
  for (const text of suggest.MORE) assert.ok(instant.match(text), text);
  for (const group of getHelpGroups('이슈')) for (const { prompt } of group.items) if (!group.screen) assert.equal(Boolean(instant.match(prompt)), Boolean(group.instant), prompt);
});

// 진짜 입력창처럼 커서와 글을 가진 칸
function setup(given = {}) {
  const { doc, ui } = createMiniDom(); const input = doc.createElement('textarea'); const slot = doc.createElement('div'); const took = [];
  input.selectionStart = 0; input.setSelectionRange = (a) => { input.selectionStart = a; }; input.removeAttribute = (k) => input.attrs.delete(k);
  const ctrl = suggest.createSuggest({ ui, input, slot, api: { chat: { suggest: async () => ({ ok: true, jobs: [], often: ['오늘 할 일 보여줘'], places: [] }) } }, examples: () => ['오늘 할 일 정리해 줘'], onTake: (t) => took.push(t), ...given });
  const type = (text) => { input.value = text; input.selectionStart = text.length; input.dispatch('input'); };
  const key = (k, more = {}) => { let stopped = false; input.dispatch('keydown', { key: k, code: k, stopImmediatePropagation() { stopped = true; }, ...more }); return stopped; };
  return { input, slot, ctrl, took, type, key, list: () => slot.querySelectorAll('.suggest-text').map((n) => n.textContent) };
}

test('이어 쓰기: Enter는 친 글을 그대로 보내고, 고른 것은 입력창에 넣기만 한다', async () => {
  const s = setup(); await new Promise((r) => setTimeout(r, 5));
  s.type('오늘'); assert.deepEqual(s.list(), ['오늘 할 일 보여줘', '오늘 할 일 정리해 줘']); assert.equal(s.key('Enter'), false, '고르지 않았으면 가로채지 않는다'); assert.equal(s.input.value, '오늘');
  assert.equal(s.key('ArrowDown'), true); assert.equal(s.key('ArrowDown'), true); assert.equal(s.input.getAttribute('aria-activedescendant'), s.slot.children[1].id); assert.equal(s.key('Enter'), true); assert.equal(s.input.value, '오늘 할 일 정리해 줘'); assert.deepEqual(s.took, ['오늘 할 일 정리해 줘']); assert.equal(s.ctrl.isOpen(), false);
  assert.equal(s.key('Enter', { repeat: true }), true, '고른 Enter를 누르고 있어도 보내지 않는다'); assert.equal(s.key('Enter'), false, '새로 누른 Enter는 보낸다'); assert.equal(s.key('Enter', { repeat: true }), false);
});

test('이어 쓰기: 설정이 바뀌거나 자료를 다 지우면 들고 있던 말을 바로 버리고, 늦게 온 옛 답도 쓰지 않는다', async () => {
  const on = {}; const waits = []; const answer = (often) => ({ ok: true, jobs: [], often, places: [] });
  const s = setup({ examples: () => [], api: { on: (name, fn) => { on[name] = fn; }, chat: { suggest: () => new Promise((r) => waits.push(r)) } } });
  waits[0](answer(['비밀스러운 부탁 하나'])); await new Promise((r) => setTimeout(r, 1)); s.type('비밀스'); assert.equal(s.ctrl.isOpen(), true);
  void s.ctrl.refresh(); on['data:changed']({ kind: 'all' }); assert.equal(s.ctrl.isOpen(), false); s.ctrl.look(); assert.equal(s.ctrl.isOpen(), false);
  waits[2](answer([])); waits[1](answer(['비밀스러운 부탁 하나'])); await new Promise((r) => setTimeout(r, 1)); s.type('비밀스러'); assert.equal(s.ctrl.isOpen(), false);
  on['settings:changed']({}); assert.equal(waits.length, 4);
});

test('이어 쓰기: Tab은 목록이 있을 때만 받고, Esc로 닫으면 그 글에는 다시 안 띄우고, 글자를 만드는 중이면 끝난 뒤에 넣는다', async () => {
  const s = setup({ off: (t) => t.startsWith('#') }); await new Promise((r) => setTimeout(r, 5));
  assert.equal(s.key('Tab'), false); s.type('#오늘'); assert.equal(s.ctrl.isOpen(), false); s.type('오늘'); assert.equal(s.key('Tab', { shiftKey: true }), false);
  assert.equal(s.key('Escape'), true); s.ctrl.look(); assert.equal(s.ctrl.isOpen(), false); assert.equal(s.key('Escape'), false, '닫혀 있으면 창을 닫는 키다'); s.type('오늘 '); assert.equal(s.ctrl.isOpen(), true);
  s.input.dispatch('compositionstart'); assert.equal(s.key('Tab', { isComposing: true }), true); assert.equal(s.input.value, '오늘 '); s.input.dispatch('compositionend'); await new Promise((r) => setTimeout(r, 5)); assert.equal(s.input.value, '오늘 할 일 보여줘'); assert.equal(s.key('Tab'), true, '이어서 온 Tab에 초점이 튀지 않는다');
  s.type('오늘'); s.input.dispatch('blur'); assert.equal(s.ctrl.isOpen(), false);
});

test('답 아래 단추: 누르면 그 말을 보내고, 복사 단추는 복사만 한다. 모양이 틀린 것은 그리지 않는다', async () => {
  const { ui } = createMiniDom(); const said = []; const copied = [];
  const opts = { ui, onFollowUp: (t) => said.push(t), api: { app: { copy: async (t) => { copied.push(t); } } } };
  const row = actions.buildChips([{ label: '다른 거', say: '다른 거 추천해 줘' }, { label: '영어 문장 복사', copy: 'Would it work?' }, { label: '빈 것' }, null], opts);
  const chips = row.querySelectorAll('.msg-chip'); assert.equal(chips.length, 2); chips[0].click(); chips[1].click(); await new Promise((r) => setTimeout(r, 2));
  assert.deepEqual([said, copied], [['다른 거 추천해 줘'], ['Would it work?']]); assert.equal(actions.buildChips(undefined, opts), null); assert.equal(actions.buildChips([], opts), null);
});

test('마음 엽서: 모든 종류에 문구와 그림이 있고, 문구가 엽서 밖으로 나가지 않는다', () => {
  assert.deepEqual(Object.keys(cards.KINDS).sort(), Object.keys(postcard.KINDS).sort()); const measure = (t) => [...t].length * 10;
  for (const [id, k] of Object.entries(cards.KINDS)) {
    assert.ok(k.lines.length >= 3, id); for (const friend of CAST) assert.ok(fs.existsSync(path.join(__dirname, '../app/assets/characters', friend.id, `${k.pose}.webp`)), `${friend.id}/${k.pose}`);
    const names = [...new Set([k.stamp, ...k.props.map((p) => p[0])])]; assert.equal(postcard.art({ character: 'cat', pose: k.pose, props: names }).ok, true, id);
  }
  assert.deepEqual(cards.wrap('가나 다라 마바', 50, measure, 5), ['가나 다라', '마바']); assert.deepEqual(cards.wrap('가나다라마바사', 30, measure, 5), ['가나다', '라마바', '사']); assert.deepEqual(cards.wrap('하나\n\n둘', 50, measure, 2), ['하나', '']);
  assert.equal(cards.wrap('가나다라마바사아자차', 30, measure, 2)[1].endsWith('…'), true);
  assert.deepEqual([new Date(2026, 11, 25), new Date(2026, 11, 28), new Date(2027, 0, 4), new Date(2027, 8, 14)].map((d) => cards.firstLine('season', d)), [2, 0, 1, 3]); assert.equal(cards.firstLine('thanks', new Date()), 0);
});

test('모자 자리: 머리를 기울인 자세의 자리는 진짜 있는 자세이고, 머리 안쪽에 있다', () => {
  for (const [id, seats] of Object.entries(SEATS)) for (const [pose, [x, y, tilt]] of Object.entries(seats)) {
    const at = poses[id][pose]; assert.ok(at, `${id}/${pose}`); const [cx, foot, top] = at;
    assert.ok(Math.abs(x - cx) < 60 && y >= top && y < top + (foot - top) * 0.45 && Math.abs(tilt) < 0.4, `${id}/${pose}`);
  }
  assert.equal(seatOf('cat', 'idle'), null); assert.equal(seatOf('nobody', 'hum1'), null);
});

test('빠른 창: 고른 글로 시키면 "복사한 글"이라고 하지 않는다', () => {
  for (const id of ['summary', 'translate', 'reply', 'todo']) { assert.match(buildClipboardPrompt(id, '글', () => false, true), /^고른 글/); assert.match(buildClipboardPrompt(id, '글', () => false), /^복사한 글/); }
});
