'use strict';
// 웹 로그인 창과 그 쿠키. 연결마다 저장하지 않는 세션을 따로 두고, 적어 둔 주소로만 다닌다. 앱을 끄면 쿠키도 사라진다.
// 회사 계정 로그인(OAuth)은 기본 브라우저로 한다. 이 창은 토큰을 주지 않는 옛 시스템에만 쓴다(까닭은 docs/SECURITY.md).
const { randomUUID } = require('node:crypto');
const { formatNtlmDomains, validWindowsHost } = require('./windowsAuth');

const SHOW_AFTER_MS = 2500; // Windows 로그인으로 저절로 끝나면 창을 보이지 않는다
const originOf = (url) => { try { const u = new URL(url); return /^https?:$/.test(u.protocol) ? u.origin : ''; } catch { return ''; } };
const ssoHosts = (origins) => formatNtlmDomains(origins.map((o) => new URL(o).hostname.toLowerCase()).filter(validWindowsHost));

function createWebSessions({ session, BrowserWindow, allowed, showAfterMs = SHOW_AFTER_MS }) {
  const all = new Map(); // 연결 id → { fingerprint, ses, origins, home, win }

  function open(e) {
    const old = all.get(e.id);
    if (old?.fingerprint === e.fingerprint) return old;
    if (old) forget(e.id);
    const ses = session.fromPartition(`cemong-web-${randomUUID()}`);
    const one = { fingerprint: e.fingerprint, ses, home: e.origin, origins: [e.origin, ...e.auth.loginServers], win: null, entering: false, blocked: new Set() };
    const deny = (_wc, _permission, done) => done(false);
    ses.setPermissionRequestHandler(deny);
    ses.setPermissionCheckHandler(() => false);
    ses.on('will-download', (event) => event.preventDefault());
    // 자료를 부를 때는 그 시스템만, 로그인하는 동안에는 적어 둔 로그인 서버까지 연다.
    ses.webRequest.onBeforeRequest((d, done) => {
      const origin = originOf(d.url);
      const ok = Boolean(origin) && (one.entering ? one.origins : [one.home]).includes(origin) && allowed(e, origin);
      if (!ok && origin && one.blocked.size < 5) one.blocked.add(origin);
      done({ cancel: !ok && !/^(?:data|blob):/.test(d.url) });
    });
    ses.allowNTLMCredentialsForDomains(ssoHosts(one.origins));
    all.set(e.id, one);
    return one;
  }

  function forget(id) {
    const one = all.get(id);
    if (!one) return;
    all.delete(id);
    if (one.win && !one.win.isDestroyed()) one.win.destroy();
    Promise.allSettled([one.ses.clearStorageData?.(), one.ses.clearAuthCache?.(), one.ses.closeAllConnections?.()]);
  }

  // done()이 참이 될 때까지 창을 열어 둔다. 사용자가 닫으면 막힌 주소를 돌려준다.
  function enter(e, { hidden, signal, done }) {
    const one = open(e);
    if (one.entering) return Promise.reject(new Error('이미 로그인하고 있어.'));
    one.entering = true; one.blocked.clear();
    const win = one.win = new BrowserWindow({
      show: false, width: 560, height: 740, autoHideMenuBar: true, title: '회사 로그인',
      webPreferences: { session: one.ses, sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: false, spellcheck: false }
    });
    const wc = win.webContents;
    const title = () => { if (!win.isDestroyed()) win.setTitle(`회사 로그인 · ${originOf(wc.getURL()) || one.home}`); }; // 어느 주소인지 늘 보인다
    win.on('page-title-updated', (event) => { event.preventDefault(); title(); });
    const guard = (event, url) => { const origin = originOf(url); if (!one.origins.includes(origin)) { event.preventDefault(); if (origin) one.blocked.add(origin); } };
    wc.on('will-navigate', guard); wc.on('will-redirect', guard);
    wc.setWindowOpenHandler(({ url }) => { if (one.origins.includes(originOf(url))) wc.loadURL(url).catch(() => {}); else if (originOf(url)) one.blocked.add(originOf(url)); return { action: 'deny' }; });
    return new Promise((resolve, reject) => {
      let over = false;
      let asking = false;
      const timer = hidden ? null : setTimeout(() => { if (!win.isDestroyed()) { title(); win.show(); } }, showAfterMs);
      const finish = (fn) => {
        if (over) return;
        over = true; clearTimeout(timer); signal.removeEventListener('abort', stop);
        one.entering = false; one.win = null;
        if (!win.isDestroyed()) win.destroy();
        fn();
      };
      const stop = () => finish(() => reject(signal.reason));
      const look = async () => {
        if (over || asking || originOf(wc.getURL()) !== one.home) return;
        asking = true;
        const ok = await done().catch(() => false);
        asking = false;
        if (ok) finish(() => resolve({}));
      };
      signal.addEventListener('abort', stop, { once: true });
      wc.on('did-navigate', () => { title(); void look(); });
      wc.on('did-navigate-in-page', look);
      wc.on('did-stop-loading', look);
      win.on('closed', () => finish(() => resolve({ blocked: [...one.blocked] })));
      if (signal.aborted) { stop(); return; }
      wc.loadURL(one.home + e.auth.start).catch(() => { /* 막힌 주소와 끊긴 이동은 위에서 적어 두고, 사용자가 창에서 본다 */ });
    });
  }

  return {
    enter,
    fetch: (e, url, options) => open(e).ses.fetch(url, options),
    forget,
    forgetAll: () => { for (const id of [...all.keys()]) forget(id); }
  };
}
module.exports = { createWebSessions };
