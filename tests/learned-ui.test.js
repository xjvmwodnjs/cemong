'use strict';
// 외운 일의 화면: 답 아래 단추 → 이름 붙이기, 이번에 적을 값, 설정의 목록
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const { createMiniDom } = require('./helpers/minidom');
const { createLearnedController, sentence } = require('../app/renderer/chat/chat-learned.js');
const { createReplay } = require('../app/main/computer/replay');
const settle = async () => { for (let i = 0; i < 4; i += 1) await new Promise((done) => { setImmediate(done); }); };

function chat(api) {
  const { ui } = createMiniDom(); const sent = []; const toasts = [];
  const ctl = createLearnedController({ api: { learned: api }, ui, onSend: (t) => sent.push(t), onToast: (t) => toasts.push(t) });
  const row = ui.el('div'); const bar = ui.el('div'); bar.appendChild(ui.el('button', { text: '복사' }));
  const press = async (label) => { const b = [...bar.querySelectorAll('button'), ...row.querySelectorAll('button')].find((x) => x.textContent.startsWith(label)); assert.ok(b, `${label} 없음`); if (b.getAttribute?.('type') === 'submit' || b.type === 'submit') row.querySelector('form').dispatch('submit', { preventDefault() {} }); else b.click(); await settle(); };
  return { ui, ctl, row, bar, sent, toasts, press };
}
const draft = { ok: true, item: { id: 'a', steps: ['"품명"에 "장갑" 적기'], fields: [{ at: 0, label: '품명', value: '장갑', ask: false, must: false, why: '' }, { at: 1, label: '수량', value: '7', ask: true, must: false, why: '네가 직접 말한 글이 아니라서' }, { at: 2, label: '연락', value: '', ask: true, must: true, why: '개인정보라 외우지 않아' }] } };

test('답 아래 단추를 누르면 이름과 물어볼 칸을 정하고, 있는 이름은 한 번 더 눌러야 바꾼다', async () => {
  const calls = []; const c = chat({ draft: async () => draft, save: async (p) => { calls.push(p); return p.replace ? { ok: true, item: { name: p.name } } : { ok: false, field: 'name', exists: true, error: '이미 외운 이름이야.' }; } });
  c.ctl.keep(c.row, c.bar, { keep: 'a' });
  assert.deepEqual(c.bar.querySelectorAll('button').map((b) => b.textContent), ['이 순서 외워 두기', '복사']);
  await c.press('이 순서 외워 두기');
  const boxes = c.row.querySelectorAll('input').filter((i) => i.getAttribute('type') === 'checkbox'); assert.deepEqual(boxes.map((b) => [Boolean(b.checked), Boolean(b.disabled)]), [[false, false], [true, false], [true, true]]);
  c.row.querySelectorAll('input')[0].value = '장갑 신청'; await c.press('외워 두기');
  assert.match(c.row.textContent, /이미 외운 이름/); await c.press('바꿔서 외우기');
  assert.deepEqual(calls.map((x) => [x.id, x.name, x.ask, x.replace]), [['a', '장갑 신청', [1, 2], false], ['a', '장갑 신청', [1, 2], true]]); assert.match(c.row.textContent, /외웠어! 이제 "장갑 신청 해 줘"/);
});

test('이번에 적을 값은 사람이 말한 것과 똑같은 한 문장이 되고, 그 문장을 그대로 알아듣는다', async () => {
  const c = chat({}); c.ctl.ask(c.row, { name: '장갑 신청', fields: [{ label: '수량', last: '7', value: '' }, { label: '비고', last: '', value: '', long: true }] });
  await c.press('이대로 해 줘'); assert.equal(c.sent.length, 0, '빈칸이 있으면 보내지 않는다');
  await c.press('지난번: 7'); const [a, b] = [c.row.querySelector('input'), c.row.querySelector('textarea')]; assert.equal(a.value, '7'); b.value = "첫 줄 '중요', \"급함\"\n둘째 줄은 5로 해 줘"; await c.press('이대로 해 줘');
  const steps = [{ app: 'a', title: 't', do: 'type', target: '수량', ask: '수량' }, { app: 'a', title: 't', do: 'add', target: '비고', ask: '비고' }];
  const replay = createReplay({ tasks: {}, getConfig: () => ({ capabilities: { computer: true }, computer: { mode: 'drive', direct: true } }), learned: { list: () => [{ name: '장갑 신청', steps }], draft: () => ({ ok: false }) } });
  const got = replay.match(c.sent[0]); assert.equal(got.act, 'run'); assert.deepEqual([...got.values], [['수량', '7'], ['비고', "첫 줄 '중요', \"급함\"\n둘째 줄은 5로 해 줘"]]);
  for (const v of ["it's", '"', "'5', '6'", '「가」', '[이름 1]']) assert.equal(replay.match(sentence('장갑 신청', [{ label: '수량', value: v }, { label: '비고', value: '끝' }]))?.values.get('수량'), v, v);
});

test('고르는 칸은 목록에서 고른다', async () => {
  const c = chat({}); c.ctl.ask(c.row, { name: '분류 신청', fields: [{ label: '분류', last: '문서', value: '', options: ['장비', '문서'] }] });
  const s = c.row.querySelector('select'); assert.deepEqual(s.querySelectorAll('option').map((o) => o.textContent), ['골라 줘', '장비', '문서']);
  await c.press('이대로 해 줘'); assert.equal(c.sent.length, 0); s.value = '장비'; await c.press('이대로 해 줘'); assert.equal(c.sent[0], '"분류 신청" 해 줘. \'분류\'는 \'장비\'');
});

test('설정에서 순서를 보고, 두 번 눌러야 잊는다', async () => {
  const { ui } = createMiniDom(); let items = [{ name: '장갑 신청', steps: ['"품명" 누르기'], fields: [] }, { name: '팀 점검', team: true, steps: ['엑셀 열기'], fields: [] }]; let tell; const toasts = [];
  const window = { CEmongUI: ui, cemong: { on: (_c, fn) => { tell = fn; }, learned: { list: async () => ({ ok: true, items }), remove: async (n) => { items = items.filter((x) => x.name !== n); tell({ kind: 'learned' }); return { ok: true }; }, copy: async () => ({ ok: true }) } } };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../app/renderer/settings/settings-learned.js'), 'utf8'), { window, setTimeout: () => 0 });
  const box = window.CEmongSettingsLearned.buildLearned((t) => toasts.push(t)); await settle();
  assert.match(box.textContent, /장갑 신청 해 줘[\s\S]*팀이 넣어 줌/); const button = (t) => box.querySelectorAll('button').find((b) => b.textContent === t);
  assert.equal(box.querySelectorAll('button').length, 2, '팀이 넣어 준 일에는 단추가 없다');
  button('팀에 나눌 글로 복사').click(); await settle(); assert.match(toasts[0], /site\/learned\.json/);
  button('잊기').click(); await settle(); assert.equal(items.length, 2); button('정말 잊을래?').click(); await settle(); assert.equal(items.length, 1); assert.ok(!box.textContent.includes('장갑'));
});
