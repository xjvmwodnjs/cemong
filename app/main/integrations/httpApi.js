'use strict';
const { randomUUID } = require('node:crypto');
const { safeSegment, token } = require('./schema');

const LIMIT = 2 * 1024 * 1024;
const LEDGER_LIMIT = 16 * 1024 * 1024 + 4096;
const DEFAULT_CONNECT_TIMEOUT_MS = 15000;
const DEFAULT_CALL_TIMEOUT_MS = 60000;

class ConnectionError extends Error {
  constructor(message, status, fatal = false) {
    super(message);
    this.status = status;
    this.fatal = fatal;
  }
}

function httpError(status) {
  let message = '서버가 요청을 받지 않았어. 연결 설정을 확인해 줘.';
  if ([401, 403].includes(status)) message = '인증이나 권한을 확인해 줘.';
  else if (status === 404) message = '서버에서 그 경로를 찾지 못했어. 연결 주소를 확인해 줘.';
  else if ([409, 422].includes(status)) message = '요청 값이 맞지 않거나 서버의 현재 상태와 충돌해. 입력을 확인해 줘.';
  else if (status === 429) message = '요청이 너무 많아. 잠시 뒤에 다시 해줘.';
  else if (status >= 500) message = '서버에 문제가 생겼어. 잠시 뒤에 다시 해줘.';
  return new ConnectionError(message, status, status >= 500);
}

function friendly(error) {
  if (error instanceof ConnectionError) return error.message;
  const code = String(error?.cause?.code || error?.code || '') + ' ' + String(error?.cause?.message || '') + ' ' + String(error?.message || '');
  if (error?.name === 'TimeoutError' || /TIMED?_?OUT/i.test(code)) return '서버 응답이 너무 늦어. 잠시 뒤에 다시 해줘.';
  if (error?.name === 'AbortError') return '요청을 중단했어.';
  if (/CERT|TLS|SSL|SELF_SIGNED|UNABLE_TO_VERIFY|DEPTH_ZERO/i.test(code)) return '서버 인증서를 확인하지 못했어. 사내 인증서 설정을 확인해 줘.';
  if (/DNS|NAME_NOT_RESOLVED|ENOTFOUND|EAI_AGAIN|PROXY|TUNNEL/i.test(code)) return '서버 주소나 프록시에 연결하지 못했어. 사내망 설정을 확인해 줘.';
  if (/REDIRECT/i.test(code)) return '서버가 다른 주소로 보내려고 했어. 연결 주소를 확인해 줘.';
  if (/ERR_(?:CONNECTION|ADDRESS|INTERNET|NETWORK)|ECONNREFUSED|ECONNRESET|EHOSTUNREACH|ENETUNREACH|ECONNABORTED|fetch failed/i.test(code)) return '서버에 연결하지 못했어. 주소와 서버 상태를 확인해 줘.';
  return '연결을 마치지 못했어. 서버 상태와 연결 설정을 확인해 줘.';
}

function lookupSecret(secretValues, name) {
  if (secretValues instanceof Map) return secretValues.get(name) || '';
  if (secretValues && typeof secretValues === 'object') return secretValues[name] || '';
  return typeof secretValues === 'string' ? secretValues : '';
}

// 고정 헤더의 {uuid}는 요청마다 새 번호가 된다. 게이트웨이가 요청 번호 헤더를 달라고 할 때 쓴다.
const fixedHeaders = (headers) => Object.fromEntries(Object.entries(headers || {}).map(([k, v]) => [k, v.replaceAll('{uuid}', () => randomUUID())]));

function authHeaders(entry, secretValues) {
  const out = fixedHeaders(entry?.headers);
  if (Array.isArray(entry?.secretSpecs)) {
    for (const spec of entry.secretSpecs) {
      if (spec.kind === 'env' || spec.kind === 'login') continue; // login은 토큰을 받을 때만 쓴다
      const value = lookupSecret(secretValues, spec.name);
      if (!value) throw new ConnectionError('설정에서 이 연결의 키를 넣어줘.');
      if (spec.kind === 'basic') out.Authorization = 'Basic ' + Buffer.from(value, 'utf8').toString('base64');
      else if (spec.kind === 'bearer') out.Authorization = 'Bearer ' + value;
      else out[spec.header] = value;
    }
    return out;
  }
  const { type, header } = entry?.auth || { type: 'none' };
  if (['none', 'windows', 'web'].includes(type)) return out;
  const secret = lookupSecret(secretValues, type === 'header' ? header : 'Authorization');
  if (!secret) throw new ConnectionError('설정에서 이 연결의 키를 넣어줘.');
  if (type === 'basic') out.Authorization = 'Basic ' + Buffer.from(secret, 'utf8').toString('base64');
  else if (type === 'bearer') out.Authorization = 'Bearer ' + secret;
  else out[header] = secret;
  return out;
}

