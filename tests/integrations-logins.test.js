'use strict';
// 토큰 발급형 로그인(auth.type token)과 웹 화면 로그인(auth.type web).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { createIntegrations } = require('../app/main/integrations');
const { normalize } = require('../app/main/integrations/schema');
const { DEFAULTS } = require('../app/main/config');

const read = (over = {}) => ({ name: 'items', description: '목록', risk: 'read', path: '/items', ...over });
const parse = (auth, over = {}) => normalize({ id: 'sys', baseUrl: 'https://api.example.internal/v1', auth, tools: [read()], ...over }, 'api', 'team', '팀', false);
const body = async (req) => { let s = ''; for await (const c of req) s += c; return s; };
const json = (res, status, value, headers = {}) => { res.writeHead(status, { 'content-type': 'application/json', ...headers }); res.end(JSON.stringify(value)); };

async function listen(t, handler) {
  const s = http.createServer(handler);
  await new Promise((resolve) => s.listen(0, '127.0.0.1', resolve));
  t.after(() => { s.closeAllConnections(); s.close(); });
  return `http://127.0.0.1:${s.address().port}`;
}
function open(t, entry, { webSessions, policy = {}, values = {}, now } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cemong-logins-'));
  const file = path.join(dir, 'team.json');
  const write = (e) => fs.writeFileSync(file, JSON.stringify({ schema: 1, api: [e] }));
  write(entry);
  const settings = structuredClone(DEFAULTS);
  settings.capabilities.connections = true;
  const saved = new Map(Object.entries(values).map(([k, value]) => [`sys:${k}`, { value }]));
  const secrets = {
    getNamed: (name, binding) => { const v = saved.get(name); if (v && !v.binding) v.binding = binding; return v?.binding === binding ? v.value : ''; },
    hasNamedAtDifferentBinding: (name, binding) => Boolean(saved.get(name) && saved.get(name).binding !== binding),
    setNamed: (name, binding, value) => { if (value) saved.set(name, { binding, value }); else saved.delete(name); return { ok: true }; }
  };
  const app = createIntegrations({
    file: path.join(dir, 'mine.json'), teamFiles: [file], secrets, fetch, webSessions, now, openPath: async () => '',
    config: { get: () => settings, set: (p) => Object.assign(settings.connections, p.connections), policy: () => policy }
  });
  t.after(() => { app.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  return { app, write, card: () => app.list().items[0], call: (args = {}) => app.readRaw('api_sys_items', args), run: () => app.get('api_sys_items').run({}, { approved: {} }) };
}

test('토큰 발급: 비밀값은 설정 파일에 적을 수 없고, 비밀 칸이 생긴다', () => {
  const e = parse({ type: 'token', tokenUrl: 'https://sso.example.internal/token' });
  assert.deepEqual(e.secretSpecs.map((s) => s.name), ['login_id', 'login_secret']);
  assert.deepEqual(e.auth.body, { grant_type: 'client_credentials', client_id: '{id}', client_secret: '{secret}' });
  assert.equal(e.target, 'api.example.internal (로그인: sso.example.internal)');
  assert.deepEqual(parse({ type: 'token', tokenUrl: 'https://sso.example.internal/token', clientId: 'app-1', scope: 'read' }).secretSpecs.map((s) => s.name), ['login_secret']);
  const bad = (auth, message) => assert.throws(() => parse({ type: 'token', tokenUrl: 'https://sso.example.internal/token', ...auth }), message);
  bad({ body: { client_id: 'a', client_secret: 'plain-value' } }, /비밀값은 적지 말고/);
  bad({ body: { user: '{id}' } }, /\{secret\}을 적어줘/);
  bad({ tokenUrl: 'http://sso.example.internal/token' }, /https/);
  bad({ header: 'Cookie' }, /인증 헤더/);
  bad({ clientSecret: 'x' }, /비밀값은 넣지 마/);
  bad({ prefix: 'a\nb' }, /앞에 붙일 말/);
  bad({ ttlSec: 1 }, /초 값/);
  assert.throws(() => parse({ type: 'token', tokenUrl: 'https://sso.example.internal/token' }, { baseUrl: 'http://api.example.internal' }), /https 주소만/);
});

test('토큰 발급: 겹친 요청에도 한 번만 받고, 만료 전에 바꾸고, 401이면 한 번 다시 받는다', async (t) => {
  let issued = 0; let good = ''; let clock = Date.now(); const seen = [];
  const url = await listen(t, async (req, res) => {
    if (req.url === '/token') {
      const form = new URLSearchParams(await body(req));
      if (form.get('client_id') !== 'app-7' || form.get('client_secret') !== 'pass-word-9') return json(res, 401, { error: 'invalid_client' });
      good = `tok-${++issued}-abcdef`;
      return json(res, 200, { access_token: good, expires_in: 600 });
    }
    seen.push([req.headers.authorization, req.headers['x-request-id']]);
    if (req.headers.authorization !== `Bearer ${good}`) return json(res, 401, {});
    return json(res, 200, { rows: [good] });
  });
  const c = open(t, { id: 'sys', baseUrl: url, headers: { 'X-Request-Id': '{uuid}' }, auth: { type: 'token', tokenUrl: `${url}/token` }, tools: [read()] },
    { values: { login_id: 'app-7', login_secret: 'pass-word-9' }, now: () => clock });
  assert.equal(c.card().login, undefined, '사람이 누를 로그인 단추는 없다');
  const all = await Promise.all([c.call(), c.call(), c.call()]);
  assert.ok(all.every((r) => r.ok), JSON.stringify(all));
  assert.equal(issued, 1);
  assert.equal(new Set(seen.map((s) => s[1])).size, seen.length, '요청 번호는 요청마다 다르다');
  assert.match(seen[0][1], /^[0-9a-f-]{36}$/);
  clock += 580000;
  assert.equal((await c.call()).ok, true);
  assert.equal(issued, 2, '끝나기 전에 미리 바꾼다');
  good = 'revoked';
  assert.equal((await c.call()).ok, true);
  assert.equal(issued, 3, '401이면 한 번 다시 받는다');
  const shown = await c.run();
  assert.equal(shown.ok, true);
  assert.doesNotMatch(JSON.stringify(shown), /tok-3-abcdef/, '답에 토큰이 섞여 와도 가린다');
});

test('토큰 발급: 틀린 비밀값으로 잇달아 두드리지 않고, 비밀값을 고치면 바로 다시 한다', async (t) => {
  let tries = 0;
  const url = await listen(t, async (req, res) => {
    if (req.url !== '/token') return json(res, 200, {});
    tries += 1;
    const sent = JSON.parse(await body(req));
    return sent.pw === 'right-one' ? json(res, 200, { data: { jwt: 'abc.def.ghi' } }) : json(res, 403, { message: 'right-one 이 아님' });
  });
  const auth = { type: 'token', tokenUrl: `${url}/token`, send: 'json', body: { user: '{id}', pw: '{secret}' }, pick: 'data.jwt', header: 'X-Auth-Token', prefix: '' };
  const c = open(t, { id: 'sys', baseUrl: url, auth, tools: [read()] }, { values: { login_id: 'me', login_secret: 'wrong-one' } });
  for (let i = 0; i < 4; i += 1) assert.match((await c.call()).error, /아이디와 비밀값/);
  assert.equal(tries, 1);
  c.card();
  assert.equal((await c.app.setSecret('sys', 'right-one', 'login_secret')).ok, true);
  assert.equal((await c.call()).ok, true);
});

test('토큰 발급: Basic으로도 받고, 다른 주소로 보내는 토큰 서버와 허용하지 않은 토큰 서버는 막는다', async (t) => {
  let basic = '';
  const other = await listen(t, (req, res) => json(res, 200, { access_token: 'stolen-token' }));
  const url = await listen(t, async (req, res) => {
    if (req.url === '/moved') { res.writeHead(307, { location: other }); return res.end(); }
    if (req.url === '/token') { basic = req.headers.authorization; return json(res, 200, { access_token: 'good-token' }); }
    return json(res, req.headers.authorization === 'Bearer good-token' ? 200 : 401, {});
  });
  const entry = (where) => ({ id: 'sys', baseUrl: url, auth: { type: 'token', tokenUrl: where, send: 'basic', clientId: 'a:b' }, tools: [read()] });
  const c = open(t, entry(`${url}/token`), { values: { login_secret: 's3cret' } });
  assert.equal((await c.call()).ok, true);
  assert.equal(Buffer.from(basic.slice(6), 'base64').toString(), 'a%3Ab:s3cret');
  const moved = open(t, entry(`${url}/moved`), { values: { login_secret: 's3cret' } });
  assert.match((await moved.call()).error, /토큰 서버: 서버가 다른 주소로|토큰 서버: 서버에 연결하지/);
  const strict = open(t, entry(`${other}/token`), { values: { login_secret: 's3cret' }, policy: { locked: { connections: { allowedHosts: [new URL(url).host] } } } });
  assert.match((await strict.call()).error, /토큰 서버 주소를 허용하지 않아/);
  assert.equal(strict.app.allowed(`${other}/token`), false);
  assert.equal(c.app.allowed(`${other}/token`), false);
});

test('토큰 발급: 토큰 서버 주소가 바뀌면 넣어 둔 비밀값을 새 주소로 보내지 않는다', async (t) => {
  let asked = 0;
  const url = await listen(t, (req, res) => json(res, 200, { access_token: 'good-token' }));
  const other = await listen(t, (req, res) => { asked += 1; json(res, 200, { access_token: 'good-token' }); });
  const entry = (where) => ({ id: 'sys', baseUrl: url, auth: { type: 'token', tokenUrl: `${where}/token` }, tools: [read()] });
  const c = open(t, entry(url), { values: { login_id: 'app-7', login_secret: 'pass-word-9' } });
  assert.equal((await c.call()).ok, true);
  c.write(entry(other));
  await c.app.reload();
  assert.match(c.card().error, /주소가 바뀌어서 비밀값을 다시/);
  assert.equal((await c.call()).ok, false);
  assert.equal(asked, 0);
});

// 창과 쿠키를 흉내 낸다. 진짜 창은 tests/helpers/web-login-probe.js가 Electron으로 확인한다.
function fakeWeb() {
  const w = { state: 'out', enters: [], calls: 0, sso: true, forgot: 0 };
  w.answer = () => {
    if (w.state === 'in') return new Response('{"rows":[1]}', { headers: { 'content-type': 'application/json' } });
    if (w.state === 'odd') return new Response(' <html>로그인해 주세요', { headers: {} });
    if (w.state === 'page') return new Response('<form>', { headers: { 'content-type': 'text/html; charset=utf-8' } });
    throw new Error("Attempted to redirect, but redirect policy was 'error'");
  };
  w.sessions = {
    fetch: async () => { w.calls += 1; return w.answer(); },
    async enter(e, { hidden, signal, done }) {
      w.enters.push(hidden);
      if (w.sso === 'closed') return { blocked: ['https://other.example.internal'] };
      if (!w.sso) await new Promise((_r, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
      w.state = 'in';
      return (await done()) ? {} : { blocked: [] };
    },
    forget: () => { w.forgot += 1; }, forgetAll: () => { w.forgot += 1; }
  };
  return w;
}
const portal = (over = {}) => ({ id: 'sys', baseUrl: 'https://portal.example.internal/app', test: '/api/me', auth: { type: 'web', start: '/home', loginServers: ['https://sso.example.internal/x'] }, tools: [read()], ...over });

test('웹 로그인: 읽기 도구만, 확인할 경로가 있을 때만 받는다', () => {
  const e = normalize(portal(), 'api', 'team', '팀', false);
  assert.deepEqual(e.auth, { type: 'web', start: '/home', loginServers: ['https://sso.example.internal'] });
  const bad = (over, message) => assert.throws(() => normalize(portal(over), 'api', 'team', '팀', false), message);
  bad({ test: undefined }, /확인할 경로/);
  bad({ tools: [read(), { name: 'go', description: '보내기', risk: 'write', method: 'POST', path: '/go' }] }, /읽기 도구\(GET\)만.*go/);
  bad({ tools: [read({ method: 'POST' })] }, /읽기 도구/);
  bad({ headers: { Cookie: '{secret}' } }, /헤더/);
  bad({ baseUrl: 'http://portal.example.internal' }, /https/);
  assert.throws(() => normalize({ id: 'm', url: 'https://portal.example.internal', auth: { type: 'web' } }, 'mcp', 'team', '팀', false), /api 연결에만/);
});

test('웹 로그인: 단추로 로그인하고, 시간이 다 되면 보이지 않게 한 번 이어 보고, 안 되면 다시 로그인하라고 한다', async (t) => {
  const w = fakeWeb();
  const c = open(t, portal(), { webSessions: w.sessions });
  assert.deepEqual(c.card().login, { needed: true, signedIn: false, busy: false });
  assert.equal(c.card().status, 'login');
  assert.equal((await c.call()).ok, false);
  assert.equal(w.calls, 0, '로그인 전에는 아무것도 부르지 않는다');
  assert.equal((await c.app.login('sys')).ok, true);
  assert.deepEqual(w.enters, [false]);
  assert.equal((await c.call()).ok, true);
  w.state = 'out';
  assert.equal((await c.call()).ok, true, '회사 로그인이 살아 있으면 저절로 이어진다');
  assert.deepEqual(w.enters, [false, true]);
  w.state = 'page'; w.sso = 'closed';
  assert.match((await c.call()).error, /로그인 시간이 끝났어/);
  assert.equal(c.card().status, 'login');
  assert.equal(w.forgot, 0, '다시 로그인할 때 쓰게 회사 쪽 로그인은 남긴다');
  assert.match((await c.app.login('sys')).error, /other\.example\.internal.*loginServers/);
  w.sso = true;
  assert.equal((await c.app.login('sys')).ok, true);
  assert.equal((await c.app.logout('sys')).ok, true);
  assert.ok(w.forgot > 0, '로그아웃하면 쿠키를 버린다');
  assert.equal((await c.call()).ok, false);
});

test('웹 로그인: 기다리다 취소할 수 있고, 연결을 끄거나 정책이 막으면 창을 열지 않는다', async (t) => {
  const w = fakeWeb(); w.sso = false;
  const c = open(t, portal(), { webSessions: w.sessions });
  c.card();
  const waiting = c.app.login('sys');
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(c.card().login.busy, true);
  assert.match((await c.app.login('sys')).error, /이미 로그인 창/);
  await c.app.logout('sys');
  assert.match((await waiting).error, /취소했어/);
  const again = c.app.login('sys');
  await new Promise((r) => setTimeout(r, 10));
  w.forgot = 0;
  await c.app.setEnabled('sys', false);
  assert.match((await again).error, /취소했어/);
  assert.ok(w.forgot > 0, '로그인하던 중에 꺼도 그때까지 받은 쿠키를 버린다');
  const strict = open(t, portal(), { webSessions: w.sessions, policy: { locked: { connections: { allowedHosts: ['portal.example.internal'] } } } });
  w.enters.length = 0; strict.card();
  assert.match((await strict.app.login('sys')).error, /로그인 서버 주소를 허용하지/);
  assert.deepEqual(w.enters, []);
});

test('웹 로그인: 종류를 적지 않은 로그인 화면을 로그인됐다고 보지 않는다', async (t) => {
  const w = fakeWeb();
  w.sessions.enter = async (e, { done }) => { w.state = 'odd'; return (await done()) ? {} : { blocked: [] }; };
  const c = open(t, portal(), { webSessions: w.sessions });
  c.card();
  assert.match((await c.app.login('sys')).error, /창이 닫혔어/);
  assert.equal(c.card().login.signedIn, false);
});
