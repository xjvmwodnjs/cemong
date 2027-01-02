'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { secureUrl, oauthConfig } = require('./oauthConfig');
const { storeTools } = require('./storeTools');
const { tokenConfig, tokenSlots } = require('./tokenConfig');
const { webConfig, checkWebEntry } = require('./webConfig');
const { servedRaw } = require('./served');
const { llmConfig, imageConfig } = require('./llmConfig');
const { normalizeDb } = require('./db');
const PURPOSES = ['ledger', 'llm', 'vision']; // 도구로 보이지 않는 연결: 과제 장부 저장소, 대화에 쓰는 사내 LLM API, 그림을 보는 이미지 모델
const AI = ['llm', 'vision'];
const { validParameters } = require('./parameters');
const { apiTools, validPath, overlapsTest, safeSegment, token } = require('./apiTools');

const object = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const identifier = /^[a-zA-Z0-9_-]{1,80}$/;
const envName = /^[A-Za-z_][A-Za-z_0-9]*$/;
const risks = ['read', 'write', 'external', 'off'];
const SECURE_LOGINS = ['oauth', 'windows', 'token', 'web', 'sso']; // 로그인이 새지 않게 https(또는 내 PC)만
const LEDGER_TOOLS = ['segments', 'read', 'append', 'replace', 'info', 'save_info']; // specs/ledger-storage.json
const headerName = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
const forbiddenTransportHeader = /^(host|set-cookie|content-.*|connection|transfer-encoding|upgrade|accept|origin|referer|proxy-.*|sec-.*|mcp-.*)$/i;
const forbiddenAuthHeader = /^(host|cookie|set-cookie|content-.*|connection|transfer-encoding|upgrade|accept|origin|referer|proxy-.*|sec-.*|mcp-.*)$/i;
const forbiddenEnv = /^(PATH|PATHEXT|COMSPEC|SYSTEMROOT|WINDIR|NODE_OPTIONS|ELECTRON_RUN_AS_NODE|LD_PRELOAD|LD_LIBRARY_PATH|DYLD_.*)$/i;
const envRef = /\{env:[^}]+\}/i;

function canonical(v) {
  if (Array.isArray(v)) return v.map(canonical);
  if (!object(v)) return v;
  return Object.fromEntries(Object.keys(v).sort().map((k) => [k, canonical(v[k])]));
}

const hash = (value) => createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
const byName = (a, b) => a.name.localeCompare(b.name, 'en') || (a.name < b.name ? -1 : Number(a.name > b.name));

function canonicalParameters(schema) {
  if (!object(schema)) return schema;
  return Object.fromEntries(Object.entries(schema).map(([key, value]) => {
    if (['required', 'enum', 'type'].includes(key) && Array.isArray(value)) {
      return [key, value.map(canonical).sort((a, b) => {
        const left = JSON.stringify(a);
        const right = JSON.stringify(b);
        return left < right ? -1 : Number(left > right);
      })];
    }
    if (['properties', 'patternProperties', '$defs', 'definitions', 'dependentSchemas'].includes(key) && object(value)) {
      return [key, Object.fromEntries(Object.entries(value).map(([name, sub]) => [name, canonicalParameters(sub)]))];
    }
    if (['allOf', 'anyOf', 'oneOf', 'prefixItems'].includes(key) && Array.isArray(value)) {
      return [key, value.map(canonicalParameters)];
    }
    if (['items', 'additionalProperties', 'contains', 'not', 'if', 'then', 'else',
      'propertyNames', 'unevaluatedItems', 'unevaluatedProperties'].includes(key)) {
      return [key, canonicalParameters(value)];
    }
    return [key, value];
  }));
}

function canonicalTools(tools) {
  return tools.map((tool) => ({ ...tool, parameters: canonicalParameters(tool.parameters) })).sort(byName);
}
const validCommand = (command) => typeof command === 'string' && !/[\0\r\n]/.test(command) &&
  (/\.exe$/i.test(command) || (path.isAbsolute(command) && /^(node|python[0-9.]*)$/i.test(path.basename(command))));

// 비밀값이 들어가기 쉬운 헤더·환경 변수 이름은 설정 파일에 평문 저장을 막는다.
function isSecretName(name) {
  return /(?:authorization|token|secret|password|passwd|cookie|credential|bearer|apikey|api[-_]?key|private[-_]?key|access[-_]?key|session[-_]?id)/i.test(name) ||
    /(?:^|[-_])(?:auth|key|pass|pwd|cred|sig|jwt)(?:$|[-_])/i.test(name) ||
    /(?:Auth|Key|Pass|Pwd|Token|Secret|Cookie|Cred)$/.test(name);
}

