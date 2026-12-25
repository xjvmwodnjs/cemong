'use strict';
// 웹 화면 로그인(auth.type "web")의 설정 검사. 브라우저로만 로그인되는 사내 시스템(SAML, 포털)에 쓴다.
const { secureUrl } = require('./oauthConfig');

const WEB_KEYS = ['type', 'start', 'loginServers'];

function webConfig(v, check, { address, validPath }) {
  check(Object.keys(v).every((k) => WEB_KEYS.includes(k)), 'auth', '웹 로그인(web)에는 ' + WEB_KEYS.join(', ') + '만 적을 수 있어. 비밀값은 넣지 마');
  check(v.start === undefined || validPath(v.start, false), 'auth.start', '로그인을 시작할 화면의 경로를 슬래시로 시작해서 넣어줘');
  check(v.loginServers === undefined || (Array.isArray(v.loginServers) && v.loginServers.length <= 8), 'auth.loginServers', '로그인하면서 거치는 서버 주소를 8개까지 목록으로 넣어줘');
  const servers = (v.loginServers || []).map((raw) => {
    const url = address(raw, 'auth.loginServers', check);
    check(secureUrl(url), 'auth.loginServers', 'https 주소를 넣어줘 (http는 내 PC 주소만 돼)');
    return url.origin;
  });
  return { type: 'web', start: v.start ?? '/', loginServers: [...new Set(servers)] };
}

// 로그인 쿠키는 사람 몫의 권한을 통째로 갖는다. 그래서 읽기만 시키고, 로그인됐는지 물어볼 경로를 꼭 받는다.
function checkWebEntry(e, check) {
  if (e.auth.type !== 'web') return;
  check(Boolean(e.test), 'test', '웹 로그인 연결에는 로그인됐는지 확인할 경로(test)를 꼭 넣어줘. 로그인하면 JSON을 주는 읽기 주소면 돼');
  const writes = e.tools.filter((t) => t.risk !== 'off' && !(t.risk === 'read' && ['GET', 'HEAD'].includes(t.method)));
  check(!writes.length, 'tools', '웹 로그인 연결에는 읽기 도구(GET)만 넣을 수 있어: ' + writes.map((t) => t.name).join(', '));
}

module.exports = { webConfig, checkWebEntry, WEB_KEYS };
