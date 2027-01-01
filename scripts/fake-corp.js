'use strict';
// 외부 의존성 없는 연습용 가짜 사내 서버 (REST API + MCP Streamable HTTP).
// 127.0.0.1에만 열고 모든 데이터는 메모리에만 둔다.
const http = require('node:http');
const { createRest, encodeEucKr } = require('./fake-corp-rest');
const { createMcp } = require('./fake-corp-mcp');
const { sendJson, readRawBody, readJsonBody } = require('./fake-corp-http');
const crypto = require('node:crypto');

const DEFAULT_PORT = 43100;
function createInitialState() {
  return { startedAt: new Date(),
    crm: { Project: new Map(), Voc: new Map() },
    issues: [
      {
        id: 'ISS-101',
        title: '고객A 샘플 일정 변경 확인',
        customer: '고객A',
        status: 'open',
        body: '다음 주 목요일 예정이던 샘플 전달 일정이 금요일로 바뀌었는지 확인 필요.',
        comments: [
          { id: 'cmt-1', text: '담당 부서에 일정 확인 요청 보냄.', createdAt: '2026-12-20T09:30:00.000Z' }
        ]
      },
      {
        id: 'ISS-102',
        title: '고객B 장비 로그 이상 패턴 분석',
        customer: '고객B',
        status: 'open',
        body: '야간 배치 직후 센서 모듈이 간헐적으로 재시작되는 현상 조사 중.',
        comments: []
      },
      {
        id: 'ISS-103',
        title: '고객C 점검 양식 업데이트 완료',
        customer: '고객C',
        status: 'closed',
        body: '정기 점검 체크리스트 v2 양식을 팀 공유 폴더에 반영함.',
        comments: []
      }
    ],
    wiki: [
      {
        id: 'doc-1',
        title: '정기 점검 체크리스트',
        body: '1) 전원 및 케이블 상태 확인 2) 센서 보정값 기록 3) 최근 7일 오류 로그 백업.'
      },
      {
        id: 'doc-2',
        title: '고객 문의 회신 가이드',
        body: '결론을 첫 세 줄에 적고, 확인된 수치와 다음 조치 예정일을 함께 안내한다.'
      }
    ],
    nextCommentSeq: 2,
    nextMemoSeq: 3
  };
}

