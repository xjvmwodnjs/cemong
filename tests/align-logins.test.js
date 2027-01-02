'use strict';
// 맞춤표의 새 로그인 방식(토큰 발급, 웹 로그인)과 [연결 사내 LLM API]가 올바른 연결 파일이 되는지.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { render, FILE } = require('../scripts/align/sheet');
const { main } = require('../scripts/align');
const { questions } = require('../scripts/align/ask');
const { parse, contextOf } = require('../scripts/align/sheet');
const { loadConnections } = require('../app/main/integrations/schema');

const DOC = { openapi: '3.0.0', info: { title: '공지' }, paths: {
  '/api/me': { get: { operationId: 'me', summary: '나', responses: {} } },
  '/api/notices': { get: { operationId: 'notices', summary: '공지 검색', responses: {} } },
  '/api/notices/{id}/read': { post: { operationId: 'markRead', summary: '읽음 표시', parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string' } }], responses: {} } }
} };
function makeRoot(t, doc = DOC) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cemong-align-login-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'align'));
  fs.writeFileSync(path.join(root, 'align', 'doc.json'), JSON.stringify(doc));
  const lines = [];
  return {
    async apply(values) {
      const raw = {};
      for (const [place, v] of Object.entries(values)) { const i = place.lastIndexOf('/'); (raw[place.slice(0, i)] ||= {})[place.slice(i + 1)] = v; }
      fs.writeFileSync(path.join(root, FILE), render(raw));
      lines.length = 0;
      return main(['apply'], { root, say: (l) => lines.push(l) });
    },
    json: (name) => JSON.parse(fs.readFileSync(path.join(root, name), 'utf8')), has: (name) => fs.existsSync(path.join(root, name)), text: () => lines.join('\n'),
    errors: () => loadConnections([path.join(root, 'connections.json')], path.join(root, 'none.json')).errors
  };
}

test('토큰 발급: 토큰 주소가 있어야 넣고, 토큰 서버도 허용 주소에 들어간다', async (t) => {
  const r = makeRoot(t);
  const base = { '연결 위키/API 문서': 'doc.json', '연결 위키/주소': 'https://wiki.example.internal', '연결 위키/로그인': '토큰 발급', '연결 위키/쓸 기능': 'notices' };
  assert.equal(await r.apply(base), 0);
  assert.match(r.text(), /더 필요한 것: 토큰 주소/);
  assert.equal(await r.apply({ ...base, '연결 위키/토큰 주소': 'https://sso.example.internal/token', '연결 위키/권한': 'read, search', '연결 위키/고정 헤더': 'X-Request-Id: {uuid}' }), 0);
  const [e] = r.json('connections.json').api;
  assert.deepEqual(e.auth, { type: 'token', tokenUrl: 'https://sso.example.internal/token', scope: 'read search' });
  assert.deepEqual(e.headers, { 'X-Request-Id': '{uuid}' });
  assert.deepEqual(r.json('policy.json').locked.connections.allowedHosts.sort(), ['sso.example.internal', 'wiki.example.internal']);
  assert.deepEqual(r.errors(), []);
  assert.match(r.text(), /비밀 칸 2개/);
});

test('토큰 발급: API 문서에 프로그램용 길만 있으면 문서에서 토큰 주소와 권한을 가져온다', async (t) => {
  const r = makeRoot(t, { ...DOC, components: { securitySchemes: { a: { type: 'oauth2', flows: { clientCredentials: { tokenUrl: 'https://sso.example.internal/cc', scopes: { read: '읽기' } } } } } } });
  assert.equal(await r.apply({ '연결 위키/API 문서': 'doc.json', '연결 위키/주소': 'https://wiki.example.internal' }), 0);
  assert.deepEqual(r.json('connections.json').api[0].auth, { type: 'token', tokenUrl: 'https://sso.example.internal/cc', scope: 'read' });
});

