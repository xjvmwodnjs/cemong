'use strict';
// 이미지 모델 셋업: 둘러보기가 이름으로 알아보고 → 맞춤표가 연결 파일로 바꾸고 → 신청서가 물어보고 → 연습 회사에서 해 본다.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { render, FILE } = require('../scripts/align/sheet');
const { main } = require('../scripts/align');
const { fieldsOf } = require('../scripts/scout/report');
const { startCompany } = require('../scripts/practice/servers');
const { loadConnections } = require('../app/main/integrations/schema');

function makeRoot(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cemong-image-')); t.after(() => fs.rmSync(root, { recursive: true, force: true })); fs.mkdirSync(path.join(root, 'align', '조회'), { recursive: true }); const lines = [];
  const fill = (values) => { const raw = {}; for (const [place, v] of Object.entries(values)) { const i = place.lastIndexOf('/'); (raw[place.slice(0, i)] ||= {})[place.slice(i + 1)] = v; } fs.writeFileSync(path.join(root, FILE), render(raw)); };
  const run = async (...argv) => { lines.length = 0; return main(argv, { root, say: (l) => lines.push(l) }); };
  return { root, text: () => lines.join('\n'), async apply(values) { fill(values); assert.equal(await run('apply'), 0, lines.join('\n')); }, run, fill, json: (name) => JSON.parse(fs.readFileSync(path.join(root, name), 'utf8')) };
}
const BASE = { '연결 사내 LLM API/주소': 'https://llm.example.internal/v1', '연결 사내 LLM API/모델': 'corp-text', '연결 사내 LLM API/로그인': '키', '연결 사내 LLM API/고정 헤더': 'X-System-Id: cemong' };

test('맞춤표에 이미지 모델 이름만 적으면 같은 연결로 그림도 보낸다', async (t) => {
  const r = makeRoot(t); await r.apply({ ...BASE, '연결 사내 LLM API/이미지 모델': 'corp-vision' });
  const [llm, ...others] = r.json('connections.json').api; assert.deepEqual([llm.model, llm.imageModel, llm.imageStyle, others.length], ['corp-text', 'corp-vision', undefined, 0]);
  const { entries, errors } = loadConnections([path.join(r.root, 'connections.json')], path.join(r.root, 'none.json')); assert.deepEqual([errors, entries.get('llm').image.model], [[], 'corp-vision']);
});
test('이미지 모델의 주소가 다르면 연결을 하나 더 만들고, 그 주소도 허용한다', async (t) => {
  const r = makeRoot(t); await r.apply({ ...BASE, '연결 사내 LLM API/이미지 모델': 'eye-1', '연결 사내 LLM API/이미지 모델 주소': 'https://vision.example.internal/v1', '연결 사내 LLM API/그림 보내는 모양': 'anthropic' });
  const { entries, errors } = loadConnections([path.join(r.root, 'connections.json')], path.join(r.root, 'none.json')); const eye = entries.get('vision');
  assert.deepEqual([errors, eye.purpose, eye.image.model, eye.image.style, eye.headers, entries.get('llm').image], [[], 'vision', 'eye-1', 'anthropic', { 'X-System-Id': 'cemong' }, undefined]);
  assert.deepEqual(r.json('policy.json').locked.connections.allowedHosts.sort(), ['llm.example.internal', 'vision.example.internal']);
});
test('OpenCode에 있는 이미지 모델은 제공자가 달라도 함께 허용한다', async (t) => {
  const r = makeRoot(t); await r.apply({ '사내 AI/모델': 'corp/glm', '사내 AI/이미지 모델': 'eyes/v1' }); const p = r.json('policy.json');
  assert.deepEqual([p.defaults.opencode, p.locked.opencode.allowedProviders], [{ model: 'corp/glm', imageModel: 'eyes/v1' }, ['corp', 'eyes']]);
});
test('AI 운영 담당에게 보낼 질문에 이미지 모델의 이름과 보내는 예시가 들어간다', async (t) => {
  const r = makeRoot(t); r.fill(BASE); await r.run('ask'); const dir = path.join(r.root, 'align'); const all = fs.readdirSync(dir, { recursive: true }).filter((f) => /\.txt$/.test(f)).map((f) => fs.readFileSync(path.join(dir, f), 'utf8')).join('\n') + r.text();
  assert.match(all, /그림을 보는 모델/);
});
test('둘러보기: 모델 목록에서 글 모델과 이미지 모델을 이름으로 가리고, 헷갈리면 비워 둔다', () => {
  const of = (...models) => { const f = fieldsOf({ origin: 'https://a.example', address: 'https://a.example', login: { ways: [], servers: [] }, kinds: [{ kind: 'llm', sure: true, path: '/v1/models', models }] }); return [f.모델, f['이미지 모델']]; };
  assert.deepEqual(of('corp-chat', 'corp-vision', 'bge-embed', 'flux-1'), ['corp-chat', 'corp-vision']); assert.deepEqual(of('glm-5.3', 'glm-4.6v'), ['glm-5.3', 'glm-4.6v']); assert.deepEqual(of('qwen3-32b', 'Qwen2.5-VL-72B'), ['qwen3-32b', 'Qwen2.5-VL-72B']);
  assert.deepEqual(of('corp-omni'), ['corp-omni', 'corp-omni'], '하나뿐이고 그림도 보면 같은 이름'); assert.deepEqual(of('a', 'b'), [undefined, undefined]); assert.deepEqual(of('television-text', 'revision-2'), [undefined, undefined], '이름의 일부가 같을 뿐인 것은 아니다');
});
test('연습 회사: 텍스트 모델에 그림을 보내면 거절하고, 이미지 모델은 받는다', async (t) => {
  const c = await startCompany({ ports: 'any' }); t.after(() => c.close());
  const token = (await (await fetch(`${c.urls.sso}/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'client_credentials', client_id: c.secrets.llmId, client_secret: c.secrets.llmSecret, scope: 'llm' }) })).json()).access_token;
  const ask = (model, content) => fetch(`${c.urls.llm}/v1/chat/completions`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'x-system-id': 'cemong', 'x-request-id': crypto.randomUUID(), 'content-type': 'application/json' }, body: JSON.stringify({ model, messages: [{ role: 'user', content }] }) });
  const picture = [{ type: 'text', text: '?' }, { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,QQ==' } }]; const no = await ask(c.model, picture); assert.equal(no.status, 400); assert.match((await no.json()).error.message, /그림을 받지 않/); assert.equal((await ask(c.imageModel, '그림 없음')).status, 200);
});
test('정책으로 그림 보내기를 막으면 사람이 켤 수 없다', (t) => {
  const { createConfig } = require('../app/main/config'); const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cemong-image-policy-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'policy.json'), JSON.stringify({ locked: { pictures: { show: false } } })); const config = createConfig({ file: path.join(dir, 'settings.json'), policyFiles: [path.join(dir, 'policy.json')] });
  assert.deepEqual(config.policy().errors || [], []); config.set({ pictures: { show: true } }); assert.equal(config.get().pictures.show, false);
});
