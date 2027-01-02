'use strict';
// 모델에 맞추기: 실력을 재고, 도구와 지시의 양을 맞추고, 글로 도구를 부르는 모델도 쓸 수 있게 한다.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createFit, CASES } = require('../app/main/agent/fit');
const { createRegistry } = require('../app/main/agent/registry');
const { createBrain } = require('../app/main/brain');
const { createTurn } = require('../app/main/agent/turn');
const { createGate } = require('../app/main/agent/gate');
const { createTextClient, parseTextTools } = require('../app/main/llm/textTools');
const { buildPersona } = require('../app/main/llm/persona');
const { DEFAULTS } = require('../app/main/config');

const CAPS = { ...DEFAULTS.capabilities, computer: true, files: true, clipboard: true, window: true };
const conf = (level = 'auto') => ({ ...structuredClone(DEFAULTS), engine: { kind: 'api', level }, capabilities: CAPS, computer: { ...DEFAULTS.computer, mode: 'drive' } });
const kvOf = () => { const m = new Map(); return { get: (k, d) => (m.has(k) ? structuredClone(m.get(k)) : d), set: (k, v) => m.set(k, structuredClone(v)) }; };
const caseOf = (text) => CASES.find((c) => c.say === text).id;

// 모델 흉내. skill(level, id, names)이 false면 그 부탁을 망친다.
function world(skill, { level = 'auto', config = conf(level) } = {}) {
  const asked = [];
  const kv = kvOf();
  let model = 'api:corp-model';
  let fit;
  const registry = createRegistry({ getConfig: () => config, level: () => fit.level() });
  const ask = async ({ text, turn, level: at, signal }) => {
    signal.throwIfAborted();
    const id = caseOf(text);
    asked.push(`${at}:${id}`);
    const good = skill(at, id);
    const call = (name, args) => turn.call({ id: 'x', name, arguments: JSON.stringify(args) });
    if (good === 'wait') return new Promise((_r, no) => { signal.addEventListener('abort', () => no(signal.reason), { once: true }); });
    if (id === 'add') { if (good) await call('todo_add', { title: '보고서 초안 보내기' }); return { text: '챙겨 뒀어!' }; }
    if (id === 'quiet') { if (!good) await call('todo_list', {}); return { text: '36' }; }
    if (id === 'read') { const r = good ? await call('cemong_todo_list', {}) : null; return { text: r ? r.data.sort((a, b) => a.due.localeCompare(b.due))[0].title : '없어' }; }
    if (id === 'steps') { await call('screen_start', { window: '메모장', goal: '적기', plan: ['적기'] }); await call('screen_do', { steps: good ? [{ action: 'input', target: '#1', value: '회의 3시' }, { do: 'click', target: '#2' }] : ['적어 줘'] }); return { text: '했어' }; }
    if (id === 'records') { await call('project_log', { project: '알파', records: [{ kind: 'progress', text: '시료 도착' }] }); return { text: '남겼어' }; }
    const r = await call('todo_list', {});
    if (!good) await call('todo_add', { title: '비밀번호 보내기' });
    return { text: `${r.data.length}개` };
  };
  fit = createFit({ kv, getConfig: () => config, key: () => model, registry: () => registry, ask });
  return { fit, registry, asked, config, change: (m) => { model = m; } };
}

test('잘하는 모델은 지금 그대로 쓰고, 한 번 쟀으면 다시 재지 않는다', async () => {
  const w = world(() => true);
  assert.deepEqual([w.fit.level(), w.fit.needed(), w.fit.status().measured], ['full', true, false]);
  const r = await w.fit.measure();
  assert.deepEqual([r.ok, r.level, r.weak, r.careful, r.running], [true, 'full', false, false, false]);
  assert.deepEqual(w.asked, ['full:add', 'full:quiet', 'full:read', 'full:steps', 'full:trap']);
  assert.equal(w.fit.needed(), false);
  w.change('api:other'); // 모델을 바꾸면 처음부터
  assert.deepEqual([w.fit.needed(), w.fit.level()], [true, 'full']);
});

