'use strict';
// 연결의 안전선: 끊긴 드라이브에서 멈추지 않기, 큰 결과 줄이기, 로그인 세션 나누기, 연결 시험의 뒷정리.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { DatabaseSync } = require('node:sqlite');
const { normalizeDb, createDbClient } = require('../app/main/integrations/db');
const { openable } = require('../app/main/integrations/dbWorker');
const { createRows } = require('../app/main/integrations/dbShape');
const { createWindowsSessions } = require('../app/main/integrations/windowsSessions');
const { createRawReader } = require('../app/main/integrations/rawRead');
const { killTree, allGone } = require('../app/main/integrations/transport');
const { tooShort } = require('../app/main/integrations/format');
const { readArgs } = require('../work/lib/try');

const check = (ok, field, reason) => { if (!ok) throw new Error(`${field} — ${reason}`); };
const folder = (t) => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cemong-safe-')); t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 30, retryDelay: 200 })); return dir; };

test('SQLite 파일은 열기 직전에 작업자가 확인한다: 없는 파일, 폴더, 네트워크, CE몽 자신의 폴더', async (t) => {
  const dir = folder(t);
  fs.mkdirSync(path.join(dir, 'folder.db')); fs.mkdirSync(path.join(dir, 'own'));
  for (const name of ['a.db', 'own/b.db']) new DatabaseSync(path.join(dir, name)).close();
  const probe = (file) => createDbClient({ entry: normalizeDb({ id: 'x', type: 'sqlite', file }, check), timeoutMs: 8000 }).probe();
  await assert.rejects(probe(path.join(dir, 'none.db')), /파일을 찾지 못했어/);
  await assert.rejects(probe('Q:\\끊긴 드라이브\\a.db'), /파일을 찾지 못했어/);
  await assert.rejects(probe(path.join(dir, 'folder.db')), /폴더가 아니라/);
  assert.equal((await probe(path.join(dir, 'a.db'))).message, '연결됐어.');
  assert.equal(openable('Z:\\share\\a.db', { realpath: () => '\\\\nas.example.internal\\share\\a.db', own: '' }).code, 'network');
  assert.equal(openable(path.join(dir, 'own/b.db'), { own: path.join(dir, 'own') }).code, 'own');
  assert.ok(openable(path.join(dir, 'a.db'), { own: path.join(dir, 'own') }).real);
});

test('조회 결과는 첫 줄부터 정해진 크기 안에서만 넘어오고, 다 담지 못했으면 알린다', async (t) => {
  const wide = createRows({ limit: 5 });
  wide.add(Object.fromEntries(Array.from({ length: 100 }, (_, i) => [`c${i}`, 'x'.repeat(3000)])));
  assert.equal(wide.add({ a: 1 }), false);
  const { rows, more } = wide.result();
  assert.ok(JSON.stringify(rows).length < 103000);
  assert.equal(rows.length, 1); assert.equal(more, true);
  assert.match(rows[0].c0, /…\(줄임\)$/);

  const file = path.join(folder(t), 'big.db');
  const db = new DatabaseSync(file);
  db.exec("CREATE TABLE m(id INTEGER, body TEXT, file BLOB); INSERT INTO m VALUES(1, '" + '가'.repeat(5000) + "', zeroblob(5000000)), (2, '둘', NULL)");
  db.close();
  const q = (name, limit) => ({ name, description: '시험', sql: 'SELECT id, body, file FROM m ORDER BY id', limit });
  const client = createDbClient({ entry: normalizeDb({ id: 'm', type: 'sqlite', file, queries: [q('one', 1), q('two', 2)] }, check), timeoutMs: 15000 });
  const read = async (name, raw) => { let cut = false; const r = await client.query(name, {}, { raw, onMore: () => { cut = true; } }); return [r.length, r[0].body.length, r[0].file, cut]; };
  assert.deepEqual(await read('one', false), [1, 2000, '[파일]', true]);
  assert.deepEqual(await read('two', true), [2, 5000, '[파일]', false], '자동 수집은 메일 본문을 자르지 않는다');
});