function escapeHtml(text) {
  return String(text || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function isLoopbackCallback(uri) {
  try {
    const u = new URL(uri);
    return u.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname) &&
      u.pathname === '/callback' && !u.username && !u.password && !u.hash;
  } catch { return false; }
}

function createFakeCorpHandler({ token, state, slowMs, timers, getOrigin, autoApprove = false, tokenTtlSec = 3600, oauthState }) {
  function checkBearer(req) {
    return req.headers.authorization === 'Bearer ' + token;
  }

  function checkOauth(req) {
    const auth = String(req.headers.authorization || '');
    if (!auth.startsWith('Bearer ')) return false;
    const rec = oauthState.accessTokens.get(auth.slice(7));
    if (!rec) return false;
    if (rec.expiresAt <= Date.now()) { oauthState.accessTokens.delete(auth.slice(7)); return false; }
    return rec.resource === getOrigin() + '/mcp-oauth';
  }

  function issueCode(grant) {
    const code = 'fake-code-' + crypto.randomBytes(12).toString('hex');
    oauthState.codes.set(code, { ...grant, expiresAt: Date.now() + 5 * 60 * 1000 });
    return code;
  }

  function issueTokens({ clientId, resource, scope }) {
    const access = 'fake-oauth-at-' + crypto.randomBytes(16).toString('hex');
    const refresh = 'fake-oauth-rt-' + crypto.randomBytes(16).toString('hex');
    oauthState.accessTokens.set(access, { clientId, resource, scope, expiresAt: Date.now() + tokenTtlSec * 1000 });
    oauthState.refreshTokens.set(refresh, { clientId, resource, scope });
    return { access_token: access, token_type: 'Bearer', expires_in: tokenTtlSec, refresh_token: refresh, ...(scope ? { scope } : {}) };
  }

  function redirectWith(res, redirectUri, params) {
    const target = new URL(redirectUri);
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') target.searchParams.set(k, v);
    res.writeHead(302, { Location: target.href, 'Cache-Control': 'no-store' }).end();
  }

  async function handleOauth(req, res, url) {
    const origin = getOrigin();
    const issuer = origin + '/oauth';
    const resource = origin + '/mcp-oauth';
    const pathname = url.pathname;

    if (req.method === 'GET' && (pathname === '/.well-known/oauth-protected-resource/mcp-oauth' || pathname === '/.well-known/oauth-protected-resource')) {
      return sendJson(res, 200, {
        resource,
        authorization_servers: [issuer],
        scopes_supported: ['mcp:read', 'mcp:write']
      });
    }
    if (req.method === 'GET' && [
      '/.well-known/oauth-authorization-server/oauth',
      '/.well-known/openid-configuration/oauth',
      '/oauth/.well-known/openid-configuration'
    ].includes(pathname)) {
      return sendJson(res, 200, {
        issuer,
        authorization_endpoint: issuer + '/authorize',
        token_endpoint: issuer + '/token',
        registration_endpoint: issuer + '/register',
        response_types_supported: ['code'],
        grant_types_supported: ['authorization_code', 'refresh_token'],
        code_challenge_methods_supported: ['S256'],
        token_endpoint_auth_methods_supported: ['none', 'client_secret_basic', 'client_secret_post'],
        authorization_response_iss_parameter_supported: true
      });
    }
    if (req.method === 'POST' && pathname === '/oauth/register') {
      const body = await readJsonBody(req);
      const uris = Array.isArray(body.redirect_uris) ? body.redirect_uris : [];
      if (!uris.length || !uris.every(isLoopbackCallback)) {
        return sendJson(res, 400, { error: 'invalid_redirect_uri' });
      }
      const clientId = 'fake-client-' + crypto.randomBytes(6).toString('hex');
      oauthState.clients.set(clientId, { redirectUris: uris });
      return sendJson(res, 201, { client_id: clientId, redirect_uris: uris, token_endpoint_auth_method: 'none' });
    }
    if (req.method === 'GET' && pathname === '/oauth/authorize') {
      const q = url.searchParams;
      const clientId = q.get('client_id') || '';
      const redirectUri = q.get('redirect_uri') || '';
      const challenge = q.get('code_challenge') || '';
      const method = q.get('code_challenge_method') || '';
      const stateParam = q.get('state') || '';
      const reqResource = q.get('resource') || '';
      const scope = q.get('scope') || '';
      const client = oauthState.clients.get(clientId);
      if (q.get('response_type') !== 'code' || !client || !isLoopbackCallback(redirectUri) ||
        (client.redirectUris && !client.redirectUris.includes(redirectUri)) ||
        method !== 'S256' || !challenge || !stateParam || reqResource !== resource) {
        return sendJson(res, 400, { error: 'invalid_request' });
      }
      const grant = { clientId, redirectUri, codeChallenge: challenge, resource: reqResource, scope };
      if (autoApprove) {
        return redirectWith(res, redirectUri, { code: issueCode(grant), state: stateParam, iss: issuer });
      }
      const ticket = crypto.randomBytes(16).toString('hex');
      oauthState.pending.set(ticket, { ...grant, state: stateParam, expiresAt: Date.now() + 5 * 60 * 1000 });
      const html = '<!doctype html><meta charset="utf-8"><title>CE몽 연습용 사내 로그인</title>' +
        '<body style="font-family:sans-serif;max-width:460px;margin:48px auto;padding:24px;border:1px solid #cce3da;border-radius:14px">' +
        '<h2>연습용 사내 계정 로그인</h2>' +
        '<p><strong>CE몽</strong>이 아래 연습 서버에 연결하려고 해.</p>' +
        '<p>대상: <code>' + escapeHtml(reqResource) + '</code><br>범위: <code>' + escapeHtml(scope || '(기본)') + '</code></p>' +
        '<form method="POST" action="/oauth/approve" style="display:flex;gap:10px;margin-top:20px">' +
        '<input type="hidden" name="ticket" value="' + ticket + '">' +
        '<button type="submit" name="action" value="approve" style="padding:10px 16px;background:#2d7060;color:#fff;border:0;border-radius:8px;cursor:pointer">연습 계정으로 로그인</button>' +
        '<button type="submit" name="action" value="deny" style="padding:10px 16px;background:#eee;border:0;border-radius:8px;cursor:pointer">취소</button>' +
        '</form></body>';
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(html);
      return;
    }
    if (req.method === 'POST' && pathname === '/oauth/approve') {
      const form = new URLSearchParams(await readRawBody(req));
      const ticket = form.get('ticket') || '';
      const entry = oauthState.pending.get(ticket);
      oauthState.pending.delete(ticket);
      if (!entry || entry.expiresAt <= Date.now()) return sendJson(res, 400, { error: 'expired_ticket' });
      if (form.get('action') !== 'approve') {
        return redirectWith(res, entry.redirectUri, { error: 'access_denied', state: entry.state, iss: issuer });
      }
      return redirectWith(res, entry.redirectUri, { code: issueCode(entry), state: entry.state, iss: issuer });
    }
    if (req.method === 'POST' && pathname === '/oauth/token') {
      const form = new URLSearchParams(await readRawBody(req));
      const grantType = form.get('grant_type');
      const clientId = form.get('client_id') || '';
      const reqResource = form.get('resource') || '';
      if (grantType === 'authorization_code') {
        const code = form.get('code') || '';
        const redirectUri = form.get('redirect_uri') || '';
        const verifier = form.get('code_verifier') || '';
        const entry = oauthState.codes.get(code);
        oauthState.codes.delete(code);
        const expected = crypto.createHash('sha256').update(verifier).digest('base64url');
        if (!entry || entry.expiresAt <= Date.now() || entry.clientId !== clientId ||
          entry.redirectUri !== redirectUri || entry.resource !== reqResource || expected !== entry.codeChallenge) {
          return sendJson(res, 400, { error: 'invalid_grant' }, { 'Cache-Control': 'no-store' });
        }
        return sendJson(res, 200, issueTokens(entry), { 'Cache-Control': 'no-store' });
      }
      if (grantType === 'refresh_token') {
        const refresh = form.get('refresh_token') || '';
        const entry = oauthState.refreshTokens.get(refresh);
        oauthState.refreshTokens.delete(refresh);
        if (!entry || entry.clientId !== clientId || (reqResource && entry.resource !== reqResource)) {
          return sendJson(res, 400, { error: 'invalid_grant' }, { 'Cache-Control': 'no-store' });
        }
        return sendJson(res, 200, issueTokens(entry), { 'Cache-Control': 'no-store' });
      }
      return sendJson(res, 400, { error: 'unsupported_grant_type' }, { 'Cache-Control': 'no-store' });
    }
    return sendJson(res, 404, { error: 'not_found' });
  }

  const handleRest = createRest({ state, timers, slowMs, checkBearer });
  const handleMcp = createMcp({ state, checkBearer, checkOauth, getOrigin });

  return async function handler(req, res) {
    try {
      const url = new URL(req.url, 'http://127.0.0.1');
      if (url.pathname === '/mcp') {
        await handleMcp(req, res, { useOauth: false });
      } else if (url.pathname === '/mcp-oauth') {
        await handleMcp(req, res, { useOauth: true });
      } else if (url.pathname.startsWith('/.well-known/') || url.pathname === '/oauth' || url.pathname.startsWith('/oauth/')) {
        await handleOauth(req, res, url);
      } else if (url.pathname === '/api/v1' || url.pathname.startsWith('/api/v1/')) {
        await handleRest(req, res, url);
      } else {
        sendJson(res, 404, { error: 'not_found' });
      }
    } catch (err) {
      if (!res.headersSent) {
        sendJson(res, err.status || 500, { error: err.message || 'internal_error' });
      }
    }
  };
}

async function startFakeCorp({ port = DEFAULT_PORT, token, slowMs = 3000, autoApprove = false, tokenTtlSec = 3600 } = {}) {
  const practiceToken = token || 'practice-' + crypto.randomBytes(8).toString('hex');
  const state = createInitialState();
  const timers = new Set();
  const oauthState = {
    clients: new Map([['practice-client', { redirectUris: null }]]),
    pending: new Map(),
    codes: new Map(),
    accessTokens: new Map(),
    refreshTokens: new Map()
  };
  let origin = '';
  const server = http.createServer(createFakeCorpHandler({
    token: practiceToken, state, slowMs, timers, getOrigin: () => origin, autoApprove, tokenTtlSec, oauthState
  }));

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      server.removeListener('error', reject);
      resolve();
    });
  });

  const actualPort = server.address().port;
  origin = 'http://127.0.0.1:' + actualPort;

  async function close() {
    for (const timer of timers) clearTimeout(timer);
    timers.clear();
    server.closeAllConnections();
    await new Promise((resolve) => server.close(() => resolve()));
  }

  return {
    server,
    port: actualPort,
    origin,
    apiBaseUrl: origin + '/api/v1',
    mcpUrl: origin + '/mcp',
    oauthMcpUrl: origin + '/mcp-oauth',
    oauthIssuer: origin + '/oauth',
    oauth: {
      state: oauthState,
      expireAccessTokens() { for (const rec of oauthState.accessTokens.values()) rec.expiresAt = 0; },
      revokeRefreshTokens() { oauthState.refreshTokens.clear(); }
    },
    token: practiceToken,
    state,
    close
  };
}

