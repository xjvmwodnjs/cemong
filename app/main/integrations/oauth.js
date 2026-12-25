'use strict';
// MCP 표준 인증(명세 2025-06-18/2025-11-25 Authorization) 절차.
// electron 없이 fetch와 브라우저 여는 함수를 주입받는다. 서버 원문이나 토큰은 오류 문구에 넣지 않는다.
const http = require('node:http');
const crypto = require('node:crypto');
const { readText, ConnectionError } = require('./httpApi');
const { secureUrl } = require('./oauthConfig');

const LOGIN_TIMEOUT_MS = 5 * 60 * 1000;
const MSG = {
  noMetadata: '이 서버의 로그인 정보를 찾지 못했어. 관리자에게 인증 서버 주소를 물어봐 줘.',
  badMetadata: '인증 서버 정보가 맞지 않아서 멈췄어. 관리자에게 알려 줘.',
  tenantIssuer: '공용 주소(/common, /organizations) 대신 회사 테넌트 ID가 들어간 인증 서버 주소를 적어 줘.',
  otherServer: '설정한 인증 서버와 이 서버가 알려 준 인증 서버가 달라. 관리자에게 알려 줘.',
  noPkce: '이 인증 서버는 안전한 로그인 방식(PKCE)을 지원하지 않아서 멈췄어. 관리자에게 알려 줘.',
  noClient: '이 인증 서버는 자동 등록을 받지 않아. 관리자에게 clientId를 받아 줘.',
  register: '인증 서버에 CE몽을 등록하지 못했어. 관리자에게 clientId를 받아 줘.',
  insecure: '인증 서버 주소가 https가 아니라서 멈췄어.',
  timeout: '5분 안에 로그인이 끝나지 않았어. 다시 해 줘.',
  cancelled: '로그인을 취소했어.',
  badState: '로그인 응답이 맞지 않아서 멈췄어. 다시 해 줘.',
  notDone: '로그인을 마치지 못했어. 다시 해 줘.',
  token: '로그인은 했는데 토큰을 받지 못했어. 다시 해 줘.',
  expired: '로그인이 풀렸어. 다시 로그인해 줘.',
  browser: '브라우저를 열지 못했어. 기본 브라우저 설정을 확인해 줘.',
  portBusy: '로그인하고 돌아올 포트를 다른 프로그램이 쓰고 있어. 그 프로그램을 끄거나 잠시 뒤에 다시 해 줘.'
};
const fail = (message) => new ConnectionError(message);
const object = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const trimSlash = (s) => String(s).replace(/\/+$/, '');
const sameIssuer = (a, b) => typeof a === 'string' && typeof b === 'string' && trimSlash(a) === trimSlash(b);
const printable = (s, max) => typeof s === 'string' && s.length > 0 && s.length <= max && /^[\x21-\x7e]+$/.test(s);
const validToken = (s) => printable(s, 16384) && s.length >= 8;
const random = (bytes) => crypto.randomBytes(bytes).toString('base64url');
function equalSecret(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const ba = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

// 메타데이터에 적힌 주소는 https(내 PC만 http)이고 인증 서버와 같은 출처여야 한다.
function endpoint(value, origin) {
  let url;
  try { url = new URL(value); } catch { throw fail(MSG.badMetadata); }
  if (typeof value !== 'string' || !secureUrl(url) || url.username || url.password || url.hash) throw fail(MSG.badMetadata);
  if (origin && url.origin !== origin) throw fail(MSG.badMetadata);
  return url.href;
}

// 리다이렉트는 따라가지 않는다. 토큰이나 코드가 다른 주소로 따라가지 않게 하려는 것이다.
async function getJson(fetch, url, { signal, method = 'GET', headers = {}, body } = {}) {
  const response = await fetch(url, {
    method, headers: { Accept: 'application/json', ...headers }, body, signal, credentials: 'omit', redirect: 'error'
  });
  const text = await readText(response);
  let json;
  try { json = JSON.parse(text); } catch { json = undefined; }
  return { status: response.status, ok: response.ok, json };
}

const tolerate = (signal) => (e) => { if (signal?.aborted) throw e; return null; };

// WWW-Authenticate의 Bearer 매개변수(resource_metadata, scope)만 읽는다.
function parseChallenge(header) {
  const out = {};
  const text = String(header || '');
  const bearer = /(?:^|,)\s*Bearer(?:\s+|$)/i.exec(text);
  if (!bearer) return out;
  let rest = text.slice(bearer.index + bearer[0].length);
  // Bearer 뒤에 다른 인증 스킴(예: Basic realm=...)이 이어지면 그 앞에서 자른다.
  const nextScheme = /,\s*[A-Za-z][A-Za-z0-9_-]*\s+(?=[A-Za-z_]+\s*=)/.exec(rest);
  if (nextScheme) rest = rest.slice(0, nextScheme.index);
  for (const m of rest.matchAll(/([A-Za-z_]+)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^\s,]+))/g)) {
    const key = m[1].toLowerCase();
    if (!(key in out)) out[key] = (m[2] ?? m[3]).replace(/\\(.)/g, '$1');
  }
  return out;
}

