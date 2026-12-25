'use strict';
// 주소 하나가 무엇이고 어떻게 로그인하는지 알아낸다. 답의 내용은 정체를 가리는 데만 쓰고 남기지 않는다.
const { readApi } = require('../align/openapi');

const NAMES = {
  openapi: 'API 문서(Swagger/OpenAPI)', oidc: '회사 로그인 서버(OIDC)', llm: 'LLM API(OpenAI 모양)', mcp: 'MCP 서버', confluence: '위키(Confluence)', jira: '이슈(Jira)',
  exchange: '메일(Exchange)', sharepoint: '문서(SharePoint)', gitlab: '소스 저장소(GitLab)', mattermost: '메신저(Mattermost)', web: '웹 화면'
};
const PRODUCTS = ['confluence', 'jira', 'exchange', 'sharepoint', 'gitlab', 'mattermost'];
// 서버 이름과 길에 있는 말로 무엇부터 물어볼지 정한다.
const HINTS = {
  openapi: /api|swagger|gateway|gw/i, oidc: /sso|login|auth|adfs|realms|\bidp\b|account/i, llm: /llm|gpt|genai|model|\bai\b/i, mcp: /mcp/i,
  confluence: /wiki|confluence|\bdocs?\b/i, jira: /jira|issue|voc/i, exchange: /mail|ews|owa|exchange|outlook/i, mattermost: /chat|mattermost|messenger/i
};
const WELL = '/.well-known/openid-configuration';
const LOGIN_PATH = /log-?in|sign-?in|sso|auth/i;

const object = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const jsonOf = (r) => { try { return JSON.parse(r.text.replace(/^\uFEFF/, '')); } catch { return null; } };
const isHtml = (r) => r.ok && /html/i.test(r.type);
const within = (text, base) => { try { const u = new URL(text, base); return u.origin === new URL(base).origin && !u.pathname.startsWith('//') ? u.pathname + u.search : ''; } catch { return ''; } };
const texts = (list) => (Array.isArray(list) ? list.filter((x) => typeof x === 'string') : []);

