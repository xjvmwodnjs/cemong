'use strict';
// connections.json의 REST 도구 하나하나를 검사한다. 주소 조각, 본문 형식, 인자 모양.
const { validParameters } = require('./parameters');

const object = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const method = /^(GET|HEAD|POST|PUT|PATCH|DELETE|OPTIONS)$/;
const token = /\{([A-Za-z_][\w-]*)\}/g;
const BODY_TYPES = ['json', 'form'];

// 서버가 인코딩을 한 번 더 풀어도 상위 경로나 경로 구분자로 바뀌지 않게 한다.
function safeSegment(segment) {
  if (typeof segment !== 'string' || !segment) return false;
  let decoded = segment;
  for (let depth = 0; depth < 16; depth += 1) {
    if (!decoded || decoded.split(/[\\/]/).some((s) => s === '.' || s === '..') || /[\\\x00-\x1f\x7f]/.test(decoded)) return false;
    if (decoded.includes('/') && (depth !== 1 || decoded.split('/').some((s) => !s))) return false;
    let next;
    try { next = decodeURIComponent(decoded); } catch { return false; }
    if (next === decoded) return true;
    decoded = next;
  }
  return false;
}

function validPath(p, allowToken) {
  if (typeof p !== 'string' || !/^\/(?!\/)/.test(p) || /[?#\\\x00-\x20]/.test(p)) return false;
  if (!allowToken && /[{}]/.test(p)) return false;
  return p === '/' || p.slice(1).split('/').every((segment) => {
    const sample = allowToken ? segment.replace(token, 'value') : segment;
    return !/[{}]/.test(sample) && safeSegment(sample);
  });
}

function overlapsTest(testPath, toolPath) {
  const test = testPath.split('/');
  const tool = toolPath.split('/');
  return test.length === tool.length && tool.every((segment, i) => {
    const value = decodeURIComponent(test[i]);
    const literals = segment.split(token).filter((_, index) => index % 2 === 0).map(decodeURIComponent);
    if (literals.length === 1) return value === literals[0];
    const suffix = literals.at(-1);
    if (!value.startsWith(literals[0]) || !value.endsWith(suffix)) return false;
    let end = literals[0].length;
    for (const literal of literals.slice(1, -1)) {
      const next = value.indexOf(literal, end + 1);
      if (next === -1) return false;
      end = next + literal.length;
    }
    return end < value.length - suffix.length;
  });
}

function apiTools(raw, check, { identifier, risks }) {
  check(Array.isArray(raw), 'tools', '목록을 넣어줘');
  const names = new Set();
  return raw.map((t, i) => {
    const field = 'tools[' + (i + 1) + ']';
    check(object(t) && typeof t.name === 'string' && identifier.test(t.name), field + '.name', '도구 이름을 확인해 줘');
    const prefix = field + '.' + t.name + '.';
    check(!names.has(t.name), prefix + 'name', '같은 이름이 이미 있어');
    names.add(t.name);
    check(typeof t.description === 'string' && t.description.trim(), prefix + 'description', '설명을 넣어줘');
    const verb = t.method === undefined ? 'GET' : typeof t.method === 'string' && t.method.toUpperCase();
    check(method.test(verb), prefix + 'method', 'HTTP 메서드를 확인해 줘');
    check(t.risk === undefined || risks.includes(t.risk), prefix + 'risk', 'read, write, external, off 중 하나를 넣어줘');
    check(t.risk !== 'read' || ['GET', 'HEAD', 'POST'].includes(verb), prefix + 'risk', 'GET, HEAD, POST만 읽기로 지정할 수 있어');
    check(validPath(t.path, true), prefix + 'path', '경로 조각과 인자 이름을 확인해 줘');
    check(!['HEAD', 'GET'].includes(verb) || t.body === undefined, prefix + 'body', 'GET과 HEAD에서는 본문 대신 query를 써줘');
    check(t.query === undefined || object(t.query), prefix + 'query', '객체를 넣어줘');
    check(t.bodyType === undefined || BODY_TYPES.includes(t.bodyType), prefix + 'bodyType', 'json이나 form을 넣어줘');
    const form = t.bodyType === 'form';
    check(!form || (object(t.body) && Object.values(t.body).every((v) => v === null || typeof v !== 'object')), prefix + 'body', '양식(form)으로 보낼 때는 이름과 값만 넣어줘. 값에 묶음이나 목록은 못 넣어');
    check(!Object.hasOwn(t, 'headers'), prefix + 'headers', '헤더는 연결의 headers나 auth에서 설정해 줘');
    for (const k of ['pick', 'confirm']) {
      check(t[k] === undefined || (typeof t[k] === 'string' && /^[\w-]+(?:\.[\w-]+)*$/.test(t[k])), prefix + k, '점으로 이어진 응답 경로를 넣어줘');
    }
    const parameters = t.parameters === undefined ? { type: 'object', properties: {} } : t.parameters;
    check(object(parameters) && parameters.type === 'object' && validParameters(parameters), prefix + 'parameters', '인자 형식을 확인해 줘');
    return { name: t.name, description: t.description, risk: t.risk || 'external', classified: t.risk !== undefined,
      method: verb, path: t.path, query: t.query, body: t.body, ...(form ? { bodyType: 'form' } : {}), parameters, pick: t.pick, confirm: t.confirm };
  });
}

module.exports = { apiTools, validPath, overlapsTest, safeSegment, token };
