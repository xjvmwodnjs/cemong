'use strict';
// 과제 저장 서버: 저장소의 약속, 사람별 권한, 로그인.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { createStore } = require('../server/store');
const { ledgerConnection } = require('../scripts/fake-storage');
const { createApiStorage } = require('../app/main/ledger/storage/api');
const { checkStorage, checkReading } = require('../app/main/ledger/storage/contract');
const { callApi } = require('../app/main/integrations/httpApi');
const { FLASK, A, B, LINE, SIZE, PROXY, tempDir, server, client } = require('./helpers/server');

test('앱의 저장소 합격 시험을 로그인 방식마다 모두 통과하고, 시험한 사람의 흔적이 남지 않는다', async (t) => {
  const s = await server(t, PROXY);
  assert.deepEqual(await checkStorage(() => client(s.url, { 'x-remote-user': 'TEST\\ja' })), { ok: true, problems: [], steps: 14 });
  assert.deepEqual(s.people.count(), { paired: 0, sealed: 0 });
  await s.add('ja', A);
  assert.equal((await checkReading(client(s.url, { 'x-remote-user': 'na' }))).ok, true);
  const k = await server(t);
  const { token } = k.tokens.add('1번');
  assert.equal((await checkStorage(() => client(k.url, { authorization: `Bearer ${token}` }))).ok, true);
  assert.equal((await checkStorage(async () => client((await server(t, { auth: { type: 'none' } })).url))).ok, true);
});

test('ledger.cmd check는 우편함, 게시판, 새 버전 나눠 주기까지 되는지 함께 말한다', async (t) => {
  const { look } = require('../app/main/integrations/tryOut');
  const s = await server(t, PROXY);
  const entry = { ...ledgerConnection(`${s.url}/api/v1`), purpose: 'ledger', headers: { 'x-remote-user': 'ja' } };
  const ledger = { info: () => ({ ready: true, label: '과제 장부 저장소' }), call: async (name, args) => (await callApi({ fetch, entry, tool: entry.tools.find((x) => x.name === name), args })).value };
  const spec = Buffer.from(JSON.stringify({ name: 'ledger:check', args: {} })).toString('base64url');
  const r = await look({ integrations: { ledger }, config: { get: () => ({ user: { id: 'u0a1' } }), policy: () => ({}) }, spec });
  assert.equal(r.ok, true);
  assert.match(r.lines.join('\n'), /약속 14가지[^\n]*\n동료와 묻고 답하기\(우편함\): 됨\n이슈와 팀 지식\(게시판\): 됨\n새 버전 나눠 주기\(자동 업데이트\): 됨\n조직별로 나눠 보기: (?:안 됨|꺼짐)\. 모두가 모두의 기록을 봐\./);
});

test('남의 파일에는 쓸 수 없고, 같은 사람은 다른 PC(다른 번호)에서도 쓴다', async (t) => {
  const s = await server(t, PROXY);
  assert.equal((await s.add('TEST\\ja', A)).size, SIZE);
  assert.equal((await s.add('test\\JA', A, SIZE)).size, SIZE * 2); // 로그인 이름은 대소문자를 가리지 않는다
  assert.equal((await s.add('na', A, SIZE * 2)).status, 403);
  const { items } = await s.ask('na', 'GET /segments?from=2026-01');
  assert.equal((await s.ask('na', 'POST /segment/replace', { name: A, tag: items[0].tag, text: '' })).status, 403);
  assert.equal((await s.ask('na', `GET /segment?name=${encodeURIComponent(A)}&from=0&limit=100000`)).text, LINE + LINE); // 읽기는 모두 된다
  assert.equal((await s.add('ja', 'u0a2/2026-12.jsonl')).status, 200);
  for (let n = 0; n < 10; n += 1) assert.equal((await s.add('da', `many${n}/2026-12.jsonl`)).status, 200);
  assert.equal((await s.add('da', 'many10/2026-12.jsonl')).status, 403);
  assert.doesNotMatch(fs.readFileSync(path.join(s.data, 'people.json'), 'utf8'), /TEST|ja/i);
});

