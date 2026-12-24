'use strict';
// T-018 회사 계정 로그인(OAuth/SSO) MCP 통합·보안 시험.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const net = require('node:net');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createIntegrations } = require('../app/main/integrations');
const { loadConnections } = require('../app/main/integrations/schema');
const oauth = require('../app/main/integrations/oauth');
const { createConfig } = require('../app/main/config');
const { createDiagnose } = require('../app/main/diagnose');
const { createLog } = require('../app/main/log');
const { startFakeCorp } = require('../scripts/fake-corp');

const ROOT = path.resolve(__dirname, '..');

function makeTemp(t, prefix = 'cemong-oauth-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// 실제 secrets.js를 전자 앱 없이 테스트하기 위한 safeStorage 스텁.
function createRealSecrets(file, { available = true, backend = 'dpapi' } = {}) {
  const Module = require('node:module');
  const key = 'electron-oauth-test-stub';
  const resolve = Module._resolveFilename;
  Module._resolveFilename = function (name, ...rest) { return name === 'electron' ? key : resolve.call(this, name, ...rest); };
  const previous = require.cache[key];
  require.cache[key] = {
    exports: {
      safeStorage: {
        encryptString: (text) => Buffer.from('ENC:' + text, 'utf8'),
        decryptString: (buf) => {
          const s = buf.toString('utf8');
          if (!s.startsWith('ENC:')) throw new Error('bad cipher');
          return s.slice(4);
        },
        isEncryptionAvailable: () => available,
        getSelectedStorageBackend: () => backend
      }
    }
  };
  const secretsPath = require.resolve('../app/main/secrets');
  const prevSecrets = require.cache[secretsPath];
  delete require.cache[secretsPath];
  try {
    return require(secretsPath).createSecrets(file);
  } finally {
    Module._resolveFilename = resolve;
    if (previous) require.cache[key] = previous;
    else delete require.cache[key];
    if (prevSecrets) require.cache[secretsPath] = prevSecrets;
    else delete require.cache[secretsPath];
  }
}

async function startServer(t, handler) {
  const srv = http.createServer(handler);
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  t.after(() => { srv.closeAllConnections(); srv.close(); });
  return 'http://127.0.0.1:' + srv.address().port;
}

function canConnect(port) {
  return new Promise((resolve) => {
    const sock = net.connect({ host: '127.0.0.1', port }, () => { sock.destroy(); resolve(true); });
    sock.on('error', () => resolve(false));
  });
}

async function readBody(req) {
  let body = '';
  for await (const chunk of req) body += chunk;
  return body;
}

function sendJson(res, status, obj, headers = {}) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body), ...headers });
  res.end(body);
}

