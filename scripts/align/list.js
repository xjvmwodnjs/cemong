'use strict';
// API 문서 파일이 없는 시스템. 담당자에게 받은 길을 한 줄에 하나씩 적은 글을 API 문서(OpenAPI) 모양으로 바꾼다.
//   GET /api/notices (word, size) 공지 목록
//   GET /api/notices/{id} 공지 하나
//   POST /api/notices/search (word*, size) 공지 검색
// 괄호 안은 보낼 값의 이름(GET은 주소 뒤에, 나머지는 본문에), *는 꼭 있어야 하는 값이다.
const LINE = /^(GET|POST|PUT|PATCH|DELETE)\s+(\/\S*)\s*(?:\(([^)]*)\))?\s*(.*)$/i;

function listDoc(text) {
  const lines = String(text).replace(/^\uFEFF/, '').split(/\r?\n/).map((l) => l.trim());
  const used = lines.map((l, i) => [l, i + 1]).filter(([l]) => l && !l.startsWith('#'));
  if (!used.some(([l]) => LINE.test(l))) return null;
  const paths = {};
  for (const [line, no] of used) {
    const m = LINE.exec(line);
    if (!m) throw new Error(`길 목록 ${no}번째 줄을 읽지 못했어요. "GET /api/notices (word, size) 공지 목록"처럼 적어요.`);
    const [, method, route, names = '', about] = m;
    if (/[?#]/.test(route)) throw new Error(`길 목록 ${no}번째 줄: 물음표(?) 뒤는 빼고, 보낼 값의 이름을 괄호 안에 적어요. 예: (word, size)`);
    if (!about) throw new Error(`길 목록 ${no}번째 줄: 무엇을 하는 길인지 뒤에 적어요. AI가 그 말을 보고 골라 써요.`);
    const values = names.split(/[,，]/).map((x) => x.trim()).filter(Boolean).map((x) => ({ name: x.replace(/\*$/, ''), required: x.endsWith('*') }));
    const wrong = values.find((v) => !/^[A-Za-z_][\w.-]*$/.test(v.name));
    if (wrong) throw new Error(`길 목록 ${no}번째 줄: 보낼 값의 이름은 영문으로 적어요("${wrong.name.slice(0, 20)}").`);
    const key = method.toLowerCase();
    if (paths[route]?.[key]) throw new Error(`길 목록 ${no}번째 줄: 같은 길을 두 번 적었어요.`);
    const inPath = [...route.matchAll(/\{([^}]+)\}/g)].map(([, name]) => ({ name, in: 'path', required: true, schema: { type: 'string' } }));
    const query = key === 'get' ? values.map((v) => ({ ...v, in: 'query', schema: { type: 'string' } })) : [];
    const body = key !== 'get' && values.length ? { requestBody: { content: { 'application/json': { schema: { type: 'object', properties: Object.fromEntries(values.map((v) => [v.name, { type: 'string' }])), required: values.filter((v) => v.required).map((v) => v.name) } } } } } : {};
    (paths[route] ||= {})[key] = { summary: about, parameters: [...inPath, ...query], ...body };
  }
  return { openapi: '3.0.0', info: { title: '길 목록' }, paths };
}
module.exports = { listDoc };