function address(value, field, check) {
  check(typeof value === 'string', field, '올바른 주소를 넣어줘');
  let url;
  try { url = new URL(value); } catch { check(false, field, '올바른 주소를 넣어줘'); }
  check(typeof value === 'string' && /^https?:$/.test(url.protocol) && !url.username && !url.password && !url.hash && !url.search,
    field, '아이디, 비밀번호, 쿼리가 없는 HTTP 주소를 넣어줘');
  return url;
}

function authConfig(v, check, kind) {
  if (v === undefined) return { type: 'none' };
  check(object(v) && ['none', 'bearer', 'basic', 'header', 'oauth', 'windows', 'token', 'web', 'sso'].includes(v.type), 'auth.type', '인증 방식을 확인해 줘');
  if (v.type === 'oauth') return oauthConfig(v, check, address);
  if (v.type === 'token') return tokenConfig(v, check, { address, headerName, forbiddenHeader: forbiddenAuthHeader, isSecretName });
  if (v.type === 'web') {
    check(kind === 'api', 'auth.type', '웹 로그인(web)은 api 연결에만 쓸 수 있어');
    return webConfig(v, check, { address, validPath });
  }
  if (v.type === 'windows' || v.type === 'sso') {
    check(Object.keys(v).every((k) => k === 'type'), 'auth', `${v.type} 인증에는 다른 값을 넣지 않아`);
    return { type: v.type };
  }
  check(Object.keys(v).every((k) => k === 'type' || k === 'header'), 'auth', '인증 값은 설정에서 따로 넣어줘');
  if (v.type !== 'header') return { type: v.type };
  check(typeof v.header === 'string' && headerName.test(v.header) && !forbiddenAuthHeader.test(v.header),
    'auth.header', '쓸 수 있는 인증 헤더 이름을 넣어줘');
  return { type: 'header', header: v.header };
}

// auth, headers, secretHeaders를 합쳐 고정 헤더와 비밀 헤더 슬롯을 분리한다.
function parseHttpHeaders(raw, auth, imported, check) {
  const headers = {};
  const secretSpecs = [];
  const importedSecrets = [];
  const used = new Set();
  const reserve = (name, field) => {
    const lower = name.toLowerCase();
    check(!used.has(lower), field, '같은 헤더 이름이 이미 쓰이고 있어');
    used.add(lower);
  };

  if (['oauth', 'windows', 'web', 'sso'].includes(auth.type)) reserve('Authorization', 'auth');
  if (auth.type === 'web') reserve('Cookie', 'auth');
  if (auth.type === 'token') { reserve(auth.header, 'auth.header'); secretSpecs.push(...tokenSlots(auth)); }
  if (auth.type === 'bearer') {
    reserve('Authorization', 'auth');
    secretSpecs.push({ name: 'Authorization', label: 'Authorization (Bearer)', kind: 'bearer' });
  } else if (auth.type === 'basic') {
    reserve('Authorization', 'auth');
    secretSpecs.push({ name: 'Authorization', label: 'Authorization (Basic)', kind: 'basic' });
  } else if (auth.type === 'header') {
    reserve(auth.header, 'auth.header');
    secretSpecs.push({ name: auth.header, label: auth.header, kind: 'header', header: auth.header });
  }

  if (raw.secretHeaders !== undefined) {
    check(Array.isArray(raw.secretHeaders), 'secretHeaders', '헤더 이름 목록을 넣어줘');
    for (const h of raw.secretHeaders) {
      check(typeof h === 'string' && headerName.test(h) && !forbiddenTransportHeader.test(h),
        'secretHeaders', '쓸 수 있는 비밀 헤더 이름을 넣어줘');
      reserve(h, 'secretHeaders');
      secretSpecs.push({ name: h, label: h, kind: 'header', header: h });
    }
  }

  if (raw.headers !== undefined) {
    check(object(raw.headers), 'headers', '객체를 넣어줘');
    for (const [k, v] of Object.entries(raw.headers)) {
      check(headerName.test(k) && !forbiddenTransportHeader.test(k), 'headers.' + k, '쓸 수 있는 헤더 이름을 넣어줘');
      check(typeof v === 'string' && !/[\r\n\0]/.test(v), 'headers.' + k, '헤더 값을 확인해 줘');
      const hasEnvRef = envRef.test(v);
      const isPlaceholder = v === '{secret}';
      const secretLike = isSecretName(k);
      if (isPlaceholder || hasEnvRef || (imported && secretLike)) {
        reserve(k, 'headers.' + k);
        const isAuth = /^authorization$/i.test(k);
        const kind = isAuth && /^Bearer\s+/i.test(v) ? 'bearer' : isAuth && /^Basic\s+/i.test(v) ? 'basic' : 'header';
        const label = kind === 'bearer' ? k + ' (Bearer)' : kind === 'basic' ? k + ' (Basic)' : k;
        secretSpecs.push(kind === 'header' ? { name: k, label, kind, header: k } : { name: k, label, kind });
        if (!isPlaceholder) importedSecrets.push(k);
      } else {
        check(!secretLike, 'headers.' + k, '비밀값처럼 보이는 헤더는 값을 저장하지 말고 auth나 secretHeaders를 쓴 뒤 설정의 비밀값 칸에 넣어줘');
        reserve(k, 'headers.' + k);
        headers[k] = v;
      }
    }
  }

  return { headers, secretSpecs, importedSecrets };
}

