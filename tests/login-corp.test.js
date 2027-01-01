'use strict';
// T-029 사내 AD 로그인(Windows 자동 로그인, REST API OAuth, Entra/ADFS 호환, 설정 표시) 통합·보안 시험.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { createIntegrations } = require('../app/main/integrations');
const { loadConnections } = require('../app/main/integrations/schema');
const { formatNtlmDomains } = require('../app/main/integrations/windowsAuth');
const oauth = require('../app/main/integrations/oauth');
const { createConfig } = require('../app/main/config');

const ROOT = path.resolve(__dirname, '..');
const makeTemp = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'cemong-corp-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
const readBody = async (req) => { let s = ''; for await (const c of req) s += c; return s; };
const sendJson = (res, status, obj, headers = {}) => {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body), ...headers });
  res.end(body);
};

async function startServer(t, handler) {
  const srv = http.createServer(handler);
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  t.after(() => { srv.closeAllConnections(); srv.close(); });
  return 'http://127.0.0.1:' + srv.address().port;
}

function memSecrets() {
  const named = new Map();
  const oauthMap = new Map();
  const norm = (s) => String(s || '').replace(/\/+$/, '');
  return {
    getNamed: (k, b) => (named.get(k)?.b === b ? named.get(k).v : ''),
    setNamed: (k, b, v) => { if (v) named.set(k, { b, v }); else named.delete(k); return { ok: true, saved: Boolean(v) }; },
    hasNamedAtDifferentBinding: (k, b) => Boolean(named.get(k)?.v && named.get(k).b !== b),
    getOauth: (id, b, as) => { const r = oauthMap.get(id); return r && r.b === b && (!as || r.as === norm(as)) ? r.v : ''; },
    setOauth: (id, b, as, v) => { if (v) oauthMap.set(id, { b, as: norm(as), v }); else oauthMap.delete(id); return { ok: true, saved: Boolean(v) }; },
    hasOauthAtDifferentBinding: (id, b, as) => Boolean(oauthMap.get(id)?.v && (oauthMap.get(id).b !== b || (as && oauthMap.get(id).as !== norm(as)))),
    rawDump: () => JSON.stringify([...oauthMap.entries()])
  };
}

