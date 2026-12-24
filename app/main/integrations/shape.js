'use strict';
// 사내 시스템이 돌려준 값을 "어느 칸에 어떤 것이 들었는지"로만 바꾼다. 연결 설정에는 모양만 있으면 되고, 남의 메일 내용이 기록에 남지 않는다.
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// 칸 이름 자리에 자료가 들어 있는 모양(메일 주소나 번호를 이름으로 쓴 묶음). 이런 이름은 내용이므로 보여주지 않는다.
const dataKey = (k) => /[@\s]|\d{4,}|^\d+$|[0-9a-f]{8}-[0-9a-f]{4}/i.test(k) || k.length > 40;
function isTable(value, keys) {
  if (keys.some(dataKey)) return true;
  if (keys.length < 3 || !keys.every((k) => isObject(value[k]))) return false;
  const first = Object.keys(value[keys[0]]).sort().join();
  return Boolean(first) && keys.every((k) => Object.keys(value[k]).sort().join() === first);
}

function describe(v) {
  if (v === null || v === undefined) return '비어 있음';
  if (typeof v === 'string') {
    if (!v.trim()) return '빈 글';
    if (/^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2})?(\.\d+)?(Z|[+-]\d{2}:?\d{2})?)?$/.test(v)) return `날짜 글 (${v.length === 10 ? 'YYYY-MM-DD' : /Z$|[+-]\d{2}:?\d{2}$/.test(v) ? '시간대 있음' : '시간대 없음'})`;
    if (/^\d+$/.test(v)) return `숫자로 된 글 (${v.length}자리)`;
    return `${/<(?:p|div|br|html|table|span)\b/i.test(v) ? 'HTML 글' : '글'} (${v.length}자)`;
  }
  if (typeof v === 'number') return v > 1e12 && v < 1e13 ? '숫자 (밀리초 시각으로 보임)' : v > 1e9 && v < 1e10 ? '숫자 (초 시각으로 보임)' : '숫자';
  return typeof v === 'boolean' ? '예/아니오' : '값';
}

// 목록은 첫 다섯 개를 겹쳐 본다. 첫 항목에만 없는 칸도 보이게 하기 위해서다.
function shape(value, at = '', depth = 0) {
  const name = at || '(맨 위)';
  if (depth > 6) return [`${name}: 더 깊은 값`];
  if (Array.isArray(value)) {
    const head = `${name}: 목록 ${value.length}개`;
    const some = value.slice(0, 5);
    if (!some.some(isObject)) return [head + (some.length ? ` - ${describe(some[0])}` : '')];
    const keys = [...new Set(some.filter(isObject).flatMap(Object.keys))].slice(0, 40);
    return [head, ...keys.flatMap((k) => {
      const filled = some.filter((x) => isObject(x) && x[k] !== undefined && x[k] !== null && x[k] !== '');
      const lines = shape(filled[0]?.[k], k, depth + 1);
      if (filled.length < some.length) lines[0] += `  (${some.length}개 중 ${filled.length}개에만 있음)`;
      return lines.map((l) => `  ${l}`);
    })];
  }
  if (isObject(value)) {
    const every = Object.keys(value);
    if (every.length && isTable(value, every)) {
      const [head, ...rest] = shape(every.slice(0, 5).map((k) => value[k]), '', depth + 1);
      return [`${name}: 이름마다 하나씩 담긴 묶음 ${every.length}개 (이름은 자료로 보여 가렸어)`, ...(rest.length ? rest : [`  ${head.split(' - ')[1] || '값'}`])];
    }
    const keys = every.slice(0, 40);
    return keys.length ? keys.flatMap((k) => shape(value[k], at ? `${at}.${k}` : k, depth + 1)) : [`${name}: 빈 묶음`];
  }
  return [`${name}: ${describe(value)}`];
}
module.exports = { shape };
