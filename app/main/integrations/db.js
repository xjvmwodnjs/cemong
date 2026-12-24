'use strict';
// connections.json의 db 항목: 형식 검사(normalizeDb)와 읽기 전용 실행기. 정해 둔 조회만 도구로 쓴다.
const fs = require('node:fs');
const path = require('node:path');
const { Worker } = require('node:worker_threads');
const { spawn: spawnProcess } = require('node:child_process');

const { normalizeQuery, toPlaceholders } = require('./dbSql');

const WORKER = path.join(__dirname, 'dbWorker.js');
const ODBC_PS1 = path.join(__dirname, 'odbc.ps1');
const POWERSHELL = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const SQLITE_EXT = /\.(?:db|sqlite|sqlite3)$/i;
const ENV_NAME = /^(APPDATA|LOCALAPPDATA|USERPROFILE)$/i;
const ABSOLUTE = /^[a-zA-Z]:[\\/]/;
const CONN_KEY = /^[\w -]{1,64}$/u;
const CONN_TARGET = /^(?:server|addr|address|dsn)$/i;
const CONN_STRUCTURAL = /^(?:server|addr|address|dsn|driver|database)$/i;
// 연결 문자열에 평문으로 두면 안 되는 비밀 키.
const CONN_SECRET = /^(?:uid|pwd|password|user\s*id|userid|user_id|authentication|auth|token|access\s*token|secret|api[-_]?key)$/i;
// 다른 파일에서 설정을 읽거나 파일을 쓰게 하는 키.
const CONN_FILE = /^(?:filedsn|savefile)$/i;
const QUERY_FAIL = '조회를 마치지 못했어. 파일과 조회문을 확인해 줘.';
const POWERSHELL_FAIL = 'ODBC 조회를 마치지 못했어. PowerShell과 드라이버를 확인해 줘.';
const CELL_CHARS = 2000, TOTAL_CHARS = 100000;
const OUTPUT_LIMIT = 8 * 1024 * 1024, DEFAULT_TIMEOUT_MS = 60000;

// httpApi·schema와 서로 참조하므로 호출 시점에 불러온다.
let errorType = null;
function dbError(message) {
  errorType ??= require('./httpApi').ConnectionError;
  return new errorType(message);
}

// 파일은 정해진 환경 변수만 펼친 뒤 실제 경로(심볼릭 링크 풀린)로 확인하고, CE몽 데이터 폴더는 뺀다.
function sqliteFile(raw, check) {
  check(typeof raw.file === 'string' && raw.file.trim(), 'file', '파일 경로를 넣어줘');
  const expanded = raw.file.replace(/%([^%]+)%/g, (whole, name) => {
    check(ENV_NAME.test(name), 'file', '경로에는 %APPDATA%, %LOCALAPPDATA%, %USERPROFILE%만 쓸 수 있어');
    const value = process.env[name.toUpperCase()];
    check(typeof value === 'string' && value, 'file', '환경 변수 ' + name + ' 값을 찾지 못했어');
    return value;
  });
  check(!expanded.includes('%'), 'file', '경로의 % 기호를 확인해 줘');
  check(ABSOLUTE.test(expanded), 'file', '내 PC 안의 절대 경로를 넣어줘(C:\\로 시작). 네트워크 폴더는 쓸 수 없어');
  check(!expanded.split(/[\\/]/).includes('..'), 'file', '상위 폴더로 올라가는 경로는 쓸 수 없어');
  let stat, real;
  try { stat = fs.statSync(expanded); real = fs.realpathSync(expanded); }
  catch { return check(false, 'file', '파일을 찾지 못했어. 경로를 확인해 줘'); }
  check(stat.isFile(), 'file', '폴더가 아니라 데이터베이스 파일을 넣어줘');
  check(SQLITE_EXT.test(real), 'file', '파일은 .db, .sqlite, .sqlite3 중 하나여야 해');
  const own = process.env.APPDATA ? path.join(process.env.APPDATA, 'CEmong') : '';
  let realOwn = '';
  try { realOwn = fs.realpathSync(own); } catch { /* 폴더가 없으면 검사하지 않는다 */ }
  const rel = realOwn ? path.relative(realOwn, real) : '';
  check(!rel || rel.startsWith('..'), 'file', 'CE몽 자신의 데이터 폴더 안에 있는 파일은 쓸 수 없어');
  return real;
}

