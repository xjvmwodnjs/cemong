'use strict';
// T-010 후속 수정(나 항목): API 확인·warmUp·도구 변경 알림·건너뛴 도구·다중 비밀값·POST read·시간제한·charset·4글자 가림·lastTest
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { loadConnections } = require('../app/main/integrations/schema');
const {
  callApi, probeApi, friendly, DEFAULT_CONNECT_TIMEOUT_MS, DEFAULT_CALL_TIMEOUT_MS
} = require('../app/main/integrations/httpApi');
const { mask, secretForms } = require('../app/main/integrations/format');
const { createIntegrations } = require('../app/main/integrations');
const { createRegistry } = require('../app/main/agent/registry');
const { createGate } = require('../app/main/agent/gate');
const { createTurn } = require('../app/main/agent/turn');
const { createConfig, DEFAULTS } = require('../app/main/config');
const { createBus } = require('../app/main/bus');
const { openStore } = require('../app/main/store/db');
const { createOpenCodeEngine } = require('../app/main/opencode/engine');

const fixture = path.join(__dirname, 'fixtures/integration-stdio.js');
const rpcResult = (id, result) => ({ jsonrpc: '2.0', id, result });
const sendJson = (res, value) => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(value)); };
async function jsonRequest(req) {
  let body = '';
  for await (const chunk of req) body += chunk;
  return JSON.parse(body);
}
async function server(t, handler) {
  const srv = http.createServer(handler);
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  t.after(() => { srv.closeAllConnections(); srv.close(); });
  return 'http://127.0.0.1:' + srv.address().port;
}
function memSecrets() {
  const map = new Map();
  return {
    getNamed: (name, binding) => { const v = map.get(name); return v?.binding === binding ? v.value : ''; },
    setNamed: (name, binding, value) => { if (value) map.set(name, { binding, value }); else map.delete(name); return { ok: true, saved: Boolean(value) }; }
  };
}
async function poll(check, tries = 80, step = 25) {
  for (let i = 0; i < tries; i += 1) { if (check()) return; await new Promise((r) => setTimeout(r, step)); }
  assert.ok(check());
}

