'use strict';
// 사내 API 문서(Swagger 2.0, OpenAPI 3.x의 JSON)를 읽어 연결의 도구로 바꾼다. 서버를 부르지 않고 문서만 본다.
// 읽기는 GET만 자동으로 고른다. 그 밖의 것은 맞춤표의 "쓸 기능"에 이름을 적었을 때만 넣고, 부를 때마다 승인을 받게 한다.
const { isSecretName } = require('../../app/main/integrations/schema');
const { validPath } = require('../../app/main/integrations/apiTools');
const { listDoc } = require('./list');

const object = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const METHODS = ['get', 'head', 'post', 'put', 'patch', 'delete'];
const SEARCH = /search|query|find|list|inquiry|lookup|retrieve|조회|검색|목록/i;
const CHANGE = /creat|add|insert|save|update|modify|edit|delete|remove|send|approve|reject|cancel|upload|submit|regist|등록|저장|수정|삭제|발송|보내|승인|취소/i;
// 이름은 GET이라도 부르면 무언가 바뀌는 오래된 API가 있다.
const GET_CHANGE = /(?:^|[^a-z])(?:delete|remove|send|approve|reject|cancel|logout|update)|삭제|발송|보내기|취소/i;
const clean = (s, n) => String(s || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);

function createResolver(doc) {
  const follow = (v, depth = 0) => {
    if (!object(v) || typeof v.$ref !== 'string') return v;
    if (depth > 10 || !v.$ref.startsWith('#/')) return {};
    const found = v.$ref.slice(2).split('/').reduce((o, k) => (object(o) || Array.isArray(o) ? o[decodeURIComponent(k).replace(/~1/g, '/').replace(/~0/g, '~')] : undefined), doc);
    return follow(found, depth + 1) ?? {};
  };
  return follow;
}

// allOf로 나뉜 모양은 하나로 합친다. oneOf, anyOf는 첫 번째 것을 쓴다.
function flatten(schema, follow, depth = 0) {
  const s = follow(schema);
  if (!object(s) || depth > 6) return {};
  const parts = [...(Array.isArray(s.allOf) ? s.allOf : []), ...(Array.isArray(s.oneOf) ? s.oneOf.slice(0, 1) : []), ...(Array.isArray(s.anyOf) ? s.anyOf.slice(0, 1) : [])].map((x) => flatten(x, follow, depth + 1));
  if (!parts.length) return s;
  const all = [...parts, s];
  return { ...Object.assign({}, ...all), properties: Object.assign({}, ...all.map((x) => x.properties || {})), required: [...new Set(all.flatMap((x) => (Array.isArray(x.required) ? x.required : [])))] };
}

const typeOf = (s) => (Array.isArray(s.type) ? s.type.find((t) => t !== 'null') : s.type) || (s.properties ? 'object' : s.items ? 'array' : s.enum ? 'string' : undefined);

// AI에게 보여줄 인자 모양. 예시 값은 진짜 자료일 수 있어 옮기지 않는다.
function argument(schema, follow, about = '', depth = 0) {
  const s = flatten(schema, follow);
  const type = typeOf(s);
  const out = { ...(type ? { type } : {}) };
  const text = clean(about || s.description, 160);
  if (text) out.description = text;
  if (Array.isArray(s.enum) && s.enum.length <= 30) out.enum = s.enum;
  for (const k of ['format', 'pattern', 'minimum', 'maximum']) if (['string', 'number'].includes(typeof s[k])) out[k] = s[k];
  if (['string', 'number', 'boolean'].includes(typeof s.default)) out.default = s.default;
  if (type === 'array') out.items = depth < 3 ? argument(s.items || {}, follow, '', depth + 1) : {};
  if (type === 'object' && object(s.properties) && depth < 3) {
    out.properties = Object.fromEntries(Object.entries(s.properties).filter(([k]) => k !== '__proto__').slice(0, 30).map(([k, v]) => [k, argument(v, follow, '', depth + 1)]));
    const need = (Array.isArray(s.required) ? s.required : []).filter((k) => Object.hasOwn(out.properties, k));
    if (need.length) out.required = need;
  }
  return out;
}

