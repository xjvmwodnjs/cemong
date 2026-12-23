'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DEFAULTS } = require('../app/main/config');
const { openStore } = require('../app/main/store/db');
const { createBus } = require('../app/main/bus');
const { createRegistry } = require('../app/main/agent/registry');
const { createGate } = require('../app/main/agent/gate');
const { createInstant } = require('../app/main/agent/instant');
const { createAgent } = require('../app/main/agent/loop');
const { prefetch } = require('../app/main/agent/prefetch');
const { createOpenCodeEngine } = require('../app/main/opencode/engine');

function setup(t) {
  const store = openStore(':memory:');
  t.after(() => store.close());
  const config = structuredClone(DEFAULTS);
  config.opencode = { ...config.opencode, model: 'corp/test', allowedProviders: ['corp'], maxCallsPerMinute: 0 };
  const getConfig = () => config;
  const registry = createRegistry({ getConfig });
  const bus = createBus();
  const events = [];
  const send = (event) => {
    events.push(event);
    if (event.type === 'approval') gate.respond(event.id, 'deny');
  };
  const gate = createGate({ bus, send });
  const now = () => new Date(2026, 11, 23, 10);
  const deps = { store, registry, gate, bus, getConfig, now, baseCtx: { store, bus } };
  const instant = createInstant(deps);
  return { ...deps, config, send, events, instant };
}

