'use strict';
// 연결 파일에 적힌 조회문 검사와 값 자리 바꾸기. 읽기 한 문장만 받는다. 마지막 방어는 읽기 전용 열기와 서버의 읽기 전용 계정이다.
const PLACEHOLDER_START = /^[A-Za-z_]\w*/;
const PARAM_NAME = /^[A-Za-z_]\w*$/;
const FORBIDDEN_SQL = /\b(?:INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|ATTACH|PRAGMA|EXEC|MERGE|INTO|CALL|GRANT|TRUNCATE)\b/i;
const ROW_LIMIT_MAX = 200;

// 문자열·주석·인용자 안을 지우고 코드 낱말만 남긴다. SQL 검사와 :이름 추출에 같은 규칙을 쓴다.
function sqlCode(sql) {
  let out = '';
  for (let i = 0; i < sql.length; i += 1) {
    const ch = sql[i];
    if (ch === '-' && sql[i + 1] === '-') {
      while (i < sql.length && sql[i] !== '\n') i += 1;
      out += ' ';
    } else if (ch === '/' && sql[i + 1] === '*') {
      const end = sql.indexOf('*/', i + 2);
      i = end === -1 ? sql.length : end + 1;
      out += ' ';
    } else if (ch === "'" || ch === '"' || ch === '`') {
      i = quotedEnd(sql, i, ch);
      out += "''";
    } else if (ch === '[') {
      const end = sql.indexOf(']', i + 1);
      i = end === -1 ? sql.length : end;
      out += '[]';
    } else out += ch;
  }
  return out;
}

// 닫는 인용자(끝나지 않으면 끝)의 위치. 겹친 인용자는 피한다.
function quotedEnd(sql, start, quote) {
  for (let i = start + 1; i < sql.length; i += 1) {
    if (sql[i] !== quote) continue;
    if (sql[i + 1] === quote) { i += 1; continue; }
    return i;
  }
  return sql.length - 1;
}

// :이름 자리를 문자열·주석 밖에서만 물음표로 바꾼다. 값은 파라미터로만 넘긴다.
function toPlaceholders(sql) {
  let out = '';
  let i = 0;
  while (i < sql.length) {
    const ch = sql[i];
    if (ch === '-' && sql[i + 1] === '-') {
      while (i < sql.length && sql[i] !== '\n') { out += sql[i]; i += 1; }
    } else if (ch === '/' && sql[i + 1] === '*') {
      const end = sql.indexOf('*/', i + 2);
      const stop = end === -1 ? sql.length : end + 2;
      out += sql.slice(i, stop); i = stop;
    } else if (ch === "'" || ch === '"' || ch === '`') {
      const end = quotedEnd(sql, i, ch);
      out += sql.slice(i, end + 1); i = end + 1;
    } else if (ch === '[') {
      const end = sql.indexOf(']', i + 1);
      const stop = end === -1 ? sql.length : end + 1;
      out += sql.slice(i, stop); i = stop;
    } else if (ch === ':') {
      const name = PLACEHOLDER_START.exec(sql.slice(i + 1));
      if (name) { out += '?'; i += 1 + name[0].length; } else { out += ch; i += 1; }
    } else { out += ch; i += 1; }
  }
  return out;
}

// 주석을 뺀 조회문이 SELECT/WITH 한 문장이고 :이름과 parameters가 서로 맞는지 본다.
function normalizeQuery(raw, check, field, identifier, validParameters) {
  check(typeof raw.name === 'string' && identifier.test(raw.name), field + '.name', '도구 이름을 확인해 줘');
  check(typeof raw.description === 'string' && raw.description.trim(), field + '.description', '설명을 넣어줘');
  check(typeof raw.sql === 'string' && raw.sql.trim(), field + '.sql', '조회문을 넣어줘');
  // MySQL은 /*! … */ 주석 안의 글을 실행한다.
  check(!raw.sql.includes('/*!'), field + '.sql', '실행되는 주석(/*!)은 쓸 수 없어');
  const body = sqlCode(raw.sql).trim();
  check(/^(?:SELECT|WITH)\b/i.test(body), field + '.sql', '조회문은 SELECT나 WITH로 시작해야 해');
  check(!FORBIDDEN_SQL.test(body), field + '.sql', '데이터를 바꾸는 낱말이 들어 있어. 읽기 전용 조회만 쓸 수 있어');
  const tail = body.indexOf(';');
  check(tail === -1 || !body.slice(tail + 1).trim(), field + '.sql', '조회문은 한 문장이어야 해');
  check(!/[?$@]/.test(body), field + '.sql', '값 자리는 :이름 형식으로 넣어줘');
  const params = [...body.matchAll(/:([A-Za-z_]\w*)/g)].map((m) => m[1]);
  const parameters = raw.parameters === undefined ? { type: 'object', properties: {} } : raw.parameters;
  check(parameters !== null && typeof parameters === 'object' && parameters.type === 'object' && validParameters(parameters),
    field + '.parameters', '인자 형식을 확인해 줘');
  const names = Object.keys(parameters.properties || {});
  check(names.every((n) => PARAM_NAME.test(n)), field + '.parameters', '인자 이름은 영문으로 넣어줘');
  const declared = new Set(names);
  for (const used of params) check(declared.has(used), field + '.sql', '조회문의 :' + used + ' 값을 parameters에 넣어줘');
  for (const name of names) check(params.includes(name), field + '.parameters', 'parameters의 ' + name + ' 값을 조회문 :이름으로 써줘');
  for (const key of parameters.required || []) check(declared.has(key), field + '.parameters', 'required의 ' + key + ' 값을 properties에도 넣어줘');
  if (raw.limit !== undefined) {
    check(Number.isInteger(raw.limit) && raw.limit >= 1 && raw.limit <= ROW_LIMIT_MAX, field + '.limit',
      'limit은 1에서 ' + ROW_LIMIT_MAX + ' 사이의 수를 넣어줘');
  }
  return { name: raw.name, description: raw.description, sql: raw.sql, parameters, limit: raw.limit ?? 50, params };
}

module.exports = { normalizeQuery, toPlaceholders };