test('웹 로그인: 보안 담당의 답이 먼저고, 읽기만 넣고, 확인할 경로가 있다', async (t) => {
  const r = makeRoot(t);
  const base = { '연결 이슈/API 문서': 'doc.json', '연결 이슈/주소': 'https://portal.example.internal', '연결 이슈/로그인': '웹 로그인', '연결 이슈/로그인 서버': 'https://sso.example.internal, https://adfs.example.internal/adfs', '연결 이슈/쓸 기능': 'notices, markRead', '확인받은 것/이슈 등록': '이슈 담당 2027-01-05' };
  assert.equal(await r.apply(base), 0);
  assert.match(r.text(), /"웹 로그인"를 채우면|"웹 로그인"/);
  assert.equal(r.has('connections.json') && r.json('connections.json').api?.length > 0, false);
  assert.equal(await r.apply({ ...base, '연결 이슈/확인 경로': '/api/me', '확인받은 것/웹 로그인': '보안 담당 2027-01-05' }), 0);
  const { api } = r.json('connections.json');
  assert.deepEqual(api.map((e) => [e.id, e.test, e.tools.map((x) => x.name)]), [['issue', '/api/me', ['notices']]]);
  assert.match(r.text(), /뺀 기능: markRead/);
  assert.deepEqual(r.errors(), []);
  assert.deepEqual(r.json('policy.json').locked.connections.allowedHosts.sort(), ['adfs.example.internal', 'portal.example.internal', 'sso.example.internal']);
});

test('사내 LLM API: 예비로 두거나, 이것으로 대화하게 할 수 있다', async (t) => {
  const r = makeRoot(t);
  const base = { '연결 사내 LLM API/주소': 'https://llm.example.internal/v1', '연결 사내 LLM API/로그인': '키', '연결 사내 LLM API/키 헤더': 'X-Api-Key', '연결 사내 LLM API/고정 헤더': 'X-System-Id: cemong' };
  assert.equal(await r.apply(base), 0);
  assert.match(r.text(), /더 필요한 것: 모델/);
  assert.equal(await r.apply({ ...base, '연결 사내 LLM API/모델': 'chat-1', '연결 사내 LLM API/1분 횟수': '5회' }), 0);
  assert.deepEqual(r.json('connections.json').api, [{ id: 'llm', label: '사내 LLM API', for: 'llm', baseUrl: 'https://llm.example.internal/v1', model: 'chat-1', perMinute: 5, auth: { type: 'header', header: 'X-Api-Key' }, headers: { 'X-System-Id': 'cemong' } }]);
  assert.equal(r.json('policy.json').defaults?.engine, undefined);
  assert.equal(await r.apply({ ...base, '연결 사내 LLM API/모델': 'chat-1', '연결 사내 LLM API/1분 횟수': '5회', '연결 사내 LLM API/이 AI로 대화하기': '예' }), 0);
  assert.equal(r.json('policy.json').defaults.engine.kind, 'api');
  assert.deepEqual(r.errors(), []);
});

test('회사 로그인 서버도 허용 주소에 들어간다. 빠지면 로그인 단추를 눌러도 막힌다', async (t) => {
  const r = makeRoot(t);
  await r.apply({ '연결 위키/API 문서': 'doc.json', '연결 위키/주소': 'https://wiki.example.internal', '연결 위키/로그인': '회사 로그인', '연결 위키/로그인 서버': 'https://login.example.internal/realms/a', '연결 위키/앱 번호': 'cemong', '연결 위키/권한': 'wiki.read' });
  assert.equal(r.json('connections.json').api[0].auth.authServer, 'https://login.example.internal/realms/a');
  assert.ok(r.json('policy.json').locked.connections.allowedHosts.includes('login.example.internal'));
});

test('옛 맞춤표의 빈칸은 못 본 체하고, 웹 로그인 허락은 쓰는 시스템이 있을 때만 묻는다', () => {
  assert.deepEqual(parse('[사내 AI]\n예비 API 주소 =\n예비 모델 = \n', contextOf()).problems, []);
  const asks = (raw) => [...questions(parse(render(raw), contextOf())).values()].flat().some((q) => /로그인 창으로 본인이/.test(q));
  assert.equal(asks({}), false);
  assert.equal(asks({ '연결 이슈': { 로그인: '웹 로그인' } }), true);
});

test('저장 서버 로그인: 팀 보관함에는 주소와 이 말만 적으면 되고, 다른 연결에는 쓸 수 없다', async (t) => {
  const r = makeRoot(t);
  assert.equal(await r.apply({ '연결 팀 보관함/주소': 'https://ai.example.internal/cemong/api/v1', '연결 팀 보관함/로그인': '저장 서버' }), 0);
  const [e] = r.json('connections.json').api;
  assert.equal(e.for, 'ledger');
  assert.deepEqual(e.auth, { type: 'sso' });
  assert.deepEqual(r.errors(), []);
  assert.equal(await r.apply({ '연결 위키/API 문서': 'doc.json', '연결 위키/주소': 'https://wiki.example.internal', '연결 위키/로그인': '저장 서버', '연결 위키/쓸 기능': 'notices' }), 0);
  assert.match(r.text(), /\[연결 팀 보관함\]에만/);
});
