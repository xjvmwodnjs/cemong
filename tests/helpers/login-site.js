'use strict';
// 로그인하는 모양이 저마다 다른 가짜 사이트. 한 칸씩 묻기, 인증번호, 중복 로그인 되묻기, 브라우저가 스스로 묻는 로그인(401), 적은 것을 되비추기, 다른 주소의 공용 로그인까지.
const http = require('node:http');

const esc = (v) => String(v).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
const page = (title, body) => `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title></head><body>${body}</body></html>`;
const WATCH = (to) => `<script>setInterval(async () => { if (await (await fetch('/person')).text() === 'yes') location.href = ${JSON.stringify(to)}; }, 200)</script>`; // 시험이 "사람이 창에서 마저 했다"고 알려 주는 길
// kind: form | two | code | again | picture | change | echo | alert | basic | sso(다른 주소에서 로그인). host: 이 사이트를 부르는 이름
function createLoginSite({ kind = 'form', user = 'ce001', password = 'Blue-sky-77', sso = null, host = '127.0.0.1' } = {}) {
  const tries = []; let sessions = new Set(); let here = false; let base = ''; const site = { user, password };
  const good = (u, p) => { const ok = u === site.user && p === site.password; tries.push({ user: u, ok }); return ok; };
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, base); const at = url.pathname; let body = '';
    const send = (html, status = 200, more = {}) => { res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', ...more }); res.end(html); };
    const enter = (to) => { const sid = `s${sessions.size + 1}x`; sessions.add(sid); send('', 302, { location: to, 'set-cookie': `sid${server.address().port}=${sid}; Path=/` }); };
    const inside = [...(req.headers.cookie || '').matchAll(/sid(\d+)=(\w+)/g)].some((m) => Number(m[1]) === server.address().port && sessions.has(m[2]));
    const to = url.searchParams.get('to') || '/';
    const both = (say = '') => page('로그인', `<h1>회사 로그인</h1>${say ? `<p class="err">${esc(say)}</p>` : ''}<form method="post"><label>사번 <input name="id"></label><label>비밀번호 <input type="password" name="pw"></label>${kind === 'picture' ? '<label>보안문자 <input name="captcha"></label>' : ''}<button>로그인</button> <a href="/find">비밀번호 찾기</a></form>${WATCH(to)}`);
    req.on('data', (d) => { body += d; }); req.on('end', () => {
      const given = Object.fromEntries(new URLSearchParams(body));
      if (at === '/person') return here ? (sessions.add('person'), send('yes', 200, { 'set-cookie': `sid${server.address().port}=person; Path=/` })) : send('no');
      if (kind === 'basic' && !inside) {
        const [u, p] = Buffer.from(String(req.headers.authorization || '').replace(/^Basic /, ''), 'base64').toString().split(':');
        if (!req.headers.authorization || !good(u, p)) return send(page('401', '<h1>권한 없음</h1>'), 401, { 'www-authenticate': 'Basic realm="work"' });
      } else if (at === '/login') {
        if (kind === 'change' && given.pw && good(given.id, given.pw)) return send(page('비밀번호 변경', `<h1>비밀번호를 바꿔 주세요</h1><form><label>지금 비밀번호 <input type="password" name="a"></label><label>새 비밀번호 <input type="password" name="b"></label><label>한 번 더 <input type="password" name="c"></label><button>변경</button></form>${WATCH(to)}`));
        if (kind === 'two') {
          if (given.pw !== undefined) return good(given.id, given.pw) ? enter(to) : send(page('로그인', `<p>비밀번호가 틀립니다</p><form method="post"><input type="hidden" name="id" value="${esc(given.id)}"><label>비밀번호 <input type="password" name="pw"></label><button>로그인</button></form>`));
          if (given.id) return send(page('로그인', `<h1>${esc(given.id)}님</h1><form method="post"><input type="hidden" name="id" value="${esc(given.id)}"><label>비밀번호 <input type="password" name="pw"></label><button>로그인</button></form>`));
          return send(page('로그인', '<h1>로그인</h1><form method="post"><label>아이디 <input name="id"></label><button>다음</button></form>'));
        }
        if (req.method === 'POST') {
          if (!good(given.id, given.pw)) return kind === 'alert' ? send(both().replace('</body>', '<script>alert("사번 또는 비밀번호가 맞지 않습니다.")</script></body>')) : kind === 'echo' ? send(both(`'${given.pw}'는 맞지 않는 비밀번호입니다`)) : send(both('비밀번호가 올바르지 않습니다.'));
          if (kind === 'code') return send(page('추가 인증', `<h1>추가 인증</h1><p>휴대폰으로 보낸 인증번호를 적어 주세요.</p><form><label>인증번호 <input name="otp"></label><button>확인</button></form>${WATCH(to)}`));
          if (kind === 'again') return send(page('로그인', `<h1>회사 로그인</h1><form method="post"><label>사번 <input name="id"></label><label>비밀번호 <input type="password" name="pw"></label><button>로그인</button></form>${WATCH(to)}<script>if (confirm('다른 곳에서 로그인한 상태입니다. 끊고 들어가시겠습니까?')) location.href = '/forced';</script>`));
          if (to.startsWith('http')) { const t = `t${tries.length}`; const sid = `s${sessions.size + 1}x`; sessions.add(sid); return send('', 302, { location: `${to}${to.includes('?') ? '&' : '?'}ticket=${t}`, 'set-cookie': `sid${server.address().port}=${sid}; Path=/` }); }
          return enter(to);
        }
        return send(both());
      }
      if (at === '/forced') { site.forced = true; return enter('/'); }
      if (kind === 'sso' && url.searchParams.get('ticket')) return enter(at);
      if (!inside && kind !== 'basic') return send('', 302, { location: sso ? `${sso()}/login?to=${encodeURIComponent(`${base}${at}`)}` : `/login?to=${encodeURIComponent(req.url)}` });
      if (at === '/list') return send(page('요청 목록', '<h1>요청 목록</h1><p>E-101 라인 A 점검</p>'));
      return send(page('업무 포털', `<h1>업무 포털</h1><a href="/list">요청 목록</a><p>오늘 공지: 서버 점검 18시</p>${kind === 'echo' ? `<p>마지막 로그인 ${esc(site.user)} / ${esc(site.password)}</p>` : ''}`));
    });
  });
  return Object.assign(site, { tries, person: () => { here = true; }, signOut: () => { sessions = new Set(); here = false; },
    listen: () => new Promise((r) => { server.listen(0, '127.0.0.1', () => { base = ['http:', `${host}:${server.address().port}`].join('//'); r(base); }); }), close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(() => r()); }) });
}
module.exports = { createLoginSite };
