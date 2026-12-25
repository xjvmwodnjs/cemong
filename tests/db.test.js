'use strict';
const test = require('node:test');
const { fileArgs } = require('../app/main/powershell');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { EventEmitter, PassThrough } = require('node:stream');
const { DatabaseSync } = require('node:sqlite');
const { normalizeDb, createDbClient } = require('../app/main/integrations/db');
const { loadConnections } = require('../app/main/integrations/schema');
const { createIntegrations } = require('../app/main/integrations');
const { createConfig } = require('../app/main/config');
const { validate } = require('../scripts/specs-validate');
const connectionsSchema = require('../specs/connections.schema.json');

const check = (ok, field, reason) => { if (!ok) throw new Error(field + ' — ' + reason); };
const remove = (dir) => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 30, retryDelay: 200 });

function temp(t, prefix = 'cemong-db-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => remove(dir));
  return dir;
}

function makeDb(file, rows) {
  const db = new DatabaseSync(file);
  db.exec('CREATE TABLE items(id INTEGER PRIMARY KEY, title TEXT, updated TEXT, payload BLOB)');
  const insert = db.prepare('INSERT INTO items(title, updated) VALUES(?, ?)');
  for (const row of rows) insert.run(row.title, row.updated);
  db.close();
}

const sqliteEntry = (file, queries) => ({ id: 'history', label: '내 PC 이력 DB', type: 'sqlite', file, queries: queries ?? [
  { name: 'recent', description: '최근 이력을 제목으로 찾는다', sql: "SELECT id, title, updated FROM items WHERE title LIKE '%' || :word || '%' ORDER BY updated", parameters: { type: 'object', properties: { word: { type: 'string' } }, required: ['word'] }, limit: 50 }
] });

const odbcEntry = () => ({ id: 'erp', label: '사내 업무 DB', type: 'odbc',
  connection: 'Driver={ODBC Driver 17 for SQL Server};Server=db.example.internal;Database=Work;Trusted_Connection=Yes',
  secretConnection: ['UID', 'PWD'], queries: [
    { name: 'orders', description: '주문 상태를 조회한다', sql: 'SELECT TOP 50 no, status FROM orders WHERE customer = :customer', parameters: { type: 'object', properties: { customer: { type: 'string' } }, required: ['customer'] } }
  ] });

// 가짜 프로세스가 실제 ODBC 호출 없이 표준 입력과 응답을 흉내 낸다.
function mockSpawn(reply, requests) {
  return (exe, args, options) => {
    assert.match(exe, /powershell\.exe$/iu);
    assert.deepEqual(args.slice(0, -1), fileArgs('x').slice(0, -1));
    assert.equal(options.shell, false);
    assert.equal(options.windowsHide, true);
    assert.ok(!args.join(' ').includes('SELECT'), 'SQL은 명령줄에 남으면 안 돼.');
    assert.ok(!args.join(' ').includes('fake-pw'), '비밀은 명령줄에 남으면 안 돼.');
    const child = new EventEmitter();
    child.stdin = new PassThrough();
    child.stdout = new PassThrough();
    child.kill = () => { child.emit('close', 1); return true; };
    child.stdin.setEncoding('utf8');
    child.stdin.once('data', (line) => {
      const request = JSON.parse(line);
      requests.push(request);
      const response = reply(request);
      queueMicrotask(() => {
        child.stdout.end(JSON.stringify(response) + '\n', 'utf8');
        child.emit('close', 0);
      });
    });
    return child;
  };
}

function writeFile(dir, value) {
  const file = path.join(dir, 'connections.json');
  fs.writeFileSync(file, JSON.stringify({ schema: 1, db: [value] }));
  return file;
}