function parseCliArgs(argv) {
  let port = Number(process.env.PORT) || DEFAULT_PORT;
  let token = process.env.FAKE_CORP_TOKEN || '';
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--port' && argv[i + 1]) { port = Number(argv[++i]); }
    else if (argv[i] === '--token' && argv[i + 1]) { token = argv[++i]; }
  }
  return { port: Number.isFinite(port) && port >= 0 ? port : DEFAULT_PORT, token: token || undefined };
}

if (require.main === module) {
  const opts = parseCliArgs(process.argv.slice(2));
  startFakeCorp(opts).then((srv) => {
    console.log('');
    console.log('=== CE몽 연습용 가짜 사내 서버 시작 ===');
    console.log('주소(127.0.0.1 전용): ' + srv.origin);
    console.log('  - REST API  : ' + srv.apiBaseUrl);
    console.log('  - CRM REST  : ' + srv.apiBaseUrl + '/crm');
    console.log('  - MCP HTTP  : ' + srv.mcpUrl);
    console.log('  - MCP OAuth : ' + srv.oauthMcpUrl);
    console.log('  - OAuth SSO : ' + srv.oauthIssuer);
    console.log('연습용 Bearer 토큰 (설정 화면의 비밀 칸에 붙여 넣어줘):');
    console.log('  ' + srv.token);
    console.log('');
    console.log('함께 쓸 연결 파일 예시: connections.fake.json');
    console.log('모든 데이터는 메모리에만 있어. Ctrl+C로 끄면 전부 사라져.');
    console.log('');

    const shutdown = () => {
      srv.close().then(() => process.exit(0));
    };
    process.once('SIGINT', shutdown);
    process.once('SIGTERM', shutdown);
  }).catch((err) => {
    console.error('가짜 사내 서버를 띄우지 못했어:', err.message);
    process.exit(1);
  });
}

module.exports = { startFakeCorp, encodeEucKr, DEFAULT_PORT };