// env, environment, secretEnv에서 일반 환경 변수와 비밀 환경 변수 슬롯을 분리한다.
function parseStdioEnv(raw, imported, check) {
  const env = {};
  const secretSpecs = [];
  const importedSecrets = [];
  const used = new Set();
  const reserve = (name, field) => {
    const upper = name.toUpperCase();
    check(!used.has(upper), field, '같은 환경 변수 이름이 이미 쓰이고 있어');
    used.add(upper);
  };

  if (raw.secretEnv !== undefined) {
    check(Array.isArray(raw.secretEnv), 'secretEnv', '환경 변수 이름 목록을 넣어줘');
    for (const key of raw.secretEnv) {
      check(typeof key === 'string' && envName.test(key) && !forbiddenEnv.test(key),
        'secretEnv', '쓸 수 있는 환경 변수 이름을 넣어줘');
      reserve(key, 'secretEnv');
      secretSpecs.push({ name: key, label: key, kind: 'env', env: key });
    }
  }

  const rawEnv = raw.env ?? (imported ? raw.environment : undefined);
  if (rawEnv !== undefined) {
    check(object(rawEnv), 'env', '환경 변수 객체를 넣어줘');
    for (const [k, v] of Object.entries(rawEnv)) {
      check(envName.test(k) && !forbiddenEnv.test(k) && typeof v === 'string' && !v.includes('\0'),
        'env.' + k, '환경 변수 이름과 값을 확인해 줘');
      const hasEnvRef = envRef.test(v);
      const isPlaceholder = v === '{secret}';
      const secretLike = isSecretName(k);
      if (isPlaceholder || hasEnvRef || (imported && secretLike)) {
        reserve(k, 'env.' + k);
        secretSpecs.push({ name: k, label: k, kind: 'env', env: k });
        if (!isPlaceholder) importedSecrets.push(k);
      } else {
        check(!secretLike, 'env.' + k, '비밀값처럼 보이는 환경 변수는 값을 저장하지 말고 secretEnv나 {secret}을 쓴 뒤 설정의 비밀값 칸에 넣어줘');
        reserve(k, 'env.' + k);
        env[k] = v;
      }
    }
  }

  return { env, secretSpecs, importedSecrets };
}