// 응답 규격으로 만든 빈 견본. 어느 칸이 제목이고 어느 칸이 본문인지 짐작하는 데만 쓴다.
function sample(schema, follow, depth = 0) {
  const s = flatten(schema, follow);
  const type = typeOf(s);
  if (depth > 6) return null;
  if (type === 'array') return [sample(s.items || {}, follow, depth + 1)];
  if (type === 'object') return Object.fromEntries(Object.entries(s.properties || {}).filter(([k]) => k !== '__proto__').slice(0, 60).map(([k, v]) => [k, sample(v, follow, depth + 1)]));
  if (type === 'boolean') return true;
  return /date/.test(s.format || '') ? '2026-01-05T09:00:00Z' : null;
}
function responseSample(op, follow) {
  const ok = follow(Object.entries(op.responses || {}).filter(([k]) => /^2|^default$/.test(k)).sort(([a], [b]) => (a < b ? -1 : 1))[0]?.[1]);
  const body = ok?.schema || Object.entries(ok?.content || {}).find(([k]) => /json|\*\/\*/.test(k))?.[1]?.schema;
  return body ? sample(body, follow) : undefined;
}

const slug = (s) => s.replace(/([a-z0-9])([A-Z])/g, '$1$2').normalize('NFKD').replace(/[^A-Za-z0-9_-]+/g, '_').replace(/_+/g, '_').replace(/^_+|_+$/g, '');
function nameOf(op, method, path, used) {
  const base = (slug(String(op.operationId || '')) || slug(`${method}_${path.replace(/[{}]/g, '')}`) || `${method}_tool`).slice(0, 40);
  let name = base;
  for (let i = 2; used.has(name.toLowerCase()); i += 1) name = `${base.slice(0, 36)}_${i}`;
  used.add(name.toLowerCase());
  return name;
}

function bodyOf(op, params, follow) {
  if (op.requestBody) {
    const content = follow(op.requestBody)?.content || {};
    const json = Object.keys(content).find((k) => /json/i.test(k)) || Object.keys(content).find((k) => k === '*/*');
    const form = Object.keys(content).find((k) => /x-www-form-urlencoded/i.test(k));
    if (json || form) return { schema: content[json || form]?.schema || {}, form: !json };
    return Object.keys(content).length ? { no: '파일을 주고받는 기능' } : null;
  }
  const inBody = params.find((p) => p.in === 'body');
  if (inBody) return { schema: inBody.schema || {}, form: false };
  const fields = params.filter((p) => p.in === 'formData');
  if (!fields.length) return null;
  if (fields.some((p) => p.type === 'file')) return { no: '파일을 주고받는 기능' };
  return { schema: { type: 'object', properties: Object.fromEntries(fields.map((p) => [p.name, p])), required: fields.filter((p) => p.required).map((p) => p.name) }, form: true };
}

const NAME = /^[A-Za-z_][\w-]*$/;
// 인자 이름에 점이나 한글이 있으면 자리 이름({…})으로 쓸 수 없어 바꿔 부른다.
function placeName(name, taken) {
  const base = NAME.test(name) ? name : slug(name).replace(/^[^A-Za-z_]+/, '') || 'value';
  let out = base;
  for (let i = 2; Object.hasOwn(taken, out); i += 1) out = `${base}_${i}`;
  return out;
}