test('나-1·나-9 API 확인: test GET, HEAD 404/405/400 성공, 오류 구분, list 초기 확인과 lastTest 유지', async (t) => {
  let headStatus = 404;
  let healthStatus = 200;
  let headCalls = 0;
  let healthCalls = 0;
  const origin = await server(t, (req, res) => {
    if (req.url === '/api/health' && req.method === 'GET') { healthCalls += 1; res.writeHead(healthStatus).end('ok'); return; }
    if (req.method === 'HEAD') { headCalls += 1; res.writeHead(headStatus).end(); return; }
    res.writeHead(200).end('{}');
  });

  for (const status of [404, 405, 400]) {
    headStatus = status;
    const r = await probeApi({ fetch, entry: { baseUrl: origin + '/api', auth: { type: 'none' } } });
    assert.equal(r.ok, true);
    assert.match(r.message, /서버까지는 닿았어\. 실제 도구는 한 번 써 봐야 확실해/);
  }
  headStatus = 401;
  const err401 = await probeApi({ fetch, entry: { baseUrl: origin + '/api', auth: { type: 'none' } } }).then(() => '', friendly);
  headStatus = 502;
  const err5xx = await probeApi({ fetch, entry: { baseUrl: origin + '/api', auth: { type: 'none' } } }).then(() => '', friendly);
  const errCert = friendly(Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('self signed'), { code: 'DEPTH_ZERO_SELF_SIGNED_CERT' }) }));
  const errConn = friendly(Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }) }));
  assert.equal(new Set([err401, err5xx, errCert, errConn]).size, 4);
  for (const code of ['CONNECTION_REFUSED', 'CONNECTION_RESET', 'ADDRESS_UNREACHABLE', 'INTERNET_DISCONNECTED']) assert.equal(friendly(new Error(`net::ERR_${code}`)), errConn); // 앱 안의 통신은 오류 이름이 다르다
  assert.notEqual(friendly(new Error('net::ERR_CONNECTION_TIMED_OUT')), errConn);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cemong-api-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const team = path.join(dir, 'team.json');
  fs.writeFileSync(team, JSON.stringify({
    schema: 1,
    api: [
      { id: 'with_test', baseUrl: origin + '/api', test: '/health', tools: [{ name: 'q', description: '조회', risk: 'read', path: '/items' }] },
      { id: 'head_only', baseUrl: origin + '/api', tools: [{ name: 'q', description: '조회', risk: 'read', path: '/items' }] }
    ]
  }));
  headStatus = 405;
  const config = createConfig({ file: path.join(dir, 'config.json') });
  let manager;
  const seenSnapshots = [];
  manager = createIntegrations({
    file: path.join(dir, 'mine.json'), teamFiles: [team], config, secrets: memSecrets(), fetch,
    onChange: () => { if (manager) seenSnapshots.push(manager.list().items); }
  });
  t.after(() => manager.close());

  manager.list();
  await poll(() => manager.list().items.every((i) => i.status === 'ok'));
  assert.ok(healthCalls >= 1 && headCalls >= 1);

  const tested = await manager.test('head_only');
  assert.equal(tested.ok, true);
  assert.match(tested.message, /서버까지는 닿았어/);
  const latestItem = seenSnapshots.at(-1).find((i) => i.id === 'head_only');
  assert.equal(latestItem.lastTest.ok, true);
  assert.equal(latestItem.lastTest.message, tested.message);
  assert.ok(latestItem.lastTest.at);

  healthStatus = 403;
  const failedTest = await manager.test('with_test');
  assert.equal(failedTest.ok, false);
  const failedItem = manager.list().items.find((i) => i.id === 'with_test');
  assert.equal(failedItem.lastTest.ok, false);
  assert.match(failedItem.lastTest.message, /인증이나 권한/);
});

