'use strict';
// 과제 저장 서버(server-flask)를 부르는 도구들. connections.json의 for: "ledger" 연결에 tools를 적지 않으면 이것을 쓴다.
// 그래서 사내에서는 주소와 로그인 방식만 적으면 된다. 서버의 길은 docs/FLASK.md와 같다.
const text = (...names) => ({ type: 'object', properties: Object.fromEntries(names.map((n) => [n, { type: ['from', 'limit', 'at'].includes(n) ? 'integer' : 'string' }])) });
const fill = (names) => Object.fromEntries(names.map((n) => [n, `{${n}}`]));
const get = (name, description, path, parameters = { type: 'object', properties: {} }) => ({ name, description, risk: 'read', method: 'GET', path, parameters, ...(Object.keys(parameters.properties).length ? { query: fill(Object.keys(parameters.properties)) } : {}) });
const post = (name, description, path, ...names) => ({ name, description, risk: 'external', method: 'POST', path, body: fill(names), parameters: text(...names) });
const STORE_TOOLS = [
  get('segments', '파일 목록', '/segments', { type: 'object', properties: { from: { type: 'string' }, page: { type: 'string' } } }),
  get('read', '파일 읽기', '/segment', text('name', 'from', 'limit')),
  post('append', '파일 끝에 붙이기', '/segment/append', 'name', 'at', 'text'),
  post('replace', '파일 바꾸기', '/segment/replace', 'name', 'tag', 'text'),
  get('info', '팀 설정 읽기', '/info'),
  post('save_info', '팀 설정 쓰기', '/info', 'text'),
  post('mail', '동료 우편함', '/mail', 'do', 'id', 'name', 'text'),
  post('board', '팀 게시판', '/board', 'do', 'shelf', 'name', 'text'),
  post('org', '조직별로 나눠 보기', '/org', 'do', 'id', 'name', 'text'),
  post('entry', '들어올 수 있는 사람', '/entry', 'do', 'id', 'name', 'text')
];
// 도구를 적어 둔 연결이라도 사내 로그인을 쓰면 출입을 묻는 길은 있어야 한다
const storeTools = (tools, auth) => (tools === undefined ? STORE_TOOLS : Array.isArray(tools) && auth?.type === 'sso' && !tools.some((t) => t?.name === 'entry') ? [...tools, STORE_TOOLS.at(-1)] : tools);
module.exports = { STORE_TOOLS, storeTools };
