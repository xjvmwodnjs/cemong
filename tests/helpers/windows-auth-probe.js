'use strict';
// Electron 실제 세션에서 allowNTLMCredentialsForDomains와 NTLM/Negotiate 1단계 동작을 확인하는 스크립트.
// 토큰 원문은 절대 출력하지 않고 앞 12자만 기록한다.
const http = require('node:http');
const { app, session } = require('electron');
const { createWindowsSessions } = require('../../app/main/integrations/windowsSessions');

function previewAuth(header) {
  if (!header) return '(none)';
  const [scheme, token = ''] = String(header).trim().split(/\s+/, 2);
  return scheme + ' ' + token.slice(0, 12) + (token.length > 12 ? '...' : '');
}

async function runProbe() {
  const seen = new Map();
  const cookies = [];
  const handler = (req, res) => {
    if (req.url === '/cookie') { cookies.push(req.headers.cookie || ''); res.writeHead(200, { 'Set-Cookie': 'login=kept; Path=/', 'Content-Length': '0' }); res.end(); return; }
    const key = req.url;
    const auth = req.headers.authorization || '';
    if (!seen.has(key)) seen.set(key, []);
    seen.get(key).push(previewAuth(auth));
    if (!auth) {
      const challenge = key.includes('negotiate') ? 'Negotiate' : 'NTLM';
      res.writeHead(401, { 'WWW-Authenticate': challenge, 'Content-Length': '0', Connection: 'keep-alive' });
      res.end();
      return;
    }
    res.writeHead(200, { 'Content-Type': 'text/plain', Connection: 'close' });
    res.end('ok');
  };
  const listen = () => new Promise((resolve, reject) => {
    const s = http.createServer(handler);
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => { s.off('error', reject); resolve(s); });
  });
  const [server, other] = [await listen(), await listen()];
  const port = server.address().port;

  // 앱과 같은 코드로 주소마다 따로인 비저장 세션을 만든다.
  const ses = createWindowsSessions({ session, allowed: () => true });
  ses.setHosts(['127.0.0.1']);

  async function hit(label, url, credentials = 'include') {
    const res = await ses.fetch(url, { method: 'GET', credentials, redirect: 'error' });
    await res.text();
    const key = new URL(url).pathname;
    const headers = seen.get(key) || [];
    const sent = headers.filter((h) => h !== '(none)');
    return { label, status: res.status, attempts: headers.length, auth: sent };
  }

  try {
    const results = [];
    results.push(await hit('allowed-127-ntlm', `http://127.0.0.1:${port}/allowed-ntlm`, 'include'));
    results.push(await hit('allowed-127-negotiate', `http://127.0.0.1:${port}/allowed-negotiate`, 'include'));
    results.push(await hit('disallowed-localhost-ntlm', `http://localhost:${port}/disallowed-ntlm`, 'include'));
    results.push(await hit('disallowed-localhost-negotiate', `http://localhost:${port}/disallowed-negotiate`, 'include'));
    results.push(await hit('omit-127-ntlm', `http://127.0.0.1:${port}/omit-ntlm`, 'omit'));

    // 같은 서버라도 포트가 다르면 쿠키가 건너가지 않는다. 같은 주소에서는 이어진다.
    for (const p of [port, port, other.address().port]) await ses.fetch(`http://127.0.0.1:${p}/cookie`, { credentials: 'include', redirect: 'error' });
    const okCookies = JSON.stringify(cookies) === JSON.stringify(['', 'login=kept', '']);

    ses.setHosts([]);
    await new Promise((r) => setTimeout(r, 300));
    await ses.fetch(`http://127.0.0.1:${port}/cookie`, { credentials: 'include', redirect: 'error' });
    const okWiped = cookies.at(-1) === '';
    results.push(await hit('cleared-127-ntlm', `http://127.0.0.1:${port}/cleared-ntlm`, 'include'));

    for (const r of results) {
      console.log(`${r.label}: status=${r.status} attempts=${r.attempts} auth=${JSON.stringify(r.auth)}`);
    }

    const okAllowedNtlm = results[0].auth.some((a) => a.startsWith('NTLM TlRMTVNTUAAB'));
    const okAllowedNeg = results[1].auth.some((a) => /^(Negotiate|NTLM) /.test(a));
    const okDisallowedNtlm = results[2].auth.length === 0;
    const okDisallowedNeg = results[3].auth.length === 0;
    const okOmit = results[4].auth.length === 0;
    const okCleared = results[5].auth.length === 0;

    console.log(JSON.stringify({
      okAllowedNtlm, okAllowedNeg, okDisallowedNtlm, okDisallowedNeg, okOmit, okCleared, okCookies, okWiped
    }));
    process.exitCode = (okAllowedNtlm && okAllowedNeg && okDisallowedNtlm && okDisallowedNeg && okOmit && okCleared && okCookies && okWiped) ? 0 : 1;
  } finally {
    for (const s of [server, other]) { s.closeAllConnections(); await new Promise((resolve) => s.close(() => resolve())); }
  }
}

app.whenReady()
  .then(runProbe)
  .catch((err) => { console.error('probe error:', err?.message || err); process.exitCode = 1; })
  .finally(() => app.exit(process.exitCode || 0));