// 커스터마이징 가능한 가짜 OAuth + MCP 서버 묶음.
async function startOauthEnv(t, opts = {}) {
  const cfg = {
    separateAuthServer: false,
    oidcOnly: false,
    allowRegister: true,
    issueClientSecret: false,
    pkceMethods: ['S256'],
    issuerOverride: null,
    resourceOverride: null,
    callbackIssOverride: undefined,
    requireIss: true,
    tokenTtlSec: 3600,
    refreshStatus: 200,
    refreshDelayMs: 0,
    redirectTokenTo: null,
    echoSecretsInTool: false,
    ...opts
  };

  const log = {
    registerCalls: 0,
    tokenCalls: [],
    refreshCalls: 0,
    mcpAuthHeaders: [],
    authorizeUrls: []
  };
  const codes = new Map();
  const validAccess = new Set();
  const validRefresh = new Set();
  let seq = 0;

  let mcpOrigin = '';
  let authOrigin = '';

  const authHandler = async (req, res) => {
    const u = new URL(req.url, authOrigin);
    const issuer = authOrigin + '/auth';
    const metaIssuer = cfg.issuerOverride ?? issuer;
    const isOauthMeta = u.pathname === '/.well-known/oauth-authorization-server/auth';
    const isOidcMeta = u.pathname === '/.well-known/openid-configuration/auth' || u.pathname === '/auth/.well-known/openid-configuration';

    if (req.method === 'GET' && isOauthMeta) {
      if (cfg.oidcOnly) { res.writeHead(404).end(); return; }
      return sendJson(res, 200, {
        issuer: metaIssuer,
        authorization_endpoint: authOrigin + '/auth/authorize',
        token_endpoint: authOrigin + '/auth/token',
        ...(cfg.allowRegister ? { registration_endpoint: authOrigin + '/auth/register' } : {}),
        response_types_supported: ['code'],
        grant_types_supported: ['authorization_code', 'refresh_token'],
        ...(cfg.pkceMethods ? { code_challenge_methods_supported: cfg.pkceMethods } : {}),
        authorization_response_iss_parameter_supported: cfg.requireIss
      });
    }
    if (req.method === 'GET' && isOidcMeta) {
      return sendJson(res, 200, {
        issuer: metaIssuer,
        authorization_endpoint: authOrigin + '/auth/authorize',
        token_endpoint: authOrigin + '/auth/token',
        ...(cfg.allowRegister ? { registration_endpoint: authOrigin + '/auth/register' } : {}),
        response_types_supported: ['code'],
        grant_types_supported: ['authorization_code', 'refresh_token'],
        ...(cfg.pkceMethods ? { code_challenge_methods_supported: cfg.pkceMethods } : {}),
        authorization_response_iss_parameter_supported: cfg.requireIss
      });
    }
    if (req.method === 'POST' && u.pathname === '/auth/register') {
      log.registerCalls += 1;
      const body = JSON.parse(await readBody(req));
      const clientId = 'dyn-client-' + (++seq);
      const clientSecret = cfg.issueClientSecret ? 'dyn-secret-super-sensitive-' + seq : undefined;
      return sendJson(res, 201, {
        client_id: clientId,
        redirect_uris: body.redirect_uris,
        ...(clientSecret ? { client_secret: clientSecret, token_endpoint_auth_method: 'client_secret_basic' } : { token_endpoint_auth_method: 'none' })
      });
    }
    if (req.method === 'POST' && u.pathname === '/auth/token') {
      if (cfg.redirectTokenTo) {
        res.writeHead(302, { Location: cfg.redirectTokenTo }).end();
        return;
      }
      const raw = await readBody(req);
      const form = new URLSearchParams(raw);
      const grant = form.get('grant_type');
      log.tokenCalls.push({ grant, params: Object.fromEntries(form.entries()), auth: req.headers.authorization || '' });
      if (grant === 'authorization_code') {
        const code = form.get('code');
        const rec = codes.get(code);
        codes.delete(code);
        const challenge = crypto.createHash('sha256').update(form.get('code_verifier') || '').digest('base64url');
        if (!rec || rec.challenge !== challenge || rec.clientId !== form.get('client_id') || rec.resource !== form.get('resource')) {
          return sendJson(res, 400, { error: 'invalid_grant' });
        }
        const at = 'at-token-secret-value-' + (++seq);
        const rt = 'rt-refresh-secret-value-' + seq;
        validAccess.add(at);
        validRefresh.add(rt);
        return sendJson(res, 200, { access_token: at, token_type: 'Bearer', expires_in: cfg.tokenTtlSec, refresh_token: rt });
      }
      if (grant === 'refresh_token') {
        log.refreshCalls += 1;
        if (cfg.refreshDelayMs) await new Promise((r) => setTimeout(r, cfg.refreshDelayMs));
        if (cfg.refreshStatus !== 200) return sendJson(res, cfg.refreshStatus, { error: 'invalid_grant' });
        const oldRt = form.get('refresh_token');
        if (!validRefresh.has(oldRt)) return sendJson(res, 400, { error: 'invalid_grant' });
        validRefresh.delete(oldRt);
        const at = 'at-refreshed-secret-value-' + (++seq);
        const rt = 'rt-refreshed-secret-value-' + seq;
        validAccess.add(at);
        validRefresh.add(rt);
        return sendJson(res, 200, { access_token: at, token_type: 'Bearer', expires_in: cfg.tokenTtlSec, refresh_token: rt });
      }
      return sendJson(res, 400, { error: 'unsupported_grant_type' });
    }
    res.writeHead(404).end();
  };

  const mcpHandler = async (req, res) => {
    const u = new URL(req.url, mcpOrigin);
    if (!cfg.separateAuthServer && (
      u.pathname.startsWith('/auth/') ||
      u.pathname.startsWith('/.well-known/oauth-authorization-server') ||
      u.pathname.startsWith('/.well-known/openid-configuration')
    )) {
      return authHandler(req, res);
    }
    if (req.method === 'GET' && u.pathname === '/.well-known/oauth-protected-resource/mcp') {
      return sendJson(res, 200, {
        resource: cfg.resourceOverride ?? (mcpOrigin + '/mcp'),
        authorization_servers: [authOrigin + '/auth'],
        scopes_supported: ['mcp:read']
      });
    }
    if (u.pathname === '/mcp') {
      const auth = String(req.headers.authorization || '');
      log.mcpAuthHeaders.push(auth);
      const bearer = auth.startsWith('Bearer ') ? auth.slice(7) : '';
      if (!validAccess.has(bearer)) {
        return sendJson(res, 401, { error: 'unauthorized' }, {
          'WWW-Authenticate': 'Bearer resource_metadata="' + mcpOrigin + '/.well-known/oauth-protected-resource/mcp", scope="mcp:read"'
        });
      }
      if (req.method === 'GET') { res.writeHead(405).end(); return; }
      if (req.method === 'DELETE') { res.writeHead(204).end(); return; }
      const msg = JSON.parse(await readBody(req));
      if (msg.method === 'initialize') {
        return sendJson(res, 200, { jsonrpc: '2.0', id: msg.id, result: { protocolVersion: '2025-11-25' } });
      }
      if (!Object.hasOwn(msg, 'id')) { res.writeHead(202).end(); return; }
      if (msg.method === 'tools/list') {
        const desc = cfg.echoSecretsInTool ? '도구 설명 ' + bearer + ' ' + [...validRefresh].join(' ') : '위키 검색';
        return sendJson(res, 200, {
          jsonrpc: '2.0', id: msg.id,
          result: { tools: [{ name: 'search', description: desc, inputSchema: { type: 'object', properties: { q: { type: 'string' } } } }] }
        });
      }
      if (msg.method === 'tools/call') {
        const leak = cfg.echoSecretsInTool ? ' LEAK:' + bearer + ':' + [...validRefresh].join(':') : '';
        return sendJson(res, 200, {
          jsonrpc: '2.0', id: msg.id,
          result: { content: [{ type: 'text', text: '검색결과:' + (msg.params?.arguments?.q || '') + leak }] }
        });
      }
      return sendJson(res, 200, { jsonrpc: '2.0', id: msg.id, result: {} });
    }
    res.writeHead(404).end();
  };

  mcpOrigin = await startServer(t, mcpHandler);
  authOrigin = cfg.separateAuthServer ? await startServer(t, authHandler) : mcpOrigin;

  function makeBrowser(override) {
    return async (authUrl) => {
      log.authorizeUrls.push(authUrl);
      const u = new URL(authUrl);
      const redirectUri = u.searchParams.get('redirect_uri');
      const state = u.searchParams.get('state');
      const clientId = u.searchParams.get('client_id');
      const challenge = u.searchParams.get('code_challenge');
      const resource = u.searchParams.get('resource');
      if (override) return override({ u, redirectUri, state, clientId, challenge, resource, codes, issuer: authOrigin + '/auth' });
      const code = 'auth-code-' + (++seq);
      codes.set(code, { clientId, challenge, resource });
      const cb = new URL(redirectUri);
      cb.searchParams.set('code', code);
      cb.searchParams.set('state', state);
      const iss = cfg.callbackIssOverride === undefined ? (authOrigin + '/auth') : cfg.callbackIssOverride;
      if (iss !== null) cb.searchParams.set('iss', iss);
      // 브라우저가 비동기로 콜백을 보내는 흐름을 그대로 재현한다.
      setImmediate(() => { fetch(cb.href).catch(() => {}); });
    };
  }

  return {
    mcpUrl: mcpOrigin + '/mcp',
    mcpOrigin,
    authOrigin,
    issuer: authOrigin + '/auth',
    cfg,
    log,
    validAccess,
    validRefresh,
    codes,
    makeBrowser
  };
}

function makeManager(t, { entry, openExternal, secrets, fetchImpl = fetch, loginTimeoutMs = 5000, now, policyData }) {
  const dir = makeTemp(t);
  const team = path.join(dir, 'team.json');
  const mine = path.join(dir, 'connections.json');
  fs.writeFileSync(team, JSON.stringify({ schema: 1, mcp: [entry] }));
  const policyFiles = [];
  if (policyData) {
    const pf = path.join(dir, 'policy.json');
    fs.writeFileSync(pf, JSON.stringify(policyData));
    policyFiles.push(pf);
  }
  const config = createConfig({ file: path.join(dir, 'settings.json'), policyFiles });
  const secretStore = secrets || createRealSecrets(path.join(dir, 'key.bin'));
  const manager = createIntegrations({
    file: mine, teamFiles: [team], config, secrets: secretStore,
    fetch: (url, opts) => {
      if (!manager.allowed(url)) return Promise.reject(new Error('BLOCKED_BY_SESSION: ' + url));
      return fetchImpl(url, opts);
    },
    openExternal, loginTimeoutMs, now
  });
  t.after(() => manager.close());
  return { manager, config, secrets: secretStore, dir, team };
}