function normalize(raw, kind, source, at, imported) {
  const id = object(raw) && typeof raw.id === 'string' && identifier.test(raw.id) ? raw.id.toLowerCase() : '';
  const check = (ok, field, reason) => {
    if (!ok) throw new Error(at + (id ? ' (' + id + ')' : '') + ' · ' + field + ' — ' + reason);
  };
  check(object(raw) && id, 'id', '영문, 숫자, 밑줄, 하이픈으로 이름을 넣어줘');
  check(raw.label === undefined || (typeof raw.label === 'string' && raw.label.trim()), 'label', '표시 이름을 확인해 줘');
  check(raw.for === undefined || (PURPOSES.includes(raw.for) && kind === 'api'), 'for', '"ledger", "llm", "vision"만 쓸 수 있고, api 연결에만 적을 수 있어');
  check(raw.auth?.type !== 'sso' || raw.for === 'ledger', 'auth.type', '"sso"는 과제 저장 서버(for: "ledger")에만 쓸 수 있어');
  const e = { id, label: raw.label?.trim() || id, kind, source, auth: authConfig(raw.auth, check, kind), ...(raw.for ? { purpose: raw.for } : {}) };
  if (raw.timeoutSec !== undefined) {
    check(typeof raw.timeoutSec === 'number' && Number.isFinite(raw.timeoutSec) && raw.timeoutSec >= 1 && raw.timeoutSec <= 300,
      'timeoutSec', '1에서 300 사이의 초 값을 넣어줘');
    e.timeoutSec = raw.timeoutSec;
  }

  let importedSecrets = [];
  if (kind === 'api') {
    check(raw.env === undefined && raw.secretEnv === undefined, 'env', 'API 연결에는 환경 변수를 쓸 수 없어');
    e.baseUrl = address(raw.baseUrl, 'baseUrl', check).href;
    check(!SECURE_LOGINS.includes(e.auth.type) || secureUrl(new URL(e.baseUrl)), 'baseUrl', '로그인 연결은 https 주소만 쓸 수 있어 (http는 내 PC 주소만 돼)');
    if (e.auth.type === 'oauth') {
      check(Boolean(e.auth.authServer && e.auth.clientId && e.auth.scopes?.length), 'auth', 'REST API 로그인(oauth)에는 authServer, clientId, scopes를 모두 넣어줘');
    }
    if (raw.test !== undefined) {
      check(validPath(raw.test, false), 'test', '슬래시로 시작하는 확인 경로를 넣어줘');
      e.test = raw.test;
    }
    const h = parseHttpHeaders(raw, e.auth, false, check);
    e.headers = h.headers;
    e.secretSpecs = h.secretSpecs;
    importedSecrets = h.importedSecrets;
    if (AI.includes(e.purpose)) {
      check(e.auth.type !== 'web', 'auth.type', '대화에 쓰는 API에는 웹 로그인을 쓸 수 없어');
      check(raw.tools === undefined || (Array.isArray(raw.tools) && !raw.tools.length), 'tools', '대화에 쓰는 API에는 도구를 넣지 않아. 다른 기능은 연결을 따로 만들어줘');
      e.chat = llmConfig(raw, check, { validPath });
      const image = imageConfig(raw, check, { validPath }, e.chat);
      if (image) e.image = image;
    }
    e.tools = AI.includes(e.purpose) ? [] : canonicalTools(apiTools(raw.for === 'ledger' ? storeTools(raw.tools, raw.auth) : raw.tools, check, { identifier, risks }));
    if (e.purpose === 'ledger') {
      const missing = LEDGER_TOOLS.filter((name) => !e.tools.some((t) => t.name === name && t.risk !== 'off'));
      check(!missing.length, 'tools', '과제 장부 저장소에는 도구가 더 필요해: ' + missing.join(', '));
    }
    if (e.test) {
      const overlap = e.tools.find((tool) => tool.risk !== 'read' && overlapsTest(e.test, tool.path));
      check(!overlap, 'test', overlap?.name + ' 도구의 경로와 겹쳐. 다른 확인 경로를 넣어줘');
    }
    checkWebEntry(e, check);
  } else if (kind === 'db') {
    // db 연결의 검사는 db.js가 한다. origin·binding·target도 그 결과를 그대로 쓴다.
    Object.assign(e, normalizeDb(raw, check));
    e.tools = canonicalTools(e.tools);
  } else {
    check((raw.url !== undefined) !== (raw.command !== undefined), 'url/command', '주소와 실행 명령 중 하나만 넣어줘');
    if (raw.url !== undefined) {
      check(raw.env === undefined && raw.environment === undefined && raw.secretEnv === undefined, 'env', '원격 MCP에는 환경 변수를 쓸 수 없어');
      e.url = address(raw.url, 'url', check).href;
      check(!SECURE_LOGINS.includes(e.auth.type) || secureUrl(new URL(e.url)), 'url', '로그인 연결은 https 주소만 쓸 수 있어 (http는 내 PC 주소만 돼)');
      const h = parseHttpHeaders(raw, e.auth, imported, check);
      e.headers = h.headers;
      e.secretSpecs = h.secretSpecs;
      importedSecrets = h.importedSecrets;
    } else {
      const [command, ...extra] = Array.isArray(raw.command) && imported ? raw.command : [raw.command];
      const args = raw.args === undefined ? extra : raw.args;
      check(validCommand(command), 'command', 'exe 파일이나 node·python의 절대 경로를 넣어줘');
      check(Array.isArray(args) && args.every((v) => typeof v === 'string' && !v.includes('\0')), 'args', '글자 목록을 넣어줘');
      check(e.auth.type === 'none' && raw.headers === undefined && raw.secretHeaders === undefined, 'auth', '실행 프로그램에는 env나 secretEnv로 키를 지정해 줘');
      e.command = command;
      e.args = args;
      const envParsed = parseStdioEnv(raw, imported, check);
      e.env = envParsed.env;
      e.secretSpecs = envParsed.secretSpecs;
      e.envKeys = envParsed.secretSpecs.map((s) => s.env);
      importedSecrets = envParsed.importedSecrets;
    }
    const tools = raw.tools ?? {};
    check(object(tools) && Object.values(tools).every((r) => risks.includes(r)), 'tools', '도구별로 read, write, external, off 중 하나를 넣어줘');
    e.tools = tools;
  }

  if (e.command) Object.assign(e, { origin: '', binding: hash([e.command, e.args]), target: [e.command, ...e.args].map((v) => JSON.stringify(v)).join(' ') });
  else if (kind !== 'db') {
    const url = new URL(e.url || e.baseUrl);
    // 루트 경로의 슬래시는 생략해도 같은 주소다.
    // 비밀값은 토큰 서버로도 가므로 그 주소까지 묶어 둔다. 어느 쪽이든 바뀌면 비밀값을 다시 넣게 한다.
    const others = e.auth.type === 'token' ? [e.auth.tokenUrl] : [];
    const helpers = [...others, ...(e.auth.loginServers || [])].map((u) => new URL(u).host).filter((host) => host !== url.host);
    Object.assign(e, { origin: url.origin, binding: [url.origin + (url.pathname === '/' ? '' : url.pathname), ...others].join(' '),
      target: url.host + (helpers.length ? ` (로그인: ${[...new Set(helpers)].join(', ')})` : '') });
  }
  e.requiresSecret = e.secretSpecs.length > 0;
  if (importedSecrets.length) e.importedSecrets = importedSecrets;
  e.fingerprint = hash(e);
  return e;
}