function toTool(doc, path, method, op, shared, follow, used) {
  const params = [...shared, ...(op.parameters || [])].map(follow).filter(object);
  const byPlace = [...new Map(params.map((p) => [`${p.in}:${p.name}`, p])).values()];
  const properties = {};
  const required = [];
  const query = {};
  const headers = [];
  let route = path;
  for (const p of byPlace) {
    if (!['path', 'query', 'header'].includes(p.in) || typeof p.name !== 'string') continue;
    if (p.in === 'header') { if (!/^(?:accept|accept-.*|content-.*|authorization|cookie|host|origin|referer|user-agent|connection)$/i.test(p.name)) headers.push({ name: p.name, need: p.required === true, value: p.schema?.default ?? p.default ?? p.schema?.enum?.[0] ?? p.enum?.[0] }); continue; }
    const key = placeName(p.name, properties);
    properties[key] = argument(p.schema || p, follow, p.description);
    if (p.required || p.in === 'path') required.push(key);
    if (p.in === 'path') route = route.split(`{${p.name}}`).join(`{${key}}`); else query[p.name] = `{${key}}`;
  }
  const about = clean(op.summary || op.description || op.operationId || `${method.toUpperCase()} ${path}`, 200);
  const tool = { name: nameOf(op, method, path, used), description: about, method: method.toUpperCase(), path: route, ...(Object.keys(query).length ? { query } : {}) };
  const got = ['get', 'head'].includes(method) ? null : bodyOf(op, byPlace, follow);
  if (got?.no) return { tool, no: got.no };
  if (got) {
    const s = flatten(got.schema, follow);
    if (typeOf(s) === 'object' && object(s.properties) && Object.keys(s.properties).length) {
      tool.body = {};
      for (const [k, v] of Object.entries(s.properties)) { const key = placeName(k, properties); properties[key] = argument(v, follow); tool.body[k] = `{${key}}`; if (s.required?.includes(k)) required.push(key); }
    } else if (!got.form) { const key = placeName('body', properties); properties[key] = argument(s, follow, '보낼 내용'); required.push(key); tool.body = `{${key}}`; }
    if (got.form) tool.bodyType = 'form';
  }
  tool.parameters = { type: 'object', properties, ...(required.length ? { required: [...new Set(required)] } : {}) };
  if (!validPath(tool.path, true)) return { tool, no: '주소 모양이 달라 못 쓰는 기능' };
  const words = `${tool.name.replace(/([a-z0-9])([A-Z])/g, '$1 $2')} ${about}`;
  const read = ['get', 'head'].includes(method) ? !GET_CHANGE.test(words) : method === 'post' && SEARCH.test(words) && !CHANGE.test(words);
  return { tool, auto: ['get', 'head'].includes(method) && read, read, headers, tags: (op.tags || []).join(' '), sample: responseSample(op, follow) };
}

// 문서가 적어 둔 로그인 방식. 맞춤표에 적은 것이 있으면 그것을 쓴다.
function loginOf(doc, follow) {
  const all = Object.values(doc.components?.securitySchemes || doc.securityDefinitions || {}).map(follow).filter(object);
  for (const s of all) {
    const scheme = String(s.scheme || '').toLowerCase();
    if (s.type === 'apiKey' && s.in === 'header') return /^authorization$/i.test(s.name) ? { login: '키' } : { login: '키', header: s.name };
    if (s.type === 'http' && scheme === 'bearer') return { login: '키' };
    if (s.type === 'basic' || (s.type === 'http' && scheme === 'basic')) return { login: '아이디와 비밀번호' };
    if (s.type === 'http' && /negotiate|ntlm/.test(scheme)) return { login: 'Windows' };
    // 사람이 로그인하는 길이 없고 프로그램용 길만 있는 문서
    const program = s.flows?.clientCredentials || (s.flow === 'application' ? s : null);
    if (s.type === 'oauth2' && program?.tokenUrl && !s.flows?.authorizationCode) return { login: '토큰 발급', token: String(program.tokenUrl), scopes: Object.keys(program.scopes || {}) };
    if (['oauth2', 'openIdConnect'].includes(s.type)) return { login: '회사 로그인', issuer: String(s.openIdConnectUrl || '').replace(/\/\.well-known\/.*$/, '') };
  }
  return all.some((s) => s.type === 'apiKey') ? { login: '', note: '키를 주소나 쿠키에 싣는 방식이라 CE몽이 쓰지 않아요. 헤더로 받는 방법이 있는지 담당자에게 물어봐요.' } : { login: '' };
}

function baseOf(doc) {
  const server = doc.servers?.[0];
  if (server?.url) return String(server.url).replace(/\{([^}]+)\}/g, (_, k) => server.variables?.[k]?.default ?? '');
  if (doc.host) return `${(doc.schemes || ['https']).includes('https') ? 'https' : 'http'}://${doc.host}${doc.basePath || ''}`;
  return doc.basePath || '';
}
// 맞춤표의 주소가 앞선다. 주소에 길이 없으면 문서에 적힌 길을 붙인다.
function baseUrl(doc, address) {
  const inside = baseOf(doc);
  let whole = null;
  try { whole = new URL(inside); } catch { /* 길만 적힌 문서 */ }
  if (!address) return whole && /^https?:$/.test(whole.protocol) ? `${whole.origin}${whole.pathname}`.replace(/\/+$/, '') : '';
  const u = new URL(address);
  const path = whole ? whole.pathname : inside.startsWith('/') ? inside : '';
  return u.pathname !== '/' || !path || path === '/' ? address : `${u.origin}${path}`.replace(/\/+$/, '');
}