// 1단계: 401의 안내 → 보호 자원 메타데이터(RFC 9728). 연결 주소와 같은 출처에서만 읽는다.
async function discoverResource(fetch, mcpUrl, signal) {
  const target = new URL(mcpUrl);
  let challenge = {};
  const probe = await fetch(mcpUrl, {
    method: 'POST', signal, credentials: 'omit', redirect: 'error',
    headers: { Accept: 'application/json, text/event-stream', 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 0, method: 'initialize',
      params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'CEmong', version: '0.3' } } })
  }).catch(tolerate(signal));
  if (probe) {
    probe.body?.cancel().catch(() => {});
    if (probe.status === 401) challenge = parseChallenge(probe.headers.get('www-authenticate'));
  }
  const path = target.pathname === '/' ? '' : trimSlash(target.pathname);
  const candidates = [];
  if (challenge.resource_metadata) {
    try {
      const u = new URL(challenge.resource_metadata);
      if (secureUrl(u) && u.origin === target.origin && !u.username && !u.password && !u.hash) candidates.push(u.href);
    } catch { /* 이상한 안내는 무시하고 표준 위치를 본다. */ }
  }
  candidates.push(target.origin + '/.well-known/oauth-protected-resource' + path);
  if (path) candidates.push(target.origin + '/.well-known/oauth-protected-resource');
  for (const url of [...new Set(candidates)]) {
    const r = await getJson(fetch, url, { signal }).catch(tolerate(signal));
    if (!r?.ok || !object(r.json)) continue;
    const meta = r.json;
    if (typeof meta.resource !== 'string' || /[?#\s]|\/\.\.?(\/|$)/.test(meta.resource)) throw fail(MSG.badMetadata);
    let resource;
    try { resource = new URL(meta.resource); } catch { throw fail(MSG.badMetadata); }
    // resource는 연결 주소와 같은 출처이고, 연결 주소를 포함하는 경로여야 한다.
    if (!secureUrl(resource) || resource.origin !== target.origin || resource.username || resource.password || resource.search || resource.hash ||
      !(trimSlash(target.href) + '/').startsWith(trimSlash(resource.href) + '/')) throw fail(MSG.badMetadata);
    const strings = (v) => Array.isArray(v) ? v.filter((s) => typeof s === 'string') : [];
    return { resource: meta.resource, servers: strings(meta.authorization_servers), scopes: strings(meta.scopes_supported), challengeScope: challenge.scope };
  }
  return { resource: null, servers: [], scopes: [], challengeScope: challenge.scope };
}

// 2단계: 인증 서버 메타데이터. OAuth(RFC 8414)와 OIDC 두 경로를 명세 순서대로 본다.
async function discoverServer(fetch, issuer, signal, { pkce } = {}) {
  let url;
  try { url = new URL(issuer); } catch { throw fail(MSG.badMetadata); }
  if (!secureUrl(url) || url.username || url.password || url.search || url.hash) throw fail(MSG.insecure);
  const path = url.pathname === '/' ? '' : trimSlash(url.pathname);
  const list = path
    ? [url.origin + '/.well-known/oauth-authorization-server' + path, url.origin + '/.well-known/openid-configuration' + path,
      url.origin + path + '/.well-known/openid-configuration']
    : [url.origin + '/.well-known/oauth-authorization-server', url.origin + '/.well-known/openid-configuration'];
  for (const candidate of list) {
    const r = await getJson(fetch, candidate, { signal }).catch(tolerate(signal));
    if (!r?.ok || r.json === undefined) continue;
    const meta = r.json;
    if (!object(meta)) throw fail(MSG.badMetadata);
    // Entra 여러 테넌트 주소(/common, /organizations)는 {tenantid} 자리표시가 와서 테넌트 주소를 안내한다.
    if (typeof meta.issuer === 'string' && /\{tenantid\}/i.test(meta.issuer)) throw fail(MSG.tenantIssuer);
    if (!sameIssuer(meta.issuer, issuer)) throw fail(MSG.badMetadata);
    const authorize = endpoint(meta.authorization_endpoint, url.origin);
    const token = endpoint(meta.token_endpoint, url.origin);
    const register = meta.registration_endpoint == null ? null : endpoint(meta.registration_endpoint, url.origin);
    // PKCE S256을 밝히지 않은 서버는 쓰지 않는다. 단 authServer와 pkce:"assume"이 함께 있을 때만 표기 생략을 허용한다.
    const methods = meta.code_challenge_methods_supported;
    if (methods === undefined) {
      if (pkce !== 'assume') throw fail(MSG.noPkce);
    } else if (!Array.isArray(methods) || !methods.includes('S256')) throw fail(MSG.noPkce);
    if (Array.isArray(meta.response_types_supported) && !meta.response_types_supported.includes('code')) throw fail(MSG.badMetadata);
    if (Array.isArray(meta.grant_types_supported) && !meta.grant_types_supported.includes('authorization_code')) throw fail(MSG.badMetadata);
    return { issuer: meta.issuer, authorize, token, register, iss: meta.authorization_response_iss_parameter_supported === true };
  }
  throw fail(MSG.noMetadata);
}

function page(res, status, text, after) {
  res.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': "default-src 'none'",
    'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', Connection: 'close'
  });
  res.end('<!doctype html><meta charset="utf-8"><title>CE몽</title><p>' + text + '</p>', after);
}

