'use strict';
// 처음 쓰는 사람의 대화창: 붙인 자료의 한눈에 보기, [빈칸]만 채우는 말 틀
const test = require('node:test');
const assert = require('node:assert/strict');
const { createMiniDom } = require('./helpers/minidom');
const { createGlance, MANY } = require('../app/renderer/chat/chat-glance');
const { createBlanks, createForms, blanksIn, FORMS } = require('../app/renderer/chat/chat-forms');
const { createHelpController } = require('../app/renderer/chat/chat-help');

const settle = async () => { for (let i = 0; i < 6; i += 1) await new Promise((done) => { setImmediate(done); }); };
const USUAL = [{ label: '보통', prompt: '보통' }];

function card(todos) {
  const { ui } = createMiniDom(); const box = ui.el('div', { className: 'hidden' }); const kept = []; let ids = [];
  const api = { feed: { glance: async (id) => { const left = todos.filter((t) => !kept.some((k) => k.title === t.title)); return { ok: true, item: { kind: 'mail', label: '메일', facts: ['가장 가까운 기한 1/5'], todos: left, taken: todos.length - left.length, asks: [{ label: '답장 초안', prompt: id }] } }; } } };
  const g = createGlance({ ui, api, box, onAddTodos: async (rows) => { kept.push(...rows); return true; }, onChange: () => g.draw(ids) });
  return { g, box, kept, set: async (next) => { ids = next; g.draw(ids); await settle(); }, boxes: () => box.querySelectorAll('input'), go: () => box.querySelector('.glance-go') };
}
const TODOS = [{ title: '사진 보내기', due: 'x', customer: '', when: '1/5' }, { title: '일정표 회신', due: null, customer: '고객A', when: '' }];

test('붙인 자료 하나의 할 일을 골라서 한 번에 담고, 담은 것은 다시 권하지 않는다', async () => {
  const c = card(TODOS);
  await c.set(['f1']);
  assert.match(c.box.textContent, /메일.*1\/5.*사진 보내기.*일정표 회신/);
  assert.equal(c.go().textContent, '할 일 2개 담기');
  const [first] = c.boxes(); first.checked = false; first.dispatch ? first.dispatch('change') : first.dispatchEvent({ type: 'change' });
  assert.equal(c.go().textContent, '할 일 1개 담기');
  c.go().click(); await settle();
  assert.deepEqual(c.kept, [{ title: '일정표 회신', due: null, customer: '고객A', feedId: 'f1' }]);
  assert.match(c.box.textContent, /1개를 담아 뒀어.*사진 보내기/);
  assert.equal(c.go().disabled, true, '빼기로 한 것은 빼 둔 채다');
});

test('붙인 것에 맞는 단추를 고른다. 여러 개면 묶어서 묻는 단추, 읽기 전이면 늘 있던 단추', async () => {
  const c = card(TODOS);
  assert.equal(c.g.asks(['f1'], USUAL), USUAL);
  await c.set(['f1']); assert.equal(c.g.asks(['f1'], USUAL)[0].label, '답장 초안');
  await c.set(['f1', 'f2']); assert.equal(c.g.asks(['f1', 'f2'], USUAL), MANY);
  assert.equal(c.box.textContent, ''); assert.ok(c.box.classList.contains('hidden'));
  await c.set([]); assert.ok(c.box.classList.contains('hidden'));
});

function field(text) {
  const { ui } = createMiniDom(); const input = ui.el('textarea'); const hint = ui.el('p', { className: 'hidden' });
  input.value = text; input.selectionStart = input.selectionEnd = 0;
  input.setSelectionRange = (a, b) => { input.selectionStart = a; input.selectionEnd = b; }; input.focus = () => {};
  const picked = () => input.value.slice(input.selectionStart, input.selectionEnd);
  const fire = (type, more = {}) => { const e = { type, stopped: false, prevented: false, preventDefault() { e.prevented = true; }, stopImmediatePropagation() { e.stopped = true; }, ...more }; for (const fn of heard[type] || []) fn(e); return e; };
  const heard = {}; input.addEventListener = (type, fn) => { (heard[type] = heard[type] || []).push(fn); };
  return { input, hint, blanks: createBlanks({ input, hint }), picked, fire, type: (v) => { const at = input.selectionStart; input.value = input.value.slice(0, at) + v + input.value.slice(input.selectionEnd); input.setSelectionRange(at + v.length, at + v.length); fire('input'); } };
}

test('빈칸: 첫 빈칸이 골라져 있고 Tab으로 다음에 가며, 남은 채 보내면 한 번만 붙잡는다', () => {
  const f = field('[누구]에게 [무엇]을 [언제]까지 부탁해 줘.'); f.blanks.put();
  assert.equal(f.picked(), '[누구]'); assert.equal(f.hint.classList.contains('hidden'), false);
  f.type('고객A'); assert.equal(f.fire('keydown', { key: 'Tab' }).prevented, true); assert.equal(f.picked(), '[무엇]');
  f.fire('keydown', { key: 'Tab' }); assert.equal(f.picked(), '[언제]'); f.fire('keydown', { key: 'Tab', shiftKey: true }); assert.equal(f.picked(), '[무엇]');
  assert.equal(f.blanks.hold(), true); assert.match(f.hint.textContent, /안 채운 빈칸/); assert.equal(f.picked(), '[무엇]');
  assert.equal(f.blanks.hold(), false, '한 번 더 누르면 그대로 보낸다');
});

test('빈칸: 다 채웠거나 내가 직접 친 대괄호에는 끼어들지 않는다', () => {
  const f = field('[누구]에게 써 줘'); f.blanks.put(); f.type('고객A');
  assert.equal(f.blanks.hold(), false); assert.ok(f.hint.classList.contains('hidden'));
  f.input.value = '[긴급] 회신 도와줘'; f.fire('input');
  assert.equal(f.fire('keydown', { key: 'Tab' }).prevented, false); assert.equal(f.blanks.hold(), false);
  const plain = field('빈칸 없는 말'); plain.blanks.put(); assert.equal(plain.input.selectionStart, plain.input.value.length);
});

test('말 틀마다 채울 빈칸이 있고, 할 수 있는 일에 팀의 것·내 것·틀의 것이 차례로 뜬다', async () => {
  for (const f of FORMS) assert.ok(blanksIn(f.prompt).length >= 1, f.title);
  const { ui } = createMiniDom(); const overlay = ui.el('div'); const saved = []; const picks = [];
  const forms = createForms({ ui, api: { settings: { set: async (p) => { saved.push(p); return { ok: true }; } } }, onToast: () => {}, onChange: () => help.redraw() });
  forms.set({ team: [{ title: '주간 공유', prompt: '[과제] 주간 공유 글 써줘' }], mine: ['[고객] 현황 정리해 줘', '회의 준비해 줘'] });
  const help = createHelpController({ ui, overlay, forms, onPick: (t) => picks.push(t) }); help.open();
  const text = overlay.textContent;
  assert.ok(text.indexOf('우리 팀이 자주 쓰는 말') < text.indexOf('내가 자주 쓰는 말') && text.indexOf('내가 자주 쓰는 말') < text.indexOf('빈칸만 채워 줘'));
  overlay.querySelector('.help-own').querySelectorAll('button')[1].click(); await settle();
  assert.deepEqual(saved, [{ chat: { forms: ['회의 준비해 줘'] } }]); assert.doesNotMatch(overlay.textContent, /현황 정리해/);
  overlay.querySelector('.help-own').querySelector('button').click(); assert.deepEqual(picks, ['회의 준비해 줘']);
});