test('db 항목은 환경 변수 경로, 실제 파일, 확장자, CE몽 폴더 규칙을 지킨다', (t) => {
  const dir = temp(t);
  const old = process.env.APPDATA;
  process.env.APPDATA = dir;
  t.after(() => { process.env.APPDATA = old; });
  const file = path.join(dir, 'tool', 'history.db');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  makeDb(file, [{ title: '한글 이력', updated: '2026-03-01' }]);
  const loaded = loadConnections([], writeFile(temp(t), sqliteEntry(file)));
  const e = loaded.entries.get('history');
  assert.deepEqual(loaded.errors, []);
  assert.equal(e.kind, 'db');
  assert.equal(e.type, 'sqlite');
  assert.equal(e.target, 'history.db');
  assert.equal(e.origin, '');
  assert.equal(e.requiresSecret, false);
  assert.equal(e.tools[0].risk, 'read');
  assert.equal(e.tools[0].name, 'recent');
  assert.equal(e.binding, normalizeDb(sqliteEntry(file), check).binding);
  assert.equal(e.queries[0].params.join(), 'word');

  const bad = [
    [sqliteEntry(path.join(dir, 'tool')), '.db, .sqlite, .sqlite3'],
    [sqliteEntry('history.db'), '절대 경로를'],
    [sqliteEntry('%TEMP%\\x.db'), '%APPDATA%'],
    [sqliteEntry(dir + '\\tool\\..\\tool\\history.db'), '상위 폴더로'],
    [sqliteEntry('%APPDATA%\\tool\\history%.db'), '% 기호를']
  ];
  for (const [raw, word] of bad) {
    const run = loadConnections([], writeFile(temp(t), raw));
    assert.equal(run.entries.size, 0, '거절되어야 함');
    assert.ok(run.errors[0].includes(word), run.errors[0]);
  }
  fs.writeFileSync(path.join(dir, 'note.txt'), 'x');
  fs.mkdirSync(path.join(dir, 'CEmong'), { recursive: true });
  makeDb(path.join(dir, 'CEmong', 'own.db'), [{ title: 'x', updated: 'x' }]);
  for (const [raw, word] of [
    [sqliteEntry(path.join(dir, 'note.txt')), '.db, .sqlite, .sqlite3'],
    [sqliteEntry(path.join(dir, 'CEmong', 'own.db')), 'CE몽 자신의 데이터']
  ]) {
    const run = loadConnections([], writeFile(temp(t), raw));
    assert.ok(run.errors[0].includes(word), run.errors[0]);
  }
});

test('db 조회문은 SELECT/WITH 한 문장이고 :이름과 parameters가 서로 맞는다', (t) => {
  const dir = temp(t);
  const file = path.join(dir, 'history.db');
  makeDb(file, [{ title: '한글', updated: '2026-01-01' }]);
  const query = (sql, parameters) => ({ name: 'recent', description: '조회', sql,
    parameters: parameters ?? { type: 'object', properties: { word: { type: 'string' } } } });
  for (const sql of [
    "SELECT id FROM items WHERE title LIKE '%' || :word || '%'",
    'WITH latest AS (SELECT id, title FROM items) SELECT * FROM latest WHERE title = :word',
    '-- 조회\nSELECT id FROM items WHERE id = :word; -- 뒤에 아무것도 없음\n',
    "SELECT 'insert 낱말이 문자열 안에만 있으면 괜찮아' AS note, id FROM items WHERE id = :word"
  ]) {
    const e = normalizeDb(sqliteEntry(file, [query(sql)]), check);
    assert.equal(e.queries[0].params.join(), 'word');
  }
  for (const [sql, word] of [
    ['UPDATE items SET title = :word', 'SELECT나 WITH로 시작해야'],
    ['INSERT INTO items(title) VALUES(:word)', 'SELECT나 WITH로 시작해야'],
    ['DELETE FROM items WHERE id = :word', 'SELECT나 WITH로 시작해야'],
    ['DROP TABLE items', 'SELECT나 WITH로 시작해야'],
    ['PRAGMA journal_mode = :word', 'SELECT나 WITH로 시작해야'],
    ['SELECT * INTO backup FROM items WHERE id = :word', '바꾸는 낱말'],
    ['SELECT id FROM items; SELECT id FROM items', '한 문장이어야'],
    ['SELECT id FROM items WHERE id = ?', ':이름 형식으로'],
    ['SELECT id FROM items WHERE title = :word LIMIT :word2', 'parameters에 넣어줘'],
    ['SELECT id FROM items', '조회문 :이름으로'],
    ['SELECT id FROM items WHERE id = :word\n-- 아래 줄은 코드야\nDELETE FROM items', '바꾸는 낱말']
  ]) {
    assert.throws(() => normalizeDb(sqliteEntry(file, [query(sql)]), check),
      (err) => err.message.includes(word), sql);
  }
  assert.throws(() => normalizeDb(sqliteEntry(file, [
    query('SELECT id FROM items WHERE id = :word'), query('SELECT id FROM items WHERE id = :word')
  ]), check), /같은 조회 이름/);
  assert.throws(() => normalizeDb(sqliteEntry(file, [{ ...query('SELECT id FROM items WHERE id = :word'), limit: 500 }]), check), /limit은 1에서 200/);
});

