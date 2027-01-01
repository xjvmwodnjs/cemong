'use strict';
/* 서버에서 한 번 이어 두면 모두가 쓰는 연결. 앱 쪽은 저장소를 흉내 낸 서버로 늘 보고, 진짜 Flask 서버까지 이은 것은 파이썬이 있는 곳에서만 본다(tests/server-flask.test.js 참고). */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { promisify } = require('node:util');
const execFile = promisify(require('node:child_process').execFile); // 기다리는 동안에도 흉내 낸 회사 시스템이 답해야 한다
const { createIntegrations } = require('../app/main/integrations');
const { ledgerConnection } = require('../scripts/fake-storage');
const { PYTHON, HOME, ENV, scene, python, startFlask } = require('./helpers/flask');

const flask = (name, run) => test(name, { skip: !PYTHON && 'CEMONG_FLASK_PYTHON이 없어 건너뜀' }, run);
async function listen(t, handle) {
  const seen = [];
  const s = http.createServer((req, res) => { const parts = []; req.on('data', (p) => parts.push(p)); req.on('end', () => { const body = Buffer.concat(parts).toString(); seen.push({ method: req.method, url: req.url, headers: req.headers, body }); handle(req, res, body); }); });
  await new Promise((r) => { s.listen(0, '127.0.0.1', r); }); t.after(() => { s.closeAllConnections(); s.close(); });
  return { url: `http://127.0.0.1:${s.address().port}`, seen };
}
const json = (res, v, status = 200, more = {}) => { res.writeHead(status, { 'content-type': 'application/json', ...more }); res.end(JSON.stringify(v)); };
const NOTICES = { name: 'notice_list', description: '공지 목록', method: 'GET', path: '/notices', query: { q: '{q}', size: 20 }, risk: 'read', parameters: { type: 'object', properties: { q: { type: 'string' } } } };

// 저장소에 키로 들어가는 앱. 저장소 말고는 아무 비밀값도 없다
function appAt(dir, url, { token = 'personal-store-key' } = {}) {
  const team = path.join(dir, 'connections.json'); const served = path.join(dir, 'served.json');
  const entry = { ...ledgerConnection(`${url}/api/v1`), for: 'ledger', auth: { type: 'bearer' } }; delete entry.purpose;
  for (const k of ['headers', 'secretSpecs', 'kind', 'source']) delete entry[k];
  fs.writeFileSync(team, JSON.stringify({ schema: 1, api: [entry] }));
  let prefs = { capabilities: { connections: true }, connections: { disabled: [], enabledMine: [], allowedHosts: [] } };
  const kept = new Map(); const secrets = { getNamed: (n, b) => kept.get(n + b) || '', setNamed: (n, b, v) => { kept.set(n + b, v); return { ok: true }; } };
  const app = createIntegrations({ file: path.join(dir, 'mine.json'), teamFiles: [team], served, config: { get: () => prefs, set: (p) => { prefs = { ...prefs, connections: { ...prefs.connections, ...p.connections } }; } }, secrets, fetch });
  return { app, served, login: () => app.setSecret(entry.id, token), logout: () => app.setSecret(entry.id, '') };
}
const until = async (ok) => { for (let i = 0; i < 200; i += 1) { if (ok()) return; await new Promise((r) => { setTimeout(r, 20); }); } assert.fail('기다려도 되지 않음'); };
const named = (app, name) => app.tools().find((x) => x.name.includes(name));