// Entra/ADFS 동작과 REST API OAuth를 재현하는 가짜 인증+API 서버.
async function startEntraEnv(t, opts = {}) {
  const cfg = { omitPkceMeta: false, pkceMethods: ['S256'], rejectResource: false, issuerOverride: null, includeIdToken: false, tokenTtlSec: 3600, refreshStatus: 200, separateAuth: false, ...opts };
  const log = { resourceMetaHits: 0, authorizeUrls: [], tokenCalls: [], apiCalls: [] };
  const codes = new Map();
  const validAccess = new Set();
  const validRefresh = new Set();
  let seq = 0;
  let apiOrigin = '';
  let authOrigin = '';

  const authHandler = async (req, res) => {
    const u = new URL(req.url, authOrigin);
    const issuer = authOrigin + '/tenant-1/v2.0';
    if (req.method === 'GET' && u.pathname.endsWith('/openid-configuration')) {
      return sendJson(res, 200, {
        issuer: cfg.issuerOverride ?? issuer,
        authorization_endpoint: authOrigin + '/tenant-1/oauth2/authorize',
        token_endpoint: authOrigin + '/tenant-1/oauth2/token',
        response_types_supported: ['code'],
        grant_types_supported: ['authorization_code', 'refresh_token'],
        ...(cfg.omitPkceMeta ? {} : { code_challenge_methods_supported: cfg.pkceMethods })
      });
    }
    if (req.method === 'POST' && u.pathname === '/tenant-1/oauth2/token') {
      const form = new URLSearchParams(await readBody(req));
      log.tokenCalls.push(Object.fromEntries(form.entries()));
      if (cfg.rejectResource && form.has('resource')) return sendJson(res, 400, { error: 'invalid_request' });
      const grant = form.get('grant_type');
      if (grant === 'authorization_code') {
        const rec = codes.get(form.get('code'));
        codes.delete(form.get('code'));
        const challenge = crypto.createHash('sha256').update(form.get('code_verifier') || '').digest('base64url');
        if (!rec || rec.challenge !== challenge || rec.clientId !== form.get('client_id') || rec.redirectUri !== form.get('redirect_uri')) {
          return sendJson(res, 400, { error: 'invalid_grant' });
        }
        const at = 'corp-at-secret-' + (++seq);
        const rt = 'corp-rt-secret-' + seq;
        validAccess.add(at); validRefresh.add(rt);
        const body = { access_token: at, token_type: 'Bearer', expires_in: cfg.tokenTtlSec, refresh_token: rt };
        if (cfg.includeIdToken) {
          const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
          body.id_token = [b64({ alg: 'RS256' }), b64({ name: '홍길동', email: 'user-a@corp.example.internal', sub: 'u1' }), 'sig12345678'].join('.');
        }
        return sendJson(res, 200, body);
      }
      if (grant === 'refresh_token') {
        if (cfg.refreshStatus !== 200) return sendJson(res, cfg.refreshStatus, { error: 'invalid_grant' });
        const rt = form.get('refresh_token');
        if (!validRefresh.has(rt)) return sendJson(res, 400, { error: 'invalid_grant' });
        validRefresh.delete(rt);
        const at = 'corp-at-refreshed-' + (++seq);
        const nextRt = 'corp-rt-refreshed-' + seq;
        validAccess.add(at); validRefresh.add(nextRt);
        return sendJson(res, 200, { access_token: at, token_type: 'Bearer', expires_in: cfg.tokenTtlSec, refresh_token: nextRt });
      }
      return sendJson(res, 400, { error: 'unsupported_grant_type' });
    }
    res.writeHead(404).end();
  };

  const apiHandler = async (req, res) => {
    const u = new URL(req.url, apiOrigin);
    if (u.pathname.startsWith('/.well-known/oauth-protected-resource')) { log.resourceMetaHits += 1; res.writeHead(404).end(); return; }
    if (!cfg.separateAuth && (u.pathname.startsWith('/tenant-1/') || u.pathname.startsWith('/.well-known/'))) return authHandler(req, res);
    const auth = String(req.headers.authorization || '');
    const bearer = auth.startsWith('Bearer ') ? auth.slice(7) : '';
    log.apiCalls.push({ method: req.method, path: u.pathname, auth });
    if (!validAccess.has(bearer)) return sendJson(res, 401, { error: 'unauthorized' });
    if (req.method === 'GET' && u.pathname === '/api/health') return sendJson(res, 200, { ok: true });
    if (req.method === 'GET' && u.pathname === '/api/items') return sendJson(res, 200, { items: [{ id: '1', note: 'leak:' + bearer }] });
    if (req.method === 'POST' && u.pathname === '/api/items') return sendJson(res, 201, { id: 'new-1', title: JSON.parse((await readBody(req)) || '{}').title });
    res.writeHead(404).end();
  };

  apiOrigin = await startServer(t, apiHandler);
  authOrigin = cfg.separateAuth ? await startServer(t, authHandler) : apiOrigin;

  const makeBrowser = () => async (authUrl) => {
    log.authorizeUrls.push(authUrl);
    const u = new URL(authUrl);
    if (cfg.rejectResource && u.searchParams.has('resource')) throw new Error('unexpected resource param');
    const code = 'entra-code-' + (++seq);
    const redirectUri = u.searchParams.get('redirect_uri');
    codes.set(code, { clientId: u.searchParams.get('client_id'), challenge: u.searchParams.get('code_challenge'), redirectUri });
    const deliver = new URL(redirectUri);
    deliver.hostname = '127.0.0.1';
    deliver.searchParams.set('code', code);
    deliver.searchParams.set('state', u.searchParams.get('state'));
    setImmediate(() => { fetch(deliver.href).catch(() => {}); });
  };

  return { apiOrigin, authOrigin, apiBaseUrl: apiOrigin + '/api', issuer: authOrigin + '/tenant-1/v2.0', cfg, log, validAccess, validRefresh, makeBrowser };
}

