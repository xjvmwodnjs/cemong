'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createAgent } = require('../app/main/agent/loop');
const { prefetch } = require('../app/main/agent/prefetch');
const { setup, setupEngine } = require('./helpers/agent');

test('자료 선택은 명시한 ID, 최근 지시, 제목 순서로 하고 관련이 약하면 붙이지 않는다', async (t) => {
  const { store, config } = setup(t);
  const report = store.feeds.add({ title: '분기 비용 집계.md', text: '예산을 확인했어.' });
  const other = store.feeds.add({ title: '회의록', text: '분기 비용 집계' });
  const attach = (text, feedIds) => prefetch({ store, config, text, feedIds });
  assert.deepEqual((await attach('분기 비용 집계에서 합계는?')).sources, [{ id: report.id, title: report.title }]);
  assert.deepEqual((await attach('아까 준 자료 읽어줘')).sources, [{ id: other.id, title: other.title }]);
  assert.deepEqual((await attach('방금 먹인 내용', ['missing', report.id, report.id, other.id])).sources,
    [{ id: report.id, title: report.title }, { id: other.id, title: other.title }]);
  assert.equal((await attach('방금 먹인 자료들을 각각 요약해줘')).sources.length, 2);
  assert.deepEqual((await attach('회의록 작성이 어려워')).sources, []);
  assert.deepEqual((await attach('비용을 어떻게 줄여?')).sources, []);
  assert.deepEqual((await attach('이 자료', ['missing'])).sources, []);
  config.capabilities.feed = false;
  assert.deepEqual(await attach('이 자료', [report.id]), { context: '', pasted: '', sources: [] });
});

test('파일 이름을 그대로 말하면 짧고 흔한 제목이어도 그 자료를 붙인다', async (t) => {
  const { store, config } = setup(t);
  const plan = store.feeds.add({ title: '일정.eml', text: '목요일까지 회신' });
  const report = store.feeds.add({ title: '주간 보고(최종).DOCX', text: '보고 본문' });
  for (let i = 0; i < 60; i += 1) store.feeds.add({ title: `메모 ${i}`, text: '다른 글' }); // 오래된 자료여도 이름으로 찾는다
  const ids = async (text) => (await prefetch({ store, config, text })).sources.map((s) => s.id);
  assert.deepEqual(await ids('일정.eml 자료에서 할 일만 뽑아줘'), [plan.id]);
  assert.deepEqual(await ids('"일정.eml"에서 기한은?'), [plan.id]);
  assert.deepEqual(await ids('주간 보고(최종).docx를 요약해줘'), [report.id]);
  assert.deepEqual(await ids('월간일정.eml 봐줘'), []); // 이름이 다른 파일
  assert.deepEqual(await ids('일정.emlx 봐줘'), []);
  assert.deepEqual(await ids('이번 주 일정 알려줘'), []); // 흔한 낱말만으로는 붙이지 않는다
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