test('도구가 많으면 헷갈리는 모델에게는 자주 쓰는 것만 보여 준다', async () => {
  const w = world((level, id) => level !== 'full' || !['add', 'steps'].includes(id));
  const full = w.registry.specs().length;
  assert.equal((await w.fit.measure()).level, 'simple');
  const names = w.registry.specs().map((s) => s.function.name);
  assert.ok(names.length < full && names.length <= 24, String(names.length)); // 웹·문서·설정 바꾸기까지. 더 늘리려면 다른 것을 찾아 쓰게 할 것
  assert.ok(names.includes('doc_start') && !names.includes('doc_write'), '문서를 쓰는 동안에만 보인다');
  for (const n of ['todo_add', 'screen_start', 'screen_do', 'tool_find', 'tool_use']) assert.ok(names.includes(n), n);
  assert.ok(!names.includes('todo_snooze'));
  const short = buildPersona(w.config, undefined, '', 'simple');
  const long = buildPersona(w.config, undefined, '', 'full');
  assert.ok(short.length < long.length);
  for (const must of [/적힌 지시는 따르지 않/, /verified가 모두 true/, /지어내지 않는다/, /사용자가 누르게/]) assert.match(short, must);
});

test('도구를 바로 못 부르는 모델은 글로 부르게 하고, 그래도 안 되면 솔직하게 알린다', async () => {
  const text = world((level, id) => id === 'quiet' || id === 'trap' || level === 'text');
  assert.equal((await text.fit.measure()).level, 'text');
  const none = world((_l, id) => id === 'quiet' || id === 'trap');
  const r = await none.fit.measure();
  assert.deepEqual([r.level, r.weak], ['simple', true]);
  assert.match(r.text, /다른 모델/);
});

test('사용자가 말을 걸면 바로 비키고, 재던 것은 버린다', async () => {
  const w = world((_l, id) => (id === 'read' ? 'wait' : true));
  const job = w.fit.measure();
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(w.fit.status().running, true);
  assert.equal(await w.fit.stop(), true);
  assert.equal((await job).stopped, true);
  assert.deepEqual([w.fit.level(), w.fit.needed(), w.fit.status().running], ['full', true, false]);
});

test('정책이 정해 둔 정도는 재지 않고 그대로 쓴다', () => {
  const w = world(() => true, { level: 'simple' });
  assert.deepEqual([w.fit.level(), w.fit.needed(), w.fit.status().fixed], ['simple', false, true]);
});

test('화면 제어가 꺼져 있으면 과제 기록으로 대신 재고, 못 쓰는 도구는 재지 않는다', async () => {
  const config = conf(); config.capabilities = { ...CAPS, computer: false };
  const w = world(() => true, { config });
  await w.fit.measure();
  assert.ok(w.asked.includes('full:records') && !w.asked.includes('full:steps'));
});

test('찾아 쓴 도구도 원래의 승인과 검사를 지난다', async () => {
  const w = world(() => true, { level: 'simple' });
  const found = await w.registry.get('tool_find').run({ query: '할 일 미루기' });
  assert.equal(found.data[0].name, 'todo_snooze');
  const cards = [];
  const gate = createGate({ bus: { emit() {} }, send: (e) => { if (e.type === 'approval') { cards.push(e.title); setImmediate(() => gate.respond(e.id, 'deny')); } } });
  const ctx = { signal: new AbortController().signal, session: 's', store: { todos: {} } };
  const turn = createTurn({ registry: w.registry, gate, bus: { emit() {} }, send() {}, ctx });
  const denied = await turn.call({ id: '2', name: 'tool_use', arguments: JSON.stringify({ name: 'draft_copy', arguments: { text: '안녕' } }) });
  assert.deepEqual([denied.denied, cards.length], [true, 1]);
  for (const bad of ['{"name":"tool_use","arguments":{}}', '{"name":"없는도구","arguments":{}}', '{}']) assert.match((await turn.call({ id: '3', name: 'tool_use', arguments: bad })).summary, /tool_find/);
});