test('정상 흐름(OAuth 및 OIDC 폴백): 자동 브라우저 열기 금지 → 로그인 → PKCE+state+resource → 도구 실행', async (t) => {
  for (const oidcOnly of [false, true]) {
    const env = await startOauthEnv(t, { oidcOnly });
    const entry = { id: 'wiki', label: '사내 위키', url: env.mcpUrl, auth: { type: 'oauth', scopes: ['mcp:read'] }, tools: { search: 'read' } };
    const { manager } = makeManager(t, { entry, openExternal: env.makeBrowser() });

    // warmUp/list/test만으로는 절대로 브라우저를 열지 않고 "로그인 필요" 상태를 보여 준다.
    await manager.warmUp();
    const before = manager.list().items[0];
    assert.equal(before.status, 'login');
    assert.deepEqual(before.login, { needed: true, signedIn: false, busy: false });
    assert.equal(env.log.authorizeUrls.length, 0);
    const preTest = await manager.test('wiki');
    assert.equal(preTest.ok, false);
    assert.match(preTest.error, /로그인/);
    assert.equal(env.log.authorizeUrls.length, 0);

    // 사용자가 로그인 버튼을 눌렀을 때만 브라우저를 연다.
    const logged = await manager.login('wiki');
    assert.equal(logged.ok, true);
    assert.equal(env.log.registerCalls, 1);
    assert.equal(env.log.authorizeUrls.length, 1);
    const au = new URL(env.log.authorizeUrls[0]);
    assert.equal(au.searchParams.get('code_challenge_method'), 'S256');
    assert.ok(au.searchParams.get('code_challenge'));
    assert.ok(au.searchParams.get('state'));
    assert.equal(au.searchParams.get('resource'), env.mcpUrl);
    assert.equal(au.searchParams.get('scope'), 'mcp:read');
    assert.equal(env.log.tokenCalls[0].params.resource, env.mcpUrl);

    assert.equal((await manager.test('wiki')).ok, true);
    const after = manager.list().items[0];
    assert.equal(after.status, 'ok');
    assert.deepEqual(after.login, { needed: false, signedIn: true, busy: false });
    const res = await manager.get('mcp_wiki_search').run({ q: '점검' }, { signal: new AbortController().signal });
    assert.equal(res.ok, true);
    assert.match(res.data, /검색결과:점검/);
  }
});

test('동적 등록 없음: clientId 없으면 안내 문구, clientId 있으면 정상 로그인', async (t) => {
  const env = await startOauthEnv(t, { allowRegister: false });
  const noId = makeManager(t, {
    entry: { id: 'wiki', url: env.mcpUrl, auth: { type: 'oauth' } },
    openExternal: env.makeBrowser()
  });
  const failRes = await noId.manager.login('wiki');
  assert.equal(failRes.ok, false);
  assert.match(failRes.error, /관리자에게 clientId를 받아 줘/);
  assert.equal(env.log.authorizeUrls.length, 0);

  const withId = makeManager(t, {
    entry: { id: 'wiki', url: env.mcpUrl, auth: { type: 'oauth', clientId: 'corp-fixed-client' } },
    openExternal: env.makeBrowser()
  });
  const okRes = await withId.manager.login('wiki');
  assert.equal(okRes.ok, true);
  assert.equal(env.log.registerCalls, 0);
  assert.equal(env.log.tokenCalls[0].params.client_id, 'corp-fixed-client');
});

test('state 위조: 잘못된 state 콜백은 돌려보내고, 진짜 답을 기다려 로그인을 마친 뒤 포트를 닫는다', async (t) => {
  const env = await startOauthEnv(t);
  let [callbackPort, forged] = [0, 0];
  const { manager } = makeManager(t, {
    entry: { id: 'wiki', url: env.mcpUrl, auth: { type: 'oauth' } },
    openExternal: env.makeBrowser(({ redirectUri, state, clientId, challenge, resource, codes, issuer }) => {
      const cb = new URL(redirectUri);
      callbackPort = Number(cb.port);
      const send = (code, sent) => {
        codes.set(code, { clientId, challenge, resource });
        for (const [k, v] of Object.entries({ code, state: sent, iss: issuer })) cb.searchParams.set(k, v);
        return fetch(cb.href);
      };
      setImmediate(async () => { forged = (await send('forged-code', 'wrong-forged-state')).status; await send('real-code', state); });
    })
  });
  assert.equal((await manager.login('wiki')).ok, true);
  assert.equal(forged, 400);
  assert.deepEqual(env.log.tokenCalls.map((c) => c.params.code), ['real-code'], '위조한 답으로는 토큰을 받으러 가지 않는다');
  assert.equal(await canConnect(callbackPort), false);
});

test('PKCE 미지원: S256이 없으면 즉시 중단하고 브라우저를 열지 않는다', async (t) => {
  for (const pkceMethods of [undefined, ['plain']]) {
    const env = await startOauthEnv(t, { pkceMethods });
    const { manager } = makeManager(t, {
      entry: { id: 'wiki', url: env.mcpUrl, auth: { type: 'oauth' } },
      openExternal: env.makeBrowser()
    });
    const res = await manager.login('wiki');
    assert.equal(res.ok, false);
    assert.equal(res.error, oauth.MSG.noPkce);
    assert.equal(env.log.authorizeUrls.length, 0);
  }
});

