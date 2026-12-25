'use strict';
// 사내 연결 주소까지 길이 열려 있는지 본다. 비밀값을 읽거나 보내지 않고, 주소마다 GET 한 번만 한다.
const http = require('node:http');
const https = require('node:https');
const tls = require('node:tls');
const { validCommand } = require('../../app/main/integrations/schema');
const { ok, warn, fail, skip } = require('./checks');

const authorities = () => (typeof tls.getCACertificates === 'function' ? [...tls.getCACertificates('default'), ...tls.getCACertificates('system')] : undefined);

function knock(address, { timeoutMs = 8000, ca = authorities() } = {}) {
  return new Promise((resolve) => {
    const url = new URL(address);
    const started = Date.now();
    const request = (url.protocol === 'https:' ? https : http).request(url, { method: 'GET', timeout: timeoutMs, ca, headers: { accept: 'application/json', 'user-agent': 'cemong-landing' } }, (res) => {
      res.resume();
      resolve({ status: res.statusCode, auth: String(res.headers['www-authenticate'] || ''), ms: Date.now() - started });
      request.destroy();
    });
    request.on('timeout', () => request.destroy(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })));
    request.on('error', (e) => resolve({ code: e.code || e.message }));
    request.end();
  });
}

// 응답을 사람이 할 일로 바꾼다. 401이나 404도 길은 열린 것이다.
function explain(r, { proxied = false, auth = 'none' } = {}) {
  if (r.status) {
    const schemes = r.auth.toLowerCase();
    if (r.status === 407) return fail('프록시가 로그인을 요구함', '이 주소를 프록시 예외로 두거나, 로그인 없는 경로를 네트워크 담당자에게 요청해요.');
    if (r.status === 401 && /negotiate|ntlm/.test(schemes) && !/bearer|basic/.test(schemes)) {
      return auth === 'windows' ? ok(`길이 열려 있음(응답 401, ${r.ms}ms) · 앱이 Windows 로그인으로 들어가요`)
        : fail('이 서버는 Windows 로그인(Kerberos/NTLM)만 받음', '맞춤표의 "로그인"을 Windows로 바꾸고 align.cmd apply를 해요(connections.json이면 "auth": { "type": "windows" }).');
    }
    // 반대로 Windows 로그인으로 적었는데 서버가 다른 방식만 받는 경우
    if (r.status === 401 && auth === 'windows' && schemes && !/negotiate|ntlm/.test(schemes)) return fail(`이 서버는 Windows 로그인을 받지 않음(${schemes.split(/[\s,]/)[0]})`, '키나 회사 로그인으로 바꿔야 해요. 담당자에게 로그인 방식을 다시 물어봐요.');
    if (r.status >= 500) return warn(`길은 열렸지만 서버 오류(${r.status})`, '주소의 뒷부분이나 그 시스템의 상태를 확인해요.');
    return ok(`길이 열려 있음(응답 ${r.status}, ${r.ms}ms)${r.status === 401 || r.status === 403 ? ' · 키나 로그인은 앱에서 넣어요' : ''}`);
  }
  if (/CERT|SELF_SIGNED|ISSUER|ALTNAME/.test(r.code)) return fail(`인증서를 믿을 수 없음(${r.code})`, '사내 루트 인증서를 Windows에 설치해요. 인증서 검사를 끄는 방법은 쓰지 않아요.');
  const why = { ENOTFOUND: '주소를 찾지 못함', EAI_AGAIN: '주소를 찾지 못함', ECONNREFUSED: '서버가 연결을 거절함', ETIMEDOUT: '답이 없음', ECONNRESET: '연결이 끊김' }[r.code] || '연결하지 못함';
  // 이 검사는 프록시를 쓰지 않는다. 프록시를 거쳐야 하는 주소라면 앱에서는 될 수 있다.
  if (proxied) return warn(`${why}(${r.code})`, '프록시를 거쳐야 하는 주소일 수 있어요. 앱의 설정 → 사내 연결 → "연결 확인"으로 다시 봐요.');
  return fail(`${why}(${r.code})`, '주소의 오타, 사내망(VPN) 연결, 방화벽 허용을 차례로 확인해요.');
}

async function connectionsGate({ check, landing, proxied }) {
  const entries = [...landing.links.entries.values()];
  if (!entries.length) {
    await check('links', '등록한 연결', () => skip('아직 없음. 붙일 때 docs/INTEGRATIONS.md를 따라가요'));
    return;
  }
  for (const e of entries.slice(0, 20)) {
    await check(`link_${e.id}`, `연결 "${e.label || e.id}"`, async () => {
      if (!e.origin) return validCommand(e.command) ? ok('내 PC 프로그램. 처음 켤 때 앱이 동의를 받아요') : fail('실행 파일 위치가 맞지 않음', 'command에 .exe의 전체 경로를 적어요.');
      const base = e.kind === 'api' ? e.baseUrl : e.url;
      return explain(await knock(e.kind === 'api' && e.test ? `${base.replace(/\/$/, '')}${e.test}` : base), { proxied, auth: e.auth?.type });
    }, 15000);
  }
  // 로그인하러 가는 서버가 막혀 있으면 연결 주소가 열려 있어도 쓸 수 없다.
  const logins = [...new Set(entries.flatMap((e) => [e.auth?.authServer, e.auth?.tokenUrl, ...(e.auth?.loginServers || [])]).filter(Boolean).map((u) => new URL(u).origin))];
  for (const [i, origin] of logins.slice(0, 5).entries()) await check(`login_${i + 1}`, `로그인 서버 ${new URL(origin).host}`, async () => explain(await knock(origin), { proxied }), 15000);
}

module.exports = { connectionsGate, knock, explain };
