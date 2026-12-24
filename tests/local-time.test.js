'use strict';
// 저장된 때(세계 표준시)를 사람과 AI에게 이 PC의 시각으로 보여 주는지 본다. 한국의 아침 8시 30분은 저장된 글자로는 전날이다.
process.env.TZ = 'Asia/Seoul';
const test = require('node:test');
const assert = require('node:assert/strict');
const { localDay, localMinute, localTimes } = require('../app/main/localTime');
const { createTurn } = require('../app/main/agent/turn');
const { createMemory } = require('../app/main/memory');
const { openStore } = require('../app/main/store/db');

const MORNING = '2026-12-23T23:30:00.000Z';

test('아침 9시 전에 한 일이 전날로 보이지 않는다', () => {
  assert.equal(localDay(MORNING), '2026-12-24');
  assert.equal(localMinute(MORNING), '2026-12-24 08:30');
  assert.deepEqual([localDay(''), localDay('모름'), localMinute(null)], ['', '', '']);
  assert.deepEqual(localTimes({ a: [MORNING, '2026-12-23', '글 2026-12-23T23:30:00Z'], n: 1, z: null }), { a: ['2026-12-24T08:30:00+09:00', '2026-12-23', '글 2026-12-23T23:30:00Z'], n: 1, z: null });
  assert.equal(Date.parse(localTimes(MORNING)), Date.parse(MORNING), '적는 법만 다르고 같은 때다');
});

test('AI에게 주는 CE몽 자료의 때는 이곳 시각이고, 사내 서버가 준 값은 그대로 둔다', async () => {
  const tools = new Map([['mine', {}], ['theirs', { source: 'api' }]].map(([name, more]) => [name, { name, label: name, risk: 'read', capability: 'x', parameters: { type: 'object', properties: {} }, run: async () => ({ ok: true, verified: true, summary: '', data: { items: [{ createdAt: MORNING }] } }), ...more }]));
  const turn = createTurn({ registry: { get: (n) => tools.get(n) }, gate: { ask: async () => true }, bus: { emit() {} }, send() {}, ctx: { signal: new AbortController().signal } });
  const at = async (name) => (await turn.call({ id: '1', name, arguments: '{}' })).data.items[0].createdAt;
  assert.equal(await at('mine'), '2026-12-24T08:30:00+09:00');
  assert.equal(await at('theirs'), MORNING);
});

test('이력 기억에 붙는 날짜도 이곳 날짜다', () => {
  const store = openStore(':memory:');
  try {
    const mem = createMemory({ store, now: () => new Date(MORNING) });
    mem.logWork({ text: '할 일 완료: 고객A 점검', ref: 'todo:1' });
    assert.match(JSON.stringify(mem.recall({ text: '고객A 점검 언제 했지' })), /\[이력 2026-12-24\]/);
  } finally { store.close(); }
});
