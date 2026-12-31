'use strict';
// 연습 회사가 진짜 회사만큼 까다로운지 본다. 틀린 로그인을 받아 주면 연습이 잘돼도 진짜 회사에서는 안 되기 때문이다.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { startCompany, NAMES } = require('../scripts/practice/servers');
const practice = require('../scripts/practice');
const { listDoc } = require('../scripts/align/list');
const { readApi, chooseTools } = require('../scripts/align/openapi');

const BACK = 'http://127.0.0.1:50000/callback';
const VERIFIER = 'v'.repeat(50);
const CHALLENGE = crypto.createHash('sha256').update(VERIFIER).digest('base64url');
const form = (o) => ({ method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(o) });
const get = (url, headers = {}) => fetch(url, { headers, redirect: 'manual' });

async function open(t, options) {
  const company = await startCompany({ ports: 'any', ...options });
  t.after(() => company.close());
  return company;
}
const appToken = async (c) => (await (await fetch(`${c.urls.sso}/token`, form({ grant_type: 'client_credentials', client_id: c.secrets.llmId, client_secret: c.secrets.llmSecret, scope: 'llm' }))).json()).access_token;
const authorizeUrl = (c, more = {}) => `${c.urls.sso}/authorize?${new URLSearchParams({ response_type: 'code', client_id: c.app, redirect_uri: BACK, state: 's1', scope: 'issues', code_challenge: CHALLENGE, code_challenge_method: 'S256', ...more })}`;
async function userToken(c) {
  const to = new URL((await get(authorizeUrl(c))).headers.get('location'));
  assert.equal(to.searchParams.get('state'), 's1');
  return { code: to.searchParams.get('code'), trade: (more) => fetch(`${c.urls.sso}/token`, form({ grant_type: 'authorization_code', client_id: c.app, code: to.searchParams.get('code'), redirect_uri: BACK, code_verifier: VERIFIER, ...more })) };
}

test('프로그램용 토큰은 본문과 Basic 머리말 두 방식 모두 되고, 비밀값이 틀리면 안 준다', async (t) => {
  const c = await open(t);
  const { llmId, llmSecret } = c.secrets;
  assert.ok(await appToken(c));
  const basic = (secret) => ({ ...form({ grant_type: 'client_credentials', scope: 'llm' }), headers: { 'content-type': 'application/x-www-form-urlencoded', authorization: `Basic ${Buffer.from(`${llmId}:${secret}`).toString('base64')}` } });
  assert.equal((await fetch(`${c.urls.sso}/token`, basic(llmSecret))).status, 200);
  assert.equal((await fetch(`${c.urls.sso}/token`, basic('틀림'))).status, 401);
  assert.equal((await fetch(`${c.urls.sso}/token`, form({ grant_type: 'client_credentials', client_id: llmId, client_secret: 'x' }))).status, 401);
});

test('사람 로그인: PKCE가 맞아야 하고 코드는 한 번만 쓰며, 모르는 앱과 바깥 주소로는 돌려보내지 않는다', async (t) => {
  const c = await open(t, { auto: true });
  assert.equal((await (await userToken(c)).trade({ code_verifier: 'x'.repeat(50) })).status, 400);
  const one = await userToken(c);
  const first = await one.trade();
  assert.equal(first.status, 200);
  assert.equal((await one.trade()).status, 400);
  const { refresh_token: refresh } = await first.json();
  const again = () => fetch(`${c.urls.sso}/token`, form({ grant_type: 'refresh_token', client_id: c.app, refresh_token: refresh }));
  assert.equal((await again()).status, 200);
  assert.equal((await again()).status, 400);
  for (const more of [{ client_id: '다른앱' }, { redirect_uri: 'https://mail.example.internal/callback' }, { code_challenge_method: 'plain' }]) {
    const r = await get(authorizeUrl(c, more));
    assert.deepEqual([r.status, r.headers.get('location')], [400, null]);
  }
});