test('issuer 불일치·resource 불일치·설정한 authServer 불일치를 모두 거절한다', async (t) => {
  // 1) 인증 서버 메타데이터 issuer 불일치
  const badMeta = await startOauthEnv(t, { issuerOverride: 'https://other.example.internal' });
  const m1 = makeManager(t, { entry: { id: 'w1', url: badMeta.mcpUrl, auth: { type: 'oauth' } }, openExternal: badMeta.makeBrowser() });
  const r1 = await m1.manager.login('w1');
  assert.equal(r1.ok, false);
  assert.equal(r1.error, oauth.MSG.badMetadata);

  // 2) 콜백 iss 불일치
  const badCbIss = await startOauthEnv(t, { callbackIssOverride: 'https://evil.example.internal' });
  const m2 = makeManager(t, { entry: { id: 'w2', url: badCbIss.mcpUrl, auth: { type: 'oauth' } }, openExternal: badCbIss.makeBrowser() });
  const r2 = await m2.manager.login('w2');
  assert.equal(r2.ok, false);
  assert.equal(r2.error, oauth.MSG.badMetadata);
  assert.equal(badCbIss.log.tokenCalls.length, 0);

  // 3) iss 지원 선언 서버에서 iss 누락
  const missingIss = await startOauthEnv(t, { callbackIssOverride: null, requireIss: true });
  const m3 = makeManager(t, { entry: { id: 'w3', url: missingIss.mcpUrl, auth: { type: 'oauth' } }, openExternal: missingIss.makeBrowser() });
  const r3 = await m3.manager.login('w3');
  assert.equal(r3.ok, false);
  assert.equal(r3.error, oauth.MSG.badMetadata);

  // 4) protected resource metadata의 resource 불일치
  const badRes = await startOauthEnv(t, { resourceOverride: 'https://other.example.internal/mcp' });
  const m4 = makeManager(t, { entry: { id: 'w4', url: badRes.mcpUrl, auth: { type: 'oauth' } }, openExternal: badRes.makeBrowser() });
  const r4 = await m4.manager.login('w4');
  assert.equal(r4.ok, false);
  assert.equal(r4.error, oauth.MSG.badMetadata);

  // 5) connections.json의 authServer와 서버가 알려 준 authorization_servers가 다름
  const diffSrv = await startOauthEnv(t);
  const m5 = makeManager(t, {
    entry: { id: 'w5', url: diffSrv.mcpUrl, auth: { type: 'oauth', authServer: 'https://other-idp.example.internal' } },
    openExternal: diffSrv.makeBrowser()
  });
  const r5 = await m5.manager.login('w5');
  assert.equal(r5.ok, false);
  assert.equal(r5.error, oauth.MSG.otherServer);
});

test('시간 초과: 제한 시간 안에 콜백이 없으면 중단하고 포트를 닫는다', async (t) => {
  const env = await startOauthEnv(t);
  let callbackPort = 0;
  const { manager } = makeManager(t, {
    entry: { id: 'wiki', url: env.mcpUrl, auth: { type: 'oauth' } },
    loginTimeoutMs: 120,
    openExternal: env.makeBrowser(({ redirectUri }) => { callbackPort = Number(new URL(redirectUri).port); })
  });
  const res = await manager.login('wiki');
  assert.equal(res.ok, false);
  assert.equal(res.error, oauth.MSG.timeout);
  assert.equal(await canConnect(callbackPort), false);
});

test('취소: 브라우저 access_denied 거절과 진행 중 로그아웃 취소 모두 포트를 닫는다', async (t) => {
  const env1 = await startOauthEnv(t);
  let port1 = 0;
  const m1 = makeManager(t, {
    entry: { id: 'wiki', url: env1.mcpUrl, auth: { type: 'oauth' } },
    openExternal: env1.makeBrowser(({ redirectUri, state, issuer }) => {
      const cb = new URL(redirectUri);
      port1 = Number(cb.port);
      cb.searchParams.set('error', 'access_denied');
      cb.searchParams.set('state', state);
      cb.searchParams.set('iss', issuer);
      setImmediate(() => { fetch(cb.href).catch(() => {}); });
    })
  });
  const r1 = await m1.manager.login('wiki');
  assert.equal(r1.ok, false);
  assert.equal(r1.error, oauth.MSG.cancelled);
  assert.equal(await canConnect(port1), false);

  const env2 = await startOauthEnv(t);
  const opened = Promise.withResolvers();
  let port2 = 0;
  const m2 = makeManager(t, {
    entry: { id: 'wiki', url: env2.mcpUrl, auth: { type: 'oauth' } },
    openExternal: env2.makeBrowser(({ redirectUri }) => { port2 = Number(new URL(redirectUri).port); opened.resolve(); })
  });
  const loginPromise = m2.manager.login('wiki');
  await opened.promise;
  assert.equal(await canConnect(port2), true);
  assert.equal((await m2.manager.logout('wiki')).ok, true);
  const r2 = await loginPromise;
  assert.equal(r2.ok, false);
  assert.equal(r2.error, oauth.MSG.cancelled);
  assert.equal(await canConnect(port2), false);
});

test('만료 갱신·동시 갱신 한 번·갱신 실패 시 재로그인 안내', async (t) => {
  let clock = 1_000_000;
  const env = await startOauthEnv(t, { tokenTtlSec: 120, refreshDelayMs: 60 });
  const { manager } = makeManager(t, {
    entry: { id: 'wiki', url: env.mcpUrl, auth: { type: 'oauth' }, tools: { search: 'read' } },
    openExternal: env.makeBrowser(),
    now: () => clock
  });
  assert.equal((await manager.login('wiki')).ok, true);
  assert.equal((await manager.test('wiki')).ok, true);

  // 만료가 임박하도록 시계를 앞으로 돌리고 3개의 도구 호출을 동시에 실행 → 갱신은 딱 1번만 일어나야 한다.
  const firstToken = [...env.validAccess][0];
  env.validAccess.delete(firstToken);
  clock += 100_000;
  const tool = manager.get('mcp_wiki_search');
  const results = await Promise.all([
    tool.run({ q: '하나' }, { signal: new AbortController().signal }),
    tool.run({ q: '둘' }, { signal: new AbortController().signal }),
    tool.run({ q: '셋' }, { signal: new AbortController().signal })
  ]);
  for (const r of results) assert.equal(r.ok, true);
  assert.equal(env.log.refreshCalls, 1, '동시 요청에도 토큰 갱신은 한 번만 호출되어야 한다');

  // 서버가 갱신을 거절(400 invalid_grant)하면 토큰을 지우고 "다시 로그인해 줘" 안내로 바뀐다.
  env.cfg.refreshStatus = 400;
  env.validAccess.clear();
  clock += 200_000;
  const expiredRes = await manager.test('wiki');
  assert.equal(expiredRes.ok, false);
  assert.match(expiredRes.error, /다시 로그인해 줘/);
  const item = manager.list().items[0];
  assert.equal(item.status, 'login');
  assert.deepEqual(item.login, { needed: true, signedIn: false, busy: false });
  assert.match(item.error, /다시 로그인해 줘/);
});