test('schema: windows 인증과 API OAuth, Entra 옵션의 허용·거절 규칙', (t) => {
  const dir = makeTemp(t);
  const okFile = path.join(dir, 'ok.json');
  const entraAuth = { type: 'oauth', authServer: 'https://login.example.internal/tenant/v2.0', clientId: 'cid-1', scopes: ['api.read'], pkce: 'assume', resource: false, redirectHost: 'localhost' };
  fs.writeFileSync(okFile, JSON.stringify({
    schema: 1,
    mcp: [
      { id: 'win_mcp', url: 'https://mcp.example.internal/mcp', auth: { type: 'windows' } },
      { id: 'win_mcp_local', url: 'http://127.0.0.1:43100/mcp', auth: { type: 'windows' } },
      { id: 'entra_mcp', url: 'https://mcp.example.internal/entra', auth: entraAuth }
    ],
    api: [
      { id: 'win_api', baseUrl: 'https://api.example.internal/v1', auth: { type: 'windows' }, tools: [] },
      { id: 'oauth_api', baseUrl: 'https://api.example.internal/v2', auth: entraAuth, tools: [] }
    ]
  }));
  const ok = loadConnections([okFile], path.join(dir, 'none.json'));
  assert.deepEqual(ok.errors, []);
  assert.equal(ok.entries.size, 5);
  assert.equal(ok.entries.get('win_api').requiresSecret, false);
  assert.equal(ok.entries.get('win_mcp').requiresSecret, false);

  const badFile = path.join(dir, 'bad.json');
  fs.writeFileSync(badFile, JSON.stringify({
    schema: 1,
    mcp: [
      { id: 'win_http', url: 'http://mcp.example.internal/mcp', auth: { type: 'windows' } },
      { id: 'win_extra', url: 'https://mcp.example.internal/mcp', auth: { type: 'windows', user: 'a' } },
      { id: 'win_auth_hdr', url: 'https://mcp.example.internal/mcp', auth: { type: 'windows' }, secretHeaders: ['Authorization'] },
      { id: 'win_stdio', command: process.execPath, args: ['-v'], auth: { type: 'windows' } },
      { id: 'pkce_no_as', url: 'https://mcp.example.internal/mcp', auth: { type: 'oauth', pkce: 'assume' } },
      { id: 'pkce_bad', url: 'https://mcp.example.internal/mcp', auth: { type: 'oauth', authServer: 'https://sso.example.internal', pkce: 'none' } },
      { id: 'res_no_as', url: 'https://mcp.example.internal/mcp', auth: { type: 'oauth', resource: false } },
      { id: 'rhost_bad', url: 'https://mcp.example.internal/mcp', auth: { type: 'oauth', redirectHost: 'evil.example.internal' } }
    ],
    api: [
      { id: 'win_api_http', baseUrl: 'http://api.example.internal/v1', auth: { type: 'windows' }, tools: [] },
      { id: 'api_oauth_http', baseUrl: 'http://api.example.internal/v1', auth: { type: 'oauth', authServer: 'https://sso.example.internal', clientId: 'c', scopes: ['s'] }, tools: [] },
      { id: 'api_oauth_no_as', baseUrl: 'https://api.example.internal/v1', auth: { type: 'oauth', clientId: 'c', scopes: ['s'] }, tools: [] },
      { id: 'api_oauth_no_cid', baseUrl: 'https://api.example.internal/v1', auth: { type: 'oauth', authServer: 'https://sso.example.internal', scopes: ['s'] }, tools: [] },
      { id: 'api_oauth_empty_sc', baseUrl: 'https://api.example.internal/v1', auth: { type: 'oauth', authServer: 'https://sso.example.internal', clientId: 'c', scopes: [] }, tools: [] }
    ]
  }));
  const bad = loadConnections([badFile], path.join(dir, 'none.json'));
  assert.equal(bad.entries.size, 0);
  assert.equal(bad.errors.length, 13);

  assert.equal(formatNtlmDomains(['b.example.internal', 'a.example.internal', 'b.example.internal']), 'a.example.internal,b.example.internal');
  assert.equal(formatNtlmDomains([]), '');
  assert.throws(() => formatNtlmDomains(['*.corp.example.internal']));
  assert.throws(() => formatNtlmDomains(['a.example.internal,b.example.internal']));
});

