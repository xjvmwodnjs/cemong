'use strict';
// 카드 I05의 합격 시험. 고치지 않는다.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { loadConnections } = require('../../app/main/integrations/schema');
const { callApi } = require('../../app/main/integrations/httpApi');

const PARAMS = { type: 'object', properties: { keyword: { type: 'string' }, page: { type: 'integer' }, memo: { type: 'string' } } };
function load(t, tool) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cemong-i05-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'connections.json');
  fs.writeFileSync(file, JSON.stringify({ schema: 1, api: [{ id: 'old', baseUrl: 'https://old.example.internal/api', tools: [{ name: 'find', description: '찾는다', risk: 'read', method: 'POST', path: '/find', body: { q: '{keyword}', page: '{page}', memo: '{memo}' }, parameters: PARAMS, ...tool }] }] }));
  const { entries, errors } = loadConnections([], file);
  return { entry: entries.get('old'), errors };
}
async function send(t, tool, args) {
  const { entry, errors } = load(t, tool);
  assert.ok(entry, errors.join(' '));
  const sent = [];
  const fetch = async (url, options) => { sent.push({ url: String(url), ...options }); return new Response('{"ok":true}', { headers: { 'content-type': 'application/json' } }); };
  await callApi({ fetch, entry, tool: entry.tools[0], args });
  return sent[0];
}
const typeOf = (r) => new Headers(r.headers).get('content-type');

test('form이면 양식 형식으로 보내고 한글과 기호를 그대로 지킨다', async (t) => {
  const r = await send(t, { bodyType: 'form' }, { keyword: '고객A & 샘플=1', page: 2 });
  assert.match(typeOf(r), /^application\/x-www-form-urlencoded/);
  assert.deepEqual(Object.fromEntries(new URLSearchParams(String(r.body))), { q: '고객A & 샘플=1', page: '2' }, '주지 않은 칸(memo)은 보내지 않는다');
});
test('적지 않으면 지금처럼 JSON으로 보낸다', async (t) => {
  const r = await send(t, {}, { keyword: '가', page: 1 });
  assert.match(typeOf(r), /^application\/json/);
  assert.deepEqual(JSON.parse(r.body), { q: '가', page: 1 });
});
test('묶음이나 목록 값은 양식으로 보내지 않고 알린다', async (t) => {
  const tool = { bodyType: 'form', body: { q: { deep: '{keyword}' } } };
  const { entry, errors } = load(t, tool);
  if (!entry) assert.match(errors.join(' '), /body/); // 파일을 읽을 때 알려도 된다
  else await assert.rejects(send(t, tool, { keyword: '가' }), (e) => !(e instanceof TypeError));
});
test('모르는 방식은 파일을 읽을 때 오류로 알린다', (t) => {
  const { entry, errors } = load(t, { bodyType: 'xml' });
  assert.equal(entry, undefined);
  assert.match(errors.join(' '), /bodyType/);
});
