'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createClient, endpoint } = require('../app/main/llm/client');
const { createGuardedFetch, isAllowed } = require('../app/main/netGuard');
const { createThinkFilter } = require('../app/main/llm/textTools');
const { DEFAULTS } = require('../app/main/config');
const { startFake, sse } = require('./fakeLlm');

const TOOLS = [{ type: 'function', function: { name: 'todo_add', description: 'd', parameters: { type: 'object' } } }];
const make = (url, extra = {}) => {
  const cfg = { ...DEFAULTS, llm: { ...DEFAULTS.llm, baseUrl: url, model: 'glm-test', ...extra } };
  return createClient({ fetch: createGuardedFetch({ fetch, getBaseUrl: () => url }), getConfig: () => cfg, getApiKey: () => 'k-1' });
};

test('추론과 본문을 나누고, 조각난 도구 호출을 이어 붙인다', async () => {
  const s = await startFake(({ res }) => sse(res, [
    { reasoning_content: '생각' }, { content: '좋아' },
    { tool_calls: [{ index: 0, id: 'c1', function: { name: 'todo_add', arguments: '{"tit' } }] },
    { tool_calls: [{ index: 0, function: { arguments: 'le":"가"}' } }] }
  ], 'tool_calls'));
  const r = await make(s.url).chat({ messages: [{ role: 'user', content: 'hi' }], tools: TOOLS });
  assert.equal(r.reasoning, '생각'); assert.equal(r.content, '좋아');
  assert.deepEqual(r.toolCalls, [{ id: 'c1', name: 'todo_add', arguments: '{"title":"가"}' }]);
  assert.equal(s.requests[0].headers.authorization, 'Bearer k-1');
  await s.close();
});

test('tools를 거절하는 서버면 글 방식으로 바꾸고 다음부터 기억한다', async () => {
  const s = await startFake(({ body, res }) => {
    if (body.tools) { res.writeHead(400); return res.end('{}'); }
    return sse(res, [{ content: '```to' }, { content: 'ol\n{"name":"todo_add","arguments":{"title":"나"}}\n```' }]);
  });
  const c = make(s.url);
  const seen = [];
  const r = await c.chat({ messages: [{ role: 'user', content: 'hi' }], tools: TOOLS, onEvent: (e) => seen.push(e) });
  assert.equal(r.toolCalls[0].name, 'todo_add'); assert.equal(r.content, '');
  assert.deepEqual(seen, [], '도구 글은 화면에 보이지 않는다');
  await c.chat({ messages: [{ role: 'user', content: 'hi' }], tools: TOOLS });
  assert.equal(s.requests.length, 3);
  await s.close();
});

test('<think>가 어디서 잘려도 본문에 새지 않는다', () => {
  const src = '<think>비밀</think>안녕 a<b';
  for (let cut = 1; cut < src.length; cut += 1) {
    let text = ''; let think = '';
    const f = createThinkFilter({ onText: (x) => { text += x; }, onThink: (x) => { think += x; } });
    f.push(src.slice(0, cut)); f.push(src.slice(cut)); f.end();
    assert.equal(text, '안녕 a<b'); assert.equal(think, '비밀');
  }
});

test('끊긴 답은 완성된 답으로 치지 않는다', async () => {
  const s = await startFake(({ res }) => { res.writeHead(200, { 'content-type': 'text/event-stream' }); res.end('data: {"choices":[{"delta":{"content":"반쯤"}}]}\n\n'); });
  await assert.rejects(make(s.url).chat({ messages: [] }), /끊겼어/);
  await s.close();
});

test('오류 문구에 서버 원문을 넣지 않고, 스트림을 안 쓰는 서버도 읽는다', async () => {
  const s = await startFake(({ res, n }) => {
    if (n === 1) { res.writeHead(401); return res.end('secret-internal'); }
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ choices: [{ message: { content: '한 번에' }, finish_reason: 'stop' }] }));
  });
  const c = make(s.url);
  await assert.rejects(c.chat({ messages: [] }), (e) => /키/.test(e.message) && !/secret/.test(e.message));
  assert.equal((await c.chat({ messages: [] })).content, '한 번에');
  await s.close();
});

test('네트워크 문지기: 설정한 주소만 통과', async () => {
  assert.equal(isAllowed('https://a.internal/v1/x', 'https://a.internal/v1'), true);
  for (const bad of ['https://a.internal.evil.com/', 'http://a.internal/', 'https://u:p@a.internal/', 'file:///c:/x', 'https://a.internal:444/']) assert.equal(isAllowed(bad, 'https://a.internal/v1'), false, bad);
  let called = false;
  const g = createGuardedFetch({ fetch: async () => { called = true; }, getBaseUrl: () => 'https://a.internal/v1' });
  await assert.rejects(g('https://evil.example/'), { name: 'NetBlockedError' });
  assert.equal(called, false);
  assert.equal(endpoint('https://a/v1/'), 'https://a/v1/chat/completions');
});
