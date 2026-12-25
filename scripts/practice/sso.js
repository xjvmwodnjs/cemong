'use strict';
// 연습용 회사 로그인. 사람이 브라우저로 로그인하는 길(PKCE), 프로그램이 토큰을 받는 길(client credentials), 옛 시스템이 쓰는 화면 로그인을 흉내 낸다.
const crypto = require('node:crypto');
const { token, json, go, read, page, form } = require('./kit');

const APP = 'practice-desktop'; // 비밀값이 없는 공개 앱
const LOOPBACK = /^http:\/\/(?:127\.0\.0\.1|localhost):\d+\//;

// auto면 단추를 누르지 않아도 로그인된 것으로 친다. portal은 화면 로그인을 돌려보낼 주소다.
function createSso({ url, portal, auto, ttlSec = 3600 }) {
  const service = { id: token('app'), secret: token('secret') };
  const codes = new Map();
  const access = new Map();
  const refresh = new Map();
  const tickets = new Set();
  const waiting = new Map();
  let signed = token('sso'); // 로그인해 둔 브라우저의 쿠키

  function issue(client, scope, withRefresh) {
    const value = token('at');
    access.set(value, { scope, until: Date.now() + ttlSec * 1000 });
    const out = { access_token: value, token_type: 'Bearer', expires_in: ttlSec, scope };
    if (withRefresh) { out.refresh_token = token('rt'); refresh.set(out.refresh_token, { client, scope }); }
    return out;
  }
  function authorize(res, q) {
    const back = q.get('redirect_uri') || '';
    if (q.get('client_id') !== APP || !LOOPBACK.test(back)) return page(res, '등록되지 않은 앱이에요', '<p>앱 번호나 돌아갈 주소가 등록한 것과 달라요.</p>', { status: 400 });
    if (q.get('response_type') !== 'code' || q.get('code_challenge_method') !== 'S256' || !q.get('code_challenge')) return page(res, '로그인 요청이 달라요', '<p>PKCE(S256)가 있어야 해요.</p>', { status: 400 });
    const id = token('ask');
    waiting.set(id, { back, state: q.get('state') || '', challenge: q.get('code_challenge'), scope: q.get('scope') || '' });
    return auto() ? approve(res, id) : page(res, '연습용 회사 로그인', `<p>CE몽이 <strong>${/issues/.test(q.get('scope') || '') ? '이슈 시스템' : '사내 시스템'}</strong>을 내 권한으로 쓰려고 해요.</p>${form('/approve', { id }, '로그인하고 허락하기')}`);
  }
  function approve(res, id) {
    const w = waiting.get(id);
    waiting.delete(id);
    if (!w) return page(res, '이미 지난 요청이에요', '<p>CE몽에서 로그인을 다시 눌러 주세요.</p>', { status: 400 });
    const code = token('code');
    codes.set(code, w);
    const to = new URL(w.back);
    to.searchParams.set('code', code);
    to.searchParams.set('state', w.state);
    return go(res, to.href);
  }
  async function exchange(req, res) {
    const b = await read(req);
    const basic = /^Basic (.+)$/i.exec(req.headers.authorization || '')?.[1];
    const [id, secret] = basic ? Buffer.from(basic, 'base64').toString('utf8').split(':').map(decodeURIComponent) : [b.client_id, b.client_secret];
    const deny = (status, error) => json(res, status, { error });
    if (b.grant_type === 'client_credentials') return id === service.id && secret === service.secret ? json(res, 200, issue(id, b.scope || '')) : deny(401, 'invalid_client');
    if (id !== APP) return deny(401, 'invalid_client');
    if (b.grant_type === 'authorization_code') {
      const w = codes.get(b.code);
      codes.delete(b.code);
      const same = w && w.back === b.redirect_uri && crypto.createHash('sha256').update(String(b.code_verifier || '')).digest('base64url') === w.challenge;
      return same ? json(res, 200, issue(id, w.scope, true)) : deny(400, 'invalid_grant');
    }
    if (b.grant_type === 'refresh_token') { const r = refresh.get(b.refresh_token); refresh.delete(b.refresh_token); return r ? json(res, 200, issue(id, r.scope, true)) : deny(400, 'invalid_grant'); }
    return deny(400, 'unsupported_grant_type');
  }
  const ticket = () => { const t = token('ticket'); tickets.add(t); return t; };

  async function handle(req, res, u) {
    const at = `${req.method} ${u.pathname}`;
    if (at === 'GET /.well-known/openid-configuration' || at === 'GET /.well-known/oauth-authorization-server') {
      return json(res, 200, { issuer: url, authorization_endpoint: `${url}/authorize`, token_endpoint: `${url}/token`, response_types_supported: ['code'], grant_types_supported: ['authorization_code', 'refresh_token', 'client_credentials'], code_challenge_methods_supported: ['S256'], token_endpoint_auth_methods_supported: ['none', 'client_secret_basic', 'client_secret_post'], scopes_supported: ['issues', 'llm'] });
    }
    if (at === 'GET /authorize') return authorize(res, u.searchParams);
    if (at === 'POST /approve') return approve(res, (await read(req)).id);
    if (at === 'POST /token') return exchange(req, res);
    // 옛 시스템의 화면 로그인: 로그인하면 한 번만 쓰는 표를 들고 그 시스템으로 돌아간다.
    if (at === 'GET /screen' || at === 'POST /screen') {
      const known = (req.headers.cookie || '').includes(`practice_sso=${signed}`);
      if (req.method === 'GET' && !known && !auto()) return page(res, '연습용 회사 로그인', `<p>사내 포털에 들어가려면 로그인해 주세요.</p>${form('/screen', {}, '연습용 회사 계정으로 들어가기')}`);
      return page(res, '들어가는 중', form(`${portal()}/acs`, { ticket: ticket() }), { headers: { 'set-cookie': `practice_sso=${signed}; HttpOnly; SameSite=Lax; Path=/` } });
    }
    if (at === 'GET /') return page(res, '연습용 회사 로그인 서버', '<p>여기는 다른 시스템이 로그인할 때 거치는 곳이에요.</p>');
    return json(res, 404, { error: 'not_found' });
  }
  return {
    handle, service, app: APP,
    check: (value, scope) => { const a = access.get(value); return Boolean(a && a.until > Date.now() && a.scope.split(' ').includes(scope)); },
    redeem: (t) => tickets.delete(t),
    expire: () => { access.clear(); },
    forget: () => { signed = token('sso'); refresh.clear(); }
  };
}
module.exports = { createSso };