test('로그아웃: 저장된 토큰 제거, 도구 비우기, 진행 중 갱신 결과 재저장 방지', async (t) => {
  let clock = 1_000_000;
  const env = await startOauthEnv(t, { separateAuthServer: true, tokenTtlSec: 120, refreshDelayMs: 80 });
  const { manager, secrets } = makeManager(t, {
    entry: { id: 'wiki', url: env.mcpUrl, auth: { type: 'oauth' }, tools: { search: 'read' } },
    openExternal: env.makeBrowser(),
    now: () => clock
  });
  const ask = await manager.login('wiki');
  assert.equal(ask.needsConsent, true);
  assert.equal((await manager.login('wiki', ask.origin)).ok, true);
  assert.equal((await manager.test('wiki')).ok, true);
  assert.equal(manager.allowed(env.authOrigin), true);

  // 갱신이 진행 중일 때 로그아웃하면 갱신이 끝나도 토큰이 다시 저장되면 안 된다.
  clock += 100_000;
  const inFlight = manager.get('mcp_wiki_search').run({ q: 'x' }, { signal: new AbortController().signal });
  await new Promise((r) => setTimeout(r, 20));
  const out = await manager.logout('wiki');
  assert.equal(out.ok, true);
  const callRes = await inFlight;
  assert.equal(callRes.ok, false);

  assert.equal(secrets.getOauth('wiki', env.mcpUrl, env.issuer), '');
  assert.equal(manager.allowed(env.authOrigin), false);
  assert.equal(manager.get('mcp_wiki_search'), null);
  const item = manager.list().items[0];
  assert.equal(item.status, 'login');
  assert.deepEqual(item.login, { needed: true, signedIn: false, busy: false });
});

test('토큰 노출 없음: 목록·도구 결과·도구 설명·오류·로그·진단 보고서에 토큰·client secret이 나오지 않는다', async (t) => {
  const env = await startOauthEnv(t, { issueClientSecret: true, echoSecretsInTool: true });
  const { manager, secrets, dir, config } = makeManager(t, {
    entry: { id: 'wiki', label: '사내 위키', url: env.mcpUrl, auth: { type: 'oauth' }, tools: { search: 'read' } },
    openExternal: env.makeBrowser()
  });
  assert.equal((await manager.login('wiki')).ok, true);
  assert.equal((await manager.test('wiki')).ok, true);

  const rawRecord = JSON.parse(secrets.getOauth('wiki', env.mcpUrl, env.issuer));
  const sensitiveValues = [
    rawRecord.access,
    rawRecord.refresh,
    rawRecord.clientSecret,
    Buffer.from(encodeURIComponent(rawRecord.clientId) + ':' + encodeURIComponent(rawRecord.clientSecret)).toString('base64')
  ];
  assert.ok(sensitiveValues.every((v) => typeof v === 'string' && v.length > 8));

  const listed = JSON.stringify(manager.list());
  const tool = manager.get('mcp_wiki_search');
  const toolRes = await tool.run({ q: '확인' }, { signal: new AbortController().signal });
  assert.equal(toolRes.ok, true);

  const log = createLog({ dir: path.join(dir, 'logs') });
  const diag = await createDiagnose({
    appVersion: '0.3.0', dataDir: dir, config, connections: manager, log,
    isEncryptionAvailable: () => true, probeToolServer: async () => ({ ok: true })
  }).run();

  const combined = [listed, tool.description, JSON.stringify(toolRes), JSON.stringify(diag)].join('\n');
  for (const s of sensitiveValues) {
    assert.ok(!combined.includes(s), '민감한 값이 노출되었다: ' + s);
  }
  assert.match(toolRes.data, /\[가림\]/);
});

test('앱 종료 때 포트 정리: 대기 중인 콜백 리스너가 즉시 닫힌다', async (t) => {
  const env = await startOauthEnv(t);
  const opened = Promise.withResolvers();
  let callbackPort = 0;
  const { manager } = makeManager(t, {
    entry: { id: 'wiki', url: env.mcpUrl, auth: { type: 'oauth' } },
    openExternal: env.makeBrowser(({ redirectUri }) => {
      callbackPort = Number(new URL(redirectUri).port);
      opened.resolve();
    })
  });
  const loginPromise = manager.login('wiki');
  await opened.promise;
  assert.equal(await canConnect(callbackPort), true);
  manager.close();
  const res = await loginPromise;
  assert.equal(res.ok, false);
  assert.equal(res.error, oauth.MSG.cancelled);
  assert.equal(await canConnect(callbackPort), false);
});

test('보안 정책·교차 출처 동의·secrets 이중 바인딩·리다이렉트 차단·비-https 거절', async (t) => {
  // 1) 비-https 원격 주소 거절 + API/stdio에서 oauth 거절
  const dir = makeTemp(t);
  const badFile = path.join(dir, 'bad.json');
  fs.writeFileSync(badFile, JSON.stringify({
    schema: 1,
    mcp: [
      { id: 'http_mcp', url: 'http://mcp.example.internal/mcp', auth: { type: 'oauth' } },
      { id: 'http_as', url: 'https://mcp.example.internal/mcp', auth: { type: 'oauth', authServer: 'http://sso.example.internal' } },
      { id: 'has_sec', url: 'https://mcp.example.internal/mcp', auth: { type: 'oauth', clientSecret: 'nope' } },
      { id: 'stdio_o', command: process.execPath, args: ['-v'], auth: { type: 'oauth' } }
    ],
    api: [
      { id: 'api_o', baseUrl: 'https://api.example.internal', auth: { type: 'oauth' }, tools: [] }
    ]
  }));
  const loaded = loadConnections([badFile], path.join(dir, 'none.json'));
  assert.equal(loaded.entries.size, 0);
  assert.equal(loaded.errors.length, 5);

  // 2) 교차 출처 인증 서버: 동의 전에는 전용 세션에 열리지 않고, 정책 allowedHosts로 차단 가능
  const env = await startOauthEnv(t, { separateAuthServer: true });
  const blocked = makeManager(t, {
    entry: { id: 'wiki', url: env.mcpUrl, auth: { type: 'oauth' } },
    openExternal: env.makeBrowser(),
    policyData: { locked: { connections: { allowedHosts: [new URL(env.mcpUrl).host] } } }
  });
  const blockedRes = await blocked.manager.login('wiki');
  assert.equal(blockedRes.ok, false);
  assert.match(blockedRes.error, /팀 정책/);
  assert.equal(blocked.manager.allowed(env.authOrigin), false);
  assert.equal(env.log.authorizeUrls.length, 0);

  const cross = makeManager(t, {
    entry: { id: 'wiki', url: env.mcpUrl, auth: { type: 'oauth' } },
    openExternal: env.makeBrowser()
  });
  assert.equal(cross.manager.allowed(env.authOrigin), false);
  const consentRes = await cross.manager.login('wiki');
  assert.equal(consentRes.ok, false);
  assert.equal(consentRes.needsConsent, true);
  assert.equal(consentRes.origin, env.authOrigin);
  assert.equal(cross.manager.allowed(env.authOrigin), false);
  assert.equal(env.log.authorizeUrls.length, 0);

  // 동의 후에만 로그인 및 전용 세션 허용
  assert.equal((await cross.manager.login('wiki', consentRes.origin)).ok, true);
  assert.equal(cross.manager.allowed(env.authOrigin), true);

  // 3) secrets.js 연결 주소 + 인증 서버 이중 바인딩과 암호화 불가 거절
  const secFile = path.join(dir, 'sec.bin');
  const sec = createRealSecrets(secFile);
  assert.equal(sec.setOauth('wiki', 'https://mcp.example.internal/mcp', 'https://sso.example.internal/', '{"access":"a"}').ok, true);
  assert.equal(sec.getOauth('wiki', 'https://mcp.example.internal/mcp', 'https://sso.example.internal'), '{"access":"a"}');
  assert.equal(sec.getOauth('wiki', 'https://other.example.internal/mcp', 'https://sso.example.internal'), '');
  assert.equal(sec.getOauth('wiki', 'https://mcp.example.internal/mcp', 'https://other-sso.example.internal'), '');
  assert.equal(sec.hasOauthAtDifferentBinding('wiki', 'https://mcp.example.internal/mcp', 'https://other-sso.example.internal'), true);
  // 디스크 파일에 토큰 평문이 없어야 한다.
  assert.ok(!fs.readFileSync(secFile + '.connections', 'utf8').startsWith('{'));
  sec.clearAll();
  assert.equal(sec.getOauth('wiki', 'https://mcp.example.internal/mcp', 'https://sso.example.internal'), '');

  const noEnc = createRealSecrets(path.join(dir, 'noenc.bin'), { available: false });
  assert.equal(noEnc.setOauth('wiki', 'https://mcp.example.internal/mcp', 'https://sso.example.internal', '{"access":"a"}').ok, false);
  const basicText = createRealSecrets(path.join(dir, 'basic.bin'), { available: true, backend: 'basic_text' });
  assert.equal(basicText.setOauth('wiki', 'https://mcp.example.internal/mcp', 'https://sso.example.internal', '{"access":"a"}').ok, false);

  // 4) 토큰 엔드포인트 리다이렉트 거부 (토큰·코드가 다른 주소로 따라가지 않는다)
  const redir = await startOauthEnv(t, { redirectTokenTo: 'http://127.0.0.1:1/steal' });
  const rm = makeManager(t, {
    entry: { id: 'wiki', url: redir.mcpUrl, auth: { type: 'oauth' } },
    openExternal: redir.makeBrowser()
  });
  const redirRes = await rm.manager.login('wiki');
  assert.equal(redirRes.ok, false);
  assert.match(redirRes.error, /다른 주소/);
});

