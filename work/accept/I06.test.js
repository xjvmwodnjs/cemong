'use strict';
// 카드 I06의 합격 시험. 고치지 않는다.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { loadConnections } = require('../../app/main/integrations/schema');
const { fromOpencode } = require('../../app/main/integrations/fromOpencode');

const SECRET = 'tok-really-secret-value';
const CONFIG = { model: 'a/b', mcp: {
  wiki: { type: 'remote', url: 'https://wiki.example.internal/mcp', headers: { Authorization: `Bearer ${SECRET}`, 'X-Client': 'team' } },
  'My Tools': { type: 'local', command: ['C:\\tools\\server.exe', '--stdio'], environment: { API_TOKEN: '{env:API_TOKEN}', LOG_LEVEL: 'info' } },
  old: { type: 'remote', url: 'https://old.example.internal/mcp', enabled: false },
  key: { type: 'remote', url: 'https://key.example.internal/mcp', headers: { 'X-Api-Key': SECRET } },
  broken: { type: 'remote' }
} };

test('정의만 옮기고 비밀은 이름만 남긴다', () => {
  const r = fromOpencode(CONFIG);
  assert.deepEqual(r.mcp.map((m) => m.id), ['wiki', 'my-tools', 'key']);
  const [wiki, tools, key] = r.mcp;
  assert.deepEqual(wiki.auth, { type: 'bearer' });
  assert.deepEqual(wiki.headers, { 'X-Client': 'team' });
  assert.equal(tools.command, 'C:\\tools\\server.exe');
  assert.deepEqual(tools.args, ['--stdio']);
  assert.deepEqual(tools.env, { LOG_LEVEL: 'info' });
  assert.deepEqual(tools.secretEnv, ['API_TOKEN']);
  assert.ok(JSON.stringify(key).includes('X-Api-Key'));
  assert.ok(!JSON.stringify(r).includes(SECRET), '비밀값이 결과에 남으면 안 된다');
  assert.ok(!JSON.stringify(r).includes('{env:'));
});
test('꺼 둔 것과 잘못된 것은 까닭과 함께 건너뛴다', () => {
  const { skipped } = fromOpencode(CONFIG);
  assert.deepEqual(skipped.map((s) => s.id), ['old', 'broken']);
  assert.ok(skipped.every((s) => s.reason));
});
test('옮긴 결과를 앱이 그대로 읽는다', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cemong-i06-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'connections.json');
  fs.writeFileSync(file, JSON.stringify({ schema: 1, mcp: fromOpencode(CONFIG).mcp }));
  const { entries, errors } = loadConnections([], file);
  assert.deepEqual(errors, []);
  assert.deepEqual([...entries.keys()], ['wiki', 'my-tools', 'key']);
});
test('MCP가 없거나 모양이 달라도 멈추지 않는다', () => {
  for (const v of [{}, { mcp: null }, { mcp: [] }, null]) assert.deepEqual(fromOpencode(v), { mcp: [], skipped: [] });
});