function readApi(text) {
  let doc;
  try { doc = JSON.parse(String(text).replace(/^\uFEFF/, '')); } catch { doc = listDoc(text); }
  if (doc === null) {
    throw new Error(/^\s*(?:openapi|swagger)\s*:/m.test(String(text)) ? 'YAML 문서예요. JSON으로 저장한 것이 필요해요. 사내 OpenCode에게 "이 파일을 JSON으로 바꿔 줘"라고 하면 돼요.' : 'JSON 파일이 아니에요. Swagger 화면 위쪽의 문서 주소(swagger.json이나 api-docs)를 열어 저장한 파일을 넣어요.');
  }
  if (!object(doc) || !object(doc.paths) || !(doc.swagger || doc.openapi)) throw new Error('Swagger나 OpenAPI 문서가 아니에요. 맨 위에 "swagger"나 "openapi"가 있는 JSON 파일이 필요해요.');
  const follow = createResolver(doc);
  const used = new Set();
  const items = [];
  for (const [path, group] of Object.entries(doc.paths)) {
    const g = follow(group);
    if (!object(g)) continue;
    for (const method of METHODS) if (object(g[method])) items.push(toTool(doc, path, method, g[method], g.parameters || [], follow, used));
  }
  return { title: clean(doc.info?.title, 60), items, login: loginOf(doc, follow), base: (address) => baseUrl(doc, address) };
}

const WORDS = { mail: /mail|message|메일/i, event: /calendar|event|schedule|meeting|일정|회의/i, chat: /chat|message|room|대화|메시지/i, text: /issue|ticket|voc|case|이슈|문의/i, '': /search|page|wiki|content|document|검색|문서/i };
const MAX_AUTO = 12;
const HEALTH = /(?:^|\/)(?:health\w*|ping|version|actuator(?:\/.*)?)$/i; // 연결 확인에는 쓰지만 AI가 부를 일은 없다
// 쓸 것 고르기. wanted가 있으면 그 이름만, 없으면 읽기 가운데 그 일에 맞는 것부터.
function chooseTools(api, { wanted = [], kind = '' } = {}) {
  const usable = api.items.filter((x) => !x.no);
  const missing = wanted.filter((w) => !usable.some((x) => x.tool.name.toLowerCase() === w.toLowerCase()));
  const word = WORDS[kind] || WORDS[''];
  const rank = (x) => (word.test(`${x.tool.name} ${x.tool.path} ${x.tags}`) ? 0 : 1) + (x.tool.path.split('/').length > 5 ? 1 : 0);
  const picked = wanted.length ? usable.filter((x) => wanted.some((w) => w.toLowerCase() === x.tool.name.toLowerCase()))
    : usable.filter((x) => x.auto && !HEALTH.test(x.tool.path)).map((x, i) => ({ x, i })).sort((a, b) => rank(a.x) - rank(b.x) || a.i - b.i).slice(0, MAX_AUTO).map((v) => v.x);
  const tools = picked.map((x) => ({ name: x.tool.name, description: x.tool.description, risk: x.read ? 'read' : 'external', ...Object.fromEntries(Object.entries(x.tool).filter(([k]) => !['name', 'description'].includes(k))) }));
  // 도구마다 되풀이되는 헤더는 연결에 한 번만 적는다. 값이 정해지지 않은 것은 사람에게 묻는다.
  const fixed = {};
  const secretHeaders = new Set();
  const ask = new Set();
  for (const h of picked.flatMap((x) => x.headers)) {
    if (isSecretName(h.name)) secretHeaders.add(h.name);
    else if (h.need && h.value !== undefined) fixed[h.name] = String(h.value);
    else if (h.need) ask.add(h.name);
  }
  return { picked, tools, missing, left: usable.filter((x) => x.auto && !HEALTH.test(x.tool.path)).length - picked.filter((x) => x.auto).length, headers: fixed, secretHeaders: [...secretHeaders], ask: [...ask] };
}
// 연결 확인에 쓸 길: 값 없이 부를 수 있는 읽기.
const testPath = (api) => api.items.filter((x) => x.auto && !x.tool.path.includes('{') && !x.tool.parameters.required?.length)
  .sort((a, b) => Number(/health|ping|status|\bme\b|version/i.test(b.tool.path)) - Number(/health|ping|status|\bme\b|version/i.test(a.tool.path)))[0]?.tool.path;

module.exports = { readApi, chooseTools, testPath };
