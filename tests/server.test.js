'use strict';
// 과제 저장 서버: 저장소의 약속, 사람별 권한, 로그인, 옮겨 담기, 위험한 설정 막기.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { start, main, importFrom } = require('../server');
const { check } = require('../server/config');
const { createStore } = require('../server/store');
const { ledgerConnection } = require('../scripts/fake-storage');
const { createApiStorage } = require('../app/main/ledger/storage/api');
const { createFolderStorage } = require('../app/main/ledger/storage/folder');
const { checkStorage, checkReading } = require('../app/main/ledger/storage/contract');
const { callApi } = require('../app/main/integrations/httpApi');

const A = 'u0a1/2026-12.jsonl';
const B = 'u0b2/2026-12.jsonl';
const LINE = '{"글":"샘플 출하 😀"}\n';
const SIZE = Buffer.byteLength(LINE);

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cemong-server-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  return dir;
}
async function server(t, raw = {}, dir = tempDir(t)) {
  const config = check({ port: 0, dataDir: path.join(dir, 'data'), ...raw });
  const s = await start(config, { say: () => {} });
  let open = true;
  const close = async () => { if (open) { open = false; await s.close(); } };
  t.after(close);
  const url = `http://127.0.0.1:${s.port}`;
  // 요청 하나. 로그인 이름은 프록시가 넣는 헤더로 흉내 낸다
  const ask = async (login, route, body, headers = {}) => {
    const [method, where] = route.split(' ');
    const r = await fetch(`${url}/api/v1${where}`, { method, headers: { ...(login ? { 'x-remote-user': login } : {}), ...(body ? { 'content-type': 'application/json' } : {}), ...headers }, body: body && JSON.stringify(body) });
    return { status: r.status, headers: r.headers, ...(method === 'HEAD' ? {} : await r.json()) };
  };
  const add = (login, name, at = 0, text = LINE) => ask(login, 'POST /segment/append', { name, at, text });
  return { ...s, url, dir, data: config.dataDir, ask, add, close };
}
const PROXY = { auth: { type: 'proxy' } };
// 앱이 쓰는 바로 그 연결 층으로 저장소를 연다
function client(url, headers) {
  const entry = { ...ledgerConnection(`${url}/api/v1`), headers };
  return createApiStorage({ call: async (name, args) => (await callApi({ fetch, entry, tool: entry.tools.find((x) => x.name === name), args })).value });
}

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
  await s.ask('ja', 'GET /%EB%B9%84%EB%B0%80?token=abc');
  const logs = path.join(s.data, 'access');
  let text = '';
  for (let n = 0; n < 50 && text.split('\n').length < 4; n += 1) { await new Promise((r) => { setTimeout(r, 20); }); text = fs.readdirSync(logs).map((f) => fs.readFileSync(path.join(logs, f), 'utf8')).join(''); }
  const rows = text.trim().split('\n').map((l) => l.split('\t'));
  assert.deepEqual(rows.map((r) => r.slice(2).join(' ')), [`POST /segment/append 200 ${A}`, `POST /segment/append 403 ${A}`, 'GET (없는 길) 404']);
  assert.equal(rows[0][1], s.people.mark('test\\JA').slice(0, 12));
  assert.doesNotMatch(text, /샘플|TEST|abc/);
  assert.equal(fs.existsSync(path.join(logs, '2020-01.log')), false);
});

test('껐다 켜도 그대로이고, 쓰다 만 파일은 치우며, 같은 폴더를 두 서버가 쓰지 못한다', async (t) => {
  const s = await server(t, PROXY);
  await s.add('ja', A);
  await assert.rejects(server(t, PROXY, s.dir), /이 폴더를 쓰는 서버가 켜져 있어요/);
  await s.close();
  fs.writeFileSync(path.join(s.data, 'log', 'u0a1', '.00000000-0000-4000-8000-000000000000.tmp'), 'x');
  const again = await server(t, PROXY, s.dir);
  assert.deepEqual(fs.readdirSync(path.join(s.data, 'log', 'u0a1')), ['2026-12.jsonl']);
  assert.equal((await again.add('na', A, SIZE)).status, 403);
  assert.equal((await again.add('ja', A, SIZE)).size, SIZE * 2);
  await again.close();
  fs.writeFileSync(path.join(s.data, 'people.json'), '{');
  await assert.rejects(server(t, PROXY, s.dir), /people\.json이 깨져/); // 짝을 모두 잃은 채로 켜지지 않는다
});

