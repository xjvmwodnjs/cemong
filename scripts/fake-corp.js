'use strict';
// 외부 의존성 없는 연습용 가짜 사내 서버 (REST API + MCP Streamable HTTP).
// 127.0.0.1에만 열고 모든 데이터는 메모리에만 둔다.
const http = require('node:http');
const { answerMail } = require('./fake-corp-mail');
const crypto = require('node:crypto');

const DEFAULT_PORT = 43100;
const MCP_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const MAX_BODY_BYTES = 1024 * 1024;

let eucKrTable = null;

// 외부 패키지 없이 Node 내장 TextDecoder('euc-kr')로 한글→EUC-KR 바이트 표를 한 번만 만든다.
function encodeEucKr(text) {
  if (!eucKrTable) {
    const decoder = new TextDecoder('euc-kr');
    const map = new Map();
    const pair = new Uint8Array(2);
    for (let hi = 0x81; hi <= 0xfe; hi += 1) {
      pair[0] = hi;
      for (let lo = 0x41; lo <= 0xfe; lo += 1) {
        if (lo > 0x5a && lo < 0x61) continue;
        if (lo > 0x7a && lo < 0x81) continue;
        pair[1] = lo;
        const ch = decoder.decode(pair);
        if (ch.length === 1 && ch !== '\ufffd' && !map.has(ch)) {
          map.set(ch, [hi, lo]);
        }
      }
    }
    eucKrTable = map;
  }
  const bytes = [];
  for (const ch of String(text)) {
    const code = ch.charCodeAt(0);
    if (code < 0x80) {
      bytes.push(code);
    } else {
      const found = eucKrTable.get(ch);
      if (found) bytes.push(found[0], found[1]);
      else bytes.push(0x3f);
    }
  }
  return Buffer.from(bytes);
}

function createInitialState() {
  return { startedAt: new Date(),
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

function sendJson(res, status, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    ...extraHeaders
  });
  res.end(body);
}