// 127.0.0.1에서(정해 둔 포트가 없으면 아무 포트나) 콜백을 한 번만 받는다. 시간이 지나거나 취소되면 포트를 바로 닫는다.
async function listenOnce({ state, issuer, requireIss, redirectHost = '127.0.0.1', redirectPort = 0, timeoutMs = LOGIN_TIMEOUT_MS, signal }) {
  const server = http.createServer();
  const sockets = new Set();
  server.on('connection', (s) => { sockets.add(s); s.on('close', () => sockets.delete(s)); });
  await new Promise((resolve, reject) => {
    server.once('error', (e) => reject(['EADDRINUSE', 'EACCES'].includes(e.code) ? fail(MSG.portBusy) : e));
    server.listen(redirectPort, '127.0.0.1', () => { server.removeAllListeners('error'); resolve(); });
  });
  const port = server.address().port;
  let done = false;
  let closed = false;
  let timer;
  let onAbort;
  const close = () => {
    if (closed) return;
    closed = true;
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
    server.close();
    for (const s of sockets) s.destroy();
  };
  const result = new Promise((resolve, reject) => {
    server.on('request', (req, res) => {
      let url;
      try { url = new URL(req.url, 'http://127.0.0.1'); } catch { res.writeHead(400, { Connection: 'close' }).end(); return; }
      if (req.method !== 'GET' || url.pathname !== '/callback') { res.writeHead(404, { Connection: 'close' }).end(); return; }
      if (done) { page(res, 410, '이미 끝난 로그인이야. CE몽에서 다시 해 줘.'); return; }
      const q = url.searchParams;
      // 우리가 시작한 로그인의 답이 아니다. 이 요청만 돌려보내고 진짜 답을 계속 기다린다.
      if (!equalSecret(q.get('state'), state)) { page(res, 400, MSG.badState); return; }
      let error = '';
      if (q.get('error')) error = q.get('error') === 'access_denied' ? MSG.cancelled : MSG.notDone;
      else if (q.has('iss') ? !sameIssuer(q.get('iss'), issuer) : requireIss) error = MSG.badMetadata;
      else if (!printable(q.get('code'), 4096)) error = MSG.notDone;
      // 새 연결을 바로 막고, 브라우저가 안내 문구를 다 받은 뒤에 결과를 넘긴다.
      done = true;
      server.close();
      const settle = () => {
        if (closed) return;
        close();
        if (error) reject(fail(error)); else resolve(q.get('code'));
      };
      res.once('close', settle);
      page(res, error ? 400 : 200, error ? '로그인을 마치지 못했어. CE몽 화면을 확인해 줘.' : '로그인 끝! 이 창을 닫고 CE몽으로 돌아가도 돼.', settle);
    });
    timer = setTimeout(() => { reject(fail(MSG.timeout)); done = true; close(); }, timeoutMs);
    onAbort = () => { reject(fail(MSG.cancelled)); done = true; close(); };
    if (signal?.aborted) onAbort(); else signal?.addEventListener('abort', onAbort, { once: true });
  });
  result.catch(() => {});
  const host = redirectHost === 'localhost' ? 'localhost' : '127.0.0.1';
  return { redirectUri: 'http://' + host + ':' + port + '/callback', port, result, close };
}

function readTokens(json, now) {
  if (!object(json) || !validToken(json.access_token) ||
      (Object.hasOwn(json, 'refresh_token') && !validToken(json.refresh_token)) ||
      typeof json.token_type !== 'string' || json.token_type.toLowerCase() !== 'bearer') {
    throw fail(MSG.token);
  }
  const ttl = Number(json.expires_in) * 1000;
  const expiresAt = Number.isFinite(ttl) && ttl > 0 ? now + ttl : undefined;
  return {
    access: json.access_token,
    refresh: json.refresh_token,
    expiresAt,
    refreshAt: expiresAt === undefined ? undefined : expiresAt - Math.min(60000, ttl / 2)
  };
}

