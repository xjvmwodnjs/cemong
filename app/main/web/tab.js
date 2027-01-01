'use strict';
// 뒤에서 열어 둔 페이지 하나. 읽고, 누르고, 적는 손이다. 무엇을 해도 되는지는 정하지 않는다(rules.js와 job.js).
const { reader, tame } = require('./reader');
const WORLD = 'cemong';
const SPAN = 100000; // 안쪽 화면(frame)마다 번호를 이만큼 띄운다
const sleep = (ms, signal) => new Promise((ok, no) => { const t = setTimeout(() => { signal?.removeEventListener('abort', stop); ok(); }, ms); const stop = () => { clearTimeout(t); no(signal.reason); }; if (signal?.aborted) stop(); else signal?.addEventListener('abort', stop, { once: true }); });
const KEYS = { enter: ['Enter', 13, '\r'], tab: ['Tab', 9], escape: ['Escape', 27], backspace: ['Backspace', 8], delete: ['Delete', 46], up: ['ArrowUp', 38], down: ['ArrowDown', 40], left: ['ArrowLeft', 37], right: ['ArrowRight', 39], home: ['Home', 36], end: ['End', 35], pageup: ['PageUp', 33], pagedown: ['PageDown', 34], space: [' ', 32, ' '] };
const MOD = { alt: 1, ctrl: 2, shift: 8 };