test('Windows 자동 로그인: 전용 fetch·credentials include·호스트 목록 즉시 갱신·세션 격리', async (t) => {
  const dir = makeTemp(t);
  const team = path.join(dir, 'team.json');
  const winCalls = [];
  const normCalls = [];
  const hostHistory = [];

  const apiOrigin = await startServer(t, (req, res) => {
    if (req.url === '/api/health') return sendJson(res, 200, { ok: true });
    if (req.url === '/api/list') return sendJson(res, 200, { items: ['win-ok'] });
    res.writeHead(404).end();
  });
  const mcpOrigin = await startServer(t, async (req, res) => {
    if (req.method === 'GET') { res.writeHead(405).end(); return; }
    if (req.method === 'DELETE') { res.writeHead(204).end(); return; }
    const msg = JSON.parse(await readBody(req));
    if (msg.method === 'initialize') return sendJson(res, 200, { jsonrpc: '2.0', id: msg.id, result: { protocolVersion: '2025-11-25' } });
    if (!Object.hasOwn(msg, 'id')) { res.writeHead(202).end(); return; }
    if (msg.method === 'tools/list') return sendJson(res, 200, { jsonrpc: '2.0', id: msg.id, result: { tools: [{ name: 'ping', inputSchema: { type: 'object' } }] } });
    return sendJson(res, 200, { jsonrpc: '2.0', id: msg.id, result: { content: [{ type: 'text', text: 'pong' }] } });
  });

  const localhostMcp = mcpOrigin.replace('127.0.0.1', 'localhost');
  fs.writeFileSync(team, JSON.stringify({
    schema: 1,
    api: [
      { id: 'win_api', label: '사내 AD API', baseUrl: apiOrigin + '/api', test: '/health', auth: { type: 'windows' }, tools: [{ name: 'list', description: '목록', risk: 'read', path: '/list', pick: 'items' }] },
      { id: 'plain_api', label: '일반 API', baseUrl: apiOrigin + '/api', test: '/health', auth: { type: 'none' }, tools: [{ name: 'list', description: '목록', risk: 'read', path: '/list', pick: 'items' }] }
    ],
    mcp: [{ id: 'win_mcp', label: '사내 AD MCP', url: localhostMcp + '/mcp', auth: { type: 'windows' }, tools: { ping: 'read' } }]
  }));

  const config = createConfig({ file: path.join(dir, 'settings.json') });
  const manager = createIntegrations({
    file: path.join(dir, 'mine.json'), teamFiles: [team], config, secrets: memSecrets(),
    fetch: (url, opts) => { normCalls.push({ url, credentials: opts.credentials, redirect: opts.redirect }); return fetch(url, opts); },
    windowsFetch: (url, opts) => { winCalls.push({ url, credentials: opts.credentials, redirect: opts.redirect }); return fetch(url, opts); },
    onWindowsHosts: (hosts) => hostHistory.push([...hosts])
  });
  t.after(() => manager.close());

  assert.deepEqual(hostHistory.at(-1), ['127.0.0.1', 'localhost']);
  assert.equal(manager.allowedWindows(apiOrigin + '/api/health'), true);
  assert.equal(manager.allowedWindows('https://other.example.internal'), false);

  const winItem = manager.list().items.find((i) => i.id === 'win_api');
  assert.equal(winItem.authType, 'windows');
  assert.equal(winItem.needsSecret, false);
  assert.equal(winItem.login, undefined);

  assert.equal((await manager.test('win_api')).ok, true);
  assert.equal((await manager.get('api_win_api_list').run({}, {})).ok, true);
  assert.equal((await manager.test('win_mcp')).ok, true);
  assert.equal((await manager.get('mcp_win_mcp_ping').run({}, {})).ok, true);
  assert.equal((await manager.test('plain_api')).ok, true);

  assert.ok(winCalls.length >= 4 && winCalls.every((c) => c.credentials === 'include' && c.redirect === 'error'));
  assert.ok(normCalls.length >= 1 && normCalls.every((c) => c.credentials === 'omit' && c.redirect === 'error'));

  assert.equal((await manager.setEnabled('win_mcp', false)).ok, true);
  assert.deepEqual(hostHistory.at(-1), ['127.0.0.1']);
  assert.equal(manager.allowedWindows(localhostMcp + '/mcp'), false);

  config.set({ connections: { allowedHosts: ['other.example.internal'] } });
  manager.sync();
  assert.deepEqual(hostHistory.at(-1), []);
  config.set({ connections: { allowedHosts: [] } });
  manager.sync();
  assert.deepEqual(hostHistory.at(-1), ['127.0.0.1']);

  manager.close();
  assert.deepEqual(hostHistory.at(-1), []);
});