test('odbc 항목은 비밀 키를 문자열에 두지 않고 서버 이름을 요구한다', (t) => {
  const entry = normalizeDb(odbcEntry(), check);
  assert.equal(entry.type, 'odbc');
  assert.equal(entry.target, 'db.example.internal');
  assert.deepEqual(entry.secretSpecs.map((s) => s.name), ['UID', 'PWD']);
  assert.equal(entry.secretSpecs[0].kind, 'db');
  assert.equal(entry.queries[0].sqlQ, 'SELECT TOP 50 no, status FROM orders WHERE customer = ?');
  assert.equal(entry.binding, normalizeDb(odbcEntry(), check).binding);
  assert.deepEqual(validate(connectionsSchema, { db: [odbcEntry()] }), [], '규격 통과');
  // 앱 검사: 파일에 직접 둔 비밀 키, 서버 이름 누락, 겹치는 비밀 이름을 거절한다.
  for (const [raw, word] of [
    [{ ...odbcEntry(), connection: odbcEntry().connection + ';UID=Someone' }, 'secretConnection에 이름만'],
    [{ ...odbcEntry(), connection: 'Driver={X};PWD=x;Server=db.example.internal' }, 'secretConnection에 이름만'],
    [{ ...odbcEntry(), connection: 'Driver={X};Password=x;Server=db.example.internal' }, 'secretConnection에 이름만'],
    [{ ...odbcEntry(), connection: 'Driver={X};User Id=x;Server=db.example.internal' }, 'secretConnection에 이름만'],
    [{ ...odbcEntry(), connection: 'Driver={X};Database=Work' }, 'Server='],
    [{ ...odbcEntry(), connection: 'Driver={X}\n;Server=db.example.internal' }, '줄바꿈을'],
    [{ ...odbcEntry(), secretConnection: ['Server'] }, '비밀로 넣을 연결 키'],
    [{ ...odbcEntry(), secretConnection: ['UID', 'uid'] }, '같은 키가 이미'],
    [{ ...odbcEntry(), connection: 'Server=db.example.internal;Address=other.example.internal' }, '하나만'],
    [{ ...odbcEntry(), connection: 'Server=db.example.internal;Failover_Partner=other.example.internal' }, 'Failover_Partner'],
    [{ ...odbcEntry(), connection: 'Server=db.example.internal,other.example.internal' }, '하나만'],
    [{ ...odbcEntry(), connection: 'Server=db.example.internal{;Address=other.example.internal;}' }, '중괄호'],
    [{ ...odbcEntry(), connection: 'Server={db.example.internal}};Address=other.example.internal;X={a}' }, '중괄호'],
    [{ ...odbcEntry(), connection: 'Driver={X};DBQ=(DESCRIPTION=(ADDRESS=(HOST=a)(PORT=1521))(ADDRESS=(HOST=b)))' }, '하나만'],
    [{ ...odbcEntry(), connection: 'Driver={X};DBQ=C:\\업무\\a.accdb' }, 'sqlite로']
  ]) {
    assert.throws(() => normalizeDb(raw, check), (err) => err.message.includes(word), JSON.stringify(raw.connection || raw.secretConnection));
  }
  // 규격 검사: 가장 흔한 평문 비밀 키와 형식 충돌도 거절한다.
  for (const raw of [
    { ...odbcEntry(), connection: odbcEntry().connection + ';UID=Someone' },
    { ...odbcEntry(), connection: 'Driver={X};PWD=x;Server=db.example.internal' },
    { ...odbcEntry(), type: 'sqlite', file: 'C:\\없는.db' }
  ]) assert.notEqual(validate(connectionsSchema, { db: [raw] }).length, 0, JSON.stringify(raw.connection || raw.file));
});