test('대소문자만 다른 번호나 Windows가 특별히 여기는 이름으로 남의 파일에 닿지 않는다', async (t) => {
  const s = await server(t, PROXY);
  for (const [who, id] of [['ja', 'abc'], ['na', 'ABC'], ['da', 'aBc'], ['ra', 'con'], ['ma', 'CON'], ['ba', '__proto__'], ['sa', 'constructor']]) assert.equal((await s.add(who, `${id}/2026-12.jsonl`)).size, SIZE, id);
  const names = (await s.ask('ja', 'GET /segments')).items.map((x) => x.name.split('/')[0]);
  assert.deepEqual(names.sort(), ['ABC', 'CON', '__proto__', 'aBc', 'abc', 'con', 'constructor'].sort());
  for (const name of ['../people/2026-12.jsonl', 'a/b/2026-12.jsonl', 'abc/2026-13.jsonl', 'abc/2026-12.jsonl/', 'a b/2026-12.jsonl', '', 'abc/../../info.json']) assert.equal((await s.add('ja', name)).status, 400, name);
});

test('관리자: 처음 정한 사람만 팀 설정을 바꾸고, 남의 파일도 정리하되 자기 것으로 만들지 않는다', async (t) => {
  const s = await server(t, PROXY);
  const save = (login, managers, more = {}) => s.ask(login, 'POST /info', { text: JSON.stringify({ schema: 1, managers, ...more }) });
  // 둘이 동시에 처음 정해도 한 사람만 된다
  const both = await Promise.all([save('boss', ['u0b2']), save('na', ['uffff'])]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 403]);
  const [boss, other] = both[0].status === 200 ? ['boss', 'na'] : ['na', 'boss'];
  const mine = JSON.parse((await s.ask('ja', 'GET /info')).text).managers[0];
  assert.equal((await s.add(other, `${mine}/2026-12.jsonl`)).status, 403); // 기록을 남기기 전에도 관리자 번호는 잡혀 있다
  assert.equal((await s.add(boss, `${mine}/2026-12.jsonl`)).status, 200);
  await s.add('ja', A);
  const [file] = (await s.ask(boss, 'GET /segments')).items.filter((x) => x.name === A);
  assert.equal((await s.ask(boss, 'POST /segment/replace', { name: A, tag: file.tag, text: '{}\n' })).size, 3);
  assert.equal((await s.add(boss, 'gone1/2026-12.jsonl')).status, 200);
  assert.equal((await s.add('gone', 'gone1/2026-12.jsonl', SIZE)).status, 200); // 되살린 파일의 주인은 여전히 비어 있다
  // 아직 짝이 없는 번호를 관리자로 적으면, 다른 사람이 그 번호를 차지해 관리자가 될 수 없다
  assert.equal((await save(boss, [mine, 'newboss'], { former: ['oldboss'] })).status, 200);
  assert.equal((await s.add('ra', 'newboss/2026-12.jsonl')).status, 403);
  assert.equal((await s.add('ra', 'oldboss/2026-12.jsonl')).status, 403);
  // 관리자가 자기 기록을 다 비워도 쫓겨나지 않는다
  const own = (await s.ask(boss, 'GET /segments')).items.find((x) => x.name.startsWith(mine));
  assert.equal((await s.ask(boss, 'POST /segment/replace', { name: own.name, tag: own.tag, text: '' })).size, 0);
  assert.equal((await s.add(boss, own.name)).status, 200);
});

test('서버 설정에 적힌 관리자는 되살리기를 해도 남의 번호를 갖지 않고, 다른 사람은 처음에도 관리자가 될 수 없다', async (t) => {
  const s = await server(t, { ...PROXY, managers: ['TEST\\boss'] });
  assert.equal((await s.ask('na', 'POST /info', { text: '{"managers":["u0c3"]}' })).status, 403);
  assert.equal((await s.add('test\\boss', A)).status, 200);
  assert.deepEqual(s.people.count(), { paired: 0, sealed: 0 });
  assert.equal((await s.add('ja', A, SIZE)).status, 200);
  assert.equal((await s.add('na', A, SIZE * 2)).status, 403);
  assert.equal((await s.ask('test\\boss', 'POST /info', { text: '{"managers":["u0c3"]}' })).status, 200);
});

test('팀 설정이 깨져도 아무나 관리자가 되지 않는다', async (t) => {
  const s = await server(t, { ...PROXY, managers: ['root'] });
  await s.add('ja', A);
  for (const broken of ['{', 'null', '[]', '{"managers":"u0a1"}']) {
    fs.writeFileSync(path.join(s.data, 'info.json'), broken);
    assert.equal((await s.ask('ja', 'POST /info', { text: '{"managers":["u0a1"]}' })).status, 503, broken);
    assert.equal((await s.add('na', B)).status, 503, broken);
  }
  assert.equal((await s.add('ja', A, SIZE)).status, 200); // 이미 짝지은 사람은 계속 쓴다
  for (const text of ['{', 'null', '[]', '{"managers":"u0a1"}']) assert.equal((await s.ask('root', 'POST /info', { text })).status, 400, text);
  assert.equal((await s.ask('root', 'POST /info', { text: '{"managers":["u0a1"]}' })).status, 200);
  assert.equal((await s.ask('ja', 'POST /info', { text: '{"managers":[]}' })).status, 400);
  assert.equal((await s.add('na', B)).status, 200);
});

