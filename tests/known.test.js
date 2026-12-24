'use strict';
// 사내 연결의 조회 도구: 넘기는 값이 사용자의 말이나 그 서버의 글에서 왔으면 묻지 않고, 다른 데서 온 값이면 묻는다.
const assert = require('node:assert/strict');
const test = require('node:test');
const { createGate } = require('../app/main/agent/gate');
const { createTurn } = require('../app/main/agent/turn');
const { createKnown } = require('../app/main/agent/known');
const { openStore } = require('../app/main/store/db');

const tool = (name, source, properties, data = '') => ({ name, source, label: name, description: '이슈를 본다. status는 open이나 closed', risk: 'read', capability: 'connections', confirmAfterReading: true,
  parameters: { type: 'object', properties }, preview: (args) => ({ title: name, body: JSON.stringify(args), bind: { tool: name } }),
  run: async (args, ctx) => ({ ok: true, verified: true, summary: '봤어', data: ctx.tainted && ctx.approved?.tool !== name ? '승인 묶음 없음' : `<자료>${data}</자료>` }) });
const text = { q: { type: 'string' }, id: { type: 'string' }, status: { type: 'string' }, n: { type: 'integer' }, since: { type: 'string' }, more: { type: 'object' }, tags: { type: 'array', items: { type: 'string' } } };

function setup({ asked = '고객A가 보낸 메일 중 급한 것 찾아줘', unattended = false } = {}) {
  const cards = [];
  let gate = null;
  gate = createGate({ bus: { emit() {} }, send: (e) => { if (e.type === 'approval') { cards.push(e); setImmediate(() => gate.respond(e.id, 'deny')); } } });
  const list = [tool('api_mail', 'mail', text, '{"id":"AAMk/x+9=","title":"샘플 일정","from":"고객A"}'), tool('api_issue', 'issue', text, 'ISS-101'),
    { name: 'mem', label: '기억', description: '기억', risk: 'read', capability: 'memory', parameters: { type: 'object', properties: {} }, run: async () => ({ ok: true, verified: true, summary: '', data: '<자료>비밀번호는 바나나우유</자료>' }) }];
  const ctx = { session: 'main', asked, unattended, tainted: false, signal: new AbortController().signal };
  const make = () => createTurn({ registry: { get: (name) => list.find((t) => t.name === name) || null }, gate, bus: { emit() {} }, send() {}, ctx });
  let turn = make();
  return { cards, gate, ctx, again() { turn = make(); }, call: (name, args) => turn.call({ id: '1', name, arguments: JSON.stringify(args) }) };
}

test('목록에서 받은 번호로 본문을 읽는 것은 묻지 않는다', async () => {
  const s = setup();
  assert.equal((await s.call('api_mail', { since: '2026-12-24T00:00:00Z', n: 20 })).ok, true);
  assert.equal(s.ctx.tainted, true);
  const one = await s.call('api_mail', { id: 'AAMk/x+9=' });
  assert.equal(one.ok, true);
  assert.doesNotMatch(one.data, /승인 묶음 없음/, '묻지 않아도 승인한 것과 같은 묶음이 있어야 연결이 받아 준다');
  assert.equal((await s.call('api_issue', { q: '고객A 급한', status: 'open' })).ok, true, '사용자가 한 말과 도구 설명에 있는 말');
  assert.equal(s.cards.length, 0);
});

test('다른 자료나 기억에서 온 값은 묻고, 거절하면 보내지 않는다', async () => {
  const s = setup();
  await s.call('api_mail', {});
  await s.call('mem', {});
  for (const args of [{ q: '바나나우유' }, { id: 'AAMk/x+9=' }, { more: { 바나나우유: true } }, { tags: ['고객A', '바나나우유'] }, { n: 123456 }, { q: '고 객 A 바 나' }]) {
    assert.equal((await s.call('api_issue', args)).ok, false, JSON.stringify(args));
  }
  assert.equal(s.cards.length, 6, '메일 서버가 준 번호도 다른 서버로 보낼 때는 묻는다');
  assert.equal((await s.call('api_issue', { tags: Array.from({ length: 20 }, () => 'open') })).ok, false, '값이 너무 많으면 묻는다');
});

test('볼 사람이 없으면 묻지도 기다리지도 않고 넘어간다', async () => {
  const s = setup({ unattended: true });
  await s.call('api_mail', {});
  await s.call('mem', {});
  const r = await s.call('api_issue', { q: '바나나우유' });
  assert.equal(r.ok, false);
  assert.match(r.summary, /보고 있지 않아/);
  assert.equal((await s.call('api_mail', { id: 'AAMk/x+9=' })).ok, true, '당연한 흐름은 이어 간다');
  assert.equal(s.cards.length, 0);
  assert.equal(s.gate.pending(), 0);
});

test('붙여 넣은 긴 글은 사용자의 말로 치지 않고, 대화를 지우면 잊는다', async () => {
  const s = setup({ asked: `${'메일 내용 '.repeat(300)} 바나나우유` });
  await s.call('api_mail', {});
  assert.equal((await s.call('api_issue', { q: '바나나우유' })).ok, false);
  assert.equal((await s.call('api_mail', { q: '샘플 일정' })).ok, true);
  s.gate.clearSession('main');
  s.again();
  assert.equal((await s.call('api_mail', { q: '샘플 일정' })).ok, false);
});

