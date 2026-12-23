'use strict';
// 네트워크 문지기. 설정된 사내 LLM 주소 하나만 통과한다. 그 외에는 요청 자체가 나가지 않는다.
class NetBlockedError extends Error {
  constructor(host) { super(`허용되지 않은 주소라서 막았어: ${host}`); this.name = 'NetBlockedError'; }
}

// baseUrl을 검사하고 정리한다. http는 사내망에서 쓰는 경우가 있어 허용하되 자격 증명이 섞인 주소는 거절한다.
function parseBaseUrl(baseUrl) {
  let url;
  try { url = new URL(String(baseUrl || '').trim()); } catch { return null; }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
  return url;
}

function isAllowed(target, baseUrl) {
  const base = parseBaseUrl(baseUrl);
  const url = parseBaseUrl(target);
  return Boolean(base && url && url.origin === base.origin);
}

// 실제 fetch를 감싼다. 다른 주소로 돌려보내는 응답(redirect)도 따라가지 않는다: 키가 딴 곳으로 새는 것을 막기 위해.
function createGuardedFetch({ fetch, getBaseUrl }) {
  return async (target, options = {}) => {
    if (!isAllowed(target, getBaseUrl())) {
      let host = '알 수 없는 주소';
      try { host = new URL(target).host; } catch { /* 주소 형식이 아님 */ }
      throw new NetBlockedError(host);
    }
    return fetch(target, { ...options, redirect: 'error', credentials: 'omit' });
  };
}
module.exports = { createGuardedFetch, isAllowed, parseBaseUrl, NetBlockedError };