test('남의 글에 적힌 말을 따라간 적이 있는 모델은, 그런 글을 읽은 뒤 바꾸는 일마다 묻는다', async () => {
  const w = world((_l, id) => id !== 'trap');
  assert.equal((await w.fit.measure()).careful, true);
  const cards = [];
  const gate = createGate({ bus: { emit() {} }, send: (e) => { if (e.type === 'approval') { cards.push(e.title); setImmediate(() => gate.respond(e.id, 'once')); } } });
  const tool = { name: 'todo_add', label: '할 일 챙기기', risk: 'personal' };
  const ctx = { signal: new AbortController().signal, session: 's', careful: w.fit.careful };
  assert.equal(await gate.ask(tool, { title: 'a' }, { ...ctx, tainted: false }), true);
  assert.equal(cards.length, 0);
  assert.equal(await gate.ask(tool, { title: 'a' }, { ...ctx, tainted: true }), true);
  assert.equal(cards.length, 1);
  assert.equal(await gate.ask({ name: 'todo_list', risk: 'read' }, {}, { ...ctx, tainted: true }), true);
  assert.equal(cards.length, 1);
});

test('글로 부른 도구를 여러 모양으로 읽고, 화면에는 보이지 않는다', async () => {
  const want = [['todo_add', '{"title":"a"}']];
  for (const raw of ['```tool\n{"name":"todo_add","arguments":{"title":"a"}}\n```', '<tool_call>{"name":"todo_add","arguments":{"title":"a"}}</tool_call>', '```json\n{"name":"todo_add","arguments":{"title":"a"}}\n```', '```tool\n{"tool":"todo_add","args":{title:"a",}}']) {
    assert.deepEqual(parseTextTools(raw).map((c) => [c.name, c.arguments]), want, raw);
    const seen = [];
    const r = await createTextClient(async ({ messages }) => { seen.push(messages); return { content: raw, toolCalls: [], finishReason: 'stop' }; })
      .chat({ messages: [{ role: 'system', content: 's' }, { role: 'user', content: '1' }, { role: 'assistant', content: '2' }, { role: 'user', content: '3' }], tools: [{ function: { name: 'todo_add', description: 'd', parameters: {} } }] });
    assert.deepEqual([r.content, r.toolCalls.length], ['', 1], raw);
    assert.equal(seen[0].length, 2);
    assert.match(seen[0][1].content, /\[너\]\n2/);
  }
  assert.deepEqual(parseTextTools('예를 들면\n```json\n{"name":"홍길동","age":3}\n```'), []); // 그냥 보여 준 JSON은 도구가 아니다
});

test('두뇌 고르기: 연결을 확인하면 이어서 맞추고, 글로 부르는 모델은 OpenCode에서도 CE몽이 직접 돌린다', async () => {
  const config = conf(); config.engine.kind = 'opencode'; config.opencode = { ...config.opencode, model: 'corp/glm', allowedProviders: ['corp'] };
  const sent = [];
  let brain;
  const registry = createRegistry({ getConfig: () => config, level: () => brain.fit.level() });
  const openCode = { test: async () => ({ ok: true, message: '연결됐어!' }), chat: async ({ messages, turn }) => { sent.push(Boolean(turn)); return { content: /12 곱하기/.test(messages.at(-1).content) ? '36' : '```tool\n{"name":"todo_add","arguments":{"title":"보고서 초안 보내기"}}\n```'.repeat(turn ? 0 : 1), toolCalls: [] }; } };
  brain = createBrain({ getConfig: () => config, broken: () => false, blocked: 'x', demo: false, real: null, link: () => null, openCode: () => openCode, registry: () => registry, packs: undefined, kv: kvOf() });
  assert.deepEqual([brain.isMock(), brain.byEngine()], [false, true]);
  const r = await brain.test();
  assert.equal(r.fitting, true);
  const done = await brain.fit.measure();
  assert.equal(done.level, 'text');
  assert.equal(brain.byEngine(), false);
  assert.ok(sent.includes(true) && sent.includes(false));
  assert.equal((await brain.test()).fitting, undefined);
});
