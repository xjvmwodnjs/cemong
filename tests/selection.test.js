'use strict';
// 고른 글: 시킨 그때만, 허락된 창에서, 고른 글만 읽는다
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createSelection } = require('../app/main/computer/selection');
const { createChatService } = require('../app/main/care/services');
const { registerCozyIpc } = require('../app/main/care/ipc');

function make({ window = { title: '제목 없음 - 메모장', app: 'notepad' }, text = '고른 글', locked = false } = {}) {
  const kv = new Map(); let reads = 0; let warmed = 0;
  const adapter = { warm() { warmed += 1; }, async readSelection({ allow }) { const no = allow(window); if (no) return { ok: false, code: 'refused', error: no }; reads += 1; return text ? { ok: true, text, ...window } : { ok: false, code: 'none' }; } };
  const selection = createSelection({ adapter, getConfig: () => ({ computer: { apps: [] } }), store: { kv: { get: (k, d) => kv.get(k) ?? d, set: (k, v) => kv.set(k, v) } }, locked: () => locked });
  return { selection, reads: () => reads, warmed: () => warmed };
}

test('고른 글이라고 말할 때만 알아듣는다', () => {
  const { selection } = make();
  for (const t of ['고른 글 영어로 바꿔 줘', '고른 문장을 짧게 줄여 줘', '드래그한 부분 요약해 줘', '선택한 내용으로 답장 써 줘', '블록 씌운 거 할 일로 넣어 줘', '고른 글 반말 쓰지 말고 고쳐 줘', '고른 글 왜 이렇게 어색해?', '고른 문장 어떻게 번역하면 좋아?']) assert.equal(selection.wants(t), true, t);
  for (const t of ['고른 글', '메뉴 골라 줘', '글 영어로 바꿔 줘', '선택지를 정리해 줘', '고른 이유를 써 줘', '어제 고른 글 찾아 줘', '고른 글을 읽지 마', '고른 글은 절대 보내지 말아 줘', '고른 글 기능이 뭐야?', '고른 글 왜 못 읽어?', '고른 글 어떻게 써?']) assert.equal(selection.wants(t), false, t);
  assert.equal(make({ locked: true }).selection.wants('고른 글 영어로 바꿔 줘'), false);
});

test('명령창과 비밀번호 프로그램은 읽지 않고, 긴 글은 잘라 알리고, 써 본 사람만 미리 켠다', async () => {
  for (const window of [{ title: '명령 프롬프트', app: 'cmd' }, { title: 'KeePass', app: 'KeePass' }]) { const m = make({ window }); const r = await m.selection.read(); assert.deepEqual([r.ok, r.code, m.reads()], [false, 'refused', 0], window.title); }
  const m = make({ text: `  앞${'가'.repeat(21000)}\u0007` }); m.selection.warm(); assert.equal(m.warmed(), 0);
  const r = await m.selection.read(); assert.deepEqual([r.ok, r.text.length, r.truncated, r.text[0]], [true, 20000, true, '앞']); m.selection.warm(); assert.equal(m.warmed(), 1);
  assert.match((await make({ text: '' }).selection.read()).error, /끌어 고른 다음/); const l = make({ locked: true }); assert.equal((await l.selection.read()).code, 'locked'); assert.equal(l.reads(), 0);
});

test('대화: 고른 글은 자료처럼 붙이고, 사적인 글이면 보내지 않으며, 바깥에서 온 말로는 읽지 않는다', async () => {
  const runs = []; const events = [];
  const chat = (selection) => createChatService({ instant: { match: () => null }, direct: { busy: () => false, stop() {}, run: async (p) => { runs.push(p); return { ok: true }; } }, openCode: { busy: () => false, stop() {} }, useOpenCode: () => false, isMock: () => false, policyBroken: () => false, selection });
  const a = make({ text: 'Please share the log.' }); const send = (e) => events.push(e);
  await chat(a.selection).launch({ text: '고른 글 한국어로 옮겨 줘', session: 'main', send }).done; assert.equal(runs[0].clip, 'Please share the log.');
  await chat(a.selection).launch({ text: '고른 글 한국어로 옮겨 줘', outside: true, send }).done; assert.equal(runs[1].clip, undefined); assert.equal(a.reads(), 1);
  const p = make({ text: '2026년 11월 급여 명세서\n기본급 0,000,000원\n실수령액 0,000,000원\n공제 합계' }); await chat(p.selection).launch({ text: '고른 글 요약해 줘', send }).done; assert.equal(runs.length, 2); assert.equal(events.at(-1).type, 'error'); assert.equal(events.at(-1).private, true);
  await chat(make({ text: '' }).selection).launch({ text: '고른 글 요약해 줘', send }).done; assert.equal(runs.length, 2); assert.match(events.at(-1).message, /못 찾았어/);
});

test('빠른 창: 그 창이 떠 있고, 그 창에서 누른 것일 때만 고른 글을 건넨다', async () => {
  const handlers = {}; const contents = {}; let shown = false;
  registerCozyIpc((name, fn) => { handlers[name] = fn; }, { cozy: { selection: make().selection }, windows: { get: () => ({ isVisible: () => shown, webContents: contents }) } });
  assert.equal((await handlers['pick:text'](null, { sender: contents })).ok, false); shown = true;
  assert.equal((await handlers['pick:text'](null, { sender: {} })).ok, false); assert.equal((await handlers['pick:text'](null, { sender: contents })).text, '고른 글');
});

test('화면 통로: 고른 글도 누른 직후에만 읽고, 없을 때 이어서 복사한 글을 읽는 것은 한 번뿐이다', async () => {
  const calls = []; let api; const sandbox = { Date, navigator: { userActivation: { isActive: false } }, require: () => ({ contextBridge: { exposeInMainWorld: (_n, v) => { api = v; } }, ipcRenderer: { invoke: async (c) => { calls.push(c); return { ok: true }; }, on() {} }, webUtils: {} }) };
  sandbox.globalThis = sandbox; vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../app/preload/preload.js'), 'utf8'), sandbox);
  assert.equal((await api.quick.picked()).ok, false); assert.equal((await api.quick.clipboard()).ok, false); assert.deepEqual(calls, []);
  sandbox.navigator.userActivation.isActive = true; await api.quick.picked(); sandbox.navigator.userActivation.isActive = false;
  assert.equal((await api.quick.clipboard()).ok, true); assert.equal((await api.quick.clipboard()).ok, false); assert.deepEqual(calls, ['pick:text', 'quick:clipboard']);
});