// binding: 페이지의 알림 상자가 알려 오는 이름. 페이지가 짐작할 수 없게 그때그때 다르다
function createTab({ host, targetId, sessionId, binding, onDownload = () => {} }) {
  const sessions = new Map([[sessionId, { frames: new Map() }]]); // 사이트가 다른 안쪽 화면은 따로 이어진다
  const busy = new Map(); // 아직 안 끝난 요청 → 시작한 때
  let main = ''; let says = []; let bases = []; let gone = false; let shown = false; let moved = 0; let status = 0; let failed = ''; let card = null; // card: 브라우저가 스스로 묻는 로그인(401)에 한 번만 낼 것
  const send = (method, params, s = sessionId, ms) => host.send(method, params, s, ms);

  async function prepare(s, top) {
    await send('Page.enable', {}, s).catch(() => {});
    await Promise.all([send('Runtime.enable', {}, s), send('Network.enable', { maxTotalBufferSize: 0, maxResourceBufferSize: 0 }, s)].map((p) => p.catch(() => {})));
    await send('Runtime.addBinding', { name: binding }, s).catch(() => {});
    await send('Page.addScriptToEvaluateOnNewDocument', { source: `(${tame})(${JSON.stringify(binding)})` }, s).catch(() => {});
    await send('Fetch.enable', { patterns: [{ urlPattern: '*', resourceType: 'Document' }], handleAuthRequests: true }, s).catch(() => {}); // 401에 브라우저가 로그인 상자를 띄우면 뒤에서는 아무도 답할 수 없어 멈춘다
    if (top) await send('Page.setInterceptFileChooserDialog', { enabled: true }, s).catch(() => {});
    await send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true }, s).catch(() => {});
  }
  // 정해 둔 주소가 물을 때 한 번만 낸다. 사람이 보고 있으면 브라우저의 상자를 그대로 띄우고, 아니면 안 들어간 채로 둔다
  function answer(asks) {
    const mine = card && asks.source !== 'Proxy' && (() => { try { return new URL(asks.origin).origin === card.origin; } catch { return false; } })();
    if (!mine) return { response: shown ? 'Default' : 'CancelAuth' };
    const { user, password } = card; card = null; return { response: 'ProvideCredentials', username: user, password };
  }
  const off = host.on((method, p, s) => {
    if (method === 'Target.targetDestroyed' && p.targetId === targetId) { gone = true; return; }
    if (!sessions.has(s)) return;
    if (method === 'Target.attachedToTarget' && p.targetInfo.type === 'iframe') { sessions.set(p.sessionId, { frames: new Map() }); void prepare(p.sessionId); return; }
    if (method === 'Target.detachedFromTarget') { sessions.delete(p.sessionId); return; }
    if (method === 'Fetch.requestPaused') { void send('Fetch.continueRequest', { requestId: p.requestId }, s).catch(() => {}); return; }
    if (method === 'Fetch.authRequired') { void send('Fetch.continueWithAuth', { requestId: p.requestId, authChallengeResponse: answer(p.authChallenge) }, s).catch(() => {}); return; }
    if (method === 'Network.requestWillBeSent') { if (['Document', 'XHR', 'Fetch', 'Script'].includes(p.type)) busy.set(p.requestId, Date.now()); return; }
    if (method === 'Network.responseReceived' && p.type === 'Document' && s === sessionId && p.frameId === main) { status = p.response.status; return; }
    if (method === 'Network.loadingFinished' || method === 'Network.loadingFailed') { busy.delete(p.requestId); return; }
    if (method === 'Page.frameNavigated' && !p.frame.parentId && s === sessionId) { main = p.frame.id; moved += 1; busy.clear(); return; }
    if (method === 'Runtime.bindingCalled' && p.name === binding) { try { const m = JSON.parse(p.payload); if (typeof m.text === 'string') says.push({ kind: String(m.kind), text: m.text.slice(0, 500) }); } catch { /* 페이지가 마음대로 부른 것 */ } return; }
    // 위에서 못 바꾼 알림(페이지를 떠날 때 묻는 것)이 남아 있으면 멈춘다. 사람이 보고 있지 않을 때만 닫는다
    if (method === 'Page.javascriptDialogOpening' && !shown) { if (p.type !== 'beforeunload') says.push({ kind: p.type === 'alert' ? 'alert' : 'confirm_no', text: p.message }); void send('Page.handleJavaScriptDialog', { accept: ['alert', 'beforeunload'].includes(p.type) }, s).catch(() => {}); return; }
    if (method === 'Page.fileChooserOpened') says.push({ kind: 'file', text: '' });
    if (method === 'Page.downloadWillBegin') onDownload(p);
  });

  // 모든 안쪽 화면에서 reader를 준비하고 코드를 돌린다
  async function worlds() {
    const out = [];
    for (const s of [...sessions.keys()]) {
      let tree; try { tree = (await send('Page.getFrameTree', {}, s, 8000)).frameTree; } catch { continue; }
      if (s === sessionId) main = tree.frame.id;
      const visit = async (node) => {
        try {
          const { executionContextId } = await send('Page.createIsolatedWorld', { frameId: node.frame.id, worldName: WORLD }, s, 8000);
          await send('Runtime.evaluate', { expression: `(${reader})()`, contextId: executionContextId }, s, 8000);
          out.push({ s, c: executionContextId, frame: node.frame.id, url: node.frame.url });
        } catch { /* 그사이 사라졌거나 아직 비어 있다 */ }
        for (const c of node.childFrames || []) await visit(c);
      };
      await visit(tree);
    }
    return out.sort((a, b) => Number(b.frame === main) - Number(a.frame === main));
  }
  async function ask(w, code, { object = false, ms = 15000 } = {}) {
    const r = await send('Runtime.evaluate', { expression: `globalThis.__cemong.${code}`, contextId: w.c, returnByValue: !object, awaitPromise: true }, w.s, ms);
    if (r.exceptionDetails) throw new Error(`page: ${String(r.exceptionDetails.exception?.description || r.exceptionDetails.text).slice(0, 200)}`);
    return object ? r.result : r.result.value;
  }
  // 번호 → 그 번호가 있는 안쪽 화면
  function at(id) { const w = bases[Math.floor(id / SPAN)]; if (!w) throw Object.assign(new Error('그 번호는 지금 화면에 없어.'), { gone: true }); return [w, id % SPAN, Math.floor(id / SPAN) * SPAN]; }
  const on = async (id, code, o) => { const [w, n, base] = at(id); return ask(w, code(n, base), o); };

  async function read() {
    if (gone) throw Object.assign(new Error('페이지가 닫혔어.'), { closed: true });
    const all = await worlds(); const parts = []; bases = [];
    for (const w of all) {
      const base = bases.length * SPAN;
      try { const r = await ask(w, `read(${base})`); if (r.lines.length || r.items.length || w.frame === main) { bases.push(w); parts.push(r); } } catch { /* 읽는 사이 넘어갔다 */ }
      if (bases.length >= 20) break;
    }
    const top = parts[0] || { title: '', url: '', lines: [], items: [] };
    const lines = [...top.lines]; for (const p of parts.slice(1)) if (p.lines.length) lines.push(`── 안쪽 화면${p.title ? `: ${p.title}` : ''} ──`, ...p.lines);
    const heard = says; says = [];
    return { title: top.title, url: top.url, lines, items: parts.flatMap((p) => p.items), secret: parts.some((p) => p.secret), more: parts.some((p) => p.more), said: heard, status, failed };
  }
  // 움직임이 멈출 때까지. 계속 바뀌는 화면도 있으므로 길어도 most까지만 기다린다
  async function settle({ most = 9000, quiet = 350, signal } = {}) {
    const end = Date.now() + most; let last = ''; let since = Date.now();
    await sleep(60, signal);
    while (Date.now() < end && !gone) {
      for (const [id, t] of busy) if (Date.now() - t > 6000) busy.delete(id); // 끝나지 않는 연결(알림 받기)은 세지 않는다
      let now = `${moved}`; let wait = busy.size > 0;
      try { const ws = await worlds(); for (const w of ws.slice(0, 8)) { const s = await ask(w, 'state()', { ms: 3000 }); now += `|${s.ticks}${s.ready}`; if (s.ready === 'loading' || (w === ws[0] && s.ready !== 'complete') || s.busy) wait = true; } if (!ws.length) wait = true; } catch { wait = true; }
      if (now !== last) { last = now; since = Date.now(); } else if (!wait && Date.now() - since >= quiet) return true;
      await sleep(90, signal);
    }
    return false;
  }
  const mode = (yes = false) => Promise.all([...sessions.keys()].map(async (s) => { for (const w of (await worlds()).filter((x) => x.s === s)) await send('Runtime.evaluate', { expression: `dispatchEvent(new CustomEvent(${JSON.stringify(`${binding}:mode`)}, { detail: '${shown ? 1 : 0}${yes ? 1 : 0}' }))`, contextId: w.c }, s).catch(() => {}); })).catch(() => {});

  return {
    targetId, sessionId, alive: () => !gone && host.alive(), moved: () => moved,
    async start() { await prepare(sessionId, true); main = (await send('Page.getFrameTree').catch(() => null))?.frameTree.frame.id || ''; },
    async go(url, signal) {
      failed = ''; status = 0; busy.clear();
      const r = await send('Page.navigate', { url }, sessionId, 45000).catch((e) => ({ errorText: e.message }));
      if (r.errorText && !/ERR_ABORTED/.test(r.errorText)) { failed = r.errorText; return false; }
      await settle({ most: 15000, signal }); return true;
    },
    read, settle, item: async (id) => { try { return await on(id, (n, base) => `item(${n}, ${base})`); } catch { return null; } },
    // 로그인 칸이 있는 안쪽 화면과 그 칸들. 없으면 null
    async door() { let best = null; for (const w of await worlds()) { const d = await ask(w, 'door()', { ms: 5000 }).catch(() => null); if (d && (!best || (d.pass && !best.pass))) best = { ...d, w }; } return best; },
    // 아이디와 비밀번호를 적고 들어가는 단추를 누른다. 글자를 키보드로 치지 않아 다른 칸에 새지 않는다
    async sign(d, { user, password, press = true }) {
      const q = JSON.stringify; const put = (n, v, hidden) => ask(d.w, `put(${n}, ${q(v)}, ${q(d.origin)}, ${hidden})`).catch(() => false);
      if ((d.user && !(await put(d.user, user, false))) || (d.pass && !(await put(d.pass, password, true)))) return false;
      if (!press) return true;
      if (d.go) return (await this.clickIn(d.w, d.go)) !== 'gone';
      await ask(d.w, `enter(${d.pass || d.user}, true)`); await this.key(['enter']); return true;
    },
    // 브라우저가 스스로 묻는 로그인(401)에 낼 것을 쥐고 다시 연다
    async knock(url, { origin, user, password }, signal) { card = { origin, user, password }; try { return await this.go(url, signal); } finally { card = null; } },
    async click(id, { twice = false } = {}) { const [w, n] = at(id); return this.clickIn(w, n, twice); },
    async clickIn(w, n, twice = false) {
      const p = await ask(w, `aim(${n})`); if (!p) return 'gone';
      if (p.covered) { if (twice) return 'covered'; return (await ask(w, `press(${n})`)) ? 'pressed' : 'gone'; }
      let { x, y } = p;
      if (w.frame !== main) { // 안쪽 화면의 자리를 바깥 화면의 자리로
        const o = await ask(w, `el(${n})`, { object: true }); const q = await send('DOM.getContentQuads', { objectId: o.objectId }, w.s).catch(() => null);
        if (!q?.quads?.length) return (await ask(w, `press(${n})`)) ? 'pressed' : 'gone';
        const [a] = q.quads; x = (a[0] + a[4]) / 2; y = (a[1] + a[5]) / 2;
      }
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }, w.s);
      for (let c = 1; c <= (twice ? 2 : 1); c += 1) for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: c }, w.s);
      return 'ok';
    },
    async type(id, text, { add = false } = {}) {
      const [w, n] = at(id);
      const field = await ask(w, `enter(${n}, ${add})`); if (!field) return 'gone';
      const was = add ? await ask(w, `value(${n})`) : '';
      const flat = (v) => String(v ?? '').replace(/\s+/g, ' ').trim(); const want = flat(`${was || ''}${text}`);
      if (field.native && text) { await send('Input.insertText', { text }, w.s); if (flat(await ask(w, `value(${n})`)) === want) { await ask(w, `left(${n})`); return 'ok'; } }
      await ask(w, `set(${n}, ${JSON.stringify(`${was || ''}${text}`)})`);
      return flat(await ask(w, `value(${n})`)) === want ? 'ok' : 'unsure'; // 자릿수 쉼표처럼 페이지가 모양을 바꿔 적기도 한다
    },
    choose: (id, text) => on(id, (n) => `choose(${n}, ${JSON.stringify(text)})`),
    async focused() { for (const [i, w] of bases.entries()) { const n = await ask(w, 'focused()').catch(() => 0); if (n) return i * SPAN + n; } return 0; },
    async key(keys) {
      const name = keys.at(-1); const [key, code, text] = KEYS[name] || [name, name.toUpperCase().charCodeAt(0)]; const modifiers = keys.slice(0, -1).reduce((m, k) => m | (MOD[k] || 0), 0);
      const spot = await this.focused(); const s = spot ? at(spot)[0].s : sessionId;
      for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode: code, modifiers, ...(text && type === 'keyDown' ? { text } : {}) }, s);
    },
    async scroll(pages) { for (const w of bases.length ? bases : await worlds()) { const r = await ask(w, `scroll(${pages})`).catch(() => null); if (r?.moved) return r; } return { moved: false, end: true }; },
    async back() { const h = await send('Page.getNavigationHistory'); const e = h.entries[h.currentIndex - 1]; if (!e || e.url === 'about:blank') return false; await send('Page.navigateToHistoryEntry', { entryId: e.id }); return true; },
    // 사람이 눌러야 할 자리를 테두리로 짚어 준다
    async point(id) { const [w, n] = at(id); await ask(w, `mark(${n})`); },
    async picture() { const r = await send('Page.captureScreenshot', { format: 'jpeg', quality: 60 }, sessionId, 15000); return r.data; },
    saying: (yes) => mode(yes),
    async show(box) { shown = true; await host.show(targetId, sessionId, box); await mode(); await send('Page.setInterceptFileChooserDialog', { enabled: false }).catch(() => {}); },
    async hide() { shown = false; await host.hide(targetId); await mode(); await send('Page.setInterceptFileChooserDialog', { enabled: true }).catch(() => {}); },
    shown: () => shown,
    async close() { off(); gone = true; await host.closeTab(targetId); }
  };
}
module.exports = { createTab, sleep };
