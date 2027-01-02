'use strict';
/* 이 PC에 깔린 엣지나 크롬을 CE몽 전용 프로필로 켜서 조종한다. 사용자가 쓰는 브라우저의 창, 탭, 로그인, 방문 기록은 건드리지 않는다.
   창은 화면 밖에 둔다. 창이 아예 없는 방식(headless)으로는 "보기"를 눌렀을 때 하던 페이지를 그대로 꺼내 보일 수 없어서다.
   조종하는 길은 프로세스끼리만 이어진 관(pipe)이다. 포트를 열지 않아 이 PC의 다른 프로그램이 끼어들 수 없다. */
const fs = require('node:fs');
const { prepareProfile, scrubProfile } = require('./profile');
const path = require('node:path');
const { spawn: spawnProcess } = require('node:child_process');

const AWAY = -32000;
const SIZE = { width: 1280, height: 860 };
const NAMES = { edge: '엣지', chrome: '크롬', inner: 'CE몽 안의 창' };
const WHERE = { edge: ['Microsoft', 'Edge', 'Application', 'msedge.exe'], chrome: ['Google', 'Chrome', 'Application', 'chrome.exe'] };
function locate(want = 'auto', { env = process.env, exists = fs.existsSync } = {}) {
  const roots = [env['ProgramFiles(x86)'], env.ProgramFiles, env.ProgramW6432, env.LOCALAPPDATA].filter(Boolean);
  for (const kind of want === 'chrome' ? ['chrome', 'edge'] : ['edge', 'chrome']) for (const root of roots) { const exe = path.join(root, ...WHERE[kind]); if (exists(exe)) return { kind, exe }; }
  return null;
}
/* --disable-sync: 엣지가 처음 켤 때 동기화를 묻는 창을 띄워 쓰던 창의 입력을 가로채는 것을 막는다.
   disable-backgrounding…, renderer…, CalculateNativeWinOcclusion: 화면 밖에 있어도 페이지가 멈추지 않게. 확장 프로그램은 끄지 않는다(회사 로그인을 이어 주는 것이 있다). */