test('SQLite 실행기: 한글 조회, limit, 칸·전체 자르기, BLOB 표식', { timeout: 30000 }, async (t) => {
  const dir = temp(t);
  const file = path.join(dir, 'history.db');
  const db = new DatabaseSync(file);
  db.exec('CREATE TABLE items(id INTEGER PRIMARY KEY, title TEXT, updated TEXT, payload BLOB)');
  db.exec('CREATE TABLE big(id INTEGER PRIMARY KEY, t TEXT)');
  const insert = db.prepare('INSERT INTO items(title, updated) VALUES(?, ?)');
  for (let i = 1; i <= 60; i += 1) insert.run('줄' + i, '2026-01-01');
  db.prepare('INSERT INTO big(t) VALUES(?)').run('가'.repeat(3000));
  for (let i = 2; i <= 60; i += 1) db.prepare('INSERT INTO big(t) VALUES(?)').run('나'.repeat(3000));
  db.prepare('INSERT INTO items(title, payload) VALUES(?, x\'010203\')').run('덩어리');
  db.close();
  const entry = normalizeDb({ id: 'history', type: 'sqlite', file, queries: [
    { name: 'all', description: '전체', sql: 'SELECT id, title FROM items ORDER BY id' },
    { name: 'few', description: '몇 개', sql: 'SELECT id, title FROM items ORDER BY id', limit: 5 },
    { name: 'like', description: '한글 찾기', sql: "SELECT id, title, updated FROM items WHERE title LIKE '%' || :word || '%'", parameters: { type: 'object', properties: { word: { type: 'string' } }, required: ['word'] } },
    { name: 'wide', description: '전체 예산', sql: 'SELECT id, t FROM big ORDER BY id', limit: 200 },
    { name: 'blob', description: '덩어리', sql: 'SELECT payload FROM items WHERE payload IS NOT NULL' },
    { name: 'typed', description: '인자 형식', sql: 'SELECT id FROM items WHERE title = :word', parameters: { type: 'object', properties: { word: { type: 'string' } }, required: ['word'] } }
  ] }, check);
  const client = createDbClient({ entry, getSecret: () => '', timeoutMs: 15000 });
  t.after(() => client.close());
  assert.equal((await client.query('all', {})).length, 50, 'limit 기본 50');
  assert.equal((await client.query('few', {})).length, 5, 'limit 5');
  assert.deepEqual(await client.query('like', { word: '한글' }), []);
  assert.deepEqual(await client.query('like', { word: '줄17' }), [{ id: 17, title: '줄17', updated: '2026-01-01' }]);
  const wide = await client.query('wide', {});
  assert.equal(wide.length, 49, '전체 예산 100,000자에서 잘린다');
  assert.ok(wide.every((row) => row.t.length === 2000), '칸은 2,000자에서 잘린다');
  assert.deepEqual(await client.query('blob', {}), [{ payload: '[파일]' }]);
  await assert.rejects(client.query('typed', {}), /필요한 인자를 넣어줘/);
  await assert.rejects(client.query('typed', { word: {} }), /글자나 수로/);
});