test('직접 해 보는 모드에서는 허락 단추를 눌러야 코드를 준다', async (t) => {
  const c = await open(t);
  const asked = await get(authorizeUrl(c));
  assert.equal(asked.status, 200);
  const id = /name="id" value="([^"]+)"/.exec(await asked.text())[1];
  const press = () => fetch(`${c.urls.sso}/approve`, { ...form({ id }), redirect: 'manual' });
  assert.match((await press()).headers.get('location'), /[?&]code=/);
  assert.equal((await press()).status, 400);
});

test('사내 AI 게이트웨이: 토큰, 시스템 번호, 새 요청 번호가 모두 있어야 하고 분당 횟수를 넘으면 기다리라고 한다', async (t) => {
  const c = await open(t, { perMinute: 2 });
  const token = await appToken(c);
  const ask = (headers = {}, body = {}) => fetch(`${c.urls.llm}/v1/chat/completions`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'x-system-id': 'cemong', 'x-request-id': crypto.randomUUID(), 'content-type': 'application/json', ...headers }, body: JSON.stringify({ model: c.model, messages: [{ role: 'user', content: '안녕' }], ...body }) });
  assert.equal((await ask({ authorization: 'Bearer x' })).status, 401);
  assert.equal((await ask({ 'x-system-id': '' })).status, 400);
  assert.equal((await ask({ 'x-request-id': '' })).status, 400);
  assert.equal((await ask({ 'x-request-id': 'one' }, { model: '없는모델' })).status, 404);
  assert.equal((await ask({ 'x-request-id': 'one' })).status, 409);
  assert.equal((await ask()).status, 200);
  const over = await ask();
  assert.equal(over.status, 429);
  assert.ok(Number(over.headers.get('retry-after')) > 0);
});

test('토큰은 정한 시간이 지나면 못 쓴다', async (t) => {
  const c = await open(t, { ttlSec: 0 });
  const r = await get(`${c.urls.llm}/v1/models`, { authorization: `Bearer ${await appToken(c)}`, 'x-system-id': 'cemong', 'x-request-id': 'a' });
  assert.equal(r.status, 401);
});