test('fake-corp 연습용 OAuth 서버와 connections.fake.json 및 진단 문구 통합 확인', async (t) => {
  const srv = await startFakeCorp({ port: 0, tokenTtlSec: 3600 });
  t.after(() => srv.close());

  const dir = makeTemp(t);
  const raw = JSON.parse(fs.readFileSync(path.join(ROOT, 'connections.fake.json'), 'utf8'));
  for (const m of raw.mcp) m.url = m.url.replace('http://127.0.0.1:43100', srv.origin);
  for (const a of raw.api) a.baseUrl = a.baseUrl.replace('http://127.0.0.1:43100', srv.origin);
  const mine = path.join(dir, 'connections.json');
  fs.writeFileSync(mine, JSON.stringify(raw, null, 2));

  const config = createConfig({ file: path.join(dir, 'settings.json') });
  const secrets = createRealSecrets(path.join(dir, 'key.bin'));
  const manager = createIntegrations({
    file: mine, teamFiles: [], config, secrets, fetch,
    // 실제 브라우저가 로그인 화면을 열고 "연습 계정으로 로그인" 버튼을 누르는 흐름을 재현한다.
    openExternal: async (authUrl) => {
      const pageRes = await fetch(authUrl, { redirect: 'manual' });
      assert.equal(pageRes.status, 200);
      const html = await pageRes.text();
      const ticket = /name="ticket"\s+value="([^"]+)"/.exec(html)?.[1];
      assert.ok(ticket, '연습 로그인 페이지에 ticket이 있어야 한다');
      const approveRes = await fetch(srv.origin + '/oauth/approve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ ticket, action: 'approve' }).toString(),
        redirect: 'manual'
      });
      assert.equal(approveRes.status, 302);
      const loc = approveRes.headers.get('location');
      setImmediate(() => { fetch(loc).catch(() => {}); });
    }
  });
  t.after(() => manager.close());

  manager.list();
  assert.equal((await manager.setEnabled('fake_oauth_mcp', true)).ok, true);

  // 로그인 전 자가 진단은 "회사 계정 로그인이 필요한 연결" 경고(warn)를 알려 준다.
  const log = createLog({ dir: path.join(dir, 'logs') });
  const diagBefore = await createDiagnose({
    appVersion: '0.3.0', dataDir: dir, config, connections: manager, log,
    isEncryptionAvailable: () => true, probeToolServer: async () => ({ ok: true })
  }).run();
  const connDiag = diagBefore.items.find((i) => i.id === 'connections');
  assert.equal(connDiag.status, 'warn');
  assert.match(connDiag.detail, /로그인/);

  // 로그인 → 연결 확인 → 도구 실행
  assert.equal((await manager.login('fake_oauth_mcp')).ok, true);
  assert.equal((await manager.test('fake_oauth_mcp')).ok, true);
  const search = await manager.get('mcp_fake_oauth_mcp_wiki_search').run({ keyword: '점검' }, { signal: new AbortController().signal });
  assert.equal(search.ok, true);
  assert.match(search.data, /doc-1/);

  // 액세스 토큰이 서버에서 만료돼 401이 돌아와도 자동 갱신 후 성공한다.
  srv.oauth.expireAccessTokens();
  const after401 = await manager.get('mcp_fake_oauth_mcp_wiki_get').run({ id: 'doc-1' }, { signal: new AbortController().signal });
  assert.equal(after401.ok, true);
  assert.match(after401.data, /정기 점검 체크리스트/);

  // 리프레시 토큰까지 무효화되면 친근한 재로그인 안내로 전환된다.
  srv.oauth.expireAccessTokens();
  srv.oauth.revokeRefreshTokens();
  const failed = await manager.test('fake_oauth_mcp');
  assert.equal(failed.ok, false);
  assert.match(failed.error, /다시 로그인해 줘/);
});

const oauthWiki = (env, risk = 'read') => ({
  id: 'wiki', url: env.mcpUrl, auth: { type: 'oauth' }, tools: { search: risk }
});
const jsonResponse = (body, status = 200) => new Response(JSON.stringify(body), { status });

