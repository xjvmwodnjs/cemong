'use strict';
// 토큰 발급형 로그인(auth.type "token")의 설정 검사. 아이디와 비밀값을 주면 잠깐 쓰는 토큰을 주는 서버에 쓴다.
// 비밀값은 파일에 적지 않는다. 본문에는 자리({id}, {secret})만 적고 값은 앱 설정의 비밀 칸에 넣는다.
const { secureUrl } = require('./oauthConfig');

const object = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const TOKEN_KEYS = ['type', 'tokenUrl', 'send', 'clientId', 'scope', 'body', 'pick', 'expiresPick', 'ttlSec', 'header', 'prefix'];
const TOKEN_SENDS = ['form', 'json', 'basic'];
const TOKEN_TTL = [30, 86400];
const spot = /\{(id|secret)\}/g;
const place = /^[\w-]+(?:\.[\w-]+)*$/;

function tokenConfig(v, check, { address, headerName, forbiddenHeader, isSecretName }) {
  check(Object.keys(v).every((k) => TOKEN_KEYS.includes(k)), 'auth', '토큰 발급(token)에는 ' + TOKEN_KEYS.join(', ') + '만 적을 수 있어. 비밀값은 넣지 마');
  const url = address(v.tokenUrl, 'auth.tokenUrl', check);
  check(secureUrl(url), 'auth.tokenUrl', 'https 주소를 넣어줘 (http는 내 PC 주소만 돼)');
  const send = v.send ?? 'form';
  check(TOKEN_SENDS.includes(send), 'auth.send', 'form, json, basic 중 하나를 넣어줘');
  check(v.clientId === undefined || (typeof v.clientId === 'string' && /^[\x21-\x7e]{1,200}$/.test(v.clientId)), 'auth.clientId', '클라이언트 ID를 확인해 줘');
  check(v.scope === undefined || (typeof v.scope === 'string' && /^[\x20-\x7e]{1,1000}$/.test(v.scope)), 'auth.scope', '권한 범위를 한 줄로 넣어줘');
  check(v.scope === undefined || v.body === undefined, 'auth.scope', 'body를 직접 적을 때는 scope도 body 안에 적어줘');
  const out = { type: 'token', tokenUrl: url.href, send, ...(v.clientId ? { clientId: v.clientId } : {}) };
  if (v.body !== undefined) {
    check(object(v.body) && Object.keys(v.body).length > 0 && Object.values(v.body).every((x) => ['string', 'number', 'boolean'].includes(typeof x)), 'auth.body', '이름과 값만 있는 객체를 넣어줘');
    for (const [k, x] of Object.entries(v.body)) {
      check(!isSecretName(k) || (typeof x === 'string' && x.replace(spot, '') !== x), 'auth.body.' + k, '비밀값은 적지 말고 {secret}이라고 적어줘. 진짜 값은 설정의 비밀 칸에 넣으면 돼');
    }
    out.body = v.body;
  } else {
    out.body = { grant_type: 'client_credentials', ...(send === 'basic' ? {} : { client_id: '{id}', client_secret: '{secret}' }), ...(v.scope ? { scope: v.scope } : {}) };
  }
  const used = JSON.stringify(out.body);
  check(send === 'basic' || used.includes('{secret}'), 'auth.body', '비밀값이 들어갈 자리에 {secret}을 적어줘');
  for (const [k, basic] of [['pick', 'access_token'], ['expiresPick', 'expires_in']]) {
    check(v[k] === undefined || (typeof v[k] === 'string' && place.test(v[k])), 'auth.' + k, '점으로 이어진 응답 경로를 넣어줘');
    out[k] = v[k] ?? basic;
  }
  if (v.ttlSec !== undefined) {
    check(Number.isInteger(v.ttlSec) && v.ttlSec >= TOKEN_TTL[0] && v.ttlSec <= TOKEN_TTL[1], 'auth.ttlSec', `${TOKEN_TTL[0]}에서 ${TOKEN_TTL[1]} 사이의 초 값을 넣어줘`);
    out.ttlSec = v.ttlSec;
  }
  out.header = v.header ?? 'Authorization';
  check(typeof out.header === 'string' && headerName.test(out.header) && !forbiddenHeader.test(out.header), 'auth.header', '쓸 수 있는 인증 헤더 이름을 넣어줘');
  out.prefix = v.prefix ?? 'Bearer ';
  check(typeof out.prefix === 'string' && /^[\x20-\x7e]{0,40}$/.test(out.prefix), 'auth.prefix', '토큰 앞에 붙일 말을 40자 안으로 넣어줘');
  return out;
}

// 앱 설정에 보이는 비밀 칸. 아이디가 공개 값이라 파일에 적었으면 비밀값 칸만 생긴다.
function tokenSlots(auth) {
  const needsId = !auth.clientId && (auth.send === 'basic' || JSON.stringify(auth.body).includes('{id}'));
  return [...(needsId ? [{ name: 'login_id', label: '토큰 받을 아이디', kind: 'login' }] : []), { name: 'login_secret', label: '토큰 받을 비밀값', kind: 'login' }];
}

module.exports = { tokenConfig, tokenSlots, TOKEN_KEYS, TOKEN_SENDS, TOKEN_TTL };
