'use strict';
// 채팅으로 일을 시키는 앱에서는 "멈춰"라고 치는 것이 멈추기 단추와 같아야 한다.
const test = require('node:test');
const assert = require('node:assert/strict');
const { isStop } = require('../app/renderer/shared/stop-word');
const { createChatService } = require('../app/main/care/services');

test('멈추라는 말만 알아듣고, 다른 일을 시키는 말은 멈춤으로 보지 않는다', () => {
  for (const s of ['멈춰', '멈춰!', '그만', '그만해', '그만 해 줘', '잠깐만', '잠깐', '이제 그만', '아니 멈춰줘', '스톱', 'STOP', '중지해 줘', '취소']) assert.ok(isStop(s), s);
  for (const s of ['', '집중 그만', '회의 취소 메일 써 줘', '그만두는 사람 인수인계 정리해 줘', '잠깐 회의록 봐 줘', '멈춘 장비 목록 알려 줘', '취소된 일정 보여 줘']) assert.ok(!isStop(s), s);
});

test('하는 중에 "멈춰"라고 치면 줄을 세우지 않고 하던 일을 끊는다. 아무것도 안 할 때는 보통 말이다', async () => {
  const heard = []; let aborted = 0;
  const instant = { match: (t) => (t === '오래 걸리는 일' ? { kind: 'x' } : null), run: ({ signal }) => new Promise((r) => signal.addEventListener('abort', () => { aborted += 1; r({ ok: false }); })) };
  const engine = { busy: () => false, stop: () => false, run: async (p) => { heard.push(p.text); return { ok: true }; } };
  const chat = createChatService({ instant, direct: engine, openCode: { busy: () => false, stop: () => false }, useOpenCode: () => false, isMock: () => false, policyBroken: () => false });
  const long = chat.launch({ text: '오래 걸리는 일', session: 'main', send() {} });
  await new Promise((r) => setImmediate(r));
  assert.equal(chat.launch({ text: '다른 일', session: 'main', send() {} }).busy, true);
  assert.deepEqual(chat.launch({ text: '멈춰!', session: 'quick', send() {} }), { ok: true, stopped: true });
  await long.done; assert.equal(aborted, 1); assert.equal(chat.busy(), false);
  await chat.run({ text: '멈춰', session: 'main', send() {} }); assert.deepEqual(heard, ['멈춰']);
});