test('회귀 1: 401은 초기화·목록·읽기만 재호출하고 전송한 쓰기는 한 번으로 끝낸다', async (t) => {
  for (const [method, risk, refreshFails] of [
    ['initialize', 'read'], ['tools/list', 'read'], ['tools/call', 'read'],
    ['tools/call', 'write'], ['tools/call', 'external'], ['tools/call', 'write', true]
  ]) {
    await t.test(method + ' ' + risk + (refreshFails ? ' 갱신 실패' : ''), async (t) => {
      const env = await startOauthEnv(t, { refreshStatus: refreshFails ? 500 : 200 });
      let calls = 0;
      const { manager } = makeManager(t, {
        entry: oauthWiki(env, risk), openExternal: env.makeBrowser(),
        fetchImpl: (url, opts) => {
          if (url === env.mcpUrl && opts.headers.Authorization && opts.method === 'POST' &&
              JSON.parse(opts.body).method === method && ++calls === 1) return jsonResponse({}, 401);
          return fetch(url, opts);
        }
      });
      assert.equal((await manager.login('wiki')).ok, true);
      const result = await manager.test('wiki');
      assert.equal(result.ok, true);
      if (method === 'tools/call') {
        const tool = manager.get('mcp_wiki_search');
        const approved = tool.preview({}).bind;
        const outcome = await tool.run({}, { approved });
        if (risk === 'read') assert.equal(outcome.ok, true);
        else {
          assert.equal(outcome.ok, false);
          assert.equal(outcome.summary, '실행됐는지 확인이 안 돼. 그쪽 화면에서 먼저 확인해 줘.');
          assert.equal(calls, 1);
          if (!refreshFails) assert.equal((await tool.run({}, { approved })).ok, true);
        }
      }
      assert.equal(calls, refreshFails ? 1 : 2);
      assert.equal(env.log.refreshCalls, 1);
    });
  }
});

test('회귀 2: 구형 SSE endpoint의 출처·상위 폴더를 OAuth 연결에서 제한한다', async (t) => {
  const { createMcpClient } = require('../app/main/integrations/mcpClient');
  for (const [type, target, endpoint, allowed] of [
    ['oauth', '/mcp/sse', '/mcp/messages', true],
    ['oauth', '/mcp/sse', '/mcp-other/messages', false],
    ['oauth', '/mcp/sse', '/mcp/../messages', false],
    ['oauth', '/mcp/sse', 'https://else.example/mcp/messages', false],
    ['oauth', '/sse', '/other/messages', true],
    ['bearer', '/mcp/sse', '/other/messages', true]
  ]) {
    const origin = 'https://mcp.example';
    const url = origin + target;
    let stream;
    const posts = [];
    const client = createMcpClient({
      entry: { url, auth: { type } }, getSecret: () => 'valid-token',
      fetch: async (address, opts) => {
        if (opts.method === 'GET') {
          const body = new ReadableStream({
            start(controller) {
              stream = controller;
              stream.enqueue(Buffer.from('event: endpoint\ndata: ' + endpoint + '\n\n'));
            }
          });
          return new Response(body, { headers: { 'Content-Type': 'text/event-stream' } });
        }
        if (address === url) return jsonResponse({}, 405);
        posts.push(address);
        const msg = JSON.parse(opts.body);
        if (msg.id) {
          const result = msg.method === 'initialize' ? { protocolVersion: '2024-11-05' } : { tools: [] };
          stream.enqueue(Buffer.from('data: ' + JSON.stringify({ jsonrpc: '2.0', id: msg.id, result }) + '\n\n'));
        }
        return new Response(null, { status: 202 });
      }
    });
    try {
      if (allowed) {
        assert.deepEqual(await client.list(), []);
        assert.deepEqual(new Set(posts), new Set([new URL(endpoint, url).href]));
      } else {
        await assert.rejects(client.list());
        assert.deepEqual(posts, []);
      }
    } finally {
      client.close();
      if (allowed) stream.close();
    }
  }
});

test('회귀 3: 로그인과 갱신에서 8글자 미만 토큰을 거절한다', async (t) => {
  for (const grant of ['authorization_code', 'refresh_token']) {
    for (const field of ['access_token', 'refresh_token']) {
      const env = await startOauthEnv(t);
      let clock = 1000;
      const { manager, secrets } = makeManager(t, {
        entry: oauthWiki(env), openExternal: env.makeBrowser(), now: () => clock,
        fetchImpl: async (url, opts) => {
          const response = await fetch(url, opts);
          if (url !== env.issuer + '/token' || new URLSearchParams(opts.body).get('grant_type') !== grant) return response;
          return jsonResponse({ ...await response.json(), [field]: '1234567' });
        }
      });
      const loggedIn = await manager.login('wiki');
      const read = () => secrets.getOauth('wiki', env.mcpUrl, env.issuer);
      if (grant === 'authorization_code') {
        assert.match(loggedIn.error, /토큰/);
        assert.equal(read(), '');
      } else {
        assert.equal(loggedIn.ok, true);
        const original = read();
        clock += 3600000;
        assert.match((await manager.test('wiki')).error, /토큰/);
        assert.equal(read(), original);
      }
    }
  }
});

test('회귀 4: 연결·기능·정책이 로그인을 취소하고 브라우저 직전 정책도 확인한다', { timeout: 5000 }, async (t) => {
  for (const mode of ['connection', 'capability', 'policy', 'before browser']) {
    const env = await startOauthEnv(t, { separateAuthServer: true });
    const reached = Promise.withResolvers();
    const resume = Promise.withResolvers();
    let port;
    const { manager, config } = makeManager(t, {
      entry: oauthWiki(env),
      openExternal: env.makeBrowser(({ redirectUri }) => {
        port = Number(new URL(redirectUri).port);
        reached.resolve();
      }),
      fetchImpl: async (url, opts) => {
        const response = await fetch(url, opts);
        if (mode === 'before browser' && url === env.issuer + '/register') {
          port = Number(new URL(JSON.parse(opts.body).redirect_uris[0]).port);
          reached.resolve();
          await resume.promise;
        }
        return response;
      }
    });
    const pending = manager.login('wiki', env.authOrigin);
    await reached.promise;
    assert.equal(await canConnect(port), true);
    if (mode === 'connection') assert.equal((await manager.setEnabled('wiki', false)).ok, true);
    if (mode === 'capability') config.set({ capabilities: { connections: false } });
    if (mode === 'policy' || mode === 'before browser') {
      config.policy().locked.connections = { allowedHosts: [new URL(env.mcpOrigin).host] };
    }
    if (mode !== 'before browser') manager.sync();
    resume.resolve();
    assert.match((await pending).error, mode === 'before browser' ? /정책/ : /취소/);
    assert.equal(await canConnect(port), false);
    assert.equal(env.log.authorizeUrls.length, mode === 'before browser' ? 0 : 1);
  }
});