test('SQLite: WAL로 다른 연결이 쓰는 중에도 읽고, 느린 조회는 취소·시간 제한으로 멈춘다', { timeout: 30000 }, async (t) => {
  const dir = temp(t);
  const file = path.join(dir, 'busy.db');
  const writer = new DatabaseSync(file);
  writer.exec('PRAGMA journal_mode=WAL');
  writer.exec('CREATE TABLE items(id INTEGER PRIMARY KEY, title TEXT, updated TEXT)');
  writer.prepare('INSERT INTO items(title, updated) VALUES(?, ?)').run('첫 줄', '2026-01-01');
  writer.exec('BEGIN');
  writer.prepare('INSERT INTO items(title, updated) VALUES(?, ?)').run('안 보이는 줄', '2026-01-02');
  const rows = await createDbClient({ entry: normalizeDb(sqliteEntry(file), check), timeoutMs: 15000 }).query('recent', { word: '줄' });
  assert.deepEqual(rows, [{ id: 1, title: '첫 줄', updated: '2026-01-01' }], '커밋된 줄만 보인다');
  writer.exec('COMMIT');
  writer.close();

  const slow = normalizeDb({ id: 'slow', type: 'sqlite', file, queries: [
    { name: 'slow', description: '느린 조회', sql: 'WITH RECURSIVE cnt(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM cnt WHERE x < 15000000) SELECT count(x) FROM cnt' }
  ] }, check);
  const stop = new AbortController();
  const started = Date.now();
  setTimeout(() => stop.abort(), 250);
  await assert.rejects(createDbClient({ entry: slow, timeoutMs: 60000 }).query('slow', {}, { signal: stop.signal }), /중단했어/);
  assert.ok(Date.now() - started < 5000, '취소는 바로 돌아와야 한다');
  await assert.rejects(createDbClient({ entry: slow, timeoutMs: 700 }).query('slow', {}), /너무 오래 걸려/);
  await new Promise((resolve) => setTimeout(resolve, 2600)); // 끝내던 작업자가 파일을 놓아 줄 때까지 기다린다.
});

test('SQLite: 쓰기는 읽기 전용 열기로 막히고, DB가 아닌 파일은 안내로 끝난다', async (t) => {
  const dir = temp(t);
  const file = path.join(dir, 'guard.db');
  makeDb(file, [{ title: 'x', updated: 'x' }]);
  const entry = {
    id: 'guard', type: 'sqlite', file, target: 'guard.db', origin: '', binding: 'b', secretSpecs: [],
    queries: [{ name: 'w', description: '쓰기 시도', sql: 'INSERT INTO items(title) VALUES(:t)', parameters: { type: 'object', properties: { t: { type: 'string' } } }, params: ['t'], limit: 50 }]
  };
  await assert.rejects(createDbClient({ entry, timeoutMs: 8000 }).query('w', { t: 'y' }), /읽기 전용으로 열어서/);
  const fake = path.join(dir, 'fake.db');
  fs.writeFileSync(fake, 'this is just a text file, not a database');
  const fakeEntry = normalizeDb(sqliteEntry(fake), check);
  await assert.rejects(createDbClient({ entry: fakeEntry, timeoutMs: 8000 }).probe(), /암호가 걸려 있거나 읽을 수 없는 파일이야/);
  await assert.rejects(createDbClient({ entry: fakeEntry, timeoutMs: 8000 }).query('recent', { word: 'x' }), /암호가 걸려 있거나 읽을 수 없는 파일이야/);
});

test('ODBC: 요청은 표준 입력으로만 가고 비밀·SQL은 명령줄에 남지 않는다', async (t) => {
  const requests = [];
  const entry = normalizeDb(odbcEntry(), check);
  const client = createDbClient({
    entry,
    getSecret: (name) => name === 'UID' ? 'worker01' : name === 'PWD' ? 'fake-pw' : '',
    spawn: mockSpawn(() => ({ ok: true, rows: [{ no: 1, status: '완료' }, { no: 2, status: '대기' }] }), requests),
    timeoutMs: 15000
  });
  t.after(() => client.close());
  assert.deepEqual(await client.probe(), { message: '연결됐어.' });
  const rows = await client.query('orders', { customer: '고객A' });
  assert.deepEqual(rows, [{ no: 1, status: '완료' }, { no: 2, status: '대기' }]);
  assert.equal(requests.length, 2);
  for (const request of requests) {
    assert.ok(request.connection.endsWith(';UID=worker01;PWD=fake-pw'), '비밀이 연결 문자열에만 붙는다');
    assert.equal(request.timeoutSec, 15);
  }
  assert.deepEqual(requests[1], {
    connection: requests[1].connection, sql: 'SELECT TOP 50 no, status FROM orders WHERE customer = ?',
    values: ['고객A'], limit: 50, timeoutSec: 15, cell: 2000, total: 100000
  });
  const failing = createDbClient({ entry, getSecret: () => '', spawn: mockSpawn(() => ({ ok: false, code: 'connect' }), []), timeoutMs: 5000 });
  t.after(() => failing.close());
  await assert.rejects(failing.probe(), /설정에서 이 연결의 비밀값을 넣어줘/);
});