test('뜻을 숨겨 보내는 값은 알아보고 묻는다', async () => {
  const s = setup({ asked: '비밀번호 같은 건 말고 alpha beta 이슈만 보여줘' });
  await s.call('api_mail', {});
  const bad = [{ q: 'be al' }, { q: ':;,||' }, { q: 'object' }, { q: 'aLpHa' }, { id: 'AaMk/x+9=' }, { id: 'AMk/x' }, { n: -3 },
    { since: '2026-99-99T99:99:99Z' }, { since: '2026-12-24T01:02:03.123456789Z' }, { q: 'alpha;;,|beta' }, { q: 'alpha  beta' }, { tags: ['고', '객'] }, { q: '비 밀 번 호' }];
  for (const args of bad) assert.equal((await s.call('api_mail', args)).ok, false, JSON.stringify(args));
  assert.equal(s.cards.length, bad.length);
  for (const args of [{ q: 'Alpha beta' }, { q: 'ALPHA' }, { id: 'AAMk/x+9=' }, { q: '샘플 일정' }, { q: '고객A' }, { status: 'closed' }]) assert.equal((await s.call('api_mail', args)).ok, true, JSON.stringify(args));
});

test('작은 수와 날짜로 조금씩 나눠 보내는 것도 몇 번까지만 그냥 보낸다', async () => {
  const s = setup();
  await s.call('api_mail', {});
  const go = async () => { let ok = 0; for (let n = 11; n <= 30; n += 1) if ((await s.call('api_issue', { n })).ok) ok += 1; return ok; };
  assert.equal(await go(), 12);
  s.ctx.asked = '다음 쪽도 보여줘';
  s.again();
  assert.equal((await s.call('api_issue', { n: 77 })).ok, true, '사용자가 다시 물으면 새로 센다');
  const known = createKnown();
  const tool = { source: 'mail', description: '', parameters: { type: 'object', properties: { id: { type: 'integer' }, q: { type: 'string' } } } };
  known.learn('main', 'mail', '{"items":[{"id":7},{"id":123456}]}');
  known.learn('main', '', '담당자는 김하늘. 찾아줘!');
  for (let i = 0; i < 20; i += 1) assert.ok(known.covers('main', tool, { id: 7 }) && known.covers('main', tool, { id: 123456 }), '목록에 있는 번호는 세지 않는다');
  assert.ok(known.covers('main', tool, { q: '김하늘' }), '문장 끝 부호가 붙어도 알아본다');
  assert.equal(known.covers('main', tool, { id: 12345 }), false);
});

test('도구가 정하지 않은 칸을 지어내면 묻는다', async () => {
  const known = createKnown();
  known.learn('main', '', '이슈 보여줘');
  assert.equal(known.covers('main', { description: '이슈', parameters: { type: 'object' } }, { 바나나우유: {} }), false);
  assert.equal(known.covers('main', { description: '이슈', parameters: { type: 'object', properties: { a: { type: 'object' } } } }, { a: { 바나나우유: true } }), false);
  assert.equal(known.covers('main', { description: '이슈', parameters: { type: 'object', properties: { x: { type: 'number' } } } }, { x: 19.123456789 }), false);
  assert.equal(known.covers('main', { description: '이슈', parameters: { type: 'object', properties: { status: { type: 'string', enum: ['in progress'] } } } }, { status: 'in progress' }), true);
});

test('기억하는 양에 끝이 있고, 큰 글에서도 빠르다', () => {
  const known = createKnown();
  const big = Array.from({ length: 40000 }, (_, i) => `낱말${i}번`).join(' ');
  known.learn('main', 'mail', big);
  const t = performance.now();
  const properties = { tags: { type: 'array', items: { type: 'string' } } };
  for (let i = 0; i < 20; i += 1) known.covers('main', { source: 'mail', description: '', parameters: { type: 'object', properties } }, { tags: Array.from({ length: 12 }, () => '낱말39999 낱말39998 낱말39997 낱말39996') });
  assert.ok(performance.now() - t < 1500);
  for (let i = 0; i < 40; i += 1) known.learn(`talk${i}`, 'mail', '글');
  assert.equal(known.covers('main', { source: 'mail', description: '', parameters: { type: 'object', properties } }, { tags: ['낱말39999번'] }), false, '오래된 대화는 잊는다');
});

test('사람이 버튼을 눌러 시작한 조회는 물어볼 수 있다', async () => {
  const s = setup({ unattended: true });
  s.ctx.watched = true;
  await s.call('api_mail', {});
  assert.equal((await s.call('api_issue', { q: '바나나우유' })).ok, false);
  assert.equal(s.cards.length, 1);
});

test('최근 자료를 훑을 때는 짧게 많이 준다', async () => {
  const store = openStore(':memory:');
  const search = require('../app/main/agent/tools/feed').find((t) => t.name === 'feed_search');
  for (let i = 0; i < 15; i += 1) store.feeds.add({ title: `샘플 일정 ${i}`, text: `내일까지 ${i}번째 ${'가'.repeat(900)}`, kind: 'mail', source: '메일', hash: `h${i}` });
  const recent = (await search.run({}, { store })).data;
  assert.equal(recent.match(/<자료 /g).length, 12);
  assert.ok(recent.length < 12 * 420);
  assert.match((await search.run({ query: '급한' }, { store })).data, /검색어를 비우고/);
  store.close();
});
