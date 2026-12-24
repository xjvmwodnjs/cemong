'use strict';
// 연습용 가짜 사내 서버(scripts/fake-corp.js)와 예시 연결 파일(connections.example.json, connections.fake.json) 통합 시험.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { openStore } = require('../app/main/store/db');
const { createFeeder } = require('../app/main/ingest/feed');
const { createSync } = require('../app/main/sync');
const { startFakeCorp } = require('../scripts/fake-corp');
const { loadConnections } = require('../app/main/integrations/schema');
const { createIntegrations } = require('../app/main/integrations');
const { createRegistry } = require('../app/main/agent/registry');
const { createGate } = require('../app/main/agent/gate');
const { createTurn } = require('../app/main/agent/turn');
const { createConfig } = require('../app/main/config');
const { createBus } = require('../app/main/bus');

const ROOT = path.resolve(__dirname, '..');

function memSecrets() {
  const map = new Map();
  return {
    getNamed: (name, binding) => {
      const v = map.get(name);
      return v?.binding === binding ? v.value : '';
    },
    setNamed: (name, binding, value) => {
      if (value) map.set(name, { binding, value });
      else map.delete(name);
      return { ok: true, saved: Boolean(value) };
    }
  };
}

function writeFakeConnectionsForPort(dir, origin, { timeoutSec = 1 } = {}) {
  const raw = JSON.parse(fs.readFileSync(path.join(ROOT, 'connections.fake.json'), 'utf8'));
  for (const m of raw.mcp) m.url = m.url.replace('http://127.0.0.1:43100', origin);
  for (const a of raw.api) {
    a.baseUrl = a.baseUrl.replace('http://127.0.0.1:43100', origin);
    a.timeoutSec = timeoutSec;
  }
  const file = path.join(dir, 'connections.json');
  fs.writeFileSync(file, JSON.stringify(raw, null, 2), 'utf8');
  return file;
}

test('예시 연결 파일(connections.example.json, connections.fake.json)은 schema.js로 오류 0개로 읽힌다', () => {
  const missing = path.join(os.tmpdir(), 'cemong-does-not-exist-' + process.pid + '.json');

  const examplePath = path.join(ROOT, 'connections.example.json');
  const example = loadConnections([examplePath], missing);
  assert.deepEqual(example.errors, [], 'connections.example.json 오류 없어야 함');
  assert.ok(example.entries.has('wiki'));
  assert.ok(example.entries.has('local1'));
  assert.ok(example.entries.has('issue'));
  const issue = example.entries.get('issue');
  assert.equal(issue.test, '/health');
  assert.equal(issue.timeoutSec, 15);
  assert.deepEqual(issue.secretSpecs.map((s) => s.name), ['X-Api-Key', 'X-Tenant-Key']);
  assert.equal(issue.tools.find((t) => t.name === 'search').method, 'POST');
  assert.equal(issue.tools.find((t) => t.name === 'search').risk, 'read');

  const fakePath = path.join(ROOT, 'connections.fake.json');
  const fake = loadConnections([fakePath], missing);
  assert.deepEqual(fake.errors, [], 'connections.fake.json 오류 없어야 함');
  assert.ok(fake.entries.has('fake_api'));
  assert.ok(fake.entries.has('fake_mcp'));
});