test('REST API OAuth: 메타데이터 생략·자동 갱신·401 재시도(읽기만)·쓰기 불확실·로그아웃 후 재로그인', async (t) => {
  const env = await startEntraEnv(t, { separateAuth: true, tokenTtlSec: 120 });
  const dir = makeTemp(t);
  const team = path.join(dir, 'team.json');
  fs.writeFileSync(team, JSON.stringify({
    schema: 1,
    api: [{
      id: 'corp_api', label: '사내 API', baseUrl: env.apiBaseUrl, test: '/health',
      auth: { type: 'oauth', authServer: env.issuer, clientId: 'corp-api-cid', scopes: ['api.read', 'api.write'] },
      tools: [
        { name: 'list', description: '조회', risk: 'read', method: 'GET', path: '/items', pick: 'items' },
        { name: 'create', description: '생성', risk: 'write', method: 'POST', path: '/items', body: { title: '{title}' }, confirm: 'id' }
      ]
    }]
  }));
  const config = createConfig({ file: path.join(dir, 'settings.json') });
  const manager = createIntegrations({
    file: path.join(dir, 'mine.json'), teamFiles: [team], config, secrets: memSecrets(), fetch, openExternal: env.makeBrowser()
  });
  t.after(() => manager.close());

  const ask = await manager.login('corp_api');
  assert.equal(ask.needsConsent, true);
  assert.equal((await manager.login('corp_api', ask.origin)).ok, true);
  assert.equal(env.log.resourceMetaHits, 0);

  assert.equal((await manager.test('corp_api')).ok, true);
  const readRes = await manager.get('api_corp_api_list').run({}, {});
  assert.equal(readRes.ok, true);
  assert.match(readRes.data, /\[가림\]/);

  env.validAccess.clear();
  assert.equal((await manager.get('api_corp_api_list').run({}, {})).ok, true);
  assert.equal(env.log.tokenCalls.filter((c) => c.grant_type === 'refresh_token').length, 1);

  env.validAccess.clear();
  const writeTool = manager.get('api_corp_api_create');
  const beforePosts = env.log.apiCalls.filter((c) => c.method === 'POST').length;
  const writeRes = await writeTool.run({ title: '테스트' }, { approved: writeTool.preview({ title: '테스트' }).bind });
  assert.equal(writeRes.ok, false);
  assert.equal(writeRes.summary, '실행됐는지 확인이 안 돼. 그쪽 화면에서 먼저 확인해 줘.');
  assert.equal(env.log.apiCalls.filter((c) => c.method === 'POST').length, beforePosts + 1);

  assert.equal((await manager.logout('corp_api')).ok, true);
  assert.equal(manager.get('api_corp_api_list'), null);
  assert.equal((await manager.login('corp_api', ask.origin)).ok, true);
  assert.ok(manager.get('api_corp_api_list'));

  env.validAccess.clear();
  env.cfg.refreshStatus = 400;
  const expired = await manager.test('corp_api');
  assert.equal(expired.ok, false);
  assert.match(expired.error, /다시 로그인해 줘/);
  assert.equal(manager.list().items[0].status, 'login');
});

