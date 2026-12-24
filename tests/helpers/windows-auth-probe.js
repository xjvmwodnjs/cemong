'use strict';
// Electron 실제 세션에서 allowNTLMCredentialsForDomains와 NTLM/Negotiate 1단계 동작을 확인하는 스크립트.
// 토큰 원문은 절대 출력하지 않고 앞 12자만 기록한다.
const http = require('node:http');
const { app, session } = require('electron');

function previewAuth(header) {
  if (!header) return '(none)';
  const [scheme, token = ''] = String(header).trim().split(/\s+/, 2);
  return scheme + ' ' + token.slice(0, 12) + (token.length > 12 ? '...' : '');
}

async function runProbe() {
  const seen = new Map();
  const server = http.createServer((req, res) => {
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
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => { server.off('error', reject); resolve(); });
  });
  const port = server.address().port;

  // 비저장 전용 세션(persist: 없음)으로 테스트한다.
  const ses = session.fromPartition('cemong-windows-auth');
  ses.allowNTLMCredentialsForDomains('127.0.0.1');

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

    ses.allowNTLMCredentialsForDomains('');
    await ses.clearAuthCache();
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
      okAllowedNtlm, okAllowedNeg, okDisallowedNtlm, okDisallowedNeg, okOmit, okCleared
    }));
    process.exitCode = (okAllowedNtlm && okAllowedNeg && okDisallowedNtlm && okDisallowedNeg && okOmit && okCleared) ? 0 : 1;
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(() => resolve()));
  }
}

app.whenReady()
  .then(runProbe)
  .catch((err) => { console.error('probe error:', err?.message || err); process.exitCode = 1; })
  .finally(() => app.quit());