test('가짜 사내 서버(REST): 연결→조회(GET/POST/EUC-KR)→쓰기(external 승인)→오류 문구(401/500/느림)', { timeout: 10000 }, async (t) => {
  const srv = await startFakeCorp({ port: 0, slowMs: 1600 });
  t.after(() => srv.close());

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cemong-fake-rest-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const mine = writeFakeConnectionsForPort(dir, srv.origin, { timeoutSec: 1 });
  const config = createConfig({ file: path.join(dir, 'config.json') });
  const secrets = memSecrets();
  const manager = createIntegrations({ file: mine, teamFiles: [], config, secrets, fetch });
  t.after(() => manager.close());

  const bus = createBus();
  const approvals = [];
  const gate = createGate({ bus, send: (e) => { if (e.type === 'approval') approvals.push(e); } });
  const registry = createRegistry({ getConfig: config.get, integrations: manager });
  const callTool = (name, args = {}) => createTurn({
    registry, gate, bus, send: () => {}, ctx: { session: 's', signal: new AbortController().signal }
  }).call({ name, arguments: JSON.stringify(args) });

  // 내 연결이므로 목록 조회 후 동의(켜기) + 비밀값(Authorization) 저장
  const initial = manager.list().items.find((i) => i.id === 'fake_api');
  assert.equal(initial.needsSecret, true);
  assert.deepEqual(initial.secrets, [{ name: 'Authorization', label: 'Authorization (Bearer)', set: false }]);

  assert.equal((await manager.setEnabled('fake_api', true)).ok, true);
  assert.equal((await manager.setSecret('fake_api', 'wrong-token-1234', 'Authorization')).ok, true);
  const badTest = await manager.test('fake_api');
  assert.equal(badTest.ok, false);
  assert.equal(badTest.error, '인증이나 권한을 확인해 줘.');

  // 진짜 연습 토큰으로 저장 → 연결 확인 성공 + lastTest 기록
  assert.equal((await manager.setSecret('fake_api', srv.token, 'Authorization')).ok, true);
  const okTest = await manager.test('fake_api');
  assert.equal(okTest.ok, true);
  const afterTest = manager.list().items.find((i) => i.id === 'fake_api');
  assert.equal(afterTest.status, 'ok');
  assert.equal(afterTest.lastTest.ok, true);
  assert.ok(afterTest.lastTest.at);

  // 조회 1: GET 이슈 목록 (읽기 → 승인 없이 실행)
  const listRes = await callTool('api_fake_api_list_issues', { status: 'open' });
  assert.equal(listRes.ok, true);
  assert.equal(listRes.verified, true);
  assert.match(listRes.data, /ISS-101/);
  assert.equal(approvals.length, 0);

  // 조회 2: GET 상세
  const detailRes = await callTool('api_fake_api_get_issue', { id: 'ISS-101' });
  assert.equal(detailRes.ok, true);
  assert.match(detailRes.data, /고객A 샘플 일정/);

  // 조회 3: POST 검색 (risk: "read" → 승인 없이 실행)
  const searchRes = await callTool('api_fake_api_search_issues', { keyword: '센서' });
  assert.equal(searchRes.ok, true);
  assert.match(searchRes.data, /ISS-102/);
  assert.equal(approvals.length, 0);

  // 조회 4: EUC-KR 한글 응답 디코딩
  const eucRes = await callTool('api_fake_api_legacy_notice');
  assert.equal(eucRes.ok, true);
  assert.match(eucRes.data, /정기 점검 공지/);
  assert.match(eucRes.data, /한글 인코딩 확인/);

  // 쓰기: 댓글 등록 → risk가 external이고 승인 전에는 등록되지 않아야 함
  const commentTool = registry.get('api_fake_api_add_comment');
  assert.equal(commentTool.risk, 'external');
  const pending = callTool('api_fake_api_add_comment', { id: 'ISS-101', text: '연습 댓글 확인' });
  await new Promise(setImmediate);
  assert.equal(approvals.length, 1);
  assert.equal(approvals[0].risk, 'external');
  assert.equal(srv.state.issues[0].comments.length, 1, '승인 전에는 댓글이 등록되지 않아야 한다');

  gate.respond(approvals[0].id, 'once');
  const writeRes = await pending;
  assert.equal(writeRes.ok, true);
  assert.equal(writeRes.verified, true);
  assert.equal(srv.state.issues[0].comments.length, 2);
  assert.equal(srv.state.issues[0].comments[1].text, '연습 댓글 확인');

  // 의도적 오류 경로 401 / 500 / 느린 응답(시간 초과)의 친근한 오류 문구 확인
  const err401 = await callTool('api_fake_api_debug_401');
  assert.equal(err401.ok, false);
  assert.equal(err401.summary, '인증이나 권한을 확인해 줘.');

  const err500 = await callTool('api_fake_api_debug_500');
  assert.equal(err500.ok, false);
  assert.equal(err500.summary, '서버에 문제가 생겼어. 잠시 뒤에 다시 해줘.');

  const errSlow = await callTool('api_fake_api_debug_slow');
  assert.equal(errSlow.ok, false);
  assert.equal(errSlow.summary, '서버 응답이 너무 늦어. 잠시 뒤에 다시 해줘.');
});