// Swagger 화면과 설정 파일에 적힌 문서 위치. 같은 서버의 것만 본다.
function docPaths(r, url) {
  const j = isHtml(r) ? null : jsonOf(r);
  const found = isHtml(r) ? [...r.text.matchAll(/(?:url|configUrl)\\?["']?\s*:\s*\\?["']([^"'\\]{1,300})\\?["']/gi)].map((m) => m[1])
    : [j?.url, ...(Array.isArray(j) ? j : Array.isArray(j?.urls) ? j.urls : []).map((x) => x?.url || x?.location)];
  return [...new Set(texts(found).map((x) => within(x, url)).filter((p) => /swagger|api-?docs|openapi/i.test(p)))].slice(0, 3);
}

// 물어볼 것들. 앞의 것일수록 그럴듯하다.
function plan(url, first) {
  const here = url.pathname.replace(/\/+$/, '');
  const bases = [...new Set([/^\/[^/]+/.exec(here)?.[0] || '', ''])]; // 하위 경로에 깔린 앱(/confluence, /jira)
  const list = [];
  const add = (kind, tier, ...paths) => { for (const p of paths) if (!list.some((x) => x.path === p)) list.push({ kind, path: p, tier }); };
  add('openapi', -9, ...docPaths(first, url));
  const realm = /^.*\/realms\/[^/]+/.exec(url.pathname)?.[0];
  if (realm) add('oidc', -9, realm + WELL);
  if (/^\/adfs/i.test(here)) add('oidc', -9, `/adfs${WELL}`);
  if (here && !isHtml(first)) { add('oidc', 1, here + WELL); add('llm', 0, `${here}/models`); }
  add('openapi', 0, '/v3/api-docs', '/openapi.json');
  add('oidc', 0, WELL);
  add('llm', 0, '/v1/models');
  add('mcp', 0, '/.well-known/oauth-protected-resource');
  for (const b of bases) { add('confluence', 0, `${b}/rest/api/space?limit=1`); add('jira', 0, `${b}/rest/api/2/serverInfo`); }
  add('exchange', 0, '/ews/exchange.asmx');
  add('mattermost', 1, '/api/v4/system/ping');
  add('mcp', 1, '/mcp');
  for (const b of bases) add('openapi', 1, `${b}/v3/api-docs`, `${b}/openapi.json`, `${b}/swagger.json`, `${b}/swagger/v1/swagger.json`, `${b}/v2/api-docs`, `${b}/swagger-resources`);
  const text = url.hostname + url.pathname;
  return list.map((x, i) => ({ ...x, i, w: x.tier - (HINTS[x.kind]?.test(text) ? 5 : 0) })).sort((a, b) => a.w - b.w || a.i - b.i);
}

// 머리말과 첫 화면만으로 아는 제품
function fromHeaders(r) {
  const h = r.headers;
  const page = isHtml(r) ? r.text.slice(0, 200000) : '';
  return [
    [h['x-confluence-request-time'] || /name="confluence-(?:base-url|context-path)"/.test(page), 'confluence'],
    [h['x-arequestid'] || /name="application-name" content="JIRA"/i.test(page), 'jira'],
    [h['x-owa-version'] || h['x-feserver'], 'exchange'], [h.microsoftsharepointteamservices, 'sharepoint'],
    [h['x-gitlab-meta'] || /content="GitLab"/.test(page), 'gitlab']
  ].filter(([hit]) => hit).map(([, kind]) => kind);
}

// 답 하나가 무엇의 증거인지. guarded는 무엇을 물어도 로그인부터 시키는 서버라 401이 증거가 되지 못한다는 뜻이다.
function judge(kind, r, path, { guarded, hinted, known }) {
  const j = jsonOf(r);
  const yes = (more) => ({ kind, sure: true, path, ...more });
  const maybe = (more) => ({ kind, sure: false, path, ...more });
  const locked = [401, 403].includes(r.status);
  const base = path.replace(/\/rest\/.*$/, '');
  if (kind === 'openapi') return object(j) && (j.openapi || j.swagger) && object(j.paths) ? yes({ doc: r.text }) : null;
  if (kind === 'oidc') {
    if (!object(j) || typeof j.issuer !== 'string' || typeof j.token_endpoint !== 'string') return null;
    return yes({ about: { issuer: j.issuer, token: j.token_endpoint, grants: j.grant_types_supported ? texts(j.grant_types_supported) : null, pkce: texts(j.code_challenge_methods_supported), scopes: texts(j.scopes_supported).slice(0, 20) } });
  }
  if (kind === 'llm') {
    if (Array.isArray(j?.data) && j.data.length && j.data.every((m) => typeof m?.id === 'string')) return yes({ models: j.data.map((m) => m.id) });
    return locked && object(j) && (!guarded || hinted) ? maybe() : null;
  }
  if (kind === 'mcp') {
    if (path.startsWith('/.well-known')) return Array.isArray(j?.authorization_servers) ? yes({ path: j.resource ? within(String(j.resource), r.url).replace(/^\/$/, '') : '', servers: texts(j.authorization_servers) }) : null;
    if (/resource_metadata/i.test(r.headers['www-authenticate'] || '')) return yes();
    return (r.status === 405 && /post/i.test(r.headers.allow || '')) || /event-stream/i.test(r.type) || j?.jsonrpc === '2.0' ? maybe() : null;
  }
  // 제품은 머리말로 먼저 알 수 있다. 그때는 이 길이 진짜 있는지만 보면 앱이 깔린 자리를 안다.
  if (kind === 'confluence') return (Array.isArray(j?.results) && object(j._links)) || (known && locked) ? yes({ base }) : null;
  if (kind === 'jira') return (typeof j?.version === 'string' && typeof j?.baseUrl === 'string') || (known && locked) ? yes({ base }) : null;
  if (kind === 'exchange') return r.status === 401 && r.headers['www-authenticate'] && (!guarded || hinted) ? maybe() : null;
  if (kind === 'mattermost') return typeof j?.status === 'string' && 'ActiveSearchBackend' in j ? yes() : null;
  return null;
}

// 모든 답의 머리말과 "다른 곳으로 가라"는 답에서 로그인 방식을 읽는다.
function loginWays(seen, origin) {
  const ways = new Set();
  const servers = new Set();
  let saml = false;
  for (const r of seen) {
    if (!r.ok) continue;
    const ask = String(r.headers['www-authenticate'] || '');
    if (/negotiate|ntlm/i.test(ask)) ways.add('Windows');
    if (/bearer/i.test(ask)) ways.add(/resource_metadata/i.test(ask) ? '회사 로그인' : '키');
    if (/basic/i.test(ask)) ways.add('아이디와 비밀번호');
    const sent = [301, 302, 303, 307, 308].includes(r.status) && r.location ? new URL(r.location) : null;
    const form = isHtml(r) && /SAMLRequest/i.test(r.text) ? /<form[^>]+action="(https?:[^"]+)"/i.exec(r.text)?.[1].replace(/&(?:amp|#x26);/g, '&') : '';
    const to = form ? new URL(form) : sent;
    if (!to || !/^https?:$/.test(to.protocol)) continue;
    // http를 https로, www를 붙이는 식의 이사는 로그인이 아니다.
    const here = new URL(origin);
    const moved = to.hostname.replace(/^www\./, '') === here.hostname.replace(/^www\./, '') && (to.protocol !== here.protocol || to.port === here.port);
    if (moved && !form && !LOGIN_PATH.test(to.pathname)) continue;
    ways.add('웹 로그인');
    if (!moved) servers.add(to.origin);
    if (form || /SAMLRequest|\/saml/i.test(to.href)) saml = true;
  }
  return { ways: [...ways], servers: [...servers], saml };
}

