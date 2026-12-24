'use strict';

const { isDeepStrictEqual } = require('node:util');
const { scanPolicyValues } = require('../app/main/config');
const { normalize, validCommand, safeSegment, token, secureUrl } = require('../app/main/integrations/schema');
const { isValidDate, isTimestamp } = require('../app/main/team/schema');

const object = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const types = {
  object, array: Array.isArray, string: (v) => typeof v === 'string',
  null: (v) => v === null, boolean: (v) => typeof v === 'boolean',
  number: Number.isFinite, integer: Number.isInteger
};

function address(value) {
  const url = new URL(value);
  return /^https?:$/.test(url.protocol) && !url.username && !url.password && !url.hash && !url.search && url;
}

function validPath(value, templated) {
  if (!/^\/(?!\/)/.test(value) || /[?#\\\x00-\x20]/.test(value)) return false;
  return value === '/' || value.slice(1).split('/').every((segment) => {
    const sample = templated ? segment.replace(token, 'value') : segment;
    return !/[{}]/.test(sample) && safeSegment(sample);
  });
}

const formats = {
  date: isValidDate,
  'date-time': isTimestamp,
  regex: (value) => Boolean(new RegExp(value, 'g')),
  'cemong-http-address': address,
  'cemong-https-or-loopback': (value) => address(value) && secureUrl(address(value)),
  'cemong-command': validCommand,
  'cemong-tool-path': (value) => validPath(value, true),
  'cemong-test-path': (value) => validPath(value, false),
  'cemong-eval-file-name': (value) => !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])\./i.test(value)
};

// 앱의 정규화는 파일을 읽거나 연결을 실행하지 않는다.
function checkConnections(data) {
  const errors = [];
  const seen = new Set();
  for (const kind of ['mcp', 'api']) {
    const raw = data[kind] ?? (kind === 'mcp' ? data.mcpServers : undefined) ?? [];
    const imported = kind === 'mcp' && object(raw);
    const list = imported ? Object.entries(raw).map(([id, value]) => ({ ...value, id })) : raw;
    for (const [i, item] of list.entries()) {
      try {
        const entry = normalize(item, kind, 'mine', kind + '[' + i + ']', imported);
        if (seen.has(entry.id)) errors.push(kind + '[' + i + '].id의 연결 ID가 겹쳐.');
        seen.add(entry.id);
      } catch (e) { errors.push(e.message); }
    }
  }
  return errors;
}

function duplicates(list) {
  return new Set(list).size !== list.length;
}

const contractChecks = {
  policy: (data) => ['defaults', 'locked'].flatMap((key) => scanPolicyValues(data[key], key).violations),
  connections: checkConnections,
  pack: (data) => {
    const errors = [];
    if (duplicates((data.tools || []).map((item) => item.name))) errors.push('tools에서 도구 이름이 겹쳐.');
    if (duplicates((data.jobs || []).map((item) => item.id))) errors.push('jobs에서 작업 ID가 겹쳐.');
    return errors;
  },
  'eval-case': (data) => duplicates(data.setup.files.map((item) => item.name.toLowerCase()))
    ? ['setup.files에서 파일 이름이 겹쳐.'] : []
};

function childPath(at, key) {
  return /^[a-zA-Z_]\w*$/.test(key) ? at + '.' + key : at + '[' + JSON.stringify(key) + ']';
}

// 이 저장소의 규격이 쓰는 키워드만 검사한다. 오류마다 값의 위치를 알려준다.
function validate(schema, value) {
  function check(s, v, at) {
    if (s === true) return [];
    if (s === false) return [at + '에는 값을 넣을 수 없어.'];
    const errors = [];
    const fail = (why) => errors.push(at + ' ' + why);
    if (s.$ref) {
      if (!s.$ref.startsWith('#/')) throw new Error('파일 내부 $ref만 사용할 수 있어.');
      const target = s.$ref.slice(2).split('/').reduce((item, k) => item?.[k.replace(/~1/g, '/').replace(/~0/g, '~')], schema);
      if (target === undefined) throw new Error('규격에서 ' + s.$ref + '를 찾을 수 없어.');
      errors.push(...check(target, v, at));
    }
    if (s.type && ![].concat(s.type).some((type) => types[type](v))) return [at + '의 형식은 ' + s.type + '이어야 해.'];
    if (Object.hasOwn(s, 'const') && !isDeepStrictEqual(v, s.const)) fail('고정값을 확인해 줘.');
    if (s.enum && !s.enum.some((item) => isDeepStrictEqual(item, v))) fail('허용된 값 중 하나를 골라 줘.');
    for (const rule of s.allOf || []) errors.push(...check(rule, v, at));
    if (s.anyOf && !s.anyOf.some((rule) => !check(rule, v, at).length)) fail('허용한 형식 중 하나에 맞춰 줘.');
    if (s.oneOf && s.oneOf.filter((rule) => !check(rule, v, at).length).length !== 1) fail('정확히 한 가지 형식에 맞춰 줘.');
    if (s.not !== undefined && !check(s.not, v, at).length) fail('이 값 또는 항목 조합은 사용할 수 없어.');
    if (s.if !== undefined) {
      const branch = check(s.if, v, at).length ? s.else : s.then;
      if (branch !== undefined) errors.push(...check(branch, v, at));
    }
    if (typeof v === 'number' && (v < s.minimum || v > s.maximum)) fail('숫자 범위를 확인해 줘.');
    if (typeof v === 'string') checkString(s, v, fail);
    if (Array.isArray(v)) {
      if (v.length < s.minItems || v.length > s.maxItems) fail('목록의 항목 수를 확인해 줘.');
      for (const [i, item] of v.entries()) {
        errors.push(...check(s.prefixItems?.[i] ?? s.items ?? true, item, at + '[' + i + ']'));
      }
    }
    if (object(v)) {
      for (const k of s.required || []) if (!Object.hasOwn(v, k)) errors.push(childPath(at, k) + ' 항목이 필요해.');
      for (const [k, item] of Object.entries(v)) {
        const child = childPath(at, k);
        if (s.propertyNames !== undefined) errors.push(...check(s.propertyNames, k, child + ' 이름'));
        const rule = Object.hasOwn(s.properties || {}, k) ? s.properties[k] : s.additionalProperties;
        if (rule !== undefined) errors.push(...check(rule, item, child));
      }
    }
    if (!errors.length && s['x-cemong-check']) errors.push(...contractChecks[s['x-cemong-check']](v));
    return errors;
  }
  return check(schema, value, '$');
}

function checkString(s, value, fail) {
  const len = [...value].length;
  if (len < s.minLength || len > s.maxLength) fail('글자 수를 확인해 줘.');
  if (s.pattern && !new RegExp(s.pattern, 'u').test(value)) fail('문자열 형식을 확인해 줘.');
  if (s.format) {
    if (!Object.hasOwn(formats, s.format)) throw new Error('지원하는 형식 이름을 확인해 줘. ' + s.format);
    let valid;
    try { valid = formats[s.format](value); } catch { valid = false; }
    if (!valid) fail(s.format + ' 형식을 확인해 줘.');
  }
}

module.exports = { validate };
