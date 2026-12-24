'use strict';
// Windows 자동 로그인 통신. 주소마다 저장하지 않는 세션을 따로 둔다. 같은 서버의 다른 포트로도 로그인 쿠키가 건너가지 않게 하기 위해서다.
const { createHash } = require('node:crypto');
const { formatNtlmDomains } = require('./windowsAuth');

// 빈 글을 주면 Windows가 사내 주소라고 여긴 모든 곳에 로그인을 보낸다. 아무 데도 보내지 않으려면 있을 수 없는 이름을 준다.
const NOBODY = 'nobody.invalid';

function createWindowsSessions({ session, allowed }) {
  const all = new Map();
  let hosts = [];
  const trust = ({ ses, host }) => ses.allowNTLMCredentialsForDomains(hosts.includes(host) ? formatNtlmDomains([host]) : NOBODY);
  function open(url) {
    const { origin, hostname } = new URL(url);
    let one = all.get(origin);
    if (!one) {
      one = { host: hostname.toLowerCase(), ses: session.fromPartition(`cemong-windows-${createHash('sha256').update(origin).digest('hex').slice(0, 16)}`) };
      one.ses.setPermissionRequestHandler((_wc, _p, done) => done(false));
      one.ses.webRequest.onBeforeRequest((d, done) => { let same = false; try { same = new URL(d.url).origin === origin; } catch { /* 주소가 아니면 막는다 */ } done({ cancel: !same || !allowed(d.url) }); });
      trust(one);
      all.set(origin, one);
    }
    return one.ses;
  }
  return {
    fetch: (url, options) => open(url).fetch(url, options),
    // 켜진 연결이 바뀌면 허용 주소를 다시 정하고, 남아 있던 로그인 흔적을 지운다.
    setHosts(next) {
      hosts = next.map((h) => h.toLowerCase());
      for (const one of all.values()) {
        trust(one);
        Promise.allSettled([one.ses.clearAuthCache?.(), one.ses.clearStorageData?.({ storages: ['cookies'] })]);
      }
    }
  };
}
module.exports = { createWindowsSessions };