// 연결 문자열을 중괄호를 지켜 나눠 키·값으로 편다.
function connPairs(text, check) {
  const pairs = [];
  let depth = 0;
  let current = '';
  for (const ch of text) {
    if (ch === '{') depth += 1;
    if (ch === '}') depth = Math.max(0, depth - 1);
    if (ch === ';' && depth === 0) { pairs.push(current); current = ''; continue; }
    current += ch;
  }
  pairs.push(current);
  const out = [];
  for (const part of pairs) {
    if (!part.trim()) continue;
    const at = part.indexOf('=');
    check(at > 0, 'connection', '연결 문자열의 키=값 모양을 확인해 줘');
    out.push([part.slice(0, at).trim(), part.slice(at + 1).trim()]);
  }
  return out;
}

function odbcEntry(raw, check, isSecretName) {
  check(typeof raw.connection === 'string' && raw.connection.trim(), 'connection', 'ODBC 연결 문자열을 넣어줘');
  check(!/[\r\n\0]/.test(raw.connection), 'connection', '연결 문자열에 줄바꿈을 넣을 수 없어');
  const pairs = connPairs(raw.connection, check);
  const used = new Set();
  for (const [key] of pairs) {
    check(CONN_KEY.test(key), 'connection', '연결 문자열의 키를 확인해 줘');
    check(!CONN_SECRET.test(key) && !isSecretName(key), 'connection',
      '비밀값(' + key + ')은 연결 문자열에 넣지 말고 secretConnection에 이름만 적어줘');
    check(!CONN_FILE.test(key), 'connection', key + '는 쓸 수 없어');
    used.add(key.toLowerCase());
  }
  const target = pairs.find(([key]) => CONN_TARGET.test(key));
  check(target, 'connection', 'Server=... 를 넣어줘');
  const secretConnection = raw.secretConnection === undefined ? [] : raw.secretConnection;
  check(Array.isArray(secretConnection), 'secretConnection', '비밀 이름 목록을 넣어줘');
  const secretSpecs = [];
  for (const name of secretConnection) {
    check(typeof name === 'string' && CONN_KEY.test(name) && !CONN_TARGET.test(name) && !CONN_STRUCTURAL.test(name),
      'secretConnection', '비밀로 넣을 연결 키 이름을 확인해 줘');
    check(!used.has(name.toLowerCase()), 'secretConnection', '같은 키가 이미 연결 문자열에 있어');
    used.add(name.toLowerCase());
    secretSpecs.push({ name, label: name + ' (연결 문자열)', kind: 'db' });
  }
  // tcp:서버\인스턴스,1433 → 서버. 팀 정책의 허용 주소와 맞춰 볼 이름이다(DSN은 그 이름 그대로).
  const host = (target[1] || '').replace(/^\{|\}$/g, '').replace(/^[a-z]+:/i, '').split(/[\\,:]/)[0].trim().toLowerCase();
  return { connection: raw.connection, target: target[1] || '', host, secretSpecs };
}

// db 항목의 형식을 검사해 실행기가 쓸 값으로 정리한다.
function normalizeDb(raw, check) {
  const { hash, identifier, validParameters, isSecretName } = require('./schema');
  for (const field of ['auth', 'headers', 'secretHeaders', 'secretEnv', 'env', 'tools']) check(raw[field] === undefined,
    field, '데이터베이스 연결에는 ' + field + '를 쓸 수 없어');
  check(raw.type === 'sqlite' || raw.type === 'odbc', 'type', 'sqlite 또는 odbc를 넣어줘');
  let base;
  if (raw.type === 'sqlite') {
    check(raw.connection === undefined && raw.secretConnection === undefined, 'connection', '파일 연결에는 연결 문자열을 쓸 수 없어');
    const file = sqliteFile(raw, check);
    base = { type: 'sqlite', file, secretSpecs: [], target: path.basename(file) };
  } else {
    check(raw.file === undefined, 'file', 'ODBC 연결에는 file 대신 connection을 써줘');
    base = { type: 'odbc', ...odbcEntry(raw, check, isSecretName) };
  }
  check(raw.queries === undefined || Array.isArray(raw.queries), 'queries', '조회 목록을 넣어줘');
  const names = new Set();
  base.queries = (raw.queries ?? []).map((q, i) => {
    const query = normalizeQuery(q, check, 'queries[' + (i + 1) + ']', identifier, validParameters);
    check(!names.has(query.name), 'queries[' + (i + 1) + '].name', '같은 조회 이름이 이미 있어');
    names.add(query.name);
    return query;
  });
  if (base.type === 'odbc') for (const query of base.queries) query.sqlQ = toPlaceholders(query.sql);
  base.tools = base.queries.map((query) => ({ name: query.name, description: query.description,
    parameters: query.parameters, limit: query.limit, risk: 'read', classified: true }));
  base.origin = '';
  base.binding = hash([base.type, base.file ?? base.connection]);
  return base;
}

