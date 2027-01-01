'use strict';
// 뒤에서 하는 웹을 시험하는 가짜 사내 포털. 로그인, 표로 줄 맞춘 옛 양식, 안쪽 화면(iframe), 새 창, 확인 상자, 늦게 그려지는 목록, 파일 받기가 들어 있다.
const http = require('node:http');

function createSite({ login = false } = {}) {
  const posts = []; const seen = []; let here = false; let sessions = new Set();
  const page = (title, body, head = '') => `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title>${head}</head><body>${body}</body></html>`;
  const rows = [['E-101', '라인 A 점검', '진행'], ['E-202', '라인 B 수율', '대기'], ['E-303', '라인 A 재시험', '완료']];
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1'); const at = url.pathname; seen.push(`${req.method} ${req.url}`);
    const send = (html, status = 200, more = {}) => { res.writeHead(status, { 'content-type': 'text/html; charset=utf-8', ...more }); res.end(html); };
    const inside = !login || sessions.has(/sid=(\w+)/.exec(req.headers.cookie || '')?.[1]);
    let body = ''; req.on('data', (d) => { body += d; }); req.on('end', () => {
      if (at === '/login') {
        if (req.method === 'POST') { const sid = `s${sessions.size + 1}x`; sessions.add(sid); return send('', 302, { location: url.searchParams.get('to') || '/', 'set-cookie': `sid=${sid}; Path=/` }); }
        return send(page('로그인', `<h1>회사 로그인</h1><form method="post"><label>사번 <input name="id"></label><label>비밀번호 <input type="password" name="pw"></label><button>로그인</button></form><script>setInterval(async () => { if (await (await fetch('/person')).text() === 'yes') document.forms[0].submit(); }, 300)</script>`));
      }
      if (at === '/person') return send(here ? 'yes' : 'no'); // 시험이 "사람이 로그인했다"고 알려 주는 길
      if (!inside) return send('', 302, { location: `/login?to=${encodeURIComponent(req.url)}` });
      if (at === '/') return send(page('업무 포털', '<h1>업무 포털</h1><nav><a href="/list">요청 목록</a> <a href="/form">비품 신청</a> <a href="/frame">옛 화면</a> <a href="/late">느린 목록</a></nav><p>오늘 공지: 서버 점검 18시</p><button id="pop" onclick="window.open(\'/list?popup=1\',\'w\',\'width=400,height=300\')">새 창으로 보기</button><a href="/file.txt" download>안내문 받기</a>'));
      if (at === '/list') {
        const q = url.searchParams.get('q') || ''; const hit = rows.filter((r) => r.join(' ').includes(q));
        return send(page('요청 목록', `<h1>요청 목록</h1><form><table><tr><td>검색어</td><td><input name="q" value="${q}"></td><td><input type="submit" value="조회"></td></tr></table></form><table border="1"><tr><th>번호</th><th>제목</th><th>상태</th><th></th></tr>${hit.map((r) => `<tr><td>${r[0]}</td><td>${r[1]}</td><td>${r[2]}</td><td><a href="/item?id=${r[0]}">상세</a></td></tr>`).join('')}</table><p>모두 ${hit.length}건</p>`));
      }
      if (at === '/item') { const r = rows.find((x) => x[0] === url.searchParams.get('id')); return send(page(`요청 ${r?.[0]}`, `<h1>${r?.[1]}</h1><dl><dt>상태</dt><dd>${r?.[2]}</dd><dt>기한</dt><dd>2027-01-20</dd></dl><button>승인</button><button id="ok" onclick="document.querySelector('#m').textContent=confirm('저장하시겠습니까?')?'저장했습니다':'그만뒀습니다'">메모 저장</button><p id="m"></p><a href="/list">목록</a>`)); }
      if (at === '/form') {
        if (req.method === 'POST') { posts.push(Object.fromEntries(new URLSearchParams(body))); return send(page('신청 완료', '<h1>접수했습니다</h1><p>번호 R-77</p>')); }
        return send(page('비품 신청', '<h1>비품 신청</h1><form method="post"><table><tr><th>품명</th><td><input name="item"></td></tr><tr><th>수량</th><td><input name="count" type="number"></td></tr><tr><th>필요한 날</th><td><input name="day" type="date"></td></tr><tr><th>부서</th><td><select name="team"><option value="">고르세요</option><option value="1">설비</option><option value="2">공정</option></select></td></tr><tr><th>긴급</th><td><input type="checkbox" name="fast"></td></tr><tr><th>사유</th><td><textarea name="why"></textarea></td></tr></table><button>신청</button></form>'));
      }
      if (at === '/frame') return send(page('옛 화면', '<h1>바깥</h1><iframe src="/inner" width="600" height="300"></iframe>'));
      if (at === '/inner') return send(page('안쪽', '<div style="height:40px"></div><label>사번 <input id="no"></label><button onclick="document.querySelector(\'#r\').textContent=\'찾은 사람: \'+document.querySelector(\'#no\').value">찾기</button><p id="r"></p>'));
      if (at === '/slow') return send(page('느린 조회', '<h1>느린 조회</h1><label>검색어 <input id="q"></label><button onclick="const v=document.querySelector(\'#q\').value;setTimeout(()=>{document.querySelector(\'#r\').textContent=\'결과: \'+v},1600)">조회</button><p id="r">결과: 처음</p>')); // 누르고 한참 뒤에야 바뀐다
      if (at === '/late') return send(page('느린 목록', '<h1>느린 목록</h1><div id="x" aria-busy="true">불러오는 중</div><script>setTimeout(()=>{const x=document.querySelector("#x");x.removeAttribute("aria-busy");x.innerHTML="<ul><li onclick=\\"this.textContent=\'펼침: 세부 내용\'\\" style=\\"cursor:pointer\\">늦게 온 항목</li></ul>"},900)</script>'));
      if (at === '/file.txt') { res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', 'content-disposition': 'attachment; filename="guide.txt"' }); return res.end('안내문 내용입니다. 기한은 1월 20일입니다.'); }
      return send(page('없는 페이지', '<h1>404</h1>'), 404);
    });
  });
  return { posts, seen, person: () => { here = true; }, signOut: () => { sessions = new Set(); }, listen: () => new Promise((r) => { server.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${server.address().port}`)); }), close: () => new Promise((r) => { server.closeAllConnections(); server.close(r); }) };
}
module.exports = { createSite };
if (require.main === module) void createSite({ login: process.argv.includes('--login') }).listen().then((u) => console.log(u));