const FLAGS = ['--remote-debugging-pipe', '--no-first-run', '--no-default-browser-check', '--no-startup-window', '--disable-sync', '--hide-crash-restore-bubble', '--no-service-autorun', '--deny-permission-prompts',
  '--disable-breakpad', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-features=CalculateNativeWinOcclusion,Translate,msEdgeTranslate'];

// 관으로 주고받는 말. 물음마다 번호가 있고, 번호 없는 것은 브라우저가 먼저 알려 주는 일이다
function createWire(out, inn, { onEvent, onLost }) {
  const waiting = new Map(); let id = 0; let rest = ''; let lost = false;
  const close = () => { if (lost) return; lost = true; for (const w of waiting.values()) { clearTimeout(w.timer); w.no(new Error('브라우저가 닫혔어.')); } waiting.clear(); onLost(); };
  inn.setEncoding('utf8');
  inn.on('data', (d) => {
    rest += d;
    for (let i = rest.indexOf('\0'); i >= 0; i = rest.indexOf('\0')) {
      const raw = rest.slice(0, i); rest = rest.slice(i + 1);
      let m; try { m = JSON.parse(raw); } catch { continue; }
      const w = m.id && waiting.get(m.id);
      if (w) { waiting.delete(m.id); clearTimeout(w.timer); if (m.error) w.no(Object.assign(new Error(m.error.message || 'cdp'), { cdp: m.error.code })); else w.ok(m.result || {}); } else if (m.method) onEvent(m.method, m.params || {}, m.sessionId || '');
    }
  });
  for (const s of [out, inn]) { s.on('error', close); s.on('close', close); }
  return {
    close, alive: () => !lost,
    send: (method, params = {}, sessionId = '', timeout = 30000) => new Promise((ok, no) => {
      if (lost) { no(new Error('브라우저가 닫혔어.')); return; }
      const n = (id += 1);
      waiting.set(n, { ok, no, timer: setTimeout(() => { waiting.delete(n); no(new Error('브라우저가 답하지 않아.')); }, timeout) });
      out.write(`${JSON.stringify({ id: n, method, params, ...(sessionId ? { sessionId } : {}) })}\0`);
    })
  };
}

// tuck(pid, hide): 작업표시줄에서 감추거나 꺼내는 Windows 도우미. 없어도(막힌 PC) 창은 화면 밖에 있다
async function openBrowser({ exe, kind, dir, tuck = async () => {}, spawn = spawnProcess, startMs = 15000 }) {
  await prepareProfile(dir);
  const listeners = new Set(); const gone = new Set();
  const child = spawn(exe, [`--user-data-dir=${dir}`, ...FLAGS], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'], windowsHide: true });
  const wire = createWire(child.stdio[3], child.stdio[4], { onEvent: (...e) => { for (const f of [...listeners]) f(...e); }, onLost: () => { for (const f of gone) f(); } });
  let closeTimer;
  let closing;
  const finished = new Promise((resolve) => child.once('close', resolve)).then(async () => {
    clearTimeout(closeTimer);
    await scrubProfile(dir);
  });
  child.on('error', wire.close); child.on('exit', wire.close);
  const { send } = wire;
  try { await send('Browser.getVersion', {}, '', startMs); } catch (e) { child.kill(); await finished; throw Object.assign(new Error(`${NAMES[kind]}를 뒤에서 켜지 못했어.`), { cause: e, refused: true }); }
  await send('Target.setDiscoverTargets', { discover: true, filter: [{ type: 'page' }] }).catch(() => {});
  const bounds = async (targetId, b) => { const { windowId } = await send('Browser.getWindowForTarget', { targetId }); await send('Browser.setWindowBounds', { windowId, bounds: b }); };
  return {
    kind, name: NAMES[kind], pid: child.pid, send, alive: wire.alive,
    on(f) { listeners.add(f); return () => listeners.delete(f); },
    onLost: (f) => gone.add(f),
    async newTab() {
      const { targetId } = await send('Target.createTarget', { url: 'about:blank', newWindow: true, background: true, left: AWAY, top: AWAY, ...SIZE });
      void tuck(child.pid, true).catch(() => {});
      return targetId;
    },
    attach: async (targetId) => (await send('Target.attachToTarget', { targetId, flatten: true })).sessionId,
    closeTab: (targetId) => send('Target.closeTarget', { targetId }).catch(() => {}),
    // 하던 페이지를 그대로 화면에 꺼낸다 / 다시 화면 밖으로
    async show(targetId, sessionId, box) { await bounds(targetId, { windowState: 'normal' }); await bounds(targetId, box); await send('Target.activateTarget', { targetId }); await tuck(child.pid, false).catch(() => {}); await send('Page.bringToFront', {}, sessionId).catch(() => {}); },
    async hide(targetId) { await bounds(targetId, { windowState: 'normal' }); await bounds(targetId, { left: AWAY, top: AWAY, ...SIZE }); await tuck(child.pid, true).catch(() => {}); },
    close() {
      return (closing ||= (async () => {
        closeTimer = setTimeout(() => { if (child.exitCode === null && child.signalCode === null) child.kill(); }, 4500);
        void send('Browser.close', {}, '', 3000).catch(() => {});
        await Promise.race([finished, new Promise((r) => { setTimeout(r, 8000).unref?.(); })]); // 끝났다는 소식이 안 와도 앱을 붙들지 않는다. 남은 흔적은 다음에 켤 때 지운다
        clearTimeout(closeTimer);
      })());
    }
  };
}

/* 엣지도 크롬도 못 켜는 PC(회사 정책이 막았거나 없음)에서 쓰는 길. CE몽 안에 보이지 않는 창을 하나 두고 똑같은 말로 조종한다.
   창이라 "보기"도 된다. 로그인은 이 창에만 남고 CE몽을 끄면 사라진다. */
async function openInner({ BrowserWindow, session }) {
  const listeners = new Set(); const gone = new Set(); let n = 0; const wins = new Map(); let open = true;
  const ses = session.fromPartition('cemong-web');
  ses.setPermissionRequestHandler((_wc, _p, done) => done(false));
  const emit = (...e) => { for (const f of [...listeners]) f(...e); };
  function adopt(win, opener) {
    const id = `inner-${n += 1}`; wins.set(id, win);
    const wc = win.webContents; wc.debugger.attach('1.3');
    wc.debugger.on('message', (_e, method, params, child) => emit(method, params, child || id));
    wc.setWindowOpenHandler(() => ({ action: 'allow', overrideBrowserWindowOptions: options }));
    wc.on('did-create-window', (made) => { const at = adopt(made, id); emit('Target.targetCreated', { targetInfo: { targetId: at, type: 'page', openerId: id } }, ''); });
    win.on('closed', () => { wins.delete(id); emit('Target.targetDestroyed', { targetId: id }, ''); });
    void opener; return id;
  }
  const options = { show: false, ...SIZE, autoHideMenuBar: true, title: 'CE몽이 보고 있는 페이지', webPreferences: { session: ses, sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: false, backgroundThrottling: false, spellcheck: false } };
  const close = () => { if (!open) return; open = false; for (const w of wins.values()) if (!w.isDestroyed()) w.destroy(); for (const f of gone) f(); };
  return {
    kind: 'inner', name: NAMES.inner, pid: 0, alive: () => open,
    on(f) { listeners.add(f); return () => listeners.delete(f); }, onLost: (f) => gone.add(f),
    async send(method, params = {}, sessionId = '') {
      if (/^(?:Browser|Target\.setDiscover)/.test(method)) return {};
      const top = wins.get(sessionId); if (top) return top.webContents.debugger.sendCommand(method, params);
      for (const w of wins.values()) { try { return await w.webContents.debugger.sendCommand(method, params, sessionId); } catch (e) { if (!/session/i.test(e.message)) throw e; } }
      throw new Error('브라우저가 닫혔어.');
    },
    async newTab() { const win = new BrowserWindow(options); const id = adopt(win); await win.loadURL('about:blank'); return id; },
    attach: async (id) => id,
    async closeTab(id) { const w = wins.get(id); if (w && !w.isDestroyed()) w.destroy(); },
    async show(id, _s, box) { const w = wins.get(id); w.setBounds({ x: box.left, y: box.top, width: box.width, height: box.height }); w.show(); w.focus(); },
    async hide(id) { wins.get(id)?.hide(); },
    async close() { close(); }
  };
}
module.exports = { locate, openBrowser, openInner, NAMES, SIZE };