// 토큰 요청은 메타데이터로 확인한 token_endpoint로만 보낸다.
function tokenCall(fetch, record, params, signal) {
  const body = new URLSearchParams({ ...params, client_id: record.clientId });
  const headers = { 'Content-Type': 'application/x-www-form-urlencoded' };
  if (record.clientSecret && record.authMethod === 'client_secret_post') body.set('client_secret', record.clientSecret);
  else if (record.clientSecret && record.authMethod !== 'none') {
    headers.Authorization = 'Basic ' + Buffer.from(encodeURIComponent(record.clientId) + ':' + encodeURIComponent(record.clientSecret)).toString('base64');
  }
  return getJson(fetch, record.tokenEndpoint, { method: 'POST', headers, body: body.toString(), signal });
}

async function register(fetch, server, redirectUri, signal) {
  const r = await getJson(fetch, server.register, {
    method: 'POST', signal, headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ client_name: 'CE몽', redirect_uris: [redirectUri], grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'], token_endpoint_auth_method: 'none' })
  });
  if (!r.ok || !object(r.json) || !printable(r.json.client_id, 500)) throw fail(MSG.register);
  const secret = printable(r.json.client_secret, 4096) ? r.json.client_secret : undefined;
  const authMethod = typeof r.json.token_endpoint_auth_method === 'string'
    ? r.json.token_endpoint_auth_method
    : (secret ? 'client_secret_basic' : 'none');
  return { clientId: r.json.client_id, clientSecret: secret, authMethod: secret ? authMethod : 'none' };
}

// 3단계: 브라우저 로그인 → 콜백 → 토큰 교환. 돌려주는 기록은 암호화 저장소에만 들어간다.
async function authorize({ fetch, openBrowser, server, resource, clientId, scope, redirectHost, redirectPort, signal, timeoutMs, stepMs = 15000, now = Date.now }) {
  const state = random(32);
  async function step(fn) {
    const deadline = new AbortController();
    const combined = signal ? AbortSignal.any([signal, deadline.signal]) : deadline.signal;
    combined.throwIfAborted();
    const timer = setTimeout(() => deadline.abort(new DOMException('Timeout', 'TimeoutError')), stepMs);
    const clear = () => clearTimeout(timer);
    combined.addEventListener('abort', clear, { once: true });
    try {
      const result = await fn(combined);
      combined.throwIfAborted();
      return result;
    } finally {
      clear();
      combined.removeEventListener('abort', clear);
    }
  }
  const listener = await listenOnce({ state, issuer: server.issuer, requireIss: server.iss, redirectHost, redirectPort, timeoutMs, signal });
  try {
    let client = { clientId, authMethod: 'none' };
    if (!clientId) {
      if (!server.register) throw fail(MSG.noClient);
      client = await step((signal) => register(fetch, server, listener.redirectUri, signal));
    }
    const verifier = random(48);
    const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
    const url = new URL(server.authorize);
    if (!secureUrl(url)) throw fail(MSG.insecure);
    const resourceParam = resource ? { resource } : {};
    const params = { response_type: 'code', client_id: client.clientId, redirect_uri: listener.redirectUri,
      code_challenge: challenge, code_challenge_method: 'S256', state, ...resourceParam, ...(scope ? { scope } : {}) };
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    signal?.throwIfAborted();
    await openBrowser(url.href);
    const code = await listener.result;
    const record = { v: 1, issuer: server.issuer, ...resourceParam, tokenEndpoint: server.token, ...client };
    const r = await step((signal) => tokenCall(fetch, record, {
      grant_type: 'authorization_code', code, redirect_uri: listener.redirectUri, code_verifier: verifier, ...resourceParam
    }, signal));
    if (!r.ok) throw fail(MSG.token);
    return { ...record, ...readTokens(r.json, now()) };
  } finally { listener.close(); }
}

// 갱신. 인증 서버가 거절(400/401)하면 다시 로그인해야 하므로 relogin 표시를 붙인다.
async function refresh({ fetch, record, signal, now = Date.now }) {
  const r = await tokenCall(fetch, record, {
    grant_type: 'refresh_token', refresh_token: record.refresh, ...(record.resource ? { resource: record.resource } : {})
  }, signal);
  if ([400, 401].includes(r.status)) { const e = fail(MSG.expired); e.relogin = true; throw e; }
  if (!r.ok) throw new ConnectionError('인증 서버에 문제가 생겼어. 잠시 뒤에 다시 해줘.', r.status);
  const next = readTokens(r.json, typeof now === 'function' ? now() : now);
  return { ...record, ...next, refresh: next.refresh || record.refresh };
}

module.exports = {
  MSG, LOGIN_TIMEOUT_MS, sameIssuer, trimSlash, endpoint, parseChallenge, validToken,
  discoverResource, discoverServer, listenOnce, authorize, refresh
};