// 자기 세션을 따로 갖는 연결(windows, web)만 include를 쓴다. 리다이렉트는 어느 연결이든 따라가지 않는다.
const credentialsFor = (entry) => (['windows', 'web'].includes(entry?.auth?.type) ? 'include' : 'omit');

async function request(fetch, url, options) {
  const credentials = options?.credentials === 'include' ? 'include' : 'omit';
  const response = await fetch(url, { ...options, credentials, redirect: 'error' });
  if (!response.ok) {
    response.body?.cancel().catch(() => {});
    throw httpError(response.status);
  }
  return response;
}

// 본문을 전부 메모리에 올리기 전에 크기를 확인한다.
async function* chunks(response, limit = LIMIT) {
  if (!response.body) return;
  const reader = response.body.getReader();
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return;
      total += value.byteLength;
      if (total > limit) throw new ConnectionError('서버 응답이 너무 커서 멈췄어.', undefined, true);
      yield Buffer.from(value);
    }
  } finally { reader.cancel().catch(() => {}); }
}

// Content-Type의 charset을 TextDecoder로 해석하고 모르는 이름이면 UTF-8로 읽는다.
function decodeResponse(buffer, contentType = '') {
  const match = /;\s*charset\s*=\s*(?:"([^"]+)"|([^;\s]+))/i.exec(contentType || '');
  const label = (match?.[1] || match?.[2] || '').trim();
  if (label) {
    try { return new TextDecoder(label).decode(buffer); } catch { /* 모르는 문자셋은 UTF-8로 읽는다. */ }
  }
  return new TextDecoder('utf-8').decode(buffer);
}

async function readText(response) {
  const parts = [];
  for await (const chunk of chunks(response)) parts.push(chunk);
  return decodeResponse(Buffer.concat(parts), response.headers?.get?.('content-type') || '');
}

const own = (o, k) => o != null && Object.hasOwn(o, k) ? o[k] : undefined;

function fill(value, args) {
  if (Array.isArray(value)) return value.map((v) => fill(v, args)).filter((v) => v !== undefined);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value)
    .map(([key, v]) => [key, fill(v, args)]).filter(([, v]) => v !== undefined));
  if (typeof value !== 'string') return value;
  const matches = [...value.matchAll(token)];
  if (matches.some(([, name]) => own(args, name) === undefined)) return undefined;
  if (matches[0]?.[0] === value) return own(args, matches[0][1]);
  return value.replace(token, (_, name) => String(own(args, name)));
}

function joinPath(baseUrl, relative) {
  const url = new URL(baseUrl);
  const base = url.pathname.replace(/\/+$/, '');
  url.pathname = base + '/' + relative;
  if (url.origin !== new URL(baseUrl).origin || !url.pathname.startsWith(base + '/')) {
    throw new ConnectionError('설정된 주소 밖으로 요청할 수 없어.');
  }
  return url;
}

function makeUrl(entry, tool, args) {
  const segments = tool.path.slice(1).split('/');
  const relative = tool.path === '/' ? '' : segments.map((template) => {
    const segment = template.replace(token, (_, name) => {
      const value = own(args, name);
      if (!['string', 'number', 'boolean'].includes(typeof value) || value === '') {
        throw new ConnectionError('주소에 필요한 인자 값을 넣어줘.');
      }
      return encodeURIComponent(String(value));
    });
    if (!safeSegment(segment) || /[{}]/.test(segment)) throw new ConnectionError('주소 경로 값을 확인해 줘.');
    return segment;
  }).join('/');
  const url = joinPath(entry.baseUrl, relative);
  for (const [key, value] of Object.entries(fill(tool.query || {}, args))) {
    for (const item of Array.isArray(value) ? value : [value]) {
      url.searchParams.append(key, item && typeof item === 'object' ? JSON.stringify(item) : String(item));
    }
  }
  return url.href;
}