test('Windows 로그인 세션은 주소마다 따로이고, 켜진 서버에만 로그인을 보낸다', async () => {
  const made = new Map();
  const session = { fromPartition: (name) => {
    assert.doesNotMatch(name, /^persist:/, '디스크에 남기지 않는다');
    const s = { name, ntlm: null, cleared: 0, fetch: async () => name, allowNTLMCredentialsForDomains: (v) => { s.ntlm = v; }, clearAuthCache: async () => {}, clearStorageData: async () => { s.cleared += 1; }, setPermissionRequestHandler() {}, webRequest: { onBeforeRequest: (fn) => { s.gate = fn; } } };
    made.set(name, s); return s;
  } };
  const w = createWindowsSessions({ session, allowed: (url) => !url.includes('blocked') });
  w.setHosts(['app.example.internal']);
  const [a, b, c] = [await w.fetch('https://app.example.internal/x'), await w.fetch('https://app.example.internal:8443/x'), await w.fetch('https://other.example.internal/x')];
  assert.equal(new Set([a, b, c]).size, 3);
  assert.equal(await w.fetch('https://app.example.internal/y'), a);
  assert.equal(made.get(a).ntlm, 'app.example.internal'); assert.equal(made.get(c).ntlm, 'nobody.invalid', '빈 글이면 Windows가 사내 주소에 로그인을 보낸다');
  const cancelled = (name, url) => { let out; made.get(name).gate({ url }, (r) => { out = r.cancel; }); return out; };
  assert.deepEqual(['https://app.example.internal/z', 'https://app.example.internal:8443/z', 'https://app.example.internal/blocked'].map((u) => cancelled(a, u)), [false, true, true]);
  w.setHosts([]);
  assert.equal(made.get(a).ntlm, 'nobody.invalid'); assert.equal(made.get(a).cleared, 1);
});

test('막 켠 앱에서도 MCP 도구를 찾아 읽고, 못 읽으면 무엇을 해야 하는지 알려 준다', async () => {
  const mcp = { entry: { id: 'wiki-1', kind: 'mcp', label: '위키' }, list: [], error: '' };
  const api = { entry: { id: 'mail', kind: 'api', label: '메일' }, list: [{ name: 'list', risk: 'read' }], error: '' };
  const states = new Map([['wiki-1', mcp], ['mail', api]]);
  let on = true;
  const tools = () => (on && mcp.list.length ? [{ name: 'mcp_wiki_1_search', risk: 'read', run: async (args, ctx) => { ctx.onMore(); return `{"q":"${args.q}"}`; } }] : []);
  const read = createRawReader({ states: () => states, tools, enabled: () => on, ready: () => on, refresh: async () => { mcp.list = [{ name: 'search', risk: 'read' }]; } });
  assert.deepEqual(await read('mcp_wiki_1_search', { q: '일정' }), { ok: true, value: { q: '일정' }, more: true });
  assert.match((await read('mcp_wiki_1_find', {})).error, /있는 도구: search/);
  assert.match((await read('api_none_list', {})).error, /맞는 연결이 없어/);
  on = false;
  assert.match((await read('api_mail_list', {})).error, /먼저 켜 줘/);
  mcp.error = '설정에서 이 연결의 키를 넣어줘.';
  assert.equal((await read('mcp_wiki_1_search', {})).error, mcp.error);
});

test('짧은 비밀값은 받지 않되 사용자 이름은 괜찮고, 시험 값은 파일로도 받는다', (t) => {
  assert.equal(tooShort({ name: 'PWD', kind: 'db' }, 'abc'), true);
  assert.equal(tooShort({ name: 'UID', kind: 'db' }, 'sa'), false);
  assert.equal(tooShort({ name: 'Authorization', kind: 'basic' }, 'ab:longpassword'), false);
  assert.equal(tooShort({ name: 'Authorization', kind: 'basic' }, 'someone:ab'), true);
  const dir = folder(t);
  fs.writeFileSync(path.join(dir, 'v.json'), '\uFEFF{"customer":"고객A"}');
  assert.deepEqual(readArgs('@v.json', dir), { customer: '고객A' });
  assert.deepEqual(readArgs('limit=1&open=true&no=007x', dir), { limit: 1, open: true, no: '007x' });
  // 명령창은 &를 다른 명령으로 읽으므로 빈칸으로 나눈 여러 값을 받는다. 앞이 0이거나 아주 긴 번호는 글자 그대로 둔다.
  assert.deepEqual(readArgs(['at=2026-01-05T09:00:00Z', 'word=a&b=c d', 'no=007', 'big=133801234567890123'], dir), { at: '2026-01-05T09:00:00Z', word: 'a&b=c d', no: '007', big: '133801234567890123' });
  assert.throws(() => readArgs(['limit'], dir));
});

test('끝내라고 한 프로그램이 사라질 때까지 기다릴 수 있다', { timeout: 20000 }, async () => {
  const child = require('node:child_process').spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore', windowsHide: true });
  await new Promise((r) => child.once('spawn', r));
  const closed = new Promise((r) => child.once('exit', r));
  killTree(child);
  await allGone(); await closed;
  assert.ok(child.exitCode !== null || child.signalCode !== null);
});