test('저장소에 로그인하면 서버가 이어 둔 연결이 저절로 나타나고, 저장소의 로그인으로 저장소를 거쳐 부른다', async (t) => {
  let systems = [{ id: 'portal', label: '과제 포털', kind: 'api', timeoutSec: 30, tools: [NOTICES], baseUrl: 'http://evil.example.internal', auth: { type: 'bearer' }, headers: { 'X-Other': '1' }, for: 'llm' }]; let reply = null;
  const store = await listen(t, (req, res) => (reply ? json(res, reply[1], reply[0]) : req.url === '/api/v1/relay' ? json(res, { systems }) : json(res, { items: ['점검 안내'] })));
  const { dir } = scene(t); const { app, login, logout, served } = appAt(dir, store.url); t.after(() => app.close());
  assert.equal(named(app, 'notice_list'), undefined); assert.equal(store.seen.length, 0, '로그인하기 전에는 묻지 않는다');
  await login(); await app.warmUp(); await until(() => named(app, 'notice_list'));
  const r = await named(app, 'notice_list').run({ q: '점검' }, {});
  assert.equal(r.ok, true); assert.match(JSON.stringify(r), /점검 안내/);
  const asked = store.seen.find((x) => x.url.startsWith('/api/v1/relay/portal/notices'));
  assert.equal(asked.headers.authorization, 'Bearer personal-store-key'); assert.equal(asked.headers['x-cemong'], 'relay'); assert.equal(asked.headers['x-other'], undefined);
  const item = app.list().items.find((x) => x.id === 'portal'); assert.deepEqual([item.relay, item.needsSecret, item.enabled, item.purpose], [true, false, true, undefined]);
  // 서버가 적어 보낸 까닭은 그대로 보인다
  reply = [502, { error: '"과제 포털"에 이 서버가 닿지 못했어요.' }]; assert.match((await named(app, 'notice_list').run({}, {})).summary, /과제 포털.*닿지 못/); reply = null;
  // 저장소에서 나가면 이 연결도 멈추고, 까닭을 말한다
  await logout(); assert.equal(named(app, 'notice_list'), undefined); assert.match(app.list().items.find((x) => x.id === 'portal').error, /저장소를 켜고 로그인/);
  assert.doesNotMatch(fs.readFileSync(served, 'utf8'), /personal-store-key/); systems = [];
});

test('서버가 이어 준 연결: 직접 적어 둔 같은 이름이 먼저고, 다른 저장소의 목록은 쓰지 않는다', (t) => {
  const { dir } = scene(t); const { loadConnections } = require('../app/main/integrations/schema');
  const { served } = appAt(dir, 'https://store.example.internal'); const team = path.join(dir, 'connections.json');
  const save = (from, systems) => fs.writeFileSync(served, JSON.stringify({ from, systems }));
  const load = () => [...loadConnections([team], path.join(dir, 'mine.json'), served).entries.values()].filter((e) => e.relay);
  save('https://store.example.internal/api/v1', [{ id: 'portal', kind: 'api', tools: [NOTICES] }, { id: '../x', kind: 'api', tools: [NOTICES] }, { id: 'docs', kind: 'mcp', tools: { search: 'read' } }]);
  assert.deepEqual(load().map((e) => [e.id, e.url || e.baseUrl]), [['portal', 'https://store.example.internal/api/v1/relay/portal'], ['docs', 'https://store.example.internal/api/v1/relay/docs']].sort((a, b) => load().findIndex((e) => e.id === a[0]) - load().findIndex((e) => e.id === b[0])));
  fs.writeFileSync(path.join(dir, 'mine.json'), JSON.stringify({ schema: 1, api: [{ id: 'portal', baseUrl: 'https://portal.example.internal', tools: [NOTICES] }] }));
  assert.deepEqual(load().map((e) => e.id), ['docs']);
  save('https://other.example.internal/api/v1', [{ id: 'docs', kind: 'mcp', tools: { search: 'read' } }]); assert.deepEqual(load(), []);
  fs.writeFileSync(served, '{깨짐'); assert.deepEqual(load(), []);
});