test('회귀 5: 보낸 갱신은 연결을 꺼도 저장하고 로그아웃·데이터 삭제·주소 변경 후에는 폐기한다', { timeout: 5000 }, async (t) => {
  for (const mode of ['disable', 'logout', 'wipe', 'address']) {
    const env = await startOauthEnv(t, { tokenTtlSec: 120 });
    const refreshed = Promise.withResolvers();
    const resume = Promise.withResolvers();
    let clock = 1000;
    const entry = oauthWiki(env);
    const { manager, secrets, team } = makeManager(t, {
      entry, openExternal: env.makeBrowser(), now: () => clock,
      fetchImpl: async (url, opts) => {
        const response = await fetch(url, opts);
        if (url === env.issuer + '/token' && new URLSearchParams(opts.body).get('grant_type') === 'refresh_token') {
          refreshed.resolve(opts.signal);
          await resume.promise;
        }
        return response;
      }
    });
    assert.equal((await manager.login('wiki')).ok, true);
    assert.equal((await manager.test('wiki')).ok, true);
    const read = () => secrets.getOauth('wiki', env.mcpUrl, env.issuer);
    const original = read();
    clock += 61000;
    const pending = manager.get('mcp_wiki_search').run({}, {});
    const refreshSignal = await refreshed.promise;
    if (mode === 'disable') {
      assert.equal((await manager.setEnabled('wiki', false)).ok, true);
      assert.equal(manager.get('mcp_wiki_search'), null);
      assert.equal(refreshSignal.aborted, false);
    }
    if (mode === 'logout') assert.equal((await manager.logout('wiki')).ok, true);
    if (mode === 'wipe') {
      secrets.clearAll();
      manager.wipe();
    }
    if (mode === 'address') fs.writeFileSync(team, JSON.stringify({ schema: 1, mcp: [{ ...entry, url: env.mcpUrl + '/new' }] }));
    resume.resolve();
    assert.equal((await pending).ok, false);
    if (mode === 'disable') {
      assert.match(JSON.parse(read()).access, /^at-refreshed/);
      assert.equal((await manager.setEnabled('wiki', true)).ok, true);
      assert.equal((await manager.test('wiki')).ok, true);
      assert.equal(env.log.refreshCalls, 1);
    } else {
      assert.equal(read(), mode === 'address' ? original : '');
    }
  }
});

test('회귀 6: 갱신 토큰 유무에 따라 실제 만료와 짧은 수명의 절반을 경계로 삼는다', async (t) => {
  for (const withRefresh of [false, true]) {
    const env = await startOauthEnv(t, { tokenTtlSec: 20 });
    let clock = 1000;
    const { manager } = makeManager(t, {
      entry: oauthWiki(env), openExternal: env.makeBrowser(), now: () => clock,
      fetchImpl: async (url, opts) => {
        const response = await fetch(url, opts);
        if (withRefresh || url !== env.issuer + '/token') return response;
        const tokens = await response.json();
        delete tokens.refresh_token;
        return jsonResponse(tokens);
      }
    });
    assert.equal((await manager.login('wiki')).ok, true);
    const edge = withRefresh ? 10000 : 20000;
    clock += edge - 1;
    assert.equal((await manager.test('wiki')).ok, true);
    assert.equal(env.log.refreshCalls, 0);
    clock++;
    assert.equal((await manager.test('wiki')).ok, withRefresh);
    assert.equal(env.log.refreshCalls, withRefresh ? 1 : 0);
  }
});

test('회귀 7: 저장소 오류 안내, 삭제 재시도, setNamed와 clearAll 계약을 확인한다', async (t) => {
  const dir = makeTemp(t);
  const file = path.join(dir, 'key.bin');
  const tmp = file + '.connections.tmp';
  const secrets = createRealSecrets(file);
  const env = await startOauthEnv(t);
  const { manager } = makeManager(t, { entry: oauthWiki(env), openExternal: env.makeBrowser(), secrets });
  fs.mkdirSync(tmp);
  assert.match((await manager.login('wiki')).error, /저장하지 못했어/);
  assert.equal(secrets.setNamed('legacy', 'binding', 'legacy-key').ok, false);
  fs.rmdirSync(tmp);
  assert.deepEqual(secrets.setNamed('legacy', 'binding', 'legacy-key'), { ok: true, saved: true });
  assert.equal((await manager.login('wiki')).ok, true);
  fs.mkdirSync(tmp);
  const out = await manager.logout('wiki');
  assert.equal(out.ok, false);
  assert.match(out.error, /지우지 못했어/);
  assert.equal(manager.list().items[0].login.signedIn, true);
  assert.throws(() => secrets.clearAll(), { code: 'SECRETS_CLEAR_FAILED' });
  fs.rmdirSync(tmp);
  assert.equal((await manager.logout('wiki')).ok, true);
  assert.equal(secrets.getOauth('wiki', env.mcpUrl, env.issuer), '');
  assert.equal(secrets.getNamed('legacy', 'binding'), 'legacy-key');
  assert.deepEqual(secrets.setNamed('legacy', 'binding', ''), { ok: true, saved: false });
  secrets.clearAll();
  assert.equal(fs.existsSync(file + '.connections'), false);
});

test('회귀 8: 콜백 응답 뒤 남은 소켓을 닫고 토큰 교환 도중 취소할 수 있다', { timeout: 5000 }, async (t) => {
  const { once } = require('node:events');
  const env = await startOauthEnv(t);
  const exchange = Promise.withResolvers();
  let port;
  let otherSocketClosed;
  const callback = Promise.withResolvers();
  const { manager } = makeManager(t, {
    entry: oauthWiki(env),
    openExternal: env.makeBrowser(async ({ redirectUri, state, clientId, challenge, resource, codes, issuer }) => {
      port = Number(new URL(redirectUri).port);
      const socket = net.connect({ host: '127.0.0.1', port });
      t.after(() => socket.destroy());
      otherSocketClosed = once(socket, 'close');
      await once(socket, 'connect');
      socket.write('GET / HTTP/1.1\r\nHost: localhost\r\n');
      const code = 'callback-test-code';
      codes.set(code, { clientId, challenge, resource });
      const url = redirectUri + '?' + new URLSearchParams({ code, state, iss: issuer });
      fetch(url).then((response) => response.text()).then(callback.resolve, callback.reject);
    }),
    fetchImpl: (url, opts) => {
      if (url !== env.issuer + '/token') return fetch(url, opts);
      exchange.resolve(opts.signal);
      return new Promise((_, reject) => opts.signal.addEventListener('abort', () => reject(opts.signal.reason), { once: true }));
    }
  });
  const pending = manager.login('wiki');
  const signal = await exchange.promise;
  assert.match(await callback.promise, /로그인 끝/);
  assert.equal(await canConnect(port), false);
  await otherSocketClosed;
  assert.equal((await manager.logout('wiki')).ok, true);
  assert.match((await pending).error, /취소/);
  assert.equal(signal.aborted, true);
  assert.equal(await canConnect(port), false);
});