async function readRawBody(req) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.byteLength;
    if (total > MAX_BODY_BYTES) {
      const err = new Error('body_too_large');
      err.status = 413;
      throw err;
    }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function readJsonBody(req) {
  const text = (await readRawBody(req)).trim();
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    const err = new Error('invalid_json');
    err.status = 400;
    throw err;
  }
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
  const sessions = new Set();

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

  function filterIssues({ keyword = '', status = '', limit = 50 }) {
    const q = String(keyword || '').trim().toLowerCase();
    const st = String(status || '').trim().toLowerCase();
    const max = Math.max(1, Math.min(100, Number(limit) || 50));
    const matched = state.issues.filter((it) => {
      if (st && it.status.toLowerCase() !== st) return false;
      if (!q) return true;
      return [it.id, it.title, it.customer, it.body].some((v) => String(v).toLowerCase().includes(q));
    });
    return matched.slice(0, max);
  }

  async function handleRest(req, res, url) {
    const pathname = url.pathname;
    if (!checkBearer(req)) {
      return sendJson(res, 401, { error: 'unauthorized', message: 'Bearer token required' });
    }

    if (req.method === 'GET' && pathname === '/api/v1/health') {
      return sendJson(res, 200, { ok: true, service: 'fake-corp' });
    }
    if (req.method === 'HEAD' && (pathname === '/api/v1' || pathname === '/api/v1/')) {
      return res.writeHead(200).end();
    }
    const mail = req.method === 'GET' && answerMail(url, state.startedAt);
    if (mail) return sendJson(res, ...mail);

    // 일부러 오류·지연을 내는 연습용 경로
    if (req.method === 'GET' && pathname === '/api/v1/debug/401') {
      return sendJson(res, 401, { error: 'forced_401' });
    }
    if (req.method === 'GET' && pathname === '/api/v1/debug/500') {
      return sendJson(res, 500, { error: 'forced_500' });
    }
    if (req.method === 'GET' && pathname === '/api/v1/debug/slow') {
      const requested = Number(url.searchParams.get('ms'));
      const waitMs = Number.isFinite(requested) && requested > 0 ? Math.min(15000, Math.max(50, requested)) : slowMs;
      await new Promise((resolve) => {
        const timer = setTimeout(() => {
          timers.delete(timer);
          resolve();
        }, waitMs);
        timers.add(timer);
        req.once('close', () => {
          clearTimeout(timer);
          timers.delete(timer);
          resolve();
        });
      });
      if (res.writableEnded || req.destroyed) return;
      return sendJson(res, 200, { ok: true, delayedMs: waitMs });
    }

    // EUC-KR 한글 응답 연습 경로
    if (req.method === 'GET' && pathname === '/api/v1/legacy/notice') {
      const payload = JSON.stringify({
        title: '정기 점검 공지',
        notice: '오늘 밤 10시 연습 서버 한글 인코딩 확인'
      });
      const buf = encodeEucKr(payload);
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=euc-kr',
        'Content-Length': buf.byteLength
      });
      return res.end(buf);
    }
    // 이슈 목록 조회 (GET)
    if (req.method === 'GET' && pathname === '/api/v1/issues') {
      const items = filterIssues({
        keyword: url.searchParams.get('q') || '',
        status: url.searchParams.get('status') || '',
        limit: url.searchParams.get('limit') || 50
      });
      return sendJson(res, 200, { items, total: items.length });
    }

    // 이슈 검색 (POST, 조회 전용)
    if (req.method === 'POST' && pathname === '/api/v1/issues/search') {
      const body = await readJsonBody(req);
      const items = filterIssues({
        keyword: body.keyword ?? body.q ?? '',
        status: body.status ?? '',
        limit: body.limit ?? 50
      });
      return sendJson(res, 200, { items, total: items.length });
    }

    // 댓글 등록 (POST, 쓰기)
    const commentMatch = /^\/api\/v1\/issues\/([^/]+)\/comments$/.exec(pathname);
    if (req.method === 'POST' && commentMatch) {
      const issueId = decodeURIComponent(commentMatch[1]);
      const issue = state.issues.find((it) => it.id === issueId);
      if (!issue) return sendJson(res, 404, { error: 'issue_not_found' });
      const body = await readJsonBody(req);
      const text = typeof body.text === 'string' ? body.text.trim() : '';
      if (!text) return sendJson(res, 422, { error: 'text_required' });
      const comment = {
        id: 'cmt-' + state.nextCommentSeq++,
        issueId: issue.id,
        text,
        createdAt: new Date().toISOString()
      };
      issue.comments.push(comment);
      return sendJson(res, 201, comment);
    }

    // 이슈 상세 조회 (GET)
    const detailMatch = /^\/api\/v1\/issues\/([^/]+)$/.exec(pathname);
    if (req.method === 'GET' && detailMatch) {
      const issueId = decodeURIComponent(detailMatch[1]);
      const issue = state.issues.find((it) => it.id === issueId);
      if (!issue) return sendJson(res, 404, { error: 'issue_not_found' });
      return sendJson(res, 200, { item: issue });
    }

    return sendJson(res, 404, { error: 'not_found' });
  }

  function mcpToolList() {
    return [
      {
        name: 'wiki_search',
        description: '연습 위키 문서에서 키워드로 검색한다',
        annotations: { readOnlyHint: true },
        inputSchema: {
          type: 'object',
          properties: { keyword: { type: 'string', description: '검색어' } },
          required: ['keyword']
        }
      },
      {
        name: 'wiki_get',
        description: '문서 번호로 연습 위키 문서 본문을 읽는다',
        annotations: { readOnlyHint: true },
        inputSchema: {
          type: 'object',
          properties: { id: { type: 'string', description: '문서 번호 (예: doc-1)' } },
          required: ['id']
        }
      },
      {
        name: 'memo_create',
        description: '연습 위키에 새 메모를 등록한다 (쓰기)',
        annotations: { readOnlyHint: false },
        inputSchema: {
          type: 'object',
          properties: {
            title: { type: 'string', description: '메모 제목' },
            body: { type: 'string', description: '메모 본문' }
          },
          required: ['title', 'body']
        }
      },
      {
        name: 'broken_schema_tool',
        description: '의도적으로 잘못된 스키마를 가진 도구 (CE몽이 건너뛰고 안내해야 함)',
        inputSchema: { type: 'string' }
      }
    ];
  }

  function callMcpTool(name, args) {
    const a = args && typeof args === 'object' ? args : {};
    if (name === 'wiki_search') {
      const q = String(a.keyword || '').trim().toLowerCase();
      const hits = state.wiki
        .filter((d) => !q || d.title.toLowerCase().includes(q) || d.body.toLowerCase().includes(q))
        .map(({ id, title }) => ({ id, title }));
      return { content: [{ type: 'text', text: JSON.stringify({ items: hits }) }] };
    }
    if (name === 'wiki_get') {
      const doc = state.wiki.find((d) => d.id === String(a.id || ''));
      if (!doc) return { isError: true, content: [{ type: 'text', text: '문서를 찾지 못했어.' }] };
      return { content: [{ type: 'text', text: JSON.stringify(doc) }] };
    }
    if (name === 'memo_create') {
      const title = typeof a.title === 'string' ? a.title.trim() : '';
      const body = typeof a.body === 'string' ? a.body.trim() : '';
      if (!title || !body) {
        return { isError: true, content: [{ type: 'text', text: '제목과 본문을 모두 넣어줘.' }] };
      }
      const doc = { id: 'doc-' + state.nextMemoSeq++, title, body };
      state.wiki.push(doc);
      return { content: [{ type: 'text', text: JSON.stringify({ created: doc }) }] };
    }
    return null;
  }

  async function handleMcp(req, res, { useOauth = false } = {}) {
    if (useOauth) {
      if (!checkOauth(req)) {
        const metaUrl = getOrigin() + '/.well-known/oauth-protected-resource/mcp-oauth';
        return sendJson(res, 401, { error: 'unauthorized' }, {
          'WWW-Authenticate': 'Bearer resource_metadata="' + metaUrl + '", scope="mcp:read mcp:write"'
        });
      }
    } else if (!checkBearer(req)) {
      return sendJson(res, 401, { error: 'unauthorized' });
    }
    if (req.method === 'GET') {
      res.writeHead(405, { Allow: 'POST, DELETE' }).end();
      return;
    }
    if (req.method === 'DELETE') {
      const sid = req.headers['mcp-session-id'];
      if (sid) sessions.delete(String(sid));
      res.writeHead(204).end();
      return;
    }
    if (req.method !== 'POST') {
      res.writeHead(405, { Allow: 'POST, DELETE' }).end();
      return;
    }

    const msg = await readJsonBody(req);
    if (!msg || typeof msg !== 'object' || msg.jsonrpc !== '2.0') {
      return sendJson(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request' } });
    }

    const hasId = Object.hasOwn(msg, 'id');
    if (msg.method === 'initialize') {
      const requested = msg.params?.protocolVersion;
      const negotiated = MCP_VERSIONS.includes(requested) ? requested : MCP_VERSIONS[0];
      const sid = 'fake-mcp-' + crypto.randomUUID();
      sessions.add(sid);
      return sendJson(
        res,
        200,
        {
          jsonrpc: '2.0',
          id: msg.id,
          result: {
            protocolVersion: negotiated,
            capabilities: { tools: { listChanged: false } },
            serverInfo: { name: 'fake-corp-mcp', version: '1.0.0' }
          }
        },
        { 'Mcp-Session-Id': sid }
      );
    }

    const sid = req.headers['mcp-session-id'];
    if (sid && !sessions.has(String(sid))) {
      return sendJson(res, 404, { error: 'session_not_found' });
    }

    // 알림 메시지는 202로 수락한다.
    if (!hasId) {
      res.writeHead(202).end();
      return;
    }

    if (msg.method === 'ping') {
      return sendJson(res, 200, { jsonrpc: '2.0', id: msg.id, result: {} });
    }
    if (msg.method === 'tools/list') {
      return sendJson(res, 200, { jsonrpc: '2.0', id: msg.id, result: { tools: mcpToolList() } });
    }
    if (msg.method === 'tools/call') {
      const result = callMcpTool(msg.params?.name, msg.params?.arguments);
      if (!result) {
        return sendJson(res, 200, {
          jsonrpc: '2.0',
          id: msg.id,
          error: { code: -32602, message: 'Unknown tool' }
        });
      }
      return sendJson(res, 200, { jsonrpc: '2.0', id: msg.id, result });
    }

    return sendJson(res, 200, {
      jsonrpc: '2.0',
      id: msg.id,
      error: { code: -32601, message: 'Method not found' }
    });
  }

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
