'use strict';
// 사내 LLM API를 connections.json의 연결(for: "llm")로 쓰는 길: 로그인, 고정 헤더, 요청 번호, 분당 횟수.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { createIntegrations } = require('../app/main/integrations');
const { normalize } = require('../app/main/integrations/schema');
const { createClient } = require('../app/main/llm/client');
const { tryLlm, llmLines } = require('../app/main/integrations/tryLlm');
const { readLlm } = require('../work/lib/try');
const { DEFAULTS } = require('../app/main/config');
const { sse } = require('./fakeLlm');

async function company(t, { reply = '안녕' } = {}) {
  const w = { chats: [], issued: 0, valid: '' };
  const s = http.createServer(async (req, res) => {
    let text = ''; for await (const c of req) text += c;
    if (req.url === '/token') { w.valid = `gate-token-${++w.issued}`; res.setHeader('content-type', 'application/json'); return res.end(JSON.stringify({ access_token: w.valid, expires_in: 600 })); }
    if (req.method === 'HEAD') { res.writeHead(404); return res.end(); }
    if (req.headers.authorization !== `Bearer ${w.valid}`) { res.writeHead(401); return res.end('{}'); }
    w.chats.push({ url: req.url, headers: req.headers, body: JSON.parse(text) });
    return sse(res, [{ content: typeof reply === 'function' ? reply(w) : reply }]);
  });
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  t.after(() => { s.closeAllConnections(); s.close(); });
  w.url = `http://127.0.0.1:${s.address().port}`;
  w.entry = (over = {}) => ({ id: 'llm', label: '사내 LLM API', for: 'llm', baseUrl: `${w.url}/v1`, model: 'chat-1', headers: { 'X-System-Id': 'cemong', 'X-Request-Id': '{uuid}' }, auth: { type: 'token', tokenUrl: `${w.url}/token` }, ...over });
  return w;
}
function open(t, entry, values = { login_id: 'app-7', login_secret: 'pass-word-9' }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cemong-llm-link-'));
  const file = path.join(dir, 'team.json');
  fs.writeFileSync(file, JSON.stringify({ schema: 1, api: [entry] }));
  const settings = structuredClone(DEFAULTS);
  settings.capabilities.connections = true;
  const integrations = createIntegrations({
    file: path.join(dir, 'mine.json'), teamFiles: [file], fetch, openPath: async () => '', config: { get: () => settings, set: (p) => Object.assign(settings.connections, p.connections), policy: () => ({}) },
    secrets: { getNamed: (name) => values[name.replace('llm:', '')] || '', hasNamedAtDifferentBinding: () => false, setNamed: () => ({ ok: true }) }
  });
  t.after(() => { integrations.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const client = createClient({ fetch: () => { throw new Error('설정의 주소로 가면 안 된다'); }, getConfig: () => settings, getApiKey: () => '', getLink: () => integrations.llm.link() });
  return { integrations, settings, client, say: (o = {}) => client.chat({ messages: [{ role: 'user', content: '안녕' }], ...o }) };
}

test('대화용 연결은 모델 이름이 꼭 있고, 도구와 웹 로그인은 받지 않는다', () => {
  const parse = (over) => normalize({ id: 'llm', for: 'llm', baseUrl: 'https://llm.example.internal/v1', model: 'm', ...over }, 'api', 'team', '팀', false);
  assert.deepEqual(parse({}).chat, { model: 'm', chatPath: '/chat/completions' });
  assert.equal(parse({ baseUrl: 'https://llm.example.internal/v1/chat/completions' }).chat.chatPath, '/');
  assert.equal(parse({ chatPath: '/chat/v2' }).chat.chatPath, '/chat/v2');
  assert.throws(() => parse({ model: '' }), /모델 이름/);
  assert.throws(() => parse({ body: { messages: [] } }), /CE몽이 채우는/);
  assert.throws(() => parse({ perMinute: 0 }), /횟수/);
  assert.throws(() => parse({ auth: { type: 'web' }, test: '/me' }), /웹 로그인을 쓸 수 없어/);
  assert.throws(() => parse({ tools: [{ name: 'x', description: 'x', path: '/x' }] }), /도구를 넣지 않아/);
});

test('토큰을 받아 고정 헤더, 요청마다 다른 번호, 늘 보낼 값과 함께 대화한다', async (t) => {
  const w = await company(t);
  const a = open(t, w.entry({ body: { chat_template_kwargs: { enable_thinking: false } } }));
  assert.equal((await a.say()).content, '안녕');
  assert.equal((await a.say()).content, '안녕');
  assert.equal(w.issued, 1);
  assert.equal(w.chats[0].url, '/v1/chat/completions');
  assert.equal(w.chats[0].body.model, 'chat-1');
  assert.deepEqual(w.chats[0].body.chat_template_kwargs, { enable_thinking: false });
  assert.equal(w.chats[0].headers['x-system-id'], 'cemong');
  assert.notEqual(w.chats[0].headers['x-request-id'], w.chats[1].headers['x-request-id']);
  w.valid = 'changed';
  assert.equal((await a.say()).content, '안녕', '토큰이 도중에 끊기면 한 번 다시 받는다');
  assert.equal(w.issued, 2);
  assert.deepEqual(a.integrations.tools(), [], 'AI의 도구로는 보이지 않는다');
  assert.equal(a.integrations.list().items[0].purpose, 'llm');
  assert.equal((await a.integrations.test('llm')).ok, true);
});

test('답에 토큰이 섞여 와도 조각에 걸쳐 가린다', async (t) => {
  const w = await company(t, { reply: (x) => `네 토큰은 ${x.valid} 이야` });
  assert.doesNotMatch((await open(t, w.entry()).say()).content, /gate-token-1/);
});

test('키가 없으면 무엇을 해야 하는지 말하고, 연결을 끄면 예전 방식(설정의 주소)으로 돌아간다', async (t) => {
  const w = await company(t);
  const a = open(t, w.entry(), {});
  await assert.rejects(a.say(), /사내 연결의 '사내 LLM API'.*비밀값을 넣어줘/);
  assert.equal(w.chats.length, 0);
  await a.integrations.setEnabled('llm', false);
  assert.equal(a.integrations.llm.link(), null);
  await assert.rejects(a.say(), /아직 사내 AI랑 연결이 안 됐어/);
});

test('답을 받는 도중에 연결을 끄면 바로 끊고 까닭을 말한다', async (t) => {
  let closed = false;
  const s = http.createServer((req, res) => { res.on('close', () => { closed = true; }); res.writeHead(200, { 'content-type': 'text/event-stream' }); res.write('data: {"choices":[{"delta":{"content":"하나"}}]}\n\n'); });
  await new Promise((r) => s.listen(0, '127.0.0.1', r));
  t.after(() => { s.closeAllConnections(); s.close(); });
  const a = open(t, { id: 'llm', for: 'llm', label: '사내 LLM API', baseUrl: `http://127.0.0.1:${s.address().port}/v1`, model: 'm' });
  const mine = new AbortController();
  await assert.rejects(a.say({ signal: mine.signal, onEvent: () => { void a.integrations.setEnabled('llm', false); } }), /연결이 꺼지거나 바뀌어서 멈췄어/);
  for (let i = 0; i < 50 && !closed; i += 1) await new Promise((r) => setTimeout(r, 20));
  assert.equal(closed, true);
});

test('분당 횟수를 넘기면 기다린다고 알리고, 그만두면 바로 멈춘다', async (t) => {
  const w = await company(t);
  const a = open(t, w.entry({ perMinute: 1 }));
  await a.say();
  const stop = new AbortController();
  const seen = [];
  await assert.rejects(a.say({ signal: stop.signal, onEvent: (e) => { seen.push(e); stop.abort(new Error('그만')); } }));
  assert.equal(seen[0].type, 'waiting');
  assert.match(seen[0].message, /초 뒤에/);
  assert.equal(w.chats.length, 1);
});

test('점검(work.cmd try llm)은 짧은 답, 도구, 이어 말하기, 멈추기를 보고 무엇이 안 되는지 알려 준다', async () => {
  const sent = [];
  const good = { chat: async (input) => {
    sent.push(input);
    const last = input.messages.at(-1);
    if (last.role === 'tool') return { content: '착륙 시험을 넣었어요.', toolCalls: [] };
    if (input.tools) return { content: '', reasoning: '도구를 부르자', toolCalls: [{ id: 'c1', name: 'todo_add', arguments: '{"title":"착륙 시험"}' }] };
    input.onEvent({ type: 'delta', text: '1' });
    if (input.signal) { input.signal.throwIfAborted(); }
    return { content: '안녕', toolCalls: [] };
  } };
  const items = await tryLlm({ llm: good });
  assert.deepEqual(items.map((i) => [i.id, i.status]), [['llm_hello', 'ok'], ['llm_tool', 'ok'], ['llm_after', 'ok'], ['llm_stop', 'ok']]);
  const again = sent[2].messages;
  assert.deepEqual(again.slice(-2).map((m) => [m.role, m.tool_calls?.[0].id || m.tool_call_id]), [['assistant', 'c1'], ['tool', 'c1']], '부른 것과 결과의 번호가 짝이 맞아야 서버가 받는다');
  assert.deepEqual(readLlm(`앱이 남긴 말\nLLM ${JSON.stringify(items)}\n`), items);

  const talkOnly = await tryLlm({ llm: { chat: async (input) => ({ content: input.tools ? '추가했어요!' : '안녕', toolCalls: [] }) } });
  assert.deepEqual(talkOnly.map((i) => [i.id, i.status]), [['llm_hello', 'ok'], ['llm_tool', 'fail'], ['llm_stop', 'warn']]);
  assert.match(llmLines(talkOnly).join('\n'), /막힘\] 도구 부르기.*\n.*AI 운영 담당/);
  const dead = await tryLlm({ llm: { chat: async () => { throw new Error('사내 LLM API: 로그인이 필요해.'); } } });
  assert.deepEqual(dead.map((i) => i.status), ['fail'], '첫 답이 막히면 더 부르지 않는다');
  assert.match(readLlm('CE몽이 켜져 있어. 끄고 다시 해 줘.')[0].detail, /켜져 있어/);
});