function readDoc(text, origin) {
  try {
    const api = readApi(text);
    return { text, title: api.title, login: api.login, base: api.base(origin), all: api.items.length, reads: api.items.filter((x) => x.read && !x.no).length };
  } catch { return { text, title: '', login: {}, base: '', all: 0, reads: 0 }; }
}

// expect는 사람이 말해 준 종류다. 무엇을 물어도 로그인부터 시키는 서버에서는 그 말이 가장 큰 단서다.
async function identify(address, getter, { expect = '' } = {}) {
  const url = new URL(address);
  const out = { address: url.origin + (url.pathname === '/' ? '' : url.pathname), origin: url.origin, kinds: [], login: { ways: [], servers: [], saml: false }, tried: [], error: '', doc: null, note: '' };
  const seen = [];
  const found = new Map();
  const put = (x) => { if (!x) return; const old = found.get(x.kind); if (!old || x.sure || !old.sure) found.set(x.kind, { ...old, ...x, path: x.path || old?.path || '/mcp', sure: x.sure || Boolean(old?.sure) }); };
  const look = async (path) => {
    const r = await getter.get(path);
    if (r.code === 'LIMIT') return null;
    out.tried.push({ path, status: r.status || r.code });
    seen.push(r);
    if (r.ok) { r.url = url.origin + path; for (const kind of fromHeaders(r)) put({ kind, sure: true, path }); }
    return r;
  };
  const first = await look(url.pathname);
  if (!first.ok) { out.error = first.error; return out; }
  const text = url.hostname + url.pathname;
  const guarded = [401, 403].includes(first.status);
  const check = (kind, r, path) => put(judge(kind, r, path, { guarded, hinted: kind === expect || Boolean(HINTS[kind]?.test(text)), known: Boolean(found.get(kind)?.sure) }));
  for (const kind of ['openapi', 'oidc', 'llm', 'mcp']) check(kind, first, url.pathname);
  const steps = plan(url, first).sort((a, b) => Number(b.kind === expect) - Number(a.kind === expect));
  // 정체를 알아도 맞춤표에 적을 것(깔린 자리, 로그인 서버)을 모르면 더 물어본다.
  const lacks = { confluence: 'base', jira: 'base', mcp: 'servers' };
  const done = (kind) => { const x = found.get(kind); return x?.sure && !(lacks[kind] && x[lacks[kind]] === undefined); };
  const guide = /resource_metadata="?([^",\s]+)/i.exec(first.headers['www-authenticate'] || '')?.[1];
  if (guide && within(guide, url).startsWith('/.well-known')) steps.unshift({ kind: 'mcp', path: within(guide, url) });
  while (steps.length && getter.left() > 0) {
    const step = steps.shift();
    if (done(step.kind) || out.tried.some((t) => t.path === step.path)) continue;
    // 무슨 제품인지 알면 다른 제품의 길은 묻지 않는다.
    const product = PRODUCTS.find((p) => found.get(p)?.sure);
    if (product && step.kind !== product) continue;
    const r = await look(step.path);
    if (!r) break;
    if (!r.ok) continue;
    check(step.kind, r, step.path);
    if (step.kind === 'openapi' && !found.has('openapi')) steps.unshift(...docPaths(r, url.origin + step.path).map((path) => ({ kind: 'openapi', path })));
  }
  out.note = getter.stopped();
  out.doc = found.has('openapi') ? readDoc(found.get('openapi').doc, url.origin) : null;
  out.kinds = [...found.values()].map(({ doc, ...x }) => ({ ...x, name: NAMES[x.kind] }));
  if (!out.kinds.length && (isHtml(first) || first.location)) out.kinds = [{ kind: 'web', name: NAMES.web, sure: true, path: url.pathname }];
  out.login = loginWays(seen, url.origin);
  return out;
}

module.exports = { identify, NAMES };