// 칸 하나는 정해진 글자 수에서 자르고 BLOB은 표식으로 바꾼다.
function shapeCell(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') return value.length > CELL_CHARS ? value.slice(0, CELL_CHARS) : value;
  if (typeof value === 'number') return Number.isFinite(value) ? value : String(value);
  if (typeof value === 'boolean') return value ? 1 : 0;
  if (value instanceof Uint8Array || ArrayBuffer.isView(value)) return '[파일]';
  if (typeof value === 'bigint') return Number.isSafeInteger(Number(value)) ? Number(value) : value.toString();
  return '[파일]';
}

// 행은 limit까지, 전체는 정해진 글자 수 안에서 자른다.
function shapeRows(rows, limit) {
  const out = [];
  let budget = TOTAL_CHARS;
  for (const row of Array.isArray(rows) ? rows : []) {
    if (out.length >= limit) break;
    const shaped = {};
    let size = 0;
    for (const [key, value] of Object.entries(row || {})) {
      shaped[key] = shapeCell(value);
      size += String(shaped[key]).length;
    }
    if (out.length && size > budget) break;
    budget -= size;
    out.push(shaped);
  }
  return out;
}

// 값을 SQLite·ODBC가 받는 형태로 맞춘다. 필요한 인자가 없으면 친절히 멈춘다.
function bindValues(query, args) {
  const given = args !== null && typeof args === 'object' && !Array.isArray(args) ? args : {};
  const required = new Set((query.parameters || {}).required || []);
  const named = {};
  const ordered = [];
  for (const key of query.params) {
    let value = given[key];
    if (value === undefined) {
      if (required.has(key)) throw dbError('조회에 필요한 인자를 넣어줘 (' + key + ').');
      value = null;
    }
    if (typeof value === 'boolean') value = value ? 1 : 0;
    else if (typeof value === 'bigint') value = Number(value);
    if (value !== null && !['string', 'number'].includes(typeof value)) {
      throw dbError('조회 인자 ' + key + '은(는) 글자나 수로 넣어줘.');
    }
    if (typeof value === 'number' && !Number.isFinite(value)) throw dbError('조회 인자 ' + key + '의 값을 확인해 줘.');
    named[key] = value;
    ordered.push(value);
  }
  return { named, ordered };
}

// 작업자의 SQLite 오류를 사용자에게 보이는 안내로 바꾼다.
function sqliteError(message) {
  const text = String(message.errstr || '') + ' ' + String(message.message || '');
  if (/NOTADB/i.test(text) || /not a database/i.test(text)) return dbError('암호가 걸려 있거나 읽을 수 없는 파일이야');
  if (/READONLY/i.test(text)) return dbError('읽기 전용으로 열어서 바꾸는 건 안 돼.');
  if (/BUSY|LOCKED/i.test(text)) return dbError('다른 프로그램이 데이터베이스를 쓰는 중이야. 잠시 뒤에 다시 해줘.');
  if (/CORRUPT/i.test(text)) return dbError('데이터베이스 파일이 손상된 것 같아.');
  if (/CANTOPEN/i.test(text) || /unable to open/i.test(text)) return dbError('파일을 읽을 수 없어. 경로와 권한을 확인해 줘.');
  return dbError('조회를 마치지 못했어. 파일과 조회문을 확인해 줘.');
}