test('공유 폴더와 사본을 옮겨 담고, 주인이 끝내 없는 번호는 잠근다', async (t) => {
  const dir = tempDir(t);
  const team = path.join(dir, 'team');
  fs.mkdirSync(team);
  const folder = createFolderStorage({ dir: team });
  await folder.append(A, Buffer.from(LINE), 0);
  await folder.append(B, Buffer.from(LINE + LINE), 0);
  await folder.writeInfo('{"schema":1,"name":"우리 팀","managers":["u0b2"]}');
  const file = path.join(dir, 'config.json');
  fs.writeFileSync(file, JSON.stringify({ port: 0, dataDir: 'data', auth: { type: 'proxy' } }));
  const said = [];
  const run = (...args) => main([...args, `--config=${file}`], { say: (x) => said.push(x) });
  assert.equal(await run('import', team), 0);
  assert.match(said.at(-1), /파일 2개와 팀 설정을/);
  await assert.rejects(run('import', team), /이미 기록이 있어요/);
  assert.equal(await run('status'), 0);
  assert.match(said.at(-1), /파일 2개/);
  const s = await server(t, PROXY, dir);
  await assert.rejects(run('pair', 'u0b2', 'boss'), /먼저 꺼 주세요/);
  assert.equal((await s.add('boss', B, SIZE * 2)).status, 403); // 옮긴 직후 관리자 번호는 서버 담당이 짝지어 준다
  assert.equal(JSON.parse((await s.ask('ja', 'GET /info')).text).name, '우리 팀');
  await s.close();
  assert.equal(await run('pair', 'u0b2', 'boss'), 0);
  assert.equal(await run('seal'), 0);
  assert.match(said.at(-1), /1개를 잠갔어요/);
  assert.equal(await run('who', 'boss'), 0);
  assert.match(said.at(-1), /짝지은 사람 번호: u0b2/);
  const s2 = await server(t, PROXY, dir);
  assert.equal((await s2.add('na', A, SIZE)).status, 403);
  assert.equal((await s2.add('boss', B, SIZE * 2)).status, 200);
  assert.equal((await s2.add('boss', A, SIZE)).status, 200);
});

test('상한 사본은 하나도 옮기지 않는다', async (t) => {
  const { createLedgerAdmin } = require('../app/main/ledger/admin');
  const dir = tempDir(t);
  fs.mkdirSync(path.join(dir, 'team'));
  const folder = createFolderStorage({ dir: path.join(dir, 'team') });
  await folder.append(A, Buffer.from(LINE), 0);
  await folder.append(B, Buffer.from(LINE), 0);
  await folder.writeInfo('{"schema":1,"name":"우리 팀"}');
  const made = await createLedgerAdmin({ storage: folder, getConfig: () => ({ user: { id: 'u0a1' } }) }).run('backup', { dir: path.join(dir, 'copy') });
  assert.equal(made.ok, true, made.lines.join('\n'));
  const copy = path.join(dir, 'copy', fs.readdirSync(path.join(dir, 'copy'))[0]);
  const empty = async (name) => { const store = createStore({ dir: path.join(dir, name) }); await store.open(); return store; };
  assert.deepEqual(await importFrom(await empty('one'), copy), { files: 2, info: true });
  const file = path.join(copy, 'log', ...B.split('/'));
  fs.writeFileSync(file, LINE.replace('샘플', '바뀜'));
  const two = await empty('two');
  await assert.rejects(importFrom(two, copy), /상한 파일이 있어 아무것도/);
  fs.rmSync(file);
  await assert.rejects(importFrom(two, copy), /빠진 파일이 있어 아무것도/);
  assert.deepEqual((await two.list({})).items, []);
  await assert.rejects(importFrom(two, path.join(dir, 'data-none')), /찾지 못했어요/);
});

test('위험하거나 잘못 적은 설정이면 켜지 않고, 무엇을 고칠지 모두 알려 준다', () => {
  const why = (raw) => { try { check(raw); return ''; } catch (e) { return e.message; } };
  assert.equal(why({}), '');
  assert.match(why({ host: '0.0.0.0' }), /암호화하지 않고/);
  assert.equal(why({ host: '0.0.0.0', plainHttp: true }), '');
  assert.match(why({ host: '0.0.0.0', plainHttp: true, auth: { type: 'none' } }), /로그인 없이/);
  assert.match(why({ host: '0.0.0.0', plainHttp: true, auth: { type: 'proxy' } }), /auth\.from에 프록시의 IP/);
  assert.match(why({ auth: { type: 'proxy', form: ['x'] }, prot: 1 }), /prot, auth\.form/);
  assert.match(why({ port: '1', basePath: '/a/../b', managers: 'x', tls: { pfx: 1 } }), /port[\s\S]*basePath[\s\S]*managers[\s\S]*tls/);
  assert.match(why([]), /모양이어야/);
  assert.deepEqual(check({ managers: ['ab12'] }).managers, ['token:ab12']);
  assert.deepEqual(check(JSON.parse(fs.readFileSync(path.join(__dirname, '../server/config.example.json'), 'utf8'))).auth, { type: 'token' });
});

test('명령줄: 설정이 없으면 만들어 주고, 키는 한 번만 보여 준다', async (t) => {
  const file = path.join(tempDir(t), 'config.json');
  const said = [];
  const run = (...args) => main([...args, `--config=${file}`], { say: (x) => said.push(x) });
  assert.equal(await run('start'), 1);
  assert.match(said.at(-1), /설정 파일을 만들었어요/);
  assert.equal(await run('token', 'add', '1번', '2번'), 0);
  assert.equal(said.filter((x) => /cml_/.test(x)).length, 2);
  assert.equal(await run('token', 'list'), 0);
  assert.match(said.at(-1), /1번\n.*2번/);
  assert.doesNotMatch(said.at(-1), /cml_/);
  assert.equal(await run('token', 'drop', 'zz'), 1);
  assert.equal(await run('지우기'), 1);
  assert.equal(await run(), 0);
  fs.writeFileSync(file, '{ "host": "127.0.0.1", }');
  await assert.rejects(run('status'), /쉼표와 따옴표/);
});