test('짝은 실제로 적었을 때만 생기고, 기록을 모두 비워도 남이 차지하지 못한다', async (t) => {
  const s = await server(t, PROXY);
  assert.equal((await s.add('na', A, 5)).status, 409); // 적지 못했으니 짝도 없다
  assert.deepEqual(s.people.count(), { paired: 0, sealed: 0 });
  assert.equal((await s.add('ja', A)).status, 200);
  const [file] = (await s.ask('ja', 'GET /segments')).items;
  assert.equal((await s.ask('ja', 'POST /segment/replace', { name: A, tag: file.tag, text: '' })).size, 0);
  assert.equal((await s.add('na', A)).status, 403);
  assert.equal((await s.add('ma', '__proto__/2026-12.jsonl')).status, 200);
  assert.equal((await s.add('na', '__proto__/2026-12.jsonl', SIZE)).status, 403);
  await s.close();
  const again = await server(t, PROXY, s.dir);
  assert.equal((await again.add('na', '__proto__/2026-12.jsonl', SIZE)).status, 403);
  if (FLASK) return; // 아래는 Node판의 안을 들여다보는 시험이다
  // 디스크 오류로 반쯤 적혔으면 짝을 남겨 그 사람이 고칠 수 있게 한다
  const real = again.store.append;
  again.store.append = async (name, at) => { await real(name, at, '{"반'); throw Object.assign(new Error('full'), { code: 'ENOSPC' }); };
  const say = console.error;
  console.error = () => {};
  try { assert.equal((await again.add('ja', 'u0a2/2026-12.jsonl')).status, 500); } finally { console.error = say; again.store.append = real; }
  assert.equal((await again.add('ja', 'u0a2/2026-12.jsonl', Buffer.byteLength('{"반'), '\n')).status, 200);
});