test('나-2·나-3 warmUp·동일 목록 알림 억제·대화 중 엔진 미재시작·건너뛴 도구 note 표시', { timeout: 8000 }, async (t) => {
  let channel;
  const secretTok = 'tok-very-secret-9999';
  let mcpTools = [
    { name: 'good_one', inputSchema: { type: 'object' } },
    { name: 'bad_schema_1', inputSchema: { type: 'string' } },
    { name: 'bad_schema_2', inputSchema: { type: 'array' } },
    { name: 'bad name 3', inputSchema: { type: 'object' } },
    { name: 'bad_schema_4' },
    { name: 'bad_schema_5', inputSchema: { type: 'number' } },
    { name: 'z_bad_' + secretTok, inputSchema: { type: 'object' } }
  ];
  const listening = Promise.withResolvers();
  const origin = await server(t, async (req, res) => {
    if (req.method === 'GET') {
      channel = res;
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.flushHeaders();
      listening.resolve();
      return;
    }
    const msg = await jsonRequest(req);
    if (msg.method === 'initialize') return sendJson(res, rpcResult(msg.id, { protocolVersion: '2025-11-25' }));
    if (msg.method === 'tools/list') return sendJson(res, rpcResult(msg.id, { tools: mcpTools }));
    res.writeHead(202).end();
  });

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cemong-warm-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const team = path.join(dir, 'team.json');
  fs.writeFileSync(team, JSON.stringify({
    schema: 1,
    mcp: [
      { id: 'wiki', url: origin, auth: { type: 'bearer' }, tools: { good_one: 'read' } },
      { id: 'dead', url: 'http://127.0.0.1:1/mcp' }
    ]
  }));
  const config = createConfig({ file: path.join(dir, 'config.json') });
  const secrets = memSecrets();
  secrets.setNamed('wiki:Authorization', origin, secretTok);
  let changes = 0;
  const manager = createIntegrations({
    file: path.join(dir, 'mine.json'), teamFiles: [team], config, secrets, fetch,
    connectTimeoutMs: 500, onChange: () => { changes += 1; }
  });
  t.after(() => manager.close());

  await manager.warmUp();
  await listening.promise;
  const item = manager.list().items.find((i) => i.id === 'wiki');
  assert.equal(item.status, 'ok');
  assert.equal(item.tools.length, 1);
  assert.match(item.note, /6개/);
  assert.match(item.note, /bad_schema_1.*외 1개/);
  assert.ok(!item.note.includes(secretTok), '건너뛴 도구 이름에 섞인 비밀값은 가려야 한다');

  const beforeChanges = changes;
  mcpTools = [...mcpTools].reverse();
  channel.write('data: ' + JSON.stringify({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' }) + '\n\n');
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(changes, beforeChanges, '도구 목록 내용이 같으면 변경 알림을 내지 않아야 한다');

  const ocDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cemong-oc-int-'));
  const store = openStore(':memory:');
  const ocCfg = structuredClone(DEFAULTS);
  Object.assign(ocCfg.opencode, { model: 'company/glm', allowedProviders: ['company'] });
  const bus = createBus();
  const gate = createGate({ bus, send: () => {} });
  const registry = createRegistry({ getConfig: () => ocCfg, tools: new Map(), integrations: manager });
  const log = { closed: 0, envs: [] };
  let releaseTurn1;
  const factory = () => (o) => {
    log.envs.push(JSON.parse(o.env.OPENCODE_CONFIG_CONTENT));
    let live = true;
    return {
      kind: 'server', alive: () => live, async start() {}, async remove() {},
      async prompt(p) {
        p.onEvent({ type: 'session', sessionId: p.sessionId || 's1' });
        if (!releaseTurn1) await new Promise((r) => { releaseTurn1 = r; });
        return { sessionId: p.sessionId || 's1', text: '응', finish: 'stop' };
      },
      async close() { live = false; log.closed += 1; }
    };
  };
  const engine = createOpenCodeEngine({
    getConfig: () => ocCfg, registry, gate, store, bus, baseCtx: { store }, dir: ocDir,
    locate: () => 'opencode.exe', run: async () => ({ out: '2.0.0' }), reap: async () => false,
    transports: { cli: factory(), server: factory() }
  });
  t.after(async () => { await engine.close(); store.close(); fs.rmSync(ocDir, { recursive: true, force: true }); });

  const turn1 = engine.run({ text: '첫째', send: () => {} });
  await poll(() => Boolean(releaseTurn1));
  mcpTools = [{ name: 'good_one', inputSchema: { type: 'object' } }, { name: 'good_two', inputSchema: { type: 'object' } }];
  channel.write('data: ' + JSON.stringify({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' }) + '\n\n');
  await poll(() => manager.get('mcp_wiki_good_two'));
  assert.equal(changes, beforeChanges + 1);
  assert.equal(log.closed, 0, '대화 중에는 엔진을 재시작하지 않아야 한다');
  await assert.rejects(engine.chat({ messages: [{ content: '정리' }] }), { kind: 'busy' });
  releaseTurn1();
  assert.equal((await turn1).ok, true);

  await engine.run({ text: '둘째', send: () => {} });
  assert.equal(log.closed, 1);
  assert.equal(log.envs.at(-1).agent.cemong.permission.cemong_mcp_wiki_good_two, 'allow');
  await engine.run({ text: '셋째', send: () => {} });
  assert.equal(log.closed, 1);
});

test('나-4 고정 headers·일반 env·비밀 이름 거절·다중 비밀값·setSecret 2/3인자·OpenCode/mcpServers 붙여넣기와 {env:NAME}', async (t) => {
  const seenHeaders = [];
  const origin = await server(t, (req, res) => {
    seenHeaders.push(req.headers);
    res.end(JSON.stringify({ ok: true, leak: 'secretA1111 secretB2222 bearerC3333' }));
  });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cemong-sec-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const prevEnv = process.env.CEMONG_TEST_DO_NOT_READ;
  process.env.CEMONG_TEST_DO_NOT_READ = 'env-secret-must-never-leak';
  t.after(() => {
    if (prevEnv === undefined) delete process.env.CEMONG_TEST_DO_NOT_READ;
    else process.env.CEMONG_TEST_DO_NOT_READ = prevEnv;
  });

  const team = path.join(dir, 'team.json');
  const mine = path.join(dir, 'mine.json');
  const pastedServers = path.join(dir, 'servers.json');
  fs.writeFileSync(team, JSON.stringify({
    schema: 1,
    api: [
      { id: 'multi_api', baseUrl: origin, auth: { type: 'bearer' }, headers: { 'X-System': 'cemong' }, secretHeaders: ['X-A', 'X-B'],
        tools: [{ name: 'get', description: '조회', risk: 'read', path: '/items' }] },
      { id: 'single_api', baseUrl: origin, auth: { type: 'header', header: 'X-Only' },
        tools: [{ name: 'get', description: '조회', risk: 'read', path: '/items' }] },
      { id: 'bad_hdr_auth', baseUrl: origin, headers: { Authorization: 'Bearer nope' }, tools: [] },
      { id: 'bad_hdr_cookie', baseUrl: origin, headers: { Cookie: 'sid=1234' }, tools: [] },
      { id: 'bad_hdr_key', baseUrl: origin, headers: { 'X-Api-Key': 'raw-key' }, tools: [] },
      { id: 'bad_hdr_cred', baseUrl: origin, headers: { 'X-Credential': 'raw-cred' }, tools: [] }
    ],
    mcp: [
      { id: 'multi_stdio', command: process.execPath, args: [fixture, 'env-echo'], env: { MODE: 'prod' }, secretEnv: ['A', 'B'], tools: { echo: 'read' } },
      { id: 'bad_env', command: process.execPath, args: [fixture], env: { API_TOKEN: 'raw-token' } }
    ]
  }));
  fs.writeFileSync(mine, JSON.stringify({
    mcp: {
      oc_remote: {
        type: 'remote', url: origin,
        headers: { 'X-System': 'cemong', Authorization: 'Bearer pasted-literal-1', 'X-Api-Key': '{env:CEMONG_TEST_DO_NOT_READ}', 'X-Partner-Token': 'pasted-literal-2' }
      },
      oc_local: {
        type: 'local', command: [process.execPath, fixture, 'env-echo'],
        environment: { MODE: 'prod', A_TOKEN: 'lit-a', B_PASSWORD: '{env:CEMONG_TEST_DO_NOT_READ}' }
      }
    }
  }));
  fs.writeFileSync(pastedServers, JSON.stringify({
    mcpServers: {
      ms_local: { command: process.execPath, args: [fixture], env: { MODE: 'prod', FIRST_KEY: 'lit-1', SECOND_SECRET: '{env:CEMONG_TEST_DO_NOT_READ}' } }
    }
  }));

  const msLoaded = loadConnections([], pastedServers);
  assert.deepEqual(msLoaded.entries.get('ms_local').secretSpecs.map((s) => s.name), ['FIRST_KEY', 'SECOND_SECRET']);
  assert.deepEqual(msLoaded.entries.get('ms_local').env, { MODE: 'prod' });
  assert.ok(msLoaded.errors.some((m) => m.includes('ms_local') && m.includes('FIRST_KEY') && m.includes('SECOND_SECRET')));
  assert.ok(!JSON.stringify(msLoaded).includes('lit-1') && !JSON.stringify(msLoaded).includes('env-secret-must-never-leak'));

  const config = createConfig({ file: path.join(dir, 'config.json') });
  const secrets = memSecrets();
  const manager = createIntegrations({ file: mine, teamFiles: [team], config, secrets, fetch });
  t.after(() => manager.close());

  const listed = manager.list();
  const dump = JSON.stringify(listed);
  for (const leak of ['pasted-literal-1', 'pasted-literal-2', 'env-secret-must-never-leak', 'CEMONG_TEST_DO_NOT_READ', 'raw-token', 'raw-key']) {
    assert.ok(!dump.includes(leak), '노출 금지: ' + leak);
  }
  for (const id of ['bad_hdr_auth', 'bad_hdr_cookie', 'bad_hdr_key', 'bad_hdr_cred', 'bad_env']) {
    assert.ok(!listed.items.some((i) => i.id === id));
    assert.ok(listed.errors.some((msg) => msg.includes(id) && msg.includes('비밀값')));
  }
  assert.deepEqual(listed.items.find((i) => i.id === 'oc_remote').secrets.map((s) => s.name), ['Authorization', 'X-Api-Key', 'X-Partner-Token']);
  assert.deepEqual(listed.items.find((i) => i.id === 'oc_local').secrets.map((s) => s.name), ['A_TOKEN', 'B_PASSWORD']);

  assert.equal((await manager.setSecret('single_api', 'only-secret-1234')).ok, true);
  assert.equal(manager.list().items.find((i) => i.id === 'single_api').hasSecret, true);

  assert.equal((await manager.setSecret('multi_api', 'oops')).ok, false);
  assert.equal((await manager.setSecret('multi_api', 'bearerC3333', 'Authorization')).ok, true);
  assert.equal((await manager.setSecret('multi_api', 'secretA1111', 'X-A')).ok, true);
  assert.equal(manager.list().items.find((i) => i.id === 'multi_api').hasSecret, false);
  assert.equal((await manager.setSecret('multi_api', 'secretB2222', 'X-B')).ok, true);
  const readyApi = manager.list().items.find((i) => i.id === 'multi_api');
  assert.equal(readyApi.hasSecret, true);
  assert.deepEqual(readyApi.secrets.map((s) => ({ name: s.name, set: s.set })), [
    { name: 'Authorization', set: true }, { name: 'X-A', set: true }, { name: 'X-B', set: true }
  ]);
  const apiRes = await manager.get('api_multi_api_get').run({}, { signal: new AbortController().signal });
  assert.equal(apiRes.ok, true);
  assert.equal(seenHeaders.at(-1)['x-system'], 'cemong');
  assert.equal(seenHeaders.at(-1).authorization, 'Bearer bearerC3333');
  assert.equal(seenHeaders.at(-1)['x-a'], 'secretA1111');
  assert.equal(seenHeaders.at(-1)['x-b'], 'secretB2222');
  assert.ok(!apiRes.data.includes('secretA1111') && !apiRes.data.includes('secretB2222') && !apiRes.data.includes('bearerC3333'));

  assert.equal((await manager.setSecret('multi_stdio', 'envValA999', 'A')).ok, true);
  assert.equal((await manager.setSecret('multi_stdio', 'envValB888', 'B')).ok, true);
  assert.equal((await manager.test('multi_stdio')).ok, true);
  const stdioRes = await manager.get('mcp_multi_stdio_echo').run({ text: 'x' }, { signal: new AbortController().signal });
  assert.equal(stdioRes.ok, true);
  assert.match(stdioRes.data, /"MODE":"prod"/);
  assert.match(stdioRes.data, /"A":"\[가림\]"/);
  assert.match(stdioRes.data, /"B":"\[가림\]"/);
  assert.ok(!stdioRes.data.includes('envValA999') && !stdioRes.data.includes('envValB888'));
});

test('나-5·나-6·나-7·나-8 POST read 허용/PUT·PATCH·DELETE 불가, 제한시간, charset, 4글자 미만 미가림', async (t) => {
  assert.equal(DEFAULT_CONNECT_TIMEOUT_MS, 15000);
  assert.equal(DEFAULT_CALL_TIMEOUT_MS, 60000);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cemong-misc-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const origin = await server(t, (req, res) => {
    if (req.url === '/search') { res.end('{"hits":[1,2]}'); return; }
    if (req.url === '/slow') { setTimeout(() => res.end('{}'), 1500); return; }
    if (req.url === '/euckr') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=euc-kr' });
      res.end(Buffer.concat([Buffer.from('{"text":"'), Buffer.from([0xc7, 0xd1, 0xb1, 0xdb]), Buffer.from('"}')]));
      return;
    }
    if (req.url === '/unknown') {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=not-a-real-charset' });
      res.end(Buffer.from('테스트', 'utf8'));
    }
  });

  const file = path.join(dir, 'connections.json');
  fs.writeFileSync(file, JSON.stringify({
    schema: 1,
    api: [
      { id: 'search_api', baseUrl: origin, timeoutSec: 1, tools: [
        { name: 'find', description: '검색', method: 'POST', risk: 'read', path: '/search', body: { q: '{q}' } },
        { name: 'slow', description: '느림', method: 'GET', risk: 'read', path: '/slow' }
      ] },
      { id: 'bad_put', baseUrl: origin, tools: [{ name: 'x', description: 'x', method: 'PUT', risk: 'read', path: '/x' }] },
      { id: 'bad_patch', baseUrl: origin, tools: [{ name: 'x', description: 'x', method: 'PATCH', risk: 'read', path: '/x' }] },
      { id: 'bad_del', baseUrl: origin, tools: [{ name: 'x', description: 'x', method: 'DELETE', risk: 'read', path: '/x' }] },
      { id: 'bad_t0', baseUrl: origin, timeoutSec: 0, tools: [] },
      { id: 'bad_t301', baseUrl: origin, timeoutSec: 301, tools: [] }
    ]
  }));
  const loaded = loadConnections([file], path.join(dir, 'none.json'));
  assert.ok(loaded.entries.has('search_api'));
  for (const id of ['bad_put', 'bad_patch', 'bad_del', 'bad_t0', 'bad_t301']) assert.ok(!loaded.entries.has(id));

  const config = createConfig({ file: path.join(dir, 'config.json') });
  const manager = createIntegrations({ file: path.join(dir, 'none.json'), teamFiles: [file], config, secrets: memSecrets(), fetch });
  t.after(() => manager.close());
  const bus = createBus();
  const approvals = [];
  const gate = createGate({ bus, send: (e) => { if (e.type === 'approval') approvals.push(e); } });
  const registry = createRegistry({ getConfig: config.get, integrations: manager });
  const turn = createTurn({ registry, gate, bus, send: () => {}, ctx: { session: 's', signal: new AbortController().signal } });
  const postRes = await turn.call({ name: 'api_search_api_find', arguments: JSON.stringify({ q: 'hi' }) });
  assert.equal(postRes.ok, true);
  assert.equal(postRes.verified, true);
  assert.equal(approvals.length, 0);

  const slowRes = await manager.get('api_search_api_slow').run({}, { signal: new AbortController().signal });
  assert.equal(slowRes.ok, false);
  assert.match(slowRes.summary, /늦어/);

  const euckr = await callApi({ fetch, entry: { baseUrl: origin, auth: { type: 'none' } }, tool: { method: 'GET', path: '/euckr' } });
  assert.deepEqual(euckr.value, { text: '한글' });
  const fallback = await callApi({ fetch, entry: { baseUrl: origin, auth: { type: 'none' } }, tool: { method: 'GET', path: '/unknown' } });
  assert.equal(fallback.value, '테스트');

  const forms = secretForms({ auth: { type: 'basic' } }, 'id:secret-pass-9999');
  assert.ok(!forms.includes('id') && forms.includes('secret-pass-9999'));
  assert.equal(mask('id=1, abc, abcd, secret-pass-9999', [...forms, 'abc', 'abcd']), 'id=1, abc, [가림], [가림]');
});