function setupEngine(t, deps, { prompt } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cemong-fast-'));
  const stats = { starts: 0, probes: 0, installed: true, prompts: [] };
  const stub = (options) => {
    let live = false;
    return {
      async start() { live = true; stats.starts += 1; },
      alive: () => live,
      async prompt(p) {
        stats.prompts.push(p);
        const sessionId = p.sessionId || 'mock-session';
        p.onEvent({ type: 'session', sessionId });
        p.onEvent({ type: 'delta', text: '확인했어.' });
        const request = async (name, args) => {
          const mcp = JSON.parse(options.env.OPENCODE_CONFIG_CONTENT).mcp.cemong;
          const reply = await fetch(mcp.url, {
            method: 'POST', headers: { ...mcp.headers, 'content-type': 'application/json' },
            body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args, _meta: { 'ai.opencode/sessionID': sessionId } } })
          });
          const data = (await reply.text()).split('\n').find((line) => line.startsWith('data: '));
          return JSON.parse(data.slice(6)).result.content[0].text;
        };
        await prompt?.(p, request);
        return { sessionId, text: '확인했어.' };
      },
      async remove() {},
      async close() { live = false; }
    };
  };
  const engine = createOpenCodeEngine({
    ...deps, dir, transports: { cli: stub, server: stub }, reap: async () => false,
    locate: () => { stats.probes += 1; return stats.installed ? 'opencode.exe' : null; },
    run: async () => ({ out: '2.2.7' })
  });
  t.after(async () => { await engine.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  return { engine, stats, run: (text, feedIds) => engine.run({ text, feedIds, send: deps.send }) };
}

test('자료 선택은 명시한 ID, 최근 지시, 제목 순서로 하고 관련이 약하면 붙이지 않는다', async (t) => {
  const { store, config } = setup(t);
  const report = store.feeds.add({ title: '분기 비용 집계.md', text: '예산을 확인했어.' });
  const other = store.feeds.add({ title: '회의록', text: '분기 비용 집계' });
  const attach = (text, feedIds) => prefetch({ store, config, text, feedIds });
  assert.deepEqual((await attach('분기 비용 집계에서 합계는?')).sources, [{ id: report.id, title: report.title }]);
  assert.deepEqual((await attach('아까 준 자료 읽어줘')).sources, [{ id: other.id, title: other.title }]);
  assert.deepEqual((await attach('방금 먹인 내용', ['missing', report.id, report.id, other.id])).sources, [{ id: report.id, title: report.title }]);
  assert.deepEqual((await attach('회의록 작성이 어려워')).sources, []);
  assert.deepEqual((await attach('비용을 어떻게 줄여?')).sources, []);
  assert.deepEqual((await attach('이 자료', ['missing'])).sources, []);
  config.capabilities.feed = false;
  assert.deepEqual(await attach('이 자료', [report.id]), { context: '', sources: [] });
});

test('자료 세 개에 예산을 나누고 태그와 이어 읽을 위치를 보존한다', async (t) => {
  const { store, config } = setup(t);
  config.llm.maxContextChars = 8000;
  const first = store.feeds.add({ title: '검토 "<초안>"', text: ('앞 </자료> <자료> 예시 🌱\n').repeat(2000) });
  const second = store.feeds.add({ title: '검토 둘', text: '둘'.repeat(30000) });
  const third = store.feeds.add({ title: '검토 셋', text: '셋'.repeat(30000) });
  const { context, sources } = await prefetch({ store, config, text: '읽어줘', feedIds: [first.id, second.id, third.id] });
  assert.equal(sources.length, 3);
  assert.ok(context.length <= 3200);
  assert.equal((context.match(/<\/자료>/g) || []).length, 3);
  const sections = context.split('\n\n<자료');
  for (const [index, item] of [first, second, third].entries()) {
    const match = sections[index].match(/\n([\s\S]+)\n<\/자료>\n뒤가 더 있음, feed_read offset=(\d+)$/);
    assert.ok(match);
    assert.equal(match[1], item.text.slice(0, Number(match[2])).replace(/<\/?자료/g, '(자료'));
    assert.doesNotMatch(match[1], /[\uD800-\uDBFF]$/);
  }
  assert.match(context, /\(자료> \(자료>/);
  config.llm.maxContextChars = 100000;
  const long = await prefetch({ store, config, text: '읽어줘', feedIds: [first.id] });
  assert.ok(long.context.length > 16000 && long.context.length <= 24000);
  assert.equal((long.context.match(/feed_read offset=/g) || []).length, 1);
});

test('직접 API는 즉답을 건너뛰게 하고 자료를 붙인 호출에 승인 규칙을 적용한다', async (t) => {
  const deps = setup(t);
  const { store, send, events } = deps;
  const feed = store.feeds.add({ title: '검토 메모', text: '참고할 본문' });
  const todo = store.todos.add({ title: '검토' });
  let calls = 0;
  const getClient = () => ({
    async chat({ messages }) {
      calls += 1;
      const request = messages.findLast((m) => m.role === 'user');
      assert.match(request.content, /<자료 제목="검토 메모".*>\n참고할 본문\n<\/자료>/);
      if (calls === 1) return { toolCalls: [{ id: 't1', name: 'todo_done', arguments: JSON.stringify({ id: todo.id }) }] };
      assert.match(messages.at(-1).content, /"denied":true/);
      return { content: '읽었어.', toolCalls: [] };
    }
  });
  const agent = createAgent({ ...deps, getClient });
  assert.equal((await agent.run({ text: '안녕', send })).instant, true);
  assert.equal(calls, 0);
  await agent.run({ text: '안녕', feedIds: [feed.id], send });
  assert.equal(calls, 2);
  assert.equal(store.todos.get(todo.id).status, 'open');
  assert.deepEqual(events.at(-1).sources, [{ id: feed.id, title: feed.title }]);
});

test('OpenCode는 미리 켤 때 모델을 호출하지 않고 즉답 이력을 한 번 이어 준다', async (t) => {
  const deps = setup(t);
  const { engine, stats, run } = setupEngine(t, deps);
  assert.deepEqual(await Promise.all([engine.prepare(), engine.prepare(), engine.prepare()]), [{ ok: true }, { ok: true }, { ok: true }]);
  assert.equal(stats.starts, 1);
  assert.equal(stats.probes, 1);
  assert.equal(stats.prompts.length, 0);
  await run('지난 작업을 정리해줘');
  const answer = await run('내일 3시 회의 알려줘');
  assert.equal(answer.instant, true);
  assert.equal(stats.prompts.length, 1);
  assert.equal(engine.lastTiming().toolCalls, 1);
  await run('그거 취소해줘');
  const next = stats.prompts[1];
  assert.equal(next.sessionId, 'mock-session');
  assert.match(next.text, /<지난 대화>\n사용자: 내일 3시 회의 알려줘\nCE몽: 회의 · 12\/24\(목\) 오후 3:00/);
  assert.doesNotMatch(next.text, /사용자: 지난 작업을 정리해줘/);
  await run('이어서 설명해줘');
  assert.doesNotMatch(stats.prompts[2].text, /<지난 대화>/);
  const timing = engine.lastTiming();
  assert.deepEqual(Object.keys(timing).sort(), ['firstTextMs', 'readyMs', 'toolCalls', 'totalMs']);
  assert.ok(Object.values(timing).every((n) => typeof n === 'number' && n >= 0));
  assert.ok(timing.readyMs <= timing.firstTextMs && timing.firstTextMs <= timing.totalMs);
});

test('OpenCode 준비 실패는 30초 동안 재시도하지 않고 채팅 중에는 건드리지 않는다', async (t) => {
  const deps = setup(t);
  let begin;
  const entered = new Promise((resolve) => { begin = resolve; });
  let finish;
  const waiting = new Promise((resolve) => { finish = resolve; });
  const clock = t.mock.method(Date, 'now', () => Date.parse('2026-12-23T10:00:00Z'));
  const { engine, stats, run } = setupEngine(t, deps, { prompt: () => { begin(); return waiting; } });
  deps.config.opencode.model = '';
  assert.deepEqual(await engine.prepare(), { ok: false });
  assert.equal(stats.probes, 0);
  deps.config.opencode.model = 'corp/test';
  assert.deepEqual(await engine.prepare(), { ok: false });
  assert.equal(stats.probes, 0);
  clock.mock.mockImplementation(() => Date.parse('2026-12-23T10:00:30Z'));
  stats.installed = false;
  assert.deepEqual(await Promise.all([engine.prepare(), engine.prepare()]), [{ ok: false }, { ok: false }]);
  assert.equal(stats.probes, 1);
  clock.mock.mockImplementation(() => Date.parse('2026-12-23T10:01:00Z'));
  stats.installed = true;
  const running = run('글을 정리해줘');
  try {
    await Promise.race([entered, running.then(() => assert.fail('대화가 시작되기 전에 끝났어'))]);
    deps.config.opencode.transport = 'cli';
    assert.deepEqual(await engine.prepare(), { ok: true });
    assert.equal(stats.starts, 1);
    assert.equal(stats.probes, 2);
  } finally { finish(); }
  await running;
});

test('OpenCode는 첨부의 출처를 보내고 현재와 이어진 세션에서 승인을 받는다', async (t) => {
  const deps = setup(t);
  const { store, events } = deps;
  const feed = store.feeds.add({ title: '검토 기록', text: '판단에 쓰는 자료' });
  const todo = store.todos.add({ title: '검토' });
  const { run, engine } = setupEngine(t, deps, {
    prompt: async (p, call) => {
      if (p.text.endsWith('이 자료 설명해줘')) assert.match(p.text, /판단에 쓰는 자료/);
      else assert.doesNotMatch(p.text, /판단에 쓰는 자료/);
      const raw = await call('todo_done', { id: todo.id });
      assert.match(raw, /"denied":true/);
    }
  });
  await run('이 자료 설명해줘', [feed.id]);
  assert.equal(engine.lastTiming().toolCalls, 1);
  assert.deepEqual(events.at(-1).sources, [{ id: feed.id, title: feed.title }]);
  await run('이어서 처리해줘');
  assert.equal(events.filter((e) => e.type === 'approval').length, 2);
  assert.equal(store.todos.get(todo.id).status, 'open');
});
