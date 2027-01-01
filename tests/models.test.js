'use strict';
// 모델 고르기와 바꾸기: 이름은 늘 불러온 목록에서만, 막히거나 늦으면 후보를 붙이고, 바꿔도 OpenCode를 다시 켜지 않는다.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createChoices, toItem } = require('../app/main/opencode/choices');
const { watchAnswer, SLOW } = require('../app/main/opencode/patience');
const { createPacer } = require('../app/main/opencode/pacer');
const { createBrain } = require('../app/main/brain');
const { DEFAULTS } = require('../app/main/config');

const mapKv = () => { const m = new Map(); return { get: (k, d) => (m.has(k) ? structuredClone(m.get(k)) : d), set: (k, v) => m.set(k, structuredClone(v)) }; };
const item = (id, name = '', output = ['text'], input = ['text']) => ({ id, name, input, output });
const LIST = [item('corp/max', 'Max'), item('corp/pro', 'Pro'), item('corp/fast', 'Fast'), item('corp/draw-image', 'Image', ['image']), item('corp/text-embedding', 'Embed'), item('elsewhere/free', 'Free')];
function setup(over = {}) {
  const config = structuredClone(DEFAULTS); let time = 1000000; let asked = 0;
  Object.assign(config.opencode, { model: 'corp/max', allowedProviders: ['corp'] });
  const c = createChoices({ kv: mapKv(), getConfig: () => config, now: () => time, load: async () => { asked += 1; return LIST; }, ...over });
  return { c, config, asked: () => asked, later: (ms) => { time += ms; } };
}

test('목록은 불러온 것에서만, 허용된 제공자의 대화 모델만 보인다', async () => {
  const s = setup();
  const r = await s.c.list();
  assert.deepEqual(r.items.map((m) => m.id), ['corp/max', 'corp/pro', 'corp/fast', 'corp/draw-image']);
  assert.deepEqual([r.now, r.items[0].now, r.items[3].picture], ['corp/max', true, true]);
  await s.c.list(); assert.equal(s.asked(), 1); // 금방 다시 열면 다시 묻지 않는다
  s.later(11 * 60000); await s.c.list(); assert.equal(s.asked(), 2);
  assert.equal(s.c.use('elsewhere/free').ok, false);
  assert.equal(s.c.use('corp/nothing').ok, false);
  assert.deepEqual(s.c.use('corp/fast'), { ok: true, patch: { opencode: { model: 'corp/fast' } }, name: 'Fast' });
});

test('막히거나 늦으면 바꿀 모델을 붙인다. 빨리 답하던 것이 먼저, 방금 막힌 것은 뒤로', async () => {
  const s = setup(); await s.c.refresh();
  s.c.note({ model: 'corp/fast', ok: true, firstMs: 900, totalMs: 2000 });
  s.c.note({ model: 'corp/pro', ok: true, firstMs: 3000, totalMs: 9000 });
  assert.deepEqual(s.c.dress({ type: 'error', kind: 'limit', message: 'm' }).swap, [{ id: 'corp/fast', name: 'Fast', firstMs: 900 }, { id: 'corp/pro', name: 'Pro', firstMs: 3000 }]);
  s.c.note({ model: 'corp/fast', ok: false, kind: 'limit' });
  assert.deepEqual(s.c.dress({ type: 'slow', message: 'm' }).swap.map((m) => m.id), ['corp/pro', 'corp/fast']);
  s.later(16 * 60000); assert.equal(s.c.dress({ type: 'slow' }).swap[0].id, 'corp/fast'); // 시간이 지나면 다시 믿는다
  for (const kind of ['auth', 'config', 'context', 'setup', 'busy', undefined]) assert.equal(s.c.dress({ type: 'error', kind }).swap, undefined, String(kind)); // 모델을 바꿔도 안 풀리는 일
  const final = { type: 'final', content: 'x' }; assert.equal(s.c.dress(final), final);
});

test('바꿀 것이 없으면 늦다는 말도 하지 않는다: 하나뿐, 회사가 정함, 사내 API', async () => {
  const one = setup({ load: async () => [LIST[0]] }); await one.c.refresh();
  assert.equal(one.c.dress({ type: 'slow' }), null);
  const e = { type: 'error', kind: 'limit' }; assert.equal(one.c.dress(e), e);
  const fixed = setup({ policy: () => ({ locked: { opencode: { model: 'corp/max' } } }) }); await fixed.c.refresh();
  assert.equal(fixed.c.dress({ type: 'slow' }), null);
  assert.equal(fixed.c.use('corp/fast').ok, false);
  const api = setup(); await api.c.refresh(); api.config.engine.kind = 'api';
  assert.equal(api.c.dress({ type: 'slow' }), null);
  assert.equal((await api.c.list()).on, false);
});