test('가짜 사내 서버(MCP Streamable HTTP): 연결→건너뛴 도구 note→조회 2개→쓰기(external 승인)→오류 문구', { timeout: 10000 }, async (t) => {
  const srv = await startFakeCorp({ port: 0 });
  t.after(() => srv.close());

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cemong-fake-mcp-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const mine = writeFakeConnectionsForPort(dir, srv.origin);
  const config = createConfig({ file: path.join(dir, 'config.json') });
  const secrets = memSecrets();
  const manager = createIntegrations({ file: mine, teamFiles: [], config, secrets, fetch });
  t.after(() => manager.close());

  const bus = createBus();
  const approvals = [];
  const gate = createGate({ bus, send: (e) => { if (e.type === 'approval') approvals.push(e); } });
  const registry = createRegistry({ getConfig: config.get, integrations: manager });
  const callTool = (name, args = {}) => createTurn({
    registry, gate, bus, send: () => {}, ctx: { session: 's', signal: new AbortController().signal }
  }).call({ name, arguments: JSON.stringify(args) });

  manager.list();
  assert.equal((await manager.setEnabled('fake_mcp', true)).ok, true);

  // 잘못된 토큰이면 인증 오류 문구를 돌려준다
  assert.equal((await manager.setSecret('fake_mcp', 'wrong-token-9999', 'Authorization')).ok, true);
  const badRes = await manager.test('fake_mcp');
  assert.equal(badRes.ok, false);
  assert.equal(badRes.error, '인증이나 권한을 확인해 줘.');

  // 올바른 토큰으로 연결 → 정상 도구 3개 + 이상한 스키마 도구 1개 건너뛰어 note 표시
  assert.equal((await manager.setSecret('fake_mcp', srv.token, 'Authorization')).ok, true);
  const okRes = await manager.test('fake_mcp');
  assert.equal(okRes.ok, true);

  const item = manager.list().items.find((i) => i.id === 'fake_mcp');
  assert.equal(item.status, 'ok');
  assert.equal(item.tools.length, 3);
  assert.match(item.note, /broken_schema_tool/);
  assert.equal(item.lastTest.ok, true);

  // 조회 도구 1: wiki_search (승인 없이 실행)
  const searchRes = await callTool('mcp_fake_mcp_wiki_search', { keyword: '점검' });
  assert.equal(searchRes.ok, true);
  assert.equal(searchRes.verified, true);
  assert.match(searchRes.data, /doc-1/);

  // 조회 도구 2: wiki_get (승인 없이 실행)
  const getRes = await callTool('mcp_fake_mcp_wiki_get', { id: 'doc-1' });
  assert.equal(getRes.ok, true);
  assert.match(getRes.data, /정기 점검 체크리스트/);
  assert.equal(approvals.length, 0);

  // 쓰기 도구: memo_create (미분류 → 안전하게 external 등급으로 매번 승인)
  const memoTool = registry.get('mcp_fake_mcp_memo_create');
  assert.equal(memoTool.risk, 'external');
  const pending = callTool('mcp_fake_mcp_memo_create', { title: '연습 메모', body: '가짜 MCP 쓰기 확인' });
  await new Promise(setImmediate);
  assert.equal(approvals.length, 1);
  assert.equal(approvals[0].risk, 'external');
  assert.equal(srv.state.wiki.length, 2, '승인 전에는 메모가 생기지 않아야 한다');

  gate.respond(approvals[0].id, 'once');
  const created = await pending;
  assert.equal(created.ok, true);
  assert.match(created.data, /연습 메모/);
  assert.equal(srv.state.wiki.length, 3);
});

test('연습 메일과 일정이 자동 수집으로 들어오고, 다음 쪽까지 빠짐없이, 두 번은 들어오지 않는다', { timeout: 20000 }, async (t) => {
  const srv = await startFakeCorp({ port: 0 });
  t.after(() => srv.close());
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cemong-fake-sync-'));
  const file = writeFakeConnectionsForPort(dir, srv.origin, { timeoutSec: 5 });
  const config = createConfig({ file: path.join(dir, 'config.json') });
  const manager = createIntegrations({ file, teamFiles: [], config, secrets: memSecrets(), fetch });
  const store = openStore(':memory:');
  t.after(() => { manager.close(); store.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  manager.list();
  assert.equal((await manager.setEnabled('fake_api', true)).ok, true);
  await manager.setSecret('fake_api', srv.token, 'Authorization');
  config.set({ sync: { on: ['fake-mail', 'fake-calendar'] } });
  let clock = new Date();
  const sync = createSync({ files: () => [file], store, feeder: createFeeder({ store, getConfig: config.get }), getConfig: config.get, readRaw: manager.readRaw, now: () => clock });
  const look = await sync.preview('fake-mail', AbortSignal.timeout(5000));
  assert.deepEqual([look.ok, look.total, look.note], [true, 20, '']);
  // 25통은 한 번에 20통씩 두 번에 나눠 들어온다.
  let got = await sync.poll({});
  assert.deepEqual([got.errors, got.added.length], [[], 20]);
  clock = new Date(+clock + 4 * 60000);
  got = await sync.poll({});
  assert.deepEqual([got.errors, got.added.length], [[], 5]);
  clock = new Date(+clock + 4 * 60000);
  assert.equal((await sync.poll({})).added.length, 0);
  const mail = store.feeds.list({ query: '샘플 일정' }).find((x) => x.meta.from === '고객A');
  assert.match(mail.text, /내일까지 알려주시면/);
  assert.doesNotMatch(mail.text, /<br>|<b>/);
  assert.ok(sync.calendar.list().some((e) => e.title === '고객A 샘플 일정 회의'));
});