function createDbClient({ entry, getSecret, spawn = spawnProcess, timeoutMs = DEFAULT_TIMEOUT_MS }) {
  const lookup = typeof getSecret === 'function' ? getSecret : () => '';
  const pending = new Set(), register = (cancel) => { pending.add(cancel); return () => pending.delete(cancel); };
  const seconds = () => Math.max(1, Math.round(timeoutMs / 1000));

  // 시간이 넘거나 취소되면 작업자를 끝낸다(메인이 멈추면 안 됨).
  function runSqlite(job, signal) {
    return new Promise((resolve, reject) => {
      let worker;
      try { worker = new Worker(WORKER, { workerData: job }); }
      catch { return reject(dbError('조회 작업자를 띄우지 못했어.')); }
      let settled = false;
      const onAbort = () => finish(dbError('요청을 중단했어.'));
      const timer = setTimeout(() => finish(dbError('조회가 너무 오래 걸려 멈췄어. 잠시 뒤에 다시 해줘.')), timeoutMs);
      const release = register(() => finish(dbError('요청을 중단했어.')));
      function finish(error, value) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        release();
        signal?.removeEventListener('abort', onAbort);
        worker.terminate();
        if (error) reject(error); else resolve(value);
      }
      signal?.addEventListener('abort', onAbort, { once: true });
      worker.on('message', (message) => message.ok ? finish(null, message) : finish(sqliteError(message)));
      for (const event of ['error', 'exit']) worker.on(event, () => finish(dbError(QUERY_FAIL)));
    });
  }

  // PowerShell은 창을 띄우지 않고, 결과는 표준 출력 JSON으로만 받는다.
  function runOdbc(request, signal) {
    return new Promise((resolve, reject) => {
      let child;
      try {
        child = spawn(POWERSHELL, ['-NoProfile', '-NonInteractive', '-File', ODBC_PS1],
          { shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
      } catch { return reject(dbError('ODBC 조회를 마치지 못했어. PowerShell을 확인해 줘.')); }
      let output = '';
      let settled = false;
      const onAbort = () => finish(dbError('요청을 중단했어.'));
      const timer = setTimeout(() => finish(dbError('응답이 너무 늦어 멈췄어. 잠시 뒤에 다시 해줘.')), timeoutMs);
      const release = register(() => finish(dbError('요청을 중단했어.')));
      function finish(error, value) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        release();
        signal?.removeEventListener('abort', onAbort);
        child.kill();
        if (error) reject(error); else resolve(value);
      }
      signal?.addEventListener('abort', onAbort, { once: true });
      child.on('error', () => finish(dbError(POWERSHELL_FAIL)));
      child.stdin.on('error', () => finish(dbError(POWERSHELL_FAIL)));
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (chunk) => {
        output += chunk;
        if (output.length > OUTPUT_LIMIT) finish(dbError('조회 결과가 너무 커. limit을 줄여 줘.'));
      });
      child.on('close', (code) => {
        if (settled) return;
        let parsed = null;
        try { parsed = JSON.parse(output.trim()); } catch { /* 형식이 아니면 아래에서 안내로 끝낸다 */ }
        const fail = code !== 0 || !parsed || typeof parsed.ok !== 'boolean' ||
          (!parsed.ok && !['connect', 'query'].includes(parsed.code));
        if (fail) return finish(dbError(POWERSHELL_FAIL));
        if (!parsed.ok) return finish(dbError(parsed.code === 'connect'
          ? '서버에 연결하지 못했어. 드라이버와 서버 상태를 확인해 줘.'
          : QUERY_FAIL));
        finish(null, parsed);
      });
      child.stdin.end(JSON.stringify(request) + '\n', 'utf8');
    });
  }

  // 비밀값은 이름만 받아 연결 문자열 끝에 붙인다.
  function odbcConnection() {
    let text = entry.connection;
    for (const spec of entry.secretSpecs || []) {
      const value = lookup(spec.name);
      if (!value) throw dbError('설정에서 이 연결의 비밀값을 넣어줘 (' + spec.name + ').');
      const safe = /[{;}]/.test(value) ? '{' + value.replace(/}/g, '}}') + '}' : value;
      text += ';' + spec.name + '=' + safe;
    }
    return text;
  }

  return {
    async probe(signal) {
      const task = entry.type === 'sqlite'
        ? runSqlite({ file: entry.file, probe: true }, signal)
        : runOdbc({ connection: odbcConnection(), probe: true, timeoutSec: seconds() }, signal);
      return task.then(() => ({ message: '연결됐어.' }));
    },
    async query(name, args, { signal } = {}) {
      const query = (entry.queries || []).find((item) => item.name === name);
      if (!query) throw dbError('그 조회문을 찾지 못했어.');
      const bound = bindValues(query, args);
      const message = entry.type === 'sqlite'
        ? await runSqlite({ file: entry.file, sql: query.sql, args: bound.named, limit: query.limit }, signal)
        : await runOdbc({ connection: odbcConnection(), sql: query.sqlQ, values: bound.ordered, limit: query.limit, timeoutSec: seconds() }, signal);
      return shapeRows(message.rows, query.limit);
    },
    close() { for (const cancel of [...pending]) cancel(); }
  };
}

module.exports = { normalizeDb, createDbClient };