const at = (value, selector) => selector ? selector.split('.').reduce(own, value) : value;

// test 경로가 있으면 GET으로, 없으면 baseUrl HEAD로 서버 도달 여부를 확인한다.
async function probeApi({ fetch, entry, secret, secrets, signal, timeoutMs = DEFAULT_CONNECT_TIMEOUT_MS }) {
  const headers = authHeaders(entry, secrets ?? secret);
  const credentials = credentialsFor(entry);
  const timeout = AbortSignal.timeout(timeoutMs);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
  if (entry.test) {
    const relative = entry.test === '/' ? '' : entry.test.slice(1);
    const url = joinPath(entry.baseUrl, relative);
    const response = await request(fetch, url.href, { method: 'GET', headers, credentials, signal: combined });
    await response.body?.cancel().catch(() => {});
    return { ok: true, partial: false, message: '연결됐어.' };
  }
  const response = await fetch(entry.baseUrl, { method: 'HEAD', headers, credentials, redirect: 'error', signal: combined });
  await response.body?.cancel().catch(() => {});
  if (response.ok) return { ok: true, partial: false, message: '연결됐어.' };
  if ([400, 404, 405].includes(response.status)) {
    return { ok: true, partial: true, message: `서버까지는 닿았어. ${entry.purpose === 'llm' ? '대화창에서 말을 걸어 보면' : '실제 도구는 한 번 써 봐야'} 확실해.` };
  }
  throw httpError(response.status);
}

// 오래된 사내 API가 받는 웹 양식 형식. 묶음 값은 어떻게 풀지 정해진 약속이 없어 보내지 않는다.
function formBody(values) {
  const out = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) {
    if (value !== null && typeof value === 'object') throw new ConnectionError(`이 서버에는 "${key}" 값을 한 가지만 보낼 수 있어. 하나로 줄여 줘.`);
    out.append(key, value === null ? '' : String(value));
  }
  return out.toString();
}

async function callApi({ fetch, entry, tool, args = {}, secret, secrets, signal, timeoutMs = DEFAULT_CALL_TIMEOUT_MS, read = tool?.risk === 'read' }) {
  const headers = authHeaders(entry, secrets ?? secret);
  const payload = fill(tool.body, args);
  const form = tool.bodyType === 'form';
  const body = payload === undefined ? undefined : form ? formBody(payload) : JSON.stringify(payload);
  if (body !== undefined) {
    // 과제 장부에서 내용을 지울 때는 한 달치 파일을 통째로 보낸다(specs/ledger-storage.json의 maxReplaceBytes)
    if (Buffer.byteLength(body) > (entry.purpose === 'ledger' ? LEDGER_LIMIT : LIMIT)) throw new ConnectionError('요청 내용이 너무 커서 멈췄어.');
    headers['Content-Type'] = form ? 'application/x-www-form-urlencoded;charset=UTF-8' : 'application/json';
  }
  const timeout = AbortSignal.timeout(timeoutMs);
  const response = await request(fetch, makeUrl(entry, tool, args), {
    method: tool.method, headers, body, credentials: credentialsFor(entry), signal: signal ? AbortSignal.any([signal, timeout]) : timeout
  }).catch((error) => {
    if (error?.status === 401 && !read) error.writeSent = true;
    throw error;
  });
  const text = await readText(response);
  let value = text;
  try { value = JSON.parse(text); } catch { /* 글 응답도 자료로 보여준다. */ }
  // whole은 자동 수집과 기능이 쓴다. pick으로 줄이면 그 밖에 있는 "다음 쪽" 표시가 사라지기 때문이다.
  return { value: at(value, tool.pick), whole: value, confirmed: Boolean(tool.confirm && at(value, tool.confirm) !== undefined) };
}

module.exports = {
  callApi, probeApi, authHeaders, credentialsFor, request, chunks, readText, decodeResponse,
  friendly, httpError, ConnectionError, LIMIT, DEFAULT_CONNECT_TIMEOUT_MS, DEFAULT_CALL_TIMEOUT_MS
};
