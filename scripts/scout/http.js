'use strict';
// 둘러보기의 통신. GET 하나만 하고, 처음 정한 서버 밖으로는 나가지 않는다. 비밀값, 쿠키, 로그인은 보내지 않는다.
const http = require('node:http');
const https = require('node:https');
const tls = require('node:tls');

const LIMIT = 16; // 주소 하나에 보내는 요청 수
const MAX_BYTES = 2 * 1024 * 1024;
const authorities = () => (typeof tls.getCACertificates === 'function' ? [...tls.getCACertificates('default'), ...tls.getCACertificates('system')] : undefined);
const WHY = { ENOTFOUND: '주소를 찾지 못했어요', EAI_AGAIN: '주소를 찾지 못했어요', ECONNREFUSED: '서버가 연결을 거절했어요', ETIMEDOUT: '답이 없어요', ECONNRESET: '연결이 끊겼어요' };
const reason = (code) => (/CERT|SELF_SIGNED|ISSUER|ALTNAME/.test(code) ? '인증서를 믿을 수 없어요' : WHY[code] || '연결하지 못했어요');

function ask(url, { timeoutMs, ca }) {
  return new Promise((resolve) => {
    const request = (url.protocol === 'https:' ? https : http).request(url, { method: 'GET', agent: false, ...(url.protocol === 'https:' && ca ? { ca } : {}), headers: { accept: 'application/json, text/html;q=0.8, */*;q=0.5', 'user-agent': 'cemong-scout' } }, (res) => {
      const parts = [];
      let size = 0;
      const done = () => {
        clearTimeout(timer);
        let location = '';
        try { if (res.headers.location) location = new URL(res.headers.location, url).href; } catch { /* 주소가 아니면 없는 것으로 본다 */ }
        resolve({ ok: true, status: res.statusCode, headers: res.headers, type: String(res.headers['content-type'] || ''), text: Buffer.concat(parts).toString('utf8'), location });
      };
      // 끝없이 흘러나오는 답(event-stream)은 머리말만 보면 된다.
      if (/event-stream/i.test(res.headers['content-type'] || '')) { done(); request.destroy(); return; }
      res.on('data', (d) => { size += d.length; if (size > MAX_BYTES) { done(); request.destroy(); } else parts.push(d); });
      res.on('end', done);
      res.on('error', done);
    });
    const timer = setTimeout(() => request.destroy(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })), timeoutMs);
    request.on('error', (e) => { clearTimeout(timer); const code = String(e.code || 'ERROR'); resolve({ ok: false, code, error: `${reason(code)}(${code})` }); });
    request.end();
  });
}

function createGetter({ origin, timeoutMs = 8000, limit = LIMIT, ca = authorities() }) {
  let sent = 0;
  let stopped = '';
  return {
    left: () => (stopped ? 0 : limit - sent),
    stopped: () => stopped,
    async get(where) {
      const url = new URL(where, origin);
      if (url.origin !== origin) throw new Error('다른 서버로는 가지 않아요');
      url.username = ''; url.password = ''; // 문서에 적힌 주소에 섞여 있어도 로그인 정보는 보내지 않는다
      if (stopped || sent >= limit) return { ok: false, code: 'LIMIT', error: stopped || '한 주소에 물어보는 횟수를 다 썼어요' };
      sent += 1;
      const r = await ask(url, { timeoutMs, ca });
      if (r.status === 429 || r.status === 503) stopped = `서버가 바쁘다고 해서(${r.status}) 멈췄어요. 나중에 다시 해 봐요`;
      return r;
    }
  };
}
module.exports = { createGetter, LIMIT };