function loadConnections(teamFiles, file, served) {
  const entries = new Map();
  const errors = [];
  const secretNotices = new Map(); // 비밀값을 넣고 나면 사라져야 하는 안내
  for (const [filename, source] of [...teamFiles.map((f) => [f, 'team']), [file, 'mine']]) {
    let json;
    const label = source === 'team' ? '팀 connections.json' : '개인 connections.json';
    try {
      const stat = fs.statSync(filename);
      if (!stat.isFile() || stat.size > 2 * 1024 * 1024) throw new Error();
      json = JSON.parse(fs.readFileSync(filename, 'utf8').replace(/^\uFEFF/, ''));
    } catch (e) {
      if (e.code !== 'ENOENT') errors.push(label + ' · 파일 형식이나 크기를 확인해 줘.');
      continue;
    }
    if (!object(json) || (json.schema !== undefined && json.schema !== 1)) {
      errors.push(label + ' · schema는 1이어야 해.');
      continue;
    }
    for (const kind of ['mcp', 'api', 'db']) {
      const raw = json[kind] ?? (kind === 'mcp' ? json.mcpServers : undefined) ?? [];
      const imported = kind === 'mcp' && object(raw);
      const list = imported ? Object.entries(raw).map(([id, v]) => ({ ...(object(v) ? v : {}), id })) : raw;
      if (!Array.isArray(list)) { errors.push(label + ' · ' + kind + ' 목록을 확인해 줘.'); continue; }
      for (const [i, entry] of list.entries()) {
        const at = label + ' · ' + kind + '[' + (i + 1) + ']';
        try {
          const e = normalize(entry, kind, source, at, imported);
          if (entries.has(e.id)) throw new Error(at + ' (' + e.id + ') · id가 이미 쓰이고 있어.');
          entries.set(e.id, e);
          if (e.importedSecrets?.length) {
            const text = at + ' (' + e.id + ') · 비밀 값은 가져오지 않았어. 설정에서 다음 비밀값을 넣어줘: ' + e.importedSecrets.join(', ');
            errors.push(text);
            secretNotices.set(text, e.id);
          }
        } catch (e) { errors.push(e.message); }
      }
    }
  }
  // 과제 저장 서버가 이어 둔 것. 같은 이름을 여기 적어 두었으면 적어 둔 것을 쓴다.
  for (const { kind, raw } of servedRaw(served, [...entries.values()].find((e) => e.purpose === 'ledger'))) {
    try { const e = normalize(raw, kind, 'team', '서버에서 이은 연결', false); if (!entries.has(e.id)) entries.set(e.id, { ...e, relay: true }); } catch (e) { errors.push(e.message); }
  }
  return { entries, errors, secretNotices };
}

module.exports = { loadConnections, normalize, hash, canonicalTools, validCommand, validParameters, safeSegment, isSecretName, identifier, token, secureUrl };