test('한 달치 파일은 통째로 바꿀 수 있는 크기까지만 쌓이고, 팀 설정을 못 바꾸는 사람이 시험해도 흔적이 남지 않는다', async (t) => {
  const s = await server(t, { ...PROXY, managers: ['root'] });
  const part = `${'"'.repeat(999999)}\n`; // JSON으로 싸면 두 배가 되는 글
  for (let n = 0; n < 8; n += 1) assert.equal((await s.add('ja', A, n * 1000000, part)).size, (n + 1) * 1000000);
  assert.equal((await s.add('ja', A, 8000000, part)).status, 413);
  const c = client(s.url, { 'x-remote-user': 'ja' });
  const [file] = await c.list();
  const next = Buffer.from(part.repeat(8).replace(/^"/, '-'));
  assert.equal((await c.replace(A, next, file.tag)).ok, true);
  assert.equal((await c.read(A)).equals(next), true);
  const r = await checkStorage(() => client(s.url, { 'x-remote-user': 'na' }));
  assert.equal(r.ok, false);
  assert.deepEqual((await c.list()).filter((f) => f.size).map((f) => f.name), [A]);
});

test('나눠 읽는 사이에 파일이 바뀌면 처음부터 다시 읽는다', async (t) => {
  const s = await server(t, PROXY);
  const big = (c) => `${c.repeat(600000)}\n`;
  await s.add('ja', A, 0, big('a') + big('b'));
  const inner = client(s.url, { 'x-remote-user': 'ja' });
  const entry = { ...ledgerConnection(`${s.url}/api/v1`), purpose: 'ledger', headers: { 'x-remote-user': 'ja' } };
  let reads = 0;
  const c = createApiStorage({ call: async (name, args) => {
    const r = (await callApi({ fetch, entry, tool: entry.tools.find((x) => x.name === name), args })).value;
    if (name === 'read' && (reads += 1) === 1) await inner.replace(A, Buffer.from(big('c') + big('d')), (await inner.list())[0].tag);
    return r;
  } });
  assert.equal((await c.read(A)).toString(), big('c') + big('d'));
  assert.ok(reads > 2);
});

test('같은 파일에 한꺼번에 붙여도 하나만 되고, 줄이 섞이지 않는다', async (t) => {
  const s = await server(t, PROXY);
  const first = await Promise.all(Array.from({ length: 12 }, () => s.add('ja', A)));
  assert.deepEqual([first.filter((r) => r.status === 200).length, first.filter((r) => r.status === 409).length], [1, 11]);
  assert.equal(first.find((r) => r.status === 409).size, SIZE);
  // 새 번호를 두 사람이 동시에 써도 주인은 하나다
  const race = await Promise.all([s.add('ja', 'fresh/2026-12.jsonl'), s.add('na', 'fresh/2026-12.jsonl'), s.add('da', 'fresh/2026-11.jsonl')]);
  assert.equal(race.filter((r) => r.status === 200).length, 1);
  assert.equal((await s.ask('ja', `GET /segment?name=${encodeURIComponent(A)}&limit=100000`)).text, LINE);
});

test('읽기는 글자 가운데서 자르지 않고, 목록은 쪽을 나눠도 빠짐없이 준다', async (t) => {
  const s = await server(t, PROXY);
  await s.add('ja', A, 0, '가나다😀라\n');
  const bytes = Buffer.from('가나다😀라\n');
  for (const limit of [1, 4, 5, 7, 11]) {
    let [at, text] = [0, ''];
    for (let n = 0; at < bytes.length; n += 1) { assert.ok(n < 30); const r = await s.ask('ja', `GET /segment?name=${encodeURIComponent(A)}&from=${at}&limit=${limit}`); assert.equal(r.size, bytes.length); text += r.text; at += Buffer.byteLength(r.text); }
    assert.equal(text, bytes.toString(), String(limit));
  }
  assert.equal((await s.ask('ja', `GET /segment?name=${encodeURIComponent(A)}&from=999`)).text, '');
  assert.equal((await s.ask('ja', `GET /segment?name=${encodeURIComponent(B)}`)).status, 404);
  for (const bad of ['from=-1', 'from=1.5', 'from=x', 'limit=x']) assert.equal((await s.ask('ja', `GET /segment?name=${encodeURIComponent(A)}&${bad}`)).status, 400, bad);
  const store = createStore({ dir: path.join(s.dir, 'many'), perPage: 3 });
  await store.open();
  for (let n = 1; n <= 8; n += 1) await store.append(`p${n}/2026-0${n}.jsonl`, 0, LINE);
  const got = [];
  for await (const f of store.all()) { got.push(f.name); if (got.length === 2) await store.append('p0/2026-01.jsonl', 0, LINE); } // 읽는 사이에 파일이 늘어도
  assert.deepEqual(got, Array.from({ length: 8 }, (_, n) => `p${n + 1}/2026-0${n + 1}.jsonl`));
  assert.deepEqual((await store.list({ from: '2026-07' })).items.map((x) => x.name), ['p7/2026-07.jsonl', 'p8/2026-08.jsonl']);
});

test('로그인: 정해진 곳을 거치지 않았거나 키가 틀리면 아무것도 보여 주지 않는다', async (t) => {
  const s = await server(t, PROXY);
  for (const login of ['', ' ', 'na, ja']) assert.equal((await s.ask(login, 'GET /segments')).status, 401, login);
  assert.equal((await s.ask('', 'HEAD /')).status, 401);
  assert.equal((await s.ask('ja', 'HEAD /')).status, 200);
  assert.equal((await (await fetch(`${s.url}/health`)).json()).ok, true);
  const far = await server(t, { auth: { type: 'proxy', header: 'X-Login', from: ['192.0.2.1'] } });
  assert.equal((await far.ask('', 'GET /segments', null, { 'x-login': 'ja' })).status, 403);
  const k = await server(t);
  assert.equal((await k.ask('ja', 'GET /segments')).status, 401); // 키 방식에서는 헤더의 이름을 믿지 않는다
  const { id, token } = k.tokens.add('1번'); // 켜진 채로 만들고 없앤다
  const bearer = { authorization: `Bearer ${token}` };
  assert.equal((await k.ask('', 'GET /segments', null, bearer)).status, 200);
  assert.doesNotMatch(fs.readFileSync(path.join(k.data, 'tokens.json'), 'utf8'), new RegExp(token));
  assert.equal(k.tokens.drop(id), true);
  assert.equal((await k.ask('', 'GET /segments', null, bearer)).status, 401);
});

test('이상한 요청: 다른 웹 페이지가 보낸 것, 너무 큰 것, 깨진 것, 없는 길', async (t) => {
  const s = await server(t, PROXY);
  const raw = (body, headers) => fetch(`${s.url}/api/v1/segment/append`, { method: 'POST', headers: { 'x-remote-user': 'ja', ...headers }, body }).then((r) => r.status);
  const json = { 'content-type': 'application/json' };
  assert.equal(await raw(JSON.stringify({ name: A, at: 0, text: LINE }), { 'content-type': 'text/plain' }), 415);
  assert.equal(await raw('{', json), 400);
  assert.equal(await raw('[]', json), 400);
  assert.equal(await raw(Buffer.from([0x7b, 0xff, 0x7d]), json), 400);
  assert.equal(await raw(JSON.stringify({ name: A, at: 0, text: 'a'.repeat(2 * 1024 * 1024) }), json), 413);
  for (const at of ['0', null, [], -1]) assert.equal((await s.add('ja', A, at)).status, 400, String(at));
  assert.equal((await s.add('ja', A, 0, 3)).status, 400);
  // 길이를 알리지 않고 흘려보내는 큰 요청
  const status = await new Promise((resolve, reject) => {
    const req = http.request(`${s.url}/api/v1/info`, { method: 'POST', headers: { 'x-remote-user': 'ja', ...json } }, (res) => { res.resume(); resolve(res.statusCode); });
    req.on('error', reject);
    for (let n = 0; n < 3; n += 1) req.write('a'.repeat(1024 * 1024));
    req.end();
  });
  assert.equal(status, 413);
  for (const route of ['GET /people.json', 'DELETE /segment', 'GET /segment/append', 'POST /segments', 'GET /constructor']) assert.equal((await s.ask('ja', route)).status, 404, route);
  assert.equal((await fetch(`${s.url}/`, { headers: { 'x-remote-user': 'ja' } })).status, 404);
  assert.deepEqual((await s.ask('ja', 'GET /segments')).items, []);
});

test('접속 기록에는 누가 무엇을 했는지만 섞은 번호로 남고, 글과 로그인 이름은 없다. 오래된 것은 지운다', async (t) => {
  const dir = tempDir(t);
  fs.mkdirSync(path.join(dir, 'data', 'access'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'data', 'access', '2020-01.log'), 'x');
  const s = await server(t, PROXY, dir);
  await s.add('TEST\\ja', A);
  await s.add('na', A, SIZE);
  await s.ask('ja', 'GET /segments');
  await s.ask('ja', 'GET /%EB%B9%84%EB%B0%80?token=zqxw');
  const logs = path.join(s.data, 'access');
  let text = '';
  for (let n = 0; n < 50 && text.split('\n').length < 4; n += 1) { await new Promise((r) => { setTimeout(r, 20); }); text = fs.readdirSync(logs).map((f) => fs.readFileSync(path.join(logs, f), 'utf8')).join(''); }
  const rows = text.trim().split('\n').map((l) => l.split('\t'));
  assert.deepEqual(rows.map((r) => r.slice(2).join(' ')), [`POST /segment/append 200 ${A}`, `POST /segment/append 403 ${A}`, 'GET (없는 길) 404']);
  assert.equal(rows[0][1], s.people.mark('test\\JA').slice(0, 12));
  assert.doesNotMatch(text, /샘플|TEST|zqxw/);
  assert.equal(fs.existsSync(path.join(logs, '2020-01.log')), false);
});

test('껐다 켜도 그대로이고, 쓰다 만 파일은 치우며, 같은 폴더를 두 서버가 쓰지 못한다', async (t) => {
  const s = await server(t, PROXY);
  await s.add('ja', A);
  if (!FLASK) await assert.rejects(server(t, PROXY, s.dir), /이 폴더를 쓰는 서버가 켜져 있어요/); // Flask판은 워커 여럿이 함께 쓴다
  await s.close();
  const temp = path.join(s.data, 'log', 'u0a1', '.00000000-0000-4000-8000-000000000000.tmp');
  fs.writeFileSync(temp, 'x');
  fs.utimesSync(temp, new Date(Date.now() - 2 * 86400000), new Date(Date.now() - 2 * 86400000));
  const again = await server(t, PROXY, s.dir);
  assert.deepEqual(fs.readdirSync(path.join(s.data, 'log', 'u0a1')), ['2026-12.jsonl']);
  assert.equal((await again.add('na', A, SIZE)).status, 403);
  assert.equal((await again.add('ja', A, SIZE)).size, SIZE * 2);
  await again.close();
  fs.writeFileSync(path.join(s.data, 'people.json'), '{');
  await assert.rejects(server(t, PROXY, s.dir), /people\.json이 깨져/); // 짝을 모두 잃은 채로 켜지지 않는다
});