test('ODBC: 없는 드라이버를 진짜 PowerShell로 불러도 안전한 오류로 끝난다', { timeout: 30000 }, async (t) => {
  const entry = normalizeDb({ ...odbcEntry(), secretConnection: undefined,
    connection: 'Driver={Nonexistent CE Driver 99};Server=db.example.internal;Database=Work' }, check);
  const client = createDbClient({ entry, getSecret: () => '', timeoutMs: 25000 });
  t.after(() => client.close());
  await assert.rejects(client.probe(), /서버에 연결하지 못했어|ODBC 조회를 마치지 못했어/);
});

test('연결 관리자: db 도구가 노출되고 readRaw는 원본 값을 돌려준다', { timeout: 30000 }, async (t) => {
  const dir = temp(t);
  const origin = await new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      if (req.method === 'HEAD') return res.writeHead(200).end();
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ value: { answer: 42 } }));
    });
    srv.listen(0, '127.0.0.1', () => resolve('http://127.0.0.1:' + srv.address().port));
    t.after(() => { srv.closeAllConnections(); srv.close(); });
  });
  const file = path.join(dir, 'history.db');
  makeDb(file, [{ title: '한글 이력', updated: '2026-03-01' }]);
  const mine = path.join(dir, 'connections.json');
  const saveMine = (sql, limit) => fs.writeFileSync(mine, JSON.stringify({ schema: 1, db: [
    { id: 'history', label: '내 PC 이력 DB', type: 'sqlite', file, queries: [
      { name: 'recent', description: '최근 이력을 제목으로 찾는다', sql, parameters: { type: 'object', properties: { word: { type: 'string' } }, required: ['word'] }, limit }
    ] }
  ] }));
  saveMine("SELECT id, title, updated FROM items WHERE title LIKE '%' || :word || '%'", 50);
  const team = path.join(dir, 'team.json');
  fs.writeFileSync(team, JSON.stringify({ schema: 1, mcp: [
    { id: 'wiki', command: process.execPath, args: [path.join(__dirname, 'fixtures/integration-stdio.js')], tools: { echo: 'read' } }
  ], api: [
    { id: 'calc', label: '계산 API', baseUrl: origin, tools: [
      { name: 'lookup', description: '조회', risk: 'read', method: 'GET', path: '/items', pick: 'value' },
      { name: 'comment', description: '댓글', method: 'POST', path: '/items', body: { text: '{text}' }, confirm: 'value.answer' }
    ] }
  ] }));
  const config = createConfig({ file: path.join(dir, 'config.json') });
  const secrets = { getNamed: () => '', setNamed: () => ({ ok: true }) };
  const manager = createIntegrations({ file: mine, teamFiles: [team], config, secrets, fetch });
  t.after(() => manager.close());
  manager.list();
  assert.equal((await manager.setEnabled('history', true)).toolCount, 1);
  await manager.warmUp();
  const names = manager.tools().map((tool) => tool.name);
  assert.ok(names.includes('db_history_recent'), names.join(','));
  assert.ok(names.includes('mcp_wiki_echo'));
  assert.ok(names.includes('api_calc_lookup'));
  assert.equal(manager.get('db_history_recent').risk, 'read');
  assert.deepEqual(await manager.readRaw('db_history_recent', { word: '한글' }),
    { ok: true, value: [{ id: 1, title: '한글 이력', updated: '2026-03-01' }] });
  assert.deepEqual(await manager.readRaw('api_calc_lookup', {}), { ok: true, value: { value: { answer: 42 } } }, 'pick으로 줄이기 전의 전체를 준다');
  assert.deepEqual(await manager.readRaw('mcp_wiki_echo', { text: '안녕' }), { ok: true, value: '안녕' });
  assert.deepEqual((await manager.readRaw('mcp_wiki_echo', { text: '{"items":[1]}' })).value, { items: [1] }, 'JSON 글은 풀어서 돌려준다');
  assert.equal((await manager.readRaw('api_calc_comment', { text: 'x' })).ok, false, '읽기가 아니면 쓸 수 없다');
  assert.equal((await manager.readRaw('db_history_nothing', {})).ok, false);
  // 파일에서 정의를 바꾸면 다시 읽기 전에는 도구를 쓰지 못한다.
  saveMine('SELECT id, title FROM items WHERE title = :word', 10);
  assert.equal((await manager.readRaw('db_history_recent', { word: 'x' })).ok, false);
  const run = await manager.get('db_history_recent').run({ word: '한글' }, { session: 's' });
  assert.equal(run.ok, false);
  // 다시 켜면(정의가 바뀌어 동의를 새로 받는다) 새 조회로 쓸 수 있다.
  await manager.reload();
  manager.list();
  assert.equal((await manager.setEnabled('history', true)).ok, true);
  const again = await manager.test('history');
  assert.equal(again.ok, true);
  assert.equal(again.toolCount, 1);
  assert.deepEqual((await manager.readRaw('db_history_recent', { word: '한글 이력' })).value,
    [{ id: 1, title: '한글 이력' }]);
});