test('메일과 위키는 제 키만 받고, 이슈는 이슈 권한이 있는 로그인만 받는다', async (t) => {
  const c = await open(t, { auto: true });
  const { mailKey, wikiKey } = c.secrets;
  const mail = `${c.urls.mail}/mail/v1/messages`;
  assert.deepEqual([(await get(mail)).status, (await get(mail, { 'x-api-key': wikiKey })).status, (await get(mail, { 'x-api-key': mailKey })).status], [401, 401, 200]);
  const wiki = `${c.urls.wiki}/confluence/rest/api/space`;
  assert.deepEqual([(await get(wiki)).status, (await get(wiki, { authorization: `Bearer ${mailKey}` })).status, (await get(wiki, { authorization: `Bearer ${wikiKey}` })).status], [401, 401, 200]);
  const list = (token) => fetch(`${c.urls.issues}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) });
  const denied = await list(await appToken(c)); // llm 권한만 있는 토큰
  assert.equal(denied.status, 401);
  assert.match(denied.headers.get('www-authenticate'), /resource_metadata=/);
  const mine = (await (await (await userToken(c)).trade()).json()).access_token;
  assert.equal((await (await list(mine)).json()).result.tools.length, 3);
});

test('포털: 로그인이 없으면 자료를 달라고 해도 로그인 화면으로 보내고, 표는 한 번만 받는다', async (t) => {
  const c = await open(t, { auto: true });
  const notices = `${c.urls.portal}/api/notices`;
  const away = await get(notices);
  assert.equal(away.status, 302);
  const ticket = /name="ticket" value="([^"]+)"/.exec(await (await get(away.headers.get('location'))).text())[1];
  const enter = () => fetch(`${c.urls.portal}/acs`, { ...form({ ticket }), redirect: 'manual' });
  const cookie = (await enter()).headers.get('set-cookie');
  assert.match(cookie, /HttpOnly/);
  assert.equal((await enter()).status, 403);
  const mine = { cookie: cookie.split(';')[0] };
  assert.equal((await (await get(notices, mine)).json()).list.length, 2);
  c.parts.portal.expire();
  assert.equal((await get(notices, mine)).status, 302);
});

test('쓰는 중인 포트면 빈 포트로 열고, 닫으면 모두 놓는다. 기록에 비밀값이 없다', async () => {
  const one = await startCompany();
  const two = await startCompany();
  assert.equal(new Set([...Object.values(one.urls), ...Object.values(two.urls)]).size, NAMES.length * 2);
  await get(`${two.urls.mail}/mail/v1/messages`, { 'x-api-key': two.secrets.mailKey });
  assert.deepEqual(two.seen, [{ server: 'mail', method: 'GET', path: '/mail/v1/messages', status: 200, auth: '키 헤더' }]);
  await Promise.all([one.close(), two.close()]);
  for (const url of [...Object.values(one.urls), ...Object.values(two.urls)]) await assert.rejects(fetch(url));
});

test('둘러보기부터 맞춤표 적용까지 저절로 되고, 끝나면 임시 폴더가 없다', async (t) => {
  // 같은 때에 practice.cmd나 다른 시험이 만든 폴더를 세지 않게 이 시험만의 임시 폴더를 쓴다
  const [mine, was] = [fs.mkdtempSync(path.join(os.tmpdir(), 'cemong-own-')), [process.env.TEMP, process.env.TMP]];
  t.after(() => { for (const [k, v] of [['TEMP', was[0]], ['TMP', was[1]]]) if (v === undefined) delete process.env[k]; else process.env[k] = v; fs.rmSync(mine, { recursive: true, force: true }); });
  process.env.TEMP = mine; process.env.TMP = mine;
  const left = () => fs.readdirSync(mine).filter((n) => n.startsWith('cemong-practice-'));
  const said = [];
  assert.equal(await practice.main([], { say: (x) => said.push(x), withApp: false }), 0, said.join('\n'));
  assert.doesNotMatch(said.join('\n'), /안 됨|practice-(?:secret|mail|wiki)-/);
  assert.deepEqual(left(), []);
  assert.equal(await practice.main(['모르는말'], { say: () => {} }), 2);
});

test('길 목록: 적은 길이 도구가 되고, *를 붙인 값은 꼭 있어야 하는 값이 된다', () => {
  const doc = listDoc('# 담당자에게 물음\r\n\r\nGET /api/notices (word, size) 공지 목록\r\nGET /api/notices/{id} 공지 하나\r\nPOST /api/notices/search (word*, size) 공지 검색\r\n');
  assert.deepEqual(doc.paths['/api/notices'].get.parameters.map((p) => [p.name, p.in, Boolean(p.required)]), [['word', 'query', false], ['size', 'query', false]]);
  assert.deepEqual(doc.paths['/api/notices/{id}'].get.parameters.map((p) => [p.name, p.in, p.required]), [['id', 'path', true]]);
  assert.deepEqual(doc.paths['/api/notices/search'].post.requestBody.content['application/json'].schema.required, ['word']);
  const { tools } = chooseTools(readApi('GET /api/notices (word) 공지 목록\nPOST /api/notices/read (id*) 읽음 표시'), {});
  assert.deepEqual(tools.map((x) => x.method), ['GET']); // 바꾸는 길은 저절로 넣지 않는다
});

test('길 목록: 잘못 적은 줄은 몇 번째 줄인지와 고치는 법을 말하고, 길 목록이 아니면 넘긴다', () => {
  assert.equal(listDoc('그냥 메모'), null);
  const cases = [['GET /a 목록\n모르는 줄', /2번째 줄을 읽지/], ['GET /a?word=1 목록', /물음표/], ['GET /a (word)', /무엇을 하는 길/], ['GET /a (낱말) 목록', /영문으로/], ['GET /a 목록\nGET /a 또', /두 번 적었/]];
  for (const [text, want] of cases) assert.throws(() => listDoc(text), want);
});
