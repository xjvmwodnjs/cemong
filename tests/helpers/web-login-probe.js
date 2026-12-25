'use strict';
// 웹 로그인 창(webSessions.js)을 진짜 Electron으로 확인한다: 로그인 서버를 거쳐 쿠키를 받는 길, 막는 주소, 이어 가기, 지우기.
// 쓰는 법: electron tests/helpers/web-login-probe.js  (창은 뜨지 않는다. 임시 폴더만 쓴다)
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { app, session, BrowserWindow } = require('electron');
const { createWebSessions } = require('../../app/main/integrations/webSessions');
const { createWebLogin } = require('../../app/main/integrations/webLogin');

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'cemong-web-probe-'));
app.setPath('userData', profile);
app.on('window-all-closed', () => {}); // 로그인 창이 닫혀도 끝내지 않는다
const listen = (handler) => new Promise((resolve) => { const s = http.createServer(handler); s.listen(0, '127.0.0.1', () => resolve({ s, url: `http://127.0.0.1:${s.address().port}` })); });

async function run() {
  const tickets = new Set(); let live = ''; let hits = 0; let ssoIn = false; let mode = 'auto';
  const tracker = await listen((_req, res) => { hits += 1; res.end('x'); });
  const sso = await listen((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    if (mode === 'manual' && !ssoIn) { res.writeHead(200, { 'content-type': 'text/html' }); res.end(`<title>로그인</title><img src="${tracker.url}/pixel"><p>연습`); return; }
    if (mode === 'away') { res.writeHead(302, { location: tracker.url }); res.end(); return; }
    ssoIn = true;
    const t = String(Math.random()); tickets.add(t);
    res.writeHead(200, { 'content-type': 'text/html', 'set-cookie': 'sso=1; HttpOnly; SameSite=Lax' });
    res.end(`<form method="post" action="${u.searchParams.get('return')}"><input name="t" value="${t}"></form><script>document.forms[0].submit()</script>`);
  });
  const portal = await listen((req, res) => {
    const inside = live && (req.headers.cookie || '').includes(`sid=${live}`);
    if (req.url === '/acs') { let b = ''; req.on('data', (c) => { b += c; }); req.on('end', () => { if (!tickets.delete(new URLSearchParams(b).get('t'))) { res.writeHead(403); res.end(); return; } live = String(Date.now()); res.writeHead(303, { location: '/', 'set-cookie': `sid=${live}; HttpOnly; SameSite=Lax` }); res.end(); }); return; }
    if (!inside) { res.writeHead(302, { location: `${sso.url}/in?return=${encodeURIComponent(`${portal.url}/acs`)}` }); res.end(); return; }
    if (req.url.startsWith('/api')) { res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"rows":[1]}'); return; }
    res.writeHead(200, { 'content-type': 'text/html' }); res.end('<h1>포털');
  });
  const entry = { id: 'p', fingerprint: 'f', origin: portal.url, baseUrl: portal.url, test: '/api/me', auth: { type: 'web', start: '/', loginServers: [sso.url] } };
  const sessions = createWebSessions({ session, BrowserWindow, allowed: () => true, showAfterMs: 60000 });
  const login = createWebLogin({ sessions, hostAllowed: () => true, loginAllowed: () => true, loginTimeoutMs: 8000, renewMs: 4000 });
  const ask = async () => { try { const r = await login.fetch(entry)(`${portal.url}/api/rows`, { credentials: 'include', redirect: 'error' }); return r.status; } catch (e) { return e.relogin ? 'gone' : e.message; } };
  const out = {};
  out.before = await ask();
  out.login = (await login.login(entry)).ok;
  out.api = await ask();
  out.onlyHome = await sessions.fetch(entry, `${sso.url}/in`, { credentials: 'include' }).then(() => 'open', () => 'blocked');
  live = 'gone';
  out.expired = await ask();
  await login.fresh(entry, { force: true });
  out.renewed = await ask();
  login.logout(entry); live = 'x'; ssoIn = false; mode = 'manual';
  out.afterLogout = await ask();
  out.timeout = await login.login(entry).catch((e) => e.message);
  out.trackerHits = hits;
  mode = 'away';
  const going = login.login(entry).catch((e) => e.message);
  setTimeout(() => BrowserWindow.getAllWindows()[0]?.close(), 1500);
  out.away = await going;
  out.trackerHitsAfter = hits;
  out.windowsLeft = BrowserWindow.getAllWindows().length;
  for (const { s } of [tracker, sso, portal]) { s.closeAllConnections(); s.close(); }
  console.log(JSON.stringify(out, null, 1));
}
app.whenReady().then(run).then(() => app.exit(0), (e) => { console.error(e); app.exit(1); });
app.on('quit', () => fs.rmSync(profile, { recursive: true, force: true }));