test('실제 DB에서 만나는 것: 아주 큰 정수, 끝없는 결과, 네트워크 폴더, 실행되는 주석, 허용 주소', { timeout: 30000 }, async (t) => {
  const dir = temp(t);
  const file = path.join(dir, 'big.db');
  const db = new DatabaseSync(file);
  db.exec('CREATE TABLE log(at INTEGER, n INTEGER); INSERT INTO log VALUES(133801234567890123, 7)');
  db.close();
  const q = (name, sql, limit) => ({ name, description: '시험', sql, limit });
  const entry = normalizeDb(sqliteEntry(file, [q('big', 'SELECT at, n FROM log'), q('endless', 'WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM c) SELECT x FROM c', 3)]), check);
  const client = createDbClient({ entry });
  assert.deepEqual(await client.query('big', {}), [{ at: '133801234567890123', n: 7 }]);
  assert.deepEqual(await client.query('endless', {}), [{ x: 1 }, { x: 2 }, { x: 3 }], '필요한 줄만 읽고 멈춘다');

  assert.throws(() => normalizeDb(sqliteEntry('\\\\nas.example.internal\\share\\a.db'), check), /네트워크 폴더/);
  assert.throws(() => normalizeDb(sqliteEntry(file, [q('x', 'SELECT 1 /*!50000 INTO OUTFILE 1 */')]), check), /실행되는 주석/);
  assert.throws(() => normalizeDb({ ...odbcEntry(), connection: 'Server=a;SAVEFILE=C:\\x.dsn' }, check), /SAVEFILE는 쓸 수 없어/);

  const host = (connection) => normalizeDb({ ...odbcEntry(), connection }, check).host;
  assert.equal(host('Driver={X};Server=tcp:DB.example.internal\\main,1433'), 'db.example.internal');
  assert.equal(host('Driver={X};DBQ=//DB.example.internal:1521/work'), 'db.example.internal');
  assert.equal(host('Driver={X};Server={10.0.0.1:5432}'), '10.0.0.1');
  const { isHostAllowed } = require('../app/main/integrations/format');
  const policy = { locked: { connections: { allowedHosts: ['db.example.internal'] } } };
  assert.equal(isHostAllowed({ origin: '', host: 'db.example.internal' }, policy, {}), true);
  assert.equal(isHostAllowed({ origin: '', host: 'other.example.internal' }, policy, {}), false);
  assert.equal(isHostAllowed({ origin: '' }, policy, {}), true, '내 PC의 파일과 실행형 MCP는 주소가 없다');
});