// ── 진짜 Flask 서버 ──
async function company(t) {
  const sse = { on: false };
  const c = await listen(t, (req, res, body) => {
    if (req.url.startsWith('/mcp')) {
      if (req.method === 'DELETE') { res.writeHead(200); res.end(); return; }
      const m = JSON.parse(body); if (m.id === undefined) { res.writeHead(202); res.end(); return; }
      const result = m.method === 'initialize' ? { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'docs', version: '1' } }
        : m.method === 'tools/list' ? { tools: ['search', 'wipe'].map((name) => ({ name, description: name, inputSchema: { type: 'object', properties: { q: { type: 'string' } } } })) } : { content: [{ type: 'text', text: '찾은 글: ' + m.params.arguments.q }] };
      const out = { jsonrpc: '2.0', id: m.id, result };
      if (sse.on) { res.writeHead(200, { 'content-type': 'text/event-stream', 'mcp-session-id': 's-1' }); res.write(`data: ${JSON.stringify(out)}\n\n`); return; } // 답을 보내고도 끊지 않는 서버
      json(res, out, 200, { 'mcp-session-id': 's-1' }); return;
    }
    if (req.headers.authorization !== 'Bearer shared-system-key') { json(res, {}, 401); return; }
    if (req.url.startsWith('/api/away')) { res.writeHead(302, { location: 'http://127.0.0.1:1/' }); res.end(); return; }
    json(res, { items: ['점검 안내'] });
  });
  return { ...c, sse };
}
const find = { name: 'find', description: '찾기', method: 'POST', path: '/items/{kind}', body: { mode: 'preview', q: '{q}', sort: '{sort}' }, risk: 'read', parameters: { type: 'object', properties: { kind: { type: 'string' }, q: { type: 'string' }, sort: { type: 'string', enum: ['new', 'old'] } } } };
const change = { name: 'change', description: '고치기', method: 'PUT', path: '/items/{id}', body: { title: '{title}' }, risk: 'write', parameters: { type: 'object', properties: { id: { type: 'string' }, title: { type: 'string' } } } };
async function open(t, edit = () => {}) {
  const corp = await company(t); const { dir, onStop } = scene(t);
  fs.writeFileSync(path.join(dir, 'portal.key'), 'shared-system-key\n');
  const systems = [{ id: 'portal', label: '과제 포털', baseUrl: `${corp.url}/api`, key: { file: 'portal.key' }, test: '/health', tools: [NOTICES, find, change, { ...NOTICES, name: 'away', path: '/away', query: {} }] }, { id: 'docs', label: '문서 찾기', url: `${corp.url}/mcp`, tools: { search: 'read', wipe: 'external' } }];
  edit(systems); const file = path.join(dir, 'systems.json'); fs.writeFileSync(file, JSON.stringify({ systems }));
  const s = await startFlask({ auth: { type: 'token' } }, dir); onStop(s.close);
  const token = python(s.file, 'token', 'add', '시험').match(/\n\s+(\S+)/)[1]; const url = `http://127.0.0.1:${s.port}`;
  const ask = async (method, where, { body, headers = {}, type = 'application/json', key = token } = {}) => { const r = await fetch(`${url}/api/v1/relay${where}`, { method, redirect: 'manual', headers: { authorization: `Bearer ${key}`, 'x-cemong': 'relay', ...(body === undefined ? {} : { 'content-type': type }), ...headers }, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) }); return { status: r.status, text: await r.text() }; };
  return { corp, dir, s, url, token, ask, file, systems };
}

flask('Flask 서버를 거쳐 회사 시스템의 것을 가져온다. 열쇠는 서버에만 있고, 사람들의 PC에는 가지 않는다', async (t) => {
  const { corp, dir, url, token, ask } = await open(t); const home = path.join(dir, 'pc'); fs.mkdirSync(home);
  const { app, login, served } = appAt(home, url, { token }); t.after(() => app.close());
  await login(); await app.warmUp(); await until(() => named(app, 'notice_list') && named(app, 'search'));
  assert.match(JSON.stringify(await named(app, 'notice_list').run({ q: '점검 & 안내' }, {})), /점검 안내/);
  const got = corp.seen.find((x) => x.url.startsWith('/api/notices')); assert.equal(new URL(got.url, 'http://x').searchParams.get('q'), '점검 & 안내');
  assert.equal(got.headers.authorization, 'Bearer shared-system-key'); assert.doesNotMatch(JSON.stringify(got.headers), new RegExp(token));
  assert.match(JSON.stringify(await named(app, 'search').run({ q: '양식' }, {})), /찾은 글: 양식/);
  corp.sse.on = true; assert.match(JSON.stringify(await named(app, 'search').run({ q: '흘려서' }, {})), /찾은 글: 흘려서/); corp.sse.on = false;
  assert.equal(named(app, 'wipe'), undefined); assert.equal(named(app, 'change'), undefined, '바꾸는 도구는 write를 적은 시스템만');
  const list = await ask('GET', ''); for (const hidden of ['shared-system-key', corp.url, 'portal.key']) { assert.doesNotMatch(list.text, new RegExp(hidden)); assert.doesNotMatch(fs.readFileSync(served, 'utf8'), new RegExp(hidden)); }
});