test('목록을 못 받아도 전에 받은 목록으로 바꿀 수 있다', async () => {
  let broken = false;
  const s = setup({ load: async () => { if (broken) throw new Error('down'); return LIST; } });
  await s.c.refresh(); broken = true; s.later(60 * 60000);
  assert.equal((await s.c.list(true)).items.length, 4);
  assert.equal(s.c.dress({ type: 'error', kind: 'lost' }).swap.length, 2);
});

test('저장소가 사람 이름으로 보고 가린 모델 이름은 그대로 보여 주지 않는다', async () => {
  const kv = mapKv(); const masked = { get: kv.get, set: (k, v) => kv.set(k, JSON.parse(JSON.stringify(v).replaceAll('Max', '[이름]'))) };
  const s = setup({ kv: masked }); assert.equal((await s.c.list()).items[0].name, 'Max'); // 켜 있는 동안
  const again = setup({ kv: masked, load: async () => [] }); assert.equal((await again.c.list()).items[0].name, 'max'); // 다시 켰는데 아직 못 물었다
});

test('OpenCode가 준 모델 모양을 우리 모양으로 바꾼다', () => {
  assert.deepEqual(toItem({ providerID: 'corp', id: 'a', name: 'A', capabilities: { input: ['text', 'image'], output: ['text'] } }), { id: 'corp/a', name: 'A', input: ['text', 'image'], output: ['text'] });
  assert.deepEqual(toItem({ providerID: 'corp', modelID: 'b/c' }), { id: 'corp/b/c', name: '', input: [], output: null });
});

test('기다림: 평소보다 늦으면 한 번만 알리고, 너무 조용하면 멈춘다', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'] });
  const sent = []; let halted = null;
  const slot = { send: (e) => sent.push(e), timing: () => {}, waiting: 0, active: Date.now() };
  const w = watchAnswer({ slot, quietMs: 180000, usualMs: 2000, pacer: createPacer({ getLimit: () => 0 }), halt: (e) => { halted = e; } });
  t.mock.timers.tick(SLOW.least - 1000); assert.equal(sent.length, 0);
  t.mock.timers.tick(3000); assert.deepEqual(sent.map((e) => e.type), ['slow']);
  slot.waiting = 1; t.mock.timers.tick(300000); assert.equal(halted, null); // 사람의 승인을 기다리는 동안은 세지 않는다
  slot.waiting = 0; t.mock.timers.tick(1000); assert.equal(halted.kind, 'timeout'); assert.equal(sent.length, 1);
  w.close();
});

test('되풀이해서 끊기면 기다리라고만 하지 않고 바꿀지 묻는다', () => {
  const sent = []; let halted = null;
  const slot = { send: (e) => sent.push(e), timing: () => {}, waiting: 0, active: Date.now() };
  const w = watchAnswer({ slot, quietMs: 180000, pacer: createPacer({ getLimit: () => 0 }), halt: (e) => { halted = e; } });
  w.retry({ raw: '429', attempt: 1 }); assert.deepEqual(sent.map((e) => e.type), ['waiting']);
  w.retry({ raw: '429', attempt: 2 }); w.retry({ raw: '429', attempt: 3 });
  assert.deepEqual(sent.map((e) => e.type), ['waiting', 'waiting', 'slow', 'waiting']);
  w.retry({ raw: '429', attempt: 4 }); assert.equal(halted.kind, 'limit');
  w.close();
});

test('한도에 걸린 뒤 쉬는 것은 그 모델만이다', () => {
  let time = 0; const p = createPacer({ getLimit: () => 0, now: () => time });
  p.cool(60000, 'corp/max');
  assert.deepEqual([p.coolLeft('corp/max'), p.coolLeft('corp/fast')], [60000, 0]);
  time = 60001; assert.equal(p.coolLeft('corp/max'), 0);
});

test('빠른 모델은 글만 정리하는 일에만 쓴다. 대화와 연결 확인은 고른 모델이 한다', async () => {
  const config = structuredClone(DEFAULTS); Object.assign(config.opencode, { model: 'corp/max', allowedProviders: ['corp'] });
  const seen = []; const openCode = { chat: async (p) => { seen.push(p.quick); return { content: 'ok' }; }, catalog: async () => LIST, busy: () => false };
  const brain = createBrain({ getConfig: () => config, broken: () => false, blocked: '', demo: false, link: () => null, openCode: () => openCode, registry: () => ({ specs: () => [] }), packs: {}, kv: mapKv(), onChange() {} });
  await brain.getClient().chat({ messages: [{ role: 'user', content: 'a' }], quick: true });
  await brain.getClient().chat({ messages: [{ role: 'user', content: 'a' }] });
  assert.deepEqual(seen, [true, undefined]);
  assert.equal((await brain.models.list()).items.length, 4);
  assert.equal(brain.models.use('corp/fast').ok, true);
});
