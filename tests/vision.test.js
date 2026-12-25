'use strict';
// 사내 이미지 모델: 글 모델과 이름이 다르거나(따로), 주소까지 다르거나, 같은 모델이 그림도 볼 때(멀티모달). 보내는 모양은 스스로 찾는다.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { createIntegrations } = require('../app/main/integrations');
const { normalize } = require('../app/main/integrations/schema');
const { createVision, readAnswer } = require('../app/main/llm/vision');
const { tryImage } = require('../app/main/integrations/tryImage');
const { createSight } = require('../app/main/sight');
const { createModelTools } = require('../app/main/opencode/models');
const { DEFAULTS } = require('../app/main/config');

/* 게이트웨이 흉내. models: { 이름: 'openai'|'openai-flat'|'anthropic'|'ollama'|'text'|'liar' }. 맞는 모양의 그림만 받는다. 시험 그림의 "바이트"는 숫자가 적힌 글이다 */
async function gateway(t, models, { reply, status } = {}) {
  const seen = [];
  const pictureOf = (b) => { const c = b.messages?.[0]?.content; const p = Array.isArray(c) ? c.find((x) => x.type !== 'text') : null; const data = (u) => String(u).replace(/^data:image\/jpeg;base64,/, ''); return p?.type === 'image_url' ? (typeof p.image_url === 'string' ? ['openai-flat', data(p.image_url)] : ['openai', data(p.image_url.url)]) : p?.source ? ['anthropic', p.source.data] : b.messages?.[0]?.images ? ['ollama', b.messages[0].images[0]] : b.img ? ['custom', b.img] : ['none', '']; };
  const s = http.createServer(async (req, res) => {
    let raw = ''; for await (const c of req) raw += c; const body = JSON.parse(raw); const [style, picture] = pictureOf(body); const kind = models[body.model];
    seen.push({ url: req.url, model: body.model, style, headers: req.headers, body });
    if (status) { res.writeHead(status); return res.end('{}'); }
    if (!kind) { res.writeHead(404); return res.end('{}'); }
    if (style !== kind && kind !== 'liar') { res.writeHead(400); return res.end('{"error":"bad content"}'); }
    const number = Buffer.from(picture, 'base64').toString().replace(/\D/g, ''); const text = reply ? reply(number, body) : kind === 'liar' ? '그림에는 1000이 보여요.' : `숫자는 ${number}이고 초록 네모와 파란 동그라미가 있어요.`;
    if (Array.isArray(text)) { res.writeHead(200, { 'content-type': text[0] }); return res.end(text[1]); }
    res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ choices: [{ message: { content: text } }] }));
  });
  await new Promise((r) => s.listen(0, '127.0.0.1', r)); t.after(() => { s.closeAllConnections(); s.close(); });
  return { seen, url: `http://127.0.0.1:${s.address().port}/v1` };
}
const memory = () => { const m = new Map(); return { get: (k, d) => m.get(k) ?? d, set: (k, v) => m.set(k, v), m }; };
const sample = async (text) => Buffer.from(text).toString('base64');
function open(t, api, { key = 'secret-key-1', openCode, useOpenCode = false, kv = memory(), now, show = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cemong-vision-')); const file = path.join(dir, 'team.json'); fs.writeFileSync(file, JSON.stringify({ schema: 1, api }));
  const settings = structuredClone(DEFAULTS); settings.capabilities.connections = true;
  const integrations = createIntegrations({ file: path.join(dir, 'mine.json'), teamFiles: [file], fetch, openPath: async () => '', config: { get: () => settings, set: (p) => Object.assign(settings.connections, p.connections), policy: () => ({}) }, secrets: { getNamed: () => key, hasNamedAtDifferentBinding: () => false, setNamed: () => ({ ok: true }) } });
  t.after(() => { integrations.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const vision = createVision({ eye: () => integrations.llm.eye(), openCode: () => openCode, useOpenCode: () => useOpenCode, kv, now, off: () => !show });
  return { vision, integrations, kv, test: () => vision.test({ sample }), look: () => vision.look({ sample }) };
}
const llm = (url, more = {}) => ({ id: 'llm', label: '사내 LLM API', for: 'llm', baseUrl: url, model: 'corp-text', auth: { type: 'bearer' }, headers: { 'X-System-Id': 'cemong' }, ...more });

test('이미지 모델의 이름이 따로면 그 이름으로, 같은 로그인과 헤더로 보낸다', async (t) => {
  const g = await gateway(t, { 'corp-text': 'text', 'corp-vision': 'openai' }); const a = open(t, [llm(g.url, { imageModel: 'corp-vision', body: { top_p: 0.5 } })]);
  const r = await a.test(); assert.deepEqual([r.ok, r.model, r.style, r.sure], [true, 'corp-vision', 'openai', true]);
  assert.deepEqual([g.seen[0].model, g.seen[0].headers.authorization, g.seen[0].headers['x-system-id'], g.seen[0].body.top_p], ['corp-vision', 'Bearer secret-key-1', 'cemong', undefined], '글 모델에 늘 보내는 값은 이미지 모델에 붙이지 않는다');
  const model = await a.look(); assert.match(await model.see({ image: await sample('그림 4321'), prompt: '옮겨 줘' }), /4321/);
});

test('그림 보내는 모양은 차례로 해 보고, 된 것을 기억해 다음부터 한 번에 보낸다', async (t) => {
  for (const style of ['openai-flat', 'anthropic', 'ollama']) {
    const g = await gateway(t, { v: style }); const a = open(t, [llm(g.url, { imageModel: 'v' })]);
    assert.equal((await a.test()).style, style); const before = g.seen.length; assert.ok(before > 1);
    await (await a.look()).see({ image: await sample('1'), prompt: 'x' }); assert.equal(g.seen.length, before + 1, style); assert.equal(g.seen.at(-1).style, style);
  }
  // 정해 둔 모양은 그것만 보낸다. 키가 틀린 것은 모양을 바꿔 가며 두드리지 않는다.
  const g = await gateway(t, { v: 'openai' }); const fixed = open(t, [llm(g.url, { imageModel: 'v', imageStyle: 'ollama', imagePath: '/api/chat' })]);
  assert.equal((await fixed.test()).status, 400); assert.deepEqual(g.seen.map((s) => [s.style, s.url]), [['ollama', '/v1/api/chat']]);
  const denied = await gateway(t, {}, { status: 403 }); const b = open(t, [llm(denied.url, { imageModel: 'v' })]);
  const r = await b.test(); assert.match(r.error, /권한/); assert.equal(denied.seen.length, 1);
});

test('사내 서버만의 모양은 imageBody와 imageAnswer로 맞춘다', async (t) => {
  const g = await gateway(t, { v: 'custom' }, { reply: (n) => ['application/json', JSON.stringify({ data: { result: [{ text: `읽은 숫자 ${n}` }] }, answer: '딴 것' })] });
  const a = open(t, [llm(g.url, { imageModel: 'v', imagePath: '/vision/ask', imageBody: { model: '{model}', img: '{image}', opt: { q: '{prompt}' } }, imageAnswer: 'data.result.0.text' })]);
  const r = await a.test(); assert.deepEqual([r.ok, r.style], [true, 'custom']); assert.equal(g.seen[0].url, '/v1/vision/ask'); assert.match(g.seen[0].body.opt.q, /네 자리 숫자/);
});

test('이미지 모델의 주소까지 다르면 연결을 따로 두고, 그쪽을 먼저 쓴다', async (t) => {
  const texts = await gateway(t, { 'corp-text': 'openai' }); const eyes = await gateway(t, { 'eye-1': 'openai' });
  const a = open(t, [llm(texts.url), { id: 'vision', label: '사내 이미지 모델', for: 'vision', baseUrl: eyes.url, model: 'eye-1', auth: { type: 'none' } }]);
  assert.equal((await a.test()).model, 'eye-1'); assert.equal(texts.seen.length, 0); assert.equal(a.integrations.llm.link().model, 'corp-text', '대화는 그대로 글 모델로 간다');
});

test('이미지 모델을 안 적었으면 대화 모델의 시력을 한 번 재고, 지어내는 모델에는 보여 주지 않는다', async (t) => {
  let at = Date.UTC(2026, 11, 25); const now = () => at;
  const good = await gateway(t, { 'corp-text': 'openai' }); const a = open(t, [llm(good.url)], { now });
  const m = await a.look(); assert.equal(m.model, 'corp-text'); await a.look(); assert.equal(good.seen.length, 1, '두 번째부터는 재지 않는다');
  assert.deepEqual([(await a.vision.status()).sure, (await a.vision.status()).sees], [false, true]);
  const liar = await gateway(t, { 'corp-text': 'liar' }); const b = open(t, [llm(liar.url)], { now });
  assert.equal(await b.look(), null); assert.equal(await b.look(), null); assert.equal(liar.seen.length, 1);
  at += 8 * 86400000; await b.look(); assert.equal(liar.seen.length, 2, '일주일 뒤에 한 번 더 잰다');
  assert.match((await b.test()).error, /못 읽었어/);
  // 서버가 잠깐 막힌 것은 못 본다고 적어 두지 않는다.
  const busy = await gateway(t, {}, { status: 503 }); const c = open(t, [llm(busy.url)], { now }); await assert.rejects(c.look(), /서버에 문제/); assert.equal((await c.vision.status()).sees, null);
});

test('조각으로 오는 답, 줄마다 오는 답, 생각을 섞은 답에서 글만 꺼내고 키를 지운다', async (t) => {
  const sse = 'data: {"choices":[{"delta":{"content":"수율 "}}]}\n\ndata: {"choices":[{"delta":{"content":"97.3"}}]}\n\ndata: [DONE]\n\n';
  assert.equal(readAnswer('text/event-stream', sse), '수율 97.3'); assert.equal(readAnswer('application/x-ndjson', '{"message":{"content":"가"}}\n{"message":{"content":"나"}}\n'), '가나');
  assert.equal(readAnswer('application/json', '{"content":[{"type":"text","text":"안트로픽"}]}'), '안트로픽'); assert.equal(readAnswer('application/json', '{"output":[{"content":[{"text":"응답"}]}]}'), '응답'); assert.equal(readAnswer('text/plain', '그냥 글'), '그냥 글'); assert.equal(readAnswer('application/json', '{"a":1}', 'b.c'), '');
  const g = await gateway(t, { v: 'openai' }, { reply: () => '<think>이건 생각</think>secret-key-1 표' }); const a = open(t, [llm(g.url, { imageModel: 'v' })]);
  assert.equal(await (await a.look()).see({ image: 'QQ==', prompt: 'x' }), '[API 키] 표');
});

test('설정에서 끄면 부르지 않고, 연결이 하나도 없으면 없다고 한다', async (t) => {
  const g = await gateway(t, { v: 'openai' }); const a = open(t, [llm(g.url, { imageModel: 'v' })], { show: false });
  assert.equal(await a.look(), null); assert.equal(g.seen.length, 0); assert.equal((await a.vision.status()).on, false);
  const none = open(t, []); assert.equal(await none.look(), null); assert.equal((await none.test()).code, 'none');
});

test('OpenCode를 두뇌로 쓸 때: 적어 둔 이미지 모델, 그림도 보는 대화 모델 순서로 쓴다', async (t) => {
  const settings = structuredClone(DEFAULTS); Object.assign(settings.opencode, { model: 'corp/glm', imageModel: 'corp/eye', allowedProviders: ['corp'] }); const sent = []; let list = [];
  const tools = createModelTools({ getConfig: () => settings, ensure: async () => ({ kind: 'server', models: async () => list }), chat: async (i) => { sent.push(i); return { content: `숫자 ${Buffer.from(i.files[0].uri.split(',')[1], 'base64').toString().replace(/\D/g, '')}` }; } });
  const a = open(t, [], { openCode: tools, useOpenCode: true }); const r = await a.test(); assert.deepEqual([r.ok, r.model, r.via, sent[0].model], [true, 'corp/eye', 'opencode', 'corp/eye']); assert.equal(sent[0].files[0].uri.startsWith('data:image/jpeg;base64,'), true);
  settings.opencode.imageModel = 'other/eye'; assert.equal((await a.vision.status()).model, '', '허용하지 않은 제공자로는 보내지 않는다');
  settings.opencode.imageModel = ''; assert.equal(await a.look(), null);
  settings.opencode.command = 'x'; list = [{ id: 'glm', providerID: 'corp', capabilities: { input: ['text', 'image'] } }]; assert.equal((await a.look()).model, 'corp/glm');
  // 사내 API에 이미지 모델을 적었으면 OpenCode를 쓰는 사람도 그쪽으로 본다.
  const g = await gateway(t, { v: 'openai' }); const b = open(t, [llm(g.url, { imageModel: 'v' })], { openCode: tools, useOpenCode: true }); assert.equal((await b.test()).via, 'api');
  // OpenCode에 그림을 볼 모델이 없으면, 사내 API의 대화 모델이 그림도 보는지 재 본다.
  settings.opencode.command = 'y'; list = []; const both = await gateway(t, { 'corp-text': 'openai' }); const c = open(t, [llm(both.url)], { openCode: tools, useOpenCode: true }); assert.equal((await c.look()).model, 'corp-text');
});

test('연결 설정: 잘못 적으면 어느 칸인지 알려 준다', () => {
  const parse = (over) => normalize({ id: 'llm', for: 'llm', baseUrl: 'https://llm.example.internal/v1', model: 'm', ...over }, 'api', 'team', '팀', false);
  assert.deepEqual(parse({ imageModel: 'v' }).image, { model: 'v', path: '/chat/completions', style: 'auto' }); assert.equal(parse({}).image, undefined);
  assert.deepEqual(parse({ imageModel: 'm', body: { a: 1 } }).image.extra, { a: 1 }, '멀티모달이면 늘 보내는 값도 같다');
  assert.equal(parse({ imageModel: 'v', imageStyle: 'anthropic' }).image.path, '/messages'); assert.equal(parse({ id: 'vision', for: 'vision' }).image.model, 'm');
  assert.throws(() => parse({ imageStyle: 'openai' }), /imageModel/); assert.throws(() => parse({ imageModel: 'v', imageStyle: 'x' }), /중 하나/); assert.throws(() => parse({ imageModel: 'v', imageBody: { a: 1 } }), /\{image\}/); assert.throws(() => parse({ imageModel: 'v', imageAnswer: 'a[0]' }), /점으로/); assert.throws(() => parse({ for: 'vision', imageModel: 'v' }), /model과 chatPath/);
});

test('점검은 무엇이 안 되고 누구에게 무엇을 물을지 알려 준다', async () => {
  const run = (r) => tryImage({ sight: { test: async () => r } });
  assert.equal((await run({ ok: true, model: 'v', label: '사내', style: 'openai' })).status, 'ok');
  assert.deepEqual([(await run({ ok: false, code: 'none' })).status, /이미지 모델/.test((await run({ ok: false, code: 'none' })).fix)], ['warn', true]);
  assert.match((await run({ ok: false, code: 'failed', status: 400, model: 'v', label: 'x', error: 'e' })).fix, /imageBody/); assert.match((await run({ ok: false, code: 'failed', status: 413, model: 'v', label: 'x', error: 'e' })).fix, /1MB/);
  assert.match((await run({ ok: false, code: 'blind', sure: true, model: 'v', label: 'x', error: 'e' })).fix, /정확한 이름/);
  const demo = createSight({ getConfig: () => DEFAULTS, integrations: () => ({}), openCode: () => ({}), useOpenCode: () => false, blocked: () => true }); assert.match((await demo.test()).error, /연습 모드/);
});
