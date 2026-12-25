'use strict';
// 회사 계정 로그인(OAuth) 설정 검사. schema.js와 oauth.js가 같이 쓴다.

// 토큰을 실어 보낼 주소는 https만 쓴다. 내 PC 안(localhost)만 http를 허용한다.
const loopbackHosts = ['localhost', '127.0.0.1', '[::1]'];
const secureUrl = (url) => url.protocol === 'https:' || (url.protocol === 'http:' && loopbackHosts.includes(url.hostname));
const scopeToken = /^[\x21\x23-\x5b\x5d-\x7e]{1,200}$/;

// clientId와 범위는 공개 값이라 파일에 적고, 토큰·client secret은 암호화 저장소에만 둔다.
const oauthKeys = ['type', 'clientId', 'scopes', 'authServer', 'pkce', 'resource', 'redirectHost', 'redirectPort'];
const redirectHosts = ['127.0.0.1', 'localhost'];

function oauthConfig(v, check, address) {
  check(Object.keys(v).every((k) => oauthKeys.includes(k)), 'auth',
    'oauth에는 허용된 공개 설정만 적어줘. 비밀값은 넣지 마');
  const out = { type: 'oauth' };
  if (v.clientId !== undefined) {
    check(typeof v.clientId === 'string' && /^[\x21-\x7e]{1,200}$/.test(v.clientId), 'auth.clientId', '클라이언트 ID를 확인해 줘');
    out.clientId = v.clientId;
  }
  if (v.scopes !== undefined) {
    check(Array.isArray(v.scopes) && v.scopes.length <= 30 && v.scopes.every((s) => typeof s === 'string' && scopeToken.test(s)),
      'auth.scopes', '권한 범위 이름 목록을 넣어줘');
    out.scopes = [...new Set(v.scopes)];
  }
  if (v.authServer !== undefined) {
    const url = address(v.authServer, 'auth.authServer', check);
    check(secureUrl(url), 'auth.authServer', 'https 주소를 넣어줘 (http는 내 PC 주소만 돼)');
    out.authServer = url.pathname === '/' ? url.origin : url.href.replace(/\/+$/, '');
  }
  if (v.pkce !== undefined) {
    check(v.pkce === 'assume', 'auth.pkce', 'pkce는 "assume"만 넣을 수 있어');
    check(Boolean(out.authServer), 'auth.pkce', 'pkce를 assume으로 쓰려면 authServer를 직접 적어 줘');
    out.pkce = 'assume';
  }
  if (v.resource !== undefined) {
    check(v.resource === false, 'auth.resource', 'resource는 false만 넣을 수 있어');
    check(Boolean(out.authServer), 'auth.resource', 'resource를 끄려면 authServer를 직접 적어 줘');
    out.resource = false;
  }
  if (v.redirectHost !== undefined) {
    check(redirectHosts.includes(v.redirectHost), 'auth.redirectHost', 'redirectHost는 127.0.0.1 또는 localhost만 쓸 수 있어');
    out.redirectHost = v.redirectHost;
  }
  // 돌아올 주소를 포트까지 똑같이 등록해야 하는 로그인 서버가 있다.
  if (v.redirectPort !== undefined) {
    check(Number.isInteger(v.redirectPort) && v.redirectPort >= 1024 && v.redirectPort <= 65535, 'auth.redirectPort', 'redirectPort는 1024에서 65535 사이의 숫자로 적어 줘');
    out.redirectPort = v.redirectPort;
  }
  return out;
}

module.exports = { secureUrl, oauthConfig, loopbackHosts };