test('Entra/ADFS: pkce assume·resource false·redirectHost localhost·{tenantid} 오류·id_token 미저장', async (t) => {
  const entra = await startEntraEnv(t, { omitPkceMeta: true, rejectResource: true, includeIdToken: true, tokenTtlSec: 60 });
  let clock = 1000;
  const dir = makeTemp(t);
  const makeMgr = (auth, envObj = entra) => {
    const team = path.join(dir, 't-' + Math.random().toString(36).slice(2) + '.json');
    fs.writeFileSync(team, JSON.stringify({
      schema: 1,
      api: [{ id: 'entra', baseUrl: envObj.apiBaseUrl, test: '/health', auth, tools: [{ name: 'q', description: '조회', risk: 'read', path: '/items' }] }]
    }));
    const secrets = memSecrets();
    const config = createConfig({ file: path.join(dir, 's-' + Math.random().toString(36).slice(2) + '.json') });
    const manager = createIntegrations({
      file: path.join(dir, 'none.json'), teamFiles: [team], config, secrets, fetch, openExternal: envObj.makeBrowser(), now: () => clock
    });
    t.after(() => manager.close());
    return { manager, secrets };
  };

  assert.equal((await makeMgr({ type: 'oauth', authServer: entra.issuer, clientId: 'c1', scopes: ['s1'], resource: false }).manager.login('entra')).error, oauth.MSG.noPkce);

  const ok = makeMgr({ type: 'oauth', authServer: entra.issuer, clientId: 'c1', scopes: ['s1'], pkce: 'assume', resource: false, redirectHost: 'localhost' });
  assert.equal((await ok.manager.login('entra')).ok, true);
  const authUrl = new URL(entra.log.authorizeUrls.at(-1));
  assert.equal(authUrl.searchParams.get('code_challenge_method'), 'S256');
  assert.ok(authUrl.searchParams.get('code_challenge'));
  assert.equal(authUrl.searchParams.has('resource'), false);
  assert.match(authUrl.searchParams.get('redirect_uri'), /^http:\/\/localhost:\d+\/callback$/);
  assert.equal('resource' in entra.log.tokenCalls[0], false);

  clock += 40000;
  assert.equal((await ok.manager.test('entra')).ok, true);
  assert.equal(entra.log.tokenCalls.length, 2);
  assert.equal('resource' in entra.log.tokenCalls[1], false);

  const dump = ok.secrets.rawDump() + JSON.stringify(ok.manager.list());
  for (const forbidden of ['id_token', '홍길동', 'user-a@corp.example.internal']) assert.ok(!dump.includes(forbidden));

  const plainOnly = await startEntraEnv(t, { omitPkceMeta: false, pkceMethods: ['plain'], rejectResource: true });
  assert.equal((await makeMgr({ type: 'oauth', authServer: plainOnly.issuer, clientId: 'c1', scopes: ['s1'], pkce: 'assume', resource: false }, plainOnly).manager.login('entra')).error, oauth.MSG.noPkce);

  const multi = await startEntraEnv(t, { issuerOverride: 'https://login.example.internal/{tenantid}/v2.0' });
  assert.match((await makeMgr({ type: 'oauth', authServer: multi.issuer, clientId: 'c1', scopes: ['s1'] }, multi).manager.login('entra')).error, /테넌트/);
});

test('설정 화면: Windows 자동 로그인 배지와 안내를 표시하고 비밀번호 입력을 띄우지 않는다', async () => {
  const makeNode = (tag, attrs = {}, ...children) => ({
    tag, attrs, children: children.flat().filter(Boolean), classList: { add() {}, remove() {} },
    addEventListener() {}, querySelectorAll: () => [], appendChild(c) { if (c) this.children.push(c); return c; }
  });
  const textOf = (n) => !n ? '' : typeof n === 'string' ? n : (n.textContent ?? n.attrs?.text ?? '') + (n.children || []).map(textOf).join(' ');
  const sandbox = {
    document: { activeElement: null, querySelectorAll: () => [] },
    CEmongSettingsFields: { adminBox: (title, ...rest) => makeNode('details', { text: title }, rest), foldBox: (title, ...rest) => makeNode('details', { text: title }, rest), moreBox: (title, ...rest) => makeNode('details', { text: title }, rest) },
    CEmongUI: { el: makeNode, clear: (n) => { n.children = []; }, icon: () => makeNode('svg'), formatTime: () => '10:00', formatShortDate: () => '12/24' },
    cemong: { on: () => () => {} }
  };
  sandbox.window = sandbox;
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'app/renderer/settings/settings-connections.js'), 'utf8'), sandbox);
  const card = sandbox.CEmongSettingsConnections.buildConnectionsCard({
    toast() {},
    connections: {
      list: async () => ({ ok: true, errors: [], file: '', items: [{
        id: 'ad_portal', label: '사내 포털', kind: 'api', authType: 'windows', source: 'team',
        target: 'portal.example.internal', enabled: true, needsSecret: false, hasSecret: false, secrets: [],
        status: 'ok', error: '', note: '', lastTest: null, tools: []
      }] })
    }
  }, (_id, _title, _desc, ...body) => makeNode('section', {}, body));
  await new Promise((r) => setTimeout(r, 10));
  const txt = textOf(card);
  assert.match(txt, /Windows 자동 로그인/);
  assert.match(txt, /아이디·비밀번호는 묻거나 저장하지 않아/);
  assert.doesNotMatch(txt, /비밀 저장/);
});