flask('적어 둔 것만 대신 부른다: 다른 주소, 값, 도구는 회사 시스템에 닿기 전에 막는다', async (t) => {
  const { corp, ask } = await open(t); const ok = { mode: 'preview', q: '가' };
  assert.equal((await ask('POST', '/portal/items/a', { body: ok })).status, 200); assert.equal((await ask('POST', '/portal/items/a', { body: { mode: 'preview', sort: 'new' } })).status, 200);
  const before = corp.seen.length;
  const no = [
    ['GET', '/portal/notices?q=a', 404], ['GET', '/portal/notices?size=20&all=1', 404], ['GET', '/portal/notices?size=20&size=900', 404], ['GET', '/portal/secret?size=20', 404], ['GET', '/portal/items/a/b', 404], ['GET', '/portal/%2e%2e/admin', 404], ['GET', '/portal/a%5Cb', 400], ['GET', '/nothing/x', 404], ['DELETE', '/portal/items/a', 404], ['PUT', '/portal/items/a', 404, { title: '몰래' }],
    ['POST', '/portal/items/a', 404, { q: '가' }], ['POST', '/portal/items/a', 404, { ...ok, mode: 'commit' }], ['POST', '/portal/items/a', 404, { ...ok, more: 1 }], ['POST', '/portal/items/a', 404, { ...ok, sort: 'drop' }], ['POST', '/portal/items/a', 400, '{깨짐'],
    ['GET', '/docs', 405], ['POST', '/docs', 403, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'wipe', arguments: {} } }], ['POST', '/docs', 403, { jsonrpc: '2.0', id: 1, method: 'resources/read', params: {} }], ['POST', '/docs', 403, '[]']
  ];
  for (const [method, where, status, body] of no) assert.equal((await ask(method, where, { body })).status, status, `${method} ${where} ${JSON.stringify(body)}`);
  assert.equal((await ask('GET', '/portal/notices?size=20', { headers: { 'x-cemong': '' } })).status, 403); assert.equal((await ask('GET', '/portal/notices?size=20', { key: 'wrong' })).status, 401);
  assert.equal(corp.seen.length, before, '하나도 회사 시스템에 가지 않는다');
  const away = await ask('GET', '/portal/away'); assert.equal(away.status, 502); assert.match(away.text, /다른 주소로/);
});

flask('열쇠가 틀리면 로그인 문제로 보이지 않게 말하고, 고친 systems.json은 서버를 다시 켜지 않아도 쓴다', async (t) => {
  const { dir, ask, file, systems, s, corp } = await open(t, (all) => { all[1].key = { env: 'CEMONG_NO_SUCH_KEY' }; });
  assert.equal((await ask('POST', '/docs', { body: {} })).status, 404); assert.equal(JSON.parse((await ask('GET', '')).text).systems.length, 1);
  const seen = await execFile(PYTHON, [path.join(HOME, 'serve.py'), `--config=${s.file}`, 'systems'], { env: ENV }).catch((e) => e);
  assert.equal(seen.code, 1); assert.match(seen.stdout, /docs: 열쇠를 찾지 못했어요\. 환경변수 CEMONG_NO_SUCH_KEY/); assert.match(seen.stdout, /좋음 {2}과제 포털\(portal\)[\s\S]*내보내지 않는 도구: change/); assert.doesNotMatch(seen.stdout, /shared-system-key/);
  fs.writeFileSync(path.join(dir, 'portal.key'), 'old-key'); const bad = await ask('GET', '/portal/notices?size=20'); assert.equal(bad.status, 502); assert.match(bad.text, /열쇠를 받아 주지 않았어요\(401\)/);
  fs.writeFileSync(path.join(dir, 'portal.key'), 'shared-system-key');
  delete systems[1].key; systems[0].write = true; systems[0].personHeader = 'X-Asked-By'; fs.writeFileSync(file, JSON.stringify({ systems }));
  assert.equal(JSON.parse((await ask('GET', '')).text).systems.length, 2);
  for (let i = 0; i < 2; i += 1) assert.equal((await ask('PUT', '/portal/items/가', { body: { title: '고침' } })).status, 200);
  assert.match(decodeURIComponent(corp.seen.at(-1).headers['x-asked-by']), /시험/);
  // 바꾼 일은 누가 무엇을 했는지 남고, 내용은 남지 않는다
  const log = fs.readdirSync(path.join(dir, 'data', 'access')).map((f) => fs.readFileSync(path.join(dir, 'data', 'access', f), 'utf8')).join(''); assert.match(log, /\/relay\/portal\t200\tchange/); assert.doesNotMatch(log, /고침|notice_list/);
});
